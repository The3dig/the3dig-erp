// Regras puras do Mercado Livre ⇄ ERP (sem rede). Testadas em tests/ml-mapping.test.mjs.
// JavaScript puro para rodar igual no Deno (Edge Functions) e no Node (testes).

export const CHANNEL = 'mercadolivre';
export const CHANNEL_NAME = 'Mercado Livre';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (sku) => String(sku || '').trim().toUpperCase();

function attr(list, id) {
  const found = (Array.isArray(list) ? list : []).find((a) => a && a.id === id);
  return found ? String(found.value_name || found.value_id || '').trim() : '';
}

/** SKU de um anúncio ou variação: SELLER_SKU (atributo) > seller_custom_field. */
export function extractSku(entity) {
  if (!entity) return '';
  return attr(entity.attributes, 'SELLER_SKU') || String(entity.seller_custom_field || '').trim();
}

export function isFulfillment(item) {
  return Boolean(item && item.shipping && item.shipping.logistic_type === 'fulfillment');
}

/** Um anúncio vira 1 linha (sem variações) ou 1 linha por variação. */
export function listingRowsFromItem(item) {
  if (!item || !item.id) return [];
  const base = {
    channel: CHANNEL,
    item_id: item.id,
    title: String(item.title || '').slice(0, 200),
    status: item.status || null,
    permalink: item.permalink || null,
    thumbnail: item.thumbnail || null
  };
  const variations = Array.isArray(item.variations) ? item.variations : [];
  if (!variations.length) {
    return [{
      ...base,
      id: `${CHANNEL}:${item.id}`,
      variation_id: null,
      sku: extractSku(item) || null,
      price: item.price == null ? null : round2(item.price),
      stock: item.available_quantity == null ? null : Number(item.available_quantity)
    }];
  }
  return variations.map((v) => {
    const combo = (v.attribute_combinations || []).map((a) => a.value_name).filter(Boolean).join(' / ');
    return {
      ...base,
      id: `${CHANNEL}:${item.id}:${v.id}`,
      variation_id: String(v.id),
      title: combo ? `${base.title} — ${combo}`.slice(0, 200) : base.title,
      sku: extractSku(v) || extractSku(item) || null,
      price: v.price == null ? (item.price == null ? null : round2(item.price)) : round2(v.price),
      stock: v.available_quantity == null ? null : Number(v.available_quantity)
    };
  });
}

export function productCost(product) {
  return round2(Number(product.cost || 0) + Number(product.extra_cost || 0));
}

/**
 * Converte um pedido do ML numa venda do ERP.
 * @param order pedido (GET /orders/{id})
 * @param productsBySku Map SKU (maiúsculo) → linha de public.products
 * @param skuByListing Map "itemId" ou "itemId:variationId" → SKU (de marketplace_listings)
 */
export function saleFromOrder(order, productsBySku, skuByListing) {
  const items = [];
  const unknown = [];
  (order.order_items || []).forEach((oi) => {
    const it = oi.item || {};
    const qty = Math.max(0, Math.floor(Number(oi.quantity) || 0));
    if (!qty) return;
    const variationKey = it.variation_id ? `${it.id}:${it.variation_id}` : null;
    const sku = String(
      it.seller_sku ||
      it.seller_custom_field ||
      (variationKey && skuByListing.get(variationKey)) ||
      skuByListing.get(String(it.id)) ||
      ''
    ).trim();
    const product = sku ? productsBySku.get(norm(sku)) : null;
    if (!product) unknown.push(sku || it.id);
    const unitPrice = round2(oi.unit_price);
    const cost = product ? round2(productCost(product) * qty) : 0;
    const fees = round2(Number(oi.sale_fee || 0) * qty);
    items.push({
      productId: product ? product.id : null,
      sku: product ? product.sku : sku,
      name: String((product && product.name) || it.title || sku || 'Item Mercado Livre').slice(0, 90),
      qty,
      unitPrice,
      cost,
      fees,
      // Sem custo cadastrado o lucro fica em branco (não inventa margem).
      profit: product ? round2(unitPrice * qty - cost - fees) : null
    });
  });

  const total = round2(items.reduce((sum, i) => sum + i.unitPrice * i.qty, 0));
  const profit = items.every((i) => i.profit != null) ? round2(items.reduce((s, i) => s + i.profit, 0)) : null;
  return {
    sale: {
      id: `ml_${order.id}`,
      sale_at: order.date_closed || order.date_created,
      channel: CHANNEL_NAME,
      channel_id: CHANNEL,
      items,
      total,
      profit,
      margin_pct: profit != null && total > 0 ? round2((profit / total) * 100) : null,
      status: order.status === 'cancelled' ? 'cancelled' : 'paid',
      external_id: String(order.id),
      customer_name: order.buyer && order.buyer.nickname ? String(order.buyer.nickname).slice(0, 90) : null,
      demo: false
    },
    unknown
  };
}

/** Pedido que deve virar venda (pago). Cancelados só estornam vendas já existentes. */
export function isCountableOrder(order) {
  return Boolean(order) && (order.status === 'paid' || order.status === 'confirmed');
}

/**
 * Diferenças ERP → ML para envio.
 * @returns [{ listingId, itemId, variationId, sku, stock?: {from,to}, price?: {from,to} }]
 */
export function diffForPush(listings, products, options) {
  const includePrices = Boolean(options && options.includePrices);
  const bySku = new Map(products.map((p) => [norm(p.sku), p]));
  const out = [];
  listings.forEach((l) => {
    if (l.channel !== CHANNEL || !l.sku) return;
    if (l.status && !['active', 'paused'].includes(l.status)) return;
    if (l.fulfillment) return;
    const p = bySku.get(norm(l.sku));
    if (!p) return;
    const change = { listingId: l.id, itemId: l.item_id, variationId: l.variation_id || null, sku: p.sku };
    const to = Math.max(0, Math.floor(Number(p.stock) || 0));
    if (l.stock == null || Number(l.stock) !== to) change.stock = { from: l.stock == null ? null : Number(l.stock), to };
    if (includePrices) {
      const prices = p.channel_prices && p.channel_prices[CHANNEL];
      const wanted = prices && Number(prices.price) > 0 ? round2(prices.price) : null;
      if (wanted && round2(l.price) !== wanted) change.price = { from: l.price == null ? null : round2(l.price), to: wanted };
    }
    if (change.stock || change.price) out.push(change);
  });
  return out;
}

/** Corpo do PUT /items/{id}. Com variações o ML exige mandar TODAS (as ausentes seriam apagadas). */
export function buildItemUpdate(item, changes) {
  const variations = Array.isArray(item.variations) ? item.variations : [];
  if (!variations.length) {
    const c = changes[0];
    const body = {};
    if (c.stock) body.available_quantity = c.stock.to;
    if (c.price) body.price = c.price.to;
    return body;
  }
  const byVar = new Map(changes.map((c) => [String(c.variationId), c]));
  return {
    variations: variations.map((v) => {
      const c = byVar.get(String(v.id));
      const entry = { id: v.id };
      entry.available_quantity = c && c.stock ? c.stock.to : v.available_quantity;
      if (c && c.price) entry.price = c.price.to;
      return entry;
    })
  };
}
