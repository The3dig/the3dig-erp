// ml-webhook — notificações do Mercado Livre (tópico orders_v2).
// O ML exige resposta 200 em ~500 ms: respondemos na hora e processamos em segundo plano.
// Segurança: o aviso não traz dados confiáveis; só usamos o ID do pedido e buscamos
// o pedido na API do ML com o nosso token (um aviso falso não cria venda).
import { adminClient, env, log } from '../_shared/server.ts';
import { loadToken, MlClient } from '../_shared/ml-api.ts';
import { applyOrder, loadOrderContext } from '../_shared/ml-orders.ts';
import { CHANNEL } from '../_shared/ml-mapping.js';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

async function processOrder(resource: string) {
  const match = resource.match(/\/orders\/(\d+)/);
  if (!match) return;
  try {
    const token = await loadToken();
    const ml = new MlClient(token);
    const order = await ml.order(match[1]);
    if (String(order.seller && order.seller.id) !== String(token.external_user_id)) return;
    const ctx = await loadOrderContext(token.connected_at);
    const out = await applyOrder(order, ctx);
    if (out.result !== 'unchanged' && out.result !== 'ignored') {
      await log(CHANNEL, 'webhook', `Pedido ${order.id}: ${out.result}`);
    }
  } catch (error) {
    await log(CHANNEL, 'webhook', `Falha ao processar ${resource}`, { error: String(error) });
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  const body = await req.json().catch(() => null);
  if (!body || typeof body.resource !== 'string') return new Response('ok');

  const appId = env('ML_CLIENT_ID', false);
  const fromOurApp = !body.application_id || !appId || String(body.application_id) === appId;
  if (fromOurApp && (body.topic === 'orders_v2' || body.topic === 'orders')) {
    const { data: token } = await adminClient()
      .from('marketplace_tokens')
      .select('external_user_id')
      .eq('channel', CHANNEL)
      .maybeSingle();
    if (token && String(body.user_id) === String(token.external_user_id)) {
      const task = processOrder(body.resource);
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(task);
      else await task;
    }
  }
  return new Response('ok');
});
