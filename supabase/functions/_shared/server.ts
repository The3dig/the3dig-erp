// Utilidades comuns das Edge Functions do The3dig ERP.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export function env(name: string, required = true): string {
  const value = Deno.env.get(name) ?? '';
  if (required && !value) throw new HttpError(500, `Variável ${name} não configurada nas Edge Functions.`);
  return value;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let admin: SupabaseClient | null = null;

/** Cliente com service role: ignora RLS. Só existe no servidor. */
export function adminClient(): SupabaseClient {
  if (!admin) {
    admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return admin;
}

/** Origens que podem chamar as funções pelo navegador (APP_URL + localhost). */
function allowedOrigins(): string[] {
  const list = env('APP_URL', false)
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean)
    .map((u) => new URL(u).origin);
  return [...list, 'http://127.0.0.1:8765', 'http://localhost:8765'];
}

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allow = allowedOrigins().includes(origin) ? origin : allowedOrigins()[0] ?? '';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-cron-secret',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin'
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' }
  });
}

/** Garante que quem chamou é um usuário logado E liberado em public.erp_members. */
export async function requireMember(req: Request): Promise<{ id: string; email?: string }> {
  const auth = req.headers.get('authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Faça login no ERP.');
  const sb = adminClient();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Sessão expirada. Entre novamente no ERP.');
  const { data: member } = await sb.from('erp_members').select('user_id').eq('user_id', data.user.id).maybeSingle();
  if (!member) throw new HttpError(403, 'Usuário sem permissão no ERP.');
  return { id: data.user.id, email: data.user.email ?? undefined };
}

/** Chamadas agendadas (pg_cron) usam um segredo próprio no cabeçalho x-cron-secret. */
export function isCron(req: Request): boolean {
  const secret = env('CRON_SECRET', false);
  return Boolean(secret) && req.headers.get('x-cron-secret') === secret;
}

export async function log(channel: string, kind: string, message: string, detail?: unknown) {
  try {
    await adminClient().from('integration_log').insert({ channel, kind, message: message.slice(0, 500), detail: detail ?? null });
  } catch (_) {
    // log nunca derruba a função
  }
}

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
    try {
      return await fn(req);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof Error ? error.message : String(error);
      if (status >= 500) console.error(error);
      return json(req, { ok: false, error: message }, status);
    }
  };
}
