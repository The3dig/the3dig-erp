// Aplica pedidos do Mercado Livre no ERP: cria a venda e baixa o estoque (uma única vez).
import { adminClient, log } from './server.ts';
import { CHANNEL, isCountableOrder, saleFromOrder } from './ml-mapping.js';

export type OrderContext = {
  productsBySku: Map<string, any>;
  skuByListing: Map<string, string>;
  connectedAt: number;
  enabled: boolean;
};

export async function loadOrderContext(connectedAtIso: string): Promise<OrderContext> {
  const sb = adminClient();
  const [{ data: products }, { data: listings }, { data: market }] = await Promise.all([
    sb.from('products').select('id, sku, name, cost, extra_cost'),
    sb.from('marketplace_listings').select('item_id, variation_id, sku').eq('channel', CHANNEL),
    sb.from('marketplaces').select('enabled').eq('id', CHANNEL).maybeSingle()
  ]);
  const productsBySku = new Map((products || []).map((p: any) => [String(p.sku).toUpperCase(), p]));
  const skuByListing = new Map<string, string>();
  (listings || []).forEach((l: any) => {
    if (!l.sku) return;
    skuByListing.set(l.variation_id ? `${l.item_id}:${l.variation_id}` : String(l.item_id), l.sku);
    if (!skuByListing.has(String(l.item_id))) skuByListing.set(String(l.item_id), l.sku);
  });
  return {
    productsBySku,
    skuByListing,
    connectedAt: new Date(connectedAtIso).getTime(),
    enabled: market ? market.enabled === true : false
  };
}

export type ApplyResult = 'created' | 'cancelled' | 'unchanged' | 'ignored';

async function adjustItems(items: any[], sign: 1 | -1, ref: string) {
  const sb = adminClient();
  for (const item of items) {
    if (!item.productId || !item.sku) continue;
    const { error } = await sb.rpc('adjust_stock', {
      p_sku: item.sku,
      p_delta: sign * item.qty,
      p_reason: sign < 0 ? 'mercadolivre' : 'cancelamento',
      p_ref: ref
    });
    if (error) await log(CHANNEL, 'stock', `Falha ao ajustar estoque de ${item.sku}`, { error: error.message });
  }
}

export async function applyOrder(order: any, ctx: OrderContext): Promise<{ result: ApplyResult; unknown: string[] }> {
  const sb = adminClient();
  const saleId = `ml_${order.id}`;

  if (order.status === 'cancelled') {
    // Só estorna o que já tinha baixado; condição no UPDATE evita estorno duplo.
    const { data } = await sb
      .from('sales')
      .update({ status: 'cancelled' })
      .eq('id', saleId)
      .eq('status', 'paid')
      .select('items, stock_applied');
    const row = data && data[0];
    if (!row) return { result: 'unchanged', unknown: [] };
    if (row.stock_applied) await adjustItems(row.items || [], 1, saleId);
    return { result: 'cancelled', unknown: [] };
  }

  if (!isCountableOrder(order)) return { result: 'ignored', unknown: [] };

  const { sale, unknown } = saleFromOrder(order, ctx.productsBySku, ctx.skuByListing);
  if (!sale.items.length) return { result: 'ignored', unknown };

  // Pedidos anteriores à conexão (histórico) entram como venda, mas não mexem no estoque:
  // o estoque do ERP já refletia essas vendas.
  const createdAt = new Date(order.date_created).getTime();
  const applyStock = ctx.enabled && createdAt >= ctx.connectedAt;

  const { data, error } = await sb
    .from('sales')
    .upsert({ ...sale, stock_applied: applyStock }, { onConflict: 'id', ignoreDuplicates: true })
    .select('id');
  if (error) throw new Error(`Falha ao gravar venda ${saleId}: ${error.message}`);
  if (!data || !data.length) return { result: 'unchanged', unknown };

  if (applyStock) await adjustItems(sale.items, -1, saleId);
  if (unknown.length) {
    await log(CHANNEL, 'order', `Pedido ${order.id} com item sem SKU no ERP`, { unknown });
  }
  return { result: 'created', unknown };
}
