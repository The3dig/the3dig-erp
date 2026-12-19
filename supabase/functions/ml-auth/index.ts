// ml-auth — conexão OAuth com o Mercado Livre.
//  POST {action:'start', returnUrl}  (usuário logado) → { url } para autorizar no ML
//  GET  ?code&state                  (redirecionamento do ML) → troca o code e volta ao ERP
//  POST {action:'disconnect'}        (usuário logado) → apaga o token
import { adminClient, env, handle, HttpError, json, log, requireMember } from '../_shared/server.ts';
import { exchangeCode, ML_AUTH, MlClient, saveToken } from '../_shared/ml-api.ts';
import { CHANNEL } from '../_shared/ml-mapping.js';

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomToken(size = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(size)));
}

async function pkceChallenge(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

/** Só volta para endereços do próprio ERP (evita redirecionamento aberto). */
function safeReturnUrl(candidate: string | null | undefined): string {
  const allowed = env('APP_URL').split(',').map((u) => u.trim()).filter(Boolean);
  const fallback = allowed[0];
  if (!candidate) return fallback;
  try {
    const url = new URL(candidate);
    const ok = allowed.some((a) => {
      const base = new URL(a);
      return url.origin === base.origin && url.pathname.startsWith(base.pathname);
    }) || ['127.0.0.1', 'localhost'].includes(url.hostname);
    return ok ? `${url.origin}${url.pathname}` : fallback;
  } catch (_) {
    return fallback;
  }
}

function backTo(returnUrl: string, ok: boolean, message?: string) {
  const qs = ok ? 'ml=ok' : `ml=error&msg=${encodeURIComponent(message || 'Falha na conexão')}`;
  return new Response(null, { status: 302, headers: { Location: `${returnUrl}#marketplaces?${qs}` } });
}

async function start(req: Request, body: any) {
  const user = await requireMember(req);
  const sb = adminClient();
  const state = randomToken();
  const verifier = randomToken(48);
  const returnUrl = safeReturnUrl(body.returnUrl);

  // Limpa tentativas antigas (> 1h) e registra esta.
  await sb.from('oauth_states').delete().lt('created_at', new Date(Date.now() - 3600_000).toISOString());
  const { error } = await sb.from('oauth_states').insert({
    state,
    channel: CHANNEL,
    user_id: user.id,
    return_url: returnUrl,
    code_verifier: verifier
  });
  if (error) throw new HttpError(500, `Rode a migração do banco antes de conectar (${error.message}).`);

  const url = new URL(ML_AUTH);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', env('ML_CLIENT_ID'));
  url.searchParams.set('redirect_uri', env('ML_REDIRECT_URI'));
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', await pkceChallenge(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  return json(req, { ok: true, url: url.toString() });
}

async function callback(url: URL) {
  const sb = adminClient();
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  const fallback = safeReturnUrl(null);

  const { data: saved } = await sb.from('oauth_states').select('*').eq('state', state).maybeSingle();
  if (!saved) return backTo(fallback, false, 'Pedido de conexão expirado. Tente de novo.');
  await sb.from('oauth_states').delete().eq('state', state);
  const returnUrl = safeReturnUrl(saved.return_url);

  if (Date.now() - new Date(saved.created_at).getTime() > 15 * 60_000) {
    return backTo(returnUrl, false, 'Pedido de conexão expirado. Tente de novo.');
  }
  if (!code) {
    return backTo(returnUrl, false, url.searchParams.get('error_description') || 'Autorização negada no Mercado Livre.');
  }

  try {
    const token = await exchangeCode(code, saved.code_verifier);
    const row = await saveToken(token);
    let nickname = '';
    try {
      nickname = (await new MlClient(row).me()).nickname || '';
    } catch (_) { /* opcional */ }
    await sb.from('marketplaces').upsert({
      id: CHANNEL,
      api_connected: true,
      enabled: true,
      account: nickname || null,
      external_user_id: String(token.user_id),
      last_error: null
    }, { onConflict: 'id' });
    await log(CHANNEL, 'auth', `Conectado como ${nickname || token.user_id}`);
    return backTo(returnUrl, true);
  } catch (error) {
    await log(CHANNEL, 'auth', 'Falha na conexão', { error: String(error) });
    return backTo(returnUrl, false, error instanceof Error ? error.message : 'Falha na conexão');
  }
}

async function disconnect(req: Request) {
  await requireMember(req);
  const sb = adminClient();
  await sb.from('marketplace_tokens').delete().eq('channel', CHANNEL);
  await sb.from('marketplaces').update({ api_connected: false, enabled: false, last_error: null }).eq('id', CHANNEL);
  await log(CHANNEL, 'auth', 'Desconectado pelo usuário');
  return json(req, { ok: true });
}

Deno.serve(handle(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') return callback(url);
  const body = await req.json().catch(() => ({}));
  if (body.action === 'start') return start(req, body);
  if (body.action === 'disconnect') return disconnect(req);
  throw new HttpError(400, 'Ação inválida.');
}));
