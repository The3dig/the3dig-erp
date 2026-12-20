// ml-sync — sincronização Mercado Livre ⇄ ERP.
//  POST {action:'pull'}                         → anúncios + pedidos novos (baixa estoque)
//  POST {action:'push', dryRun, includePrices}  → envia estoque (e preço) do ERP para os anúncios
//  POST {action:'cron'} + header x-cron-secret  → igual ao pull, para o agendamento (pg_cron)
import { adminClient, handle, HttpError, isCron, json, log, requireMember } from '../_shared/server.ts';
import { markError, mlClient, type MlClient } from '../_shared/ml-api.ts';
import { applyOrder, loadOrderContext } from '../_shared/ml-orders.ts';
import { buildItemUpdate, CHANNEL, diffForPush, isFulfillment, listingRowsFromItem } from '../_shared/ml-mapping.js';

async function syncListings(ml: MlClient) {
  const sb = adminClient();
  const ids = await ml.allItemIds();
  const items = await ml.items(ids);
  const fulfillment = new Set<string>();
  const rows = items
    .filter((item) => item.status !== 'closed')
    .flatMap((item) => {
      if (isFulfillment(item)) fulfillment.add(item.id);
      return listingRowsFromItem(item).map((r: any) => ({ ...r, updated_at: new Date().toISOString() }));
    });

  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('marketplace_listings').upsert(rows.slice(i, i + 500), { onConflict: 'id' });
    if (error) throw new HttpError(500, `Falha ao gravar anúncios: ${error.message}`);
  }
  // Remove anúncios que não existem mais (encerrados/apagados no ML).
  const keep = new Set(rows.map((r) => r.id));
  const { data: existing } = await sb.from('marketplace_listings').select('id').eq('channel', CHANNEL);
  const stale = (existing || []).map((r: any) => r.id).filter((id: string) => !keep.has(id));
  for (let i = 0; i < stale.length; i += 200) {
    await sb.from('marketplace_listings').delete().in('id', stale.slice(i, i + 200));
  }
  return { rows, items, fulfillment };
}

async function syncOrders(ml: MlClient, connectedAt: string, lastSync: string | null) {
  // Janela: desde a última sync (com 2 dias de folga) ou os últimos 30 dias na primeira vez.
  const from = lastSync
    ? new Date(new Date(lastSync).getTime() - 2 * 86400_000)
    : new Date(Date.now() - 30 * 86400_000);
  const orders = await ml.ordersSince(from.toISOString());
  const ctx = await loadOrderContext(connectedAt);
  let created = 0;
  let cancelled = 0;
  const unknown = new Set<string>();
  for (const order of orders) {
    const out = await applyOrder(order, ctx);
    if (out.result === 'created') created += 1;
    if (out.result === 'cancelled') cancelled += 1;
    out.unknown.forEach((u) => unknown.add(String(u)));
  }
  return { orders: orders.length, created, cancelled, unknown: [...unknown] };
}

async function pull() {
  const sb = adminClient();
  const ml = await mlClient();
  const [{ data: market }, { data: token }] = await Promise.all([
    sb.from('marketplaces').select('last_sync').eq('id', CHANNEL).maybeSingle(),
    sb.from('marketplace_tokens').select('connected_at').eq('channel', CHANNEL).maybeSingle()
  ]);
  try {
    const listings = await syncListings(ml);
    const orders = await syncOrders(ml, token?.connected_at ?? new Date().toISOString(), market?.last_sync ?? null);
    const { data: products } = await sb.from('products').select('sku');
    const known = new Set((products || []).map((p: any) => String(p.sku).toUpperCase()));
    const unlinked = listings.rows.filter((r) => !r.sku || !known.has(String(r.sku).toUpperCase())).length;
    await sb.from('marketplaces').update({ last_sync: new Date().toISOString(), last_error: null }).eq('id', CHANNEL);
    await log(CHANNEL, 'sync', `Sync: ${listings.rows.length} anúncios, ${orders.created} pedidos novos`, {
      cancelled: orders.cancelled,
      unknown: orders.unknown
    });
    return {
      ok: true,
      listings: listings.rows.length,
      unlinked,
      orders: orders.orders,
      newOrders: orders.created,
      cancelled: orders.cancelled,
      unknownSkus: orders.unknown
    };
  } catch (error) {
    await markError(error instanceof Error ? error.message : String(error));
    throw error;
  }
}

async function push(body: any) {
  const sb = adminClient();
  const ml = await mlClient();
  // Lê o estado atual direto do ML para não enviar com base em dados velhos.
  const { rows, fulfillment } = await syncListings(ml);
  const { data: products, error } = await sb.from('products').select('sku, stock, channel_prices');
  if (error) throw new HttpError(500, error.message);
  const listings = rows.map((r) => ({ ...r, fulfillment: fulfillment.has(r.item_id) }));
  const changes = diffForPush(listings, products || [], { includePrices: body.includePrices === true });

  if (body.dryRun !== false) {
    return { ok: true, dryRun: true, changes, skippedFulfillment: fulfillment.size };
  }

  const byItem = new Map<string, typeof changes>();
  changes.forEach((c) => byItem.set(c.itemId, [...(byItem.get(c.itemId) || []), c]));
  let updated = 0;
  const failed: { sku: string; error: string }[] = [];
  for (const [itemId, itemChanges] of byItem) {
    try {
      const item = itemChanges.some((c) => c.variationId) ? await ml.item(itemId) : { variations: [] };
      await ml.updateItem(itemId, buildItemUpdate(item, itemChanges));
      updated += itemChanges.length;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      itemChanges.forEach((c) => failed.push({ sku: c.sku, error: message }));
    }
  }
  await log(CHANNEL, 'push', `Envio: ${updated} atualizados, ${failed.length} falhas`, { failed });
  // Atualiza o espelho local dos anúncios.
  await syncListings(ml).catch(() => {});
  return { ok: true, dryRun: false, updated, failed };
}

Deno.serve(handle(async (req) => {
  const body = await req.json().catch(() => ({}));
  if (body.action === 'cron') {
    if (!isCron(req)) throw new HttpError(401, 'Segredo do agendamento inválido.');
    const { data: token } = await adminClient().from('marketplace_tokens').select('channel').eq('channel', CHANNEL).maybeSingle();
    if (!token) return json(req, { ok: true, skipped: 'not-connected' });
    return json(req, await pull());
  }
  await requireMember(req);
  if (body.action === 'pull') return json(req, await pull());
  if (body.action === 'push') return json(req, await push(body));
  throw new HttpError(400, 'Ação inválida.');
}));
