// Cliente da API do Mercado Livre com renovação automática do token.
import { adminClient, env, HttpError, log } from './server.ts';
import { CHANNEL } from './ml-mapping.js';

export const ML_API = 'https://api.mercadolibre.com';
export const ML_AUTH = 'https://auth.mercadolivre.com.br/authorization';

export type TokenRow = {
  channel: string;
  external_user_id: string;
  access_token: string;
  refresh_token: string | null;
  expires_at: string;
  connected_at: string;
};

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  user_id: number | string;
};

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const body = new URLSearchParams({
    client_id: env('ML_CLIENT_ID'),
    client_secret: env('ML_CLIENT_SECRET'),
    ...params
  });
  const res = await fetch(`${ML_API}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data.message || data.error || res.statusText;
    throw new HttpError(502, `Mercado Livre recusou o token: ${reason}`);
  }
  return data as TokenResponse;
}

export function exchangeCode(code: string, codeVerifier: string | null) {
  const params: Record<string, string> = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: env('ML_REDIRECT_URI')
  };
  if (codeVerifier) params.code_verifier = codeVerifier;
  return tokenRequest(params);
}

export async function saveToken(data: TokenResponse, keepConnectedAt?: string) {
  const row = {
    channel: CHANNEL,
    external_user_id: String(data.user_id),
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? null,
    expires_at: new Date(Date.now() + (Number(data.expires_in) - 300) * 1000).toISOString(),
    connected_at: keepConnectedAt ?? new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
  const { error } = await adminClient().from('marketplace_tokens').upsert(row, { onConflict: 'channel' });
  if (error) throw new HttpError(500, `Falha ao guardar o token: ${error.message}`);
  return row as TokenRow;
}

export async function loadToken(): Promise<TokenRow> {
  const { data, error } = await adminClient()
    .from('marketplace_tokens')
    .select('*')
    .eq('channel', CHANNEL)
    .maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(409, 'Mercado Livre não está conectado. Clique em Conectar.');
  const row = data as TokenRow;
  if (new Date(row.expires_at).getTime() > Date.now()) return row;
  if (!row.refresh_token) throw new HttpError(409, 'A conexão com o Mercado Livre expirou. Conecte de novo.');
  try {
    const refreshed = await tokenRequest({ grant_type: 'refresh_token', refresh_token: row.refresh_token });
    return await saveToken(refreshed, row.connected_at);
  } catch (error) {
    await markError('A conexão expirou. Clique em Conectar novamente.');
    await log(CHANNEL, 'auth', 'Falha ao renovar token', { error: String(error) });
    throw new HttpError(409, 'A conexão com o Mercado Livre expirou. Conecte de novo.');
  }
}

export async function markError(message: string | null) {
  await adminClient().from('marketplaces').update({ last_error: message }).eq('id', CHANNEL);
}

export class MlClient {
  constructor(private token: TokenRow) {}

  get userId() {
    return this.token.external_user_id;
  }

  async request<T = any>(path: string, init: RequestInit = {}, attempt = 0): Promise<T> {
    const res = await fetch(`${ML_API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token.access_token}`,
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {})
      }
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1) ** 2));
      return this.request<T>(path, init, attempt + 1);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const cause = data && Array.isArray(data.cause) && data.cause.length
        ? data.cause.map((c: any) => c.message || c.code).join('; ')
        : '';
      const reason = (data && (data.message || data.error)) || res.statusText;
      throw new HttpError(res.status === 401 ? 409 : 502, `Mercado Livre (${res.status}): ${reason}${cause ? ` — ${cause}` : ''}`);
    }
    return data as T;
  }

  /** Todos os IDs de anúncios do vendedor (scan para passar de 1000). */
  async allItemIds(): Promise<string[]> {
    const ids: string[] = [];
    let scrollId = '';
    for (let guard = 0; guard < 200; guard++) {
      const qs = new URLSearchParams({ search_type: 'scan', limit: '100' });
      if (scrollId) qs.set('scroll_id', scrollId);
      const page = await this.request<any>(`/users/${this.userId}/items/search?${qs}`);
      const results: string[] = page.results || [];
      ids.push(...results);
      scrollId = page.scroll_id || '';
      if (!results.length || !scrollId) break;
    }
    return [...new Set(ids)];
  }

  /** Detalhes em lotes de 20 (limite do multiget). */
  async items(ids: string[]): Promise<any[]> {
    const out: any[] = [];
    const attributes = 'id,title,price,available_quantity,status,permalink,thumbnail,seller_custom_field,attributes,variations,shipping';
    for (let i = 0; i < ids.length; i += 20) {
      const chunk = ids.slice(i, i + 20).join(',');
      const rows = await this.request<any[]>(`/items?ids=${chunk}&attributes=${attributes}&include_attributes=all`);
      rows.forEach((r) => { if (r && r.code === 200 && r.body) out.push(r.body); });
    }
    return out;
  }

  item(id: string) {
    return this.request<any>(`/items/${id}?include_attributes=all`);
  }

  updateItem(id: string, body: unknown) {
    return this.request<any>(`/items/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  }

  order(id: string | number) {
    return this.request<any>(`/orders/${id}`);
  }

  /** Pedidos criados desde `fromIso` (mais antigos primeiro). */
  async ordersSince(fromIso: string): Promise<any[]> {
    const out: any[] = [];
    for (let offset = 0; offset < 10000; offset += 50) {
      const qs = new URLSearchParams({
        seller: this.userId,
        'order.date_created.from': fromIso,
        sort: 'date_asc',
        limit: '50',
        offset: String(offset)
      });
      const page = await this.request<any>(`/orders/search?${qs}`);
      const results = page.results || [];
      out.push(...results);
      const total = page.paging ? Number(page.paging.total) : 0;
      if (!results.length || offset + 50 >= total) break;
    }
    return out;
  }

  me() {
    return this.request<any>('/users/me');
  }
}

export async function mlClient(): Promise<MlClient> {
  return new MlClient(await loadToken());
}
