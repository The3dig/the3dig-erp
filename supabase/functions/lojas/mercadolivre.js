/* The3dig ERP — Mercado Livre, traduzido para o ERP. */
import { badKeys, byFives, cents, MINUTE, Recusa, revoked } from './base.js';

const API = 'https://api.mercadolibre.com';
const ID = 'mercadolivre';

// Situações do envio que, para quem vende, já saíram de casa.
const HANDED_OVER = new Set(['dropped_off', 'picked_up', 'in_hub', 'in_packing_list', 'authorized_by_carrier', 'waiting_for_last_mile_authorization']);

function refusal(reply) {
  const data = reply.data || {};
  const causes = (Array.isArray(data.cause) ? data.cause : []).map((cause) => cause && (cause.message || cause.code)).filter(Boolean);
  const reason = causes.join('; ') || data.message || data.error || `erro ${reply.status}`;
  return new Recusa(502, `Mercado Livre: ${reason}`);
}

/** Lê ou grava na loja. `soft`: informação que ajuda mas não pode travar a venda. */
async function call(shop, path, request, soft) {
  const reply = await shop.call(`${API}${path}`, request);
  if (reply.ok) return reply.data;
  if (soft) return null;
  throw refusal(reply);
}

async function askToken({ keys, http }, params) {
  const reply = await http(`${API}/oauth/token`, {
    method: 'POST', form: { client_id: keys.client_id, client_secret: keys.client_secret, ...params }
  });
  if (reply.ok) return reply.data;
  const reason = (reply.data || {}).error;
  if (reason === 'invalid_client') throw badKeys('Mercado Livre');
  // Só estas duas respostas querem dizer "autorize de novo". Qualquer outra passa sozinha.
  if (params.grant_type === 'refresh_token' && ['invalid_grant', 'unauthorized_client'].includes(reason)) throw revoked('Mercado Livre');
  throw refusal(reply);
}

/* --------------------------------- anúncios --------------------------------- */

function attribute(entity, id) {
  const found = (entity.attributes || []).find((item) => item && item.id === id);
  return found ? String(found.value_name || '').trim() : '';
}

export const skuOf = (entity) => attribute(entity, 'SELLER_SKU') || String(entity.seller_custom_field || '').trim();

/** Anúncio do Mercado Livre → uma linha, ou uma linha por variação. */
export function toListings(item) {
  const isFull = Boolean(item.shipping && item.shipping.logistic_type === 'fulfillment');
  const base = {
    item_id: item.id,
    status: item.status,
    permalink: item.permalink,
    thumbnail: item.secure_thumbnail || item.thumbnail,
    // No Full o estoque é contado pelo Mercado Livre; em revisão ele não aceita mudança.
    locked: isFull || ['under_review', 'inactive', 'closed'].includes(item.status),
    extra: { ...(isFull ? { full: true } : {}), ...(item.catalog_listing ? { catalogo: true } : {}), motivo: (item.sub_status || []).join(', ') || undefined }
  };
  if (!(item.variations || []).length) {
    return [{ ...base, title: item.title, sku: skuOf(item), price: item.price, stock: item.available_quantity }];
  }
  return item.variations.map((variation) => {
    const combo = (variation.attribute_combinations || []).map((part) => part.value_name).filter(Boolean).join(' / ');
    return {
      ...base,
      variation_id: variation.id,
      title: combo ? `${item.title} — ${combo}` : item.title,
      sku: skuOf(variation) || skuOf(item),
      price: variation.price == null ? item.price : variation.price,
      stock: variation.available_quantity
    };
  });
}

/** Data do jeito que a documentação do Mercado Livre pede. */
const stamp = (time) => new Date(time).toISOString().replace('Z', '-00:00');

const lacksSku = (item) => (item.variations || []).some((variation) => !skuOf(variation)) || (!(item.variations || []).length && !skuOf(item));

const readItem = (shop, id, soft) => call(shop, `/items/${id}?include_attributes=all`, undefined, soft);

/** Um anúncio que a loja não deixou ler agora volta como { id, unread }: os outros não esperam por ele. */
async function readItems(shop, ids) {
  const items = [];
  for (let i = 0; i < ids.length; i += 20) {
    const part = ids.slice(i, i + 20);
    const rows = await call(shop, `/items/bulk?ids=${part.join(',')}&include_attributes=all`, undefined, true);
    const found = new Map((Array.isArray(rows) ? rows : [])
      .filter((row) => row && (row.status_code || row.code) === 200 && row.body).map((row) => [row.body.id, row.body]));
    for (const id of part) {
      const item = found.get(id);
      // A leitura em grupo às vezes não traz o código do vendedor: confere sozinho antes de dizer que falta.
      items.push(item && !lacksSku(item) ? item : (await readItem(shop, id, true)) || item || { id, unread: true });
    }
  }
  return items;
}

async function itemIds(shop) {
  const ids = new Set();
  let scroll = '';
  for (let page = 0; page < 100; page += 1) {
    const query = new URLSearchParams({ search_type: 'scan', limit: '100', ...(scroll ? { scroll_id: scroll } : {}) });
    const data = await call(shop, `/users/${shop.account}/items/search?${query}`);
    (data.results || []).forEach((id) => ids.add(id));
    scroll = data.scroll_id || '';
    if (!scroll || !(data.results || []).length) break;
  }
  return [...ids];
}

/* ---------------------------------- pedidos --------------------------------- */

function stepOf(order, shipment) {
  const tags = order.tags || [];
  if (!shipment) return tags.includes('delivered') ? 'entregue' : 'novo';
  if (shipment.status === 'delivered') return 'entregue';
  if (['shipped', 'not_delivered'].includes(shipment.status)) return 'enviado';
  if (shipment.status === 'ready_to_ship') {
    if (HANDED_OVER.has(shipment.substatus)) return 'enviado';
    if (['printed', 'packed', 'ready_for_pickup'].includes(shipment.substatus)) return 'separado';
  }
  return 'novo';
}

/** Pedido do Mercado Livre → pedido do ERP. `together` = quantos pedidos vieram no mesmo carrinho. `freight` nulo = a loja não disse. */
export function toOrder(order, { shipment = null, freight = 0, shipBy = null, together = 1 } = {}) {
  const tags = order.tags || [];
  let status = 'waiting';
  if (order.status === 'cancelled' || order.status === 'invalid') status = 'cancelled';
  else if (['paid', 'partially_refunded'].includes(order.status) && !tags.includes('fraud_risk_detected')) status = 'paid';
  const step = stepOf(order, shipment);
  const items = (order.order_items || []).map((line, index) => {
    const item = line.item || {};
    return {
      sku: String(item.seller_sku || item.seller_custom_field || '').trim(),
      name: item.title,
      qty: Number(line.quantity) || 0,
      unit_price: cents(line.unit_price),
      // sale_fee é por unidade. O frete que o vendedor paga entra como taxa: sem ele o lucro sai maior do que é.
      // Sem saber o frete, a taxa vai vazia: o ERP usa a taxa cadastrada e acerta quando a loja responder.
      fees: freight === null ? null : cents(Number(line.sale_fee || 0) * (Number(line.quantity) || 0) + (index ? 0 : freight)),
      listing_id: [ID, item.id, item.variation_id].filter(Boolean).join(':')
    };
  });
  const logistic = shipment && ((shipment.logistic && shipment.logistic.type) || shipment.logistic_type);
  return {
    external_id: String(order.id),
    // A tela do Mercado Livre mostra o número do carrinho: venda digitada à mão pode estar com ele.
    // Cancelar um pedido de um carrinho com vários não cancela a venda inteira.
    aliases: order.pack_id && (together === 1 || status !== 'cancelled') ? [String(order.pack_id)] : [],
    status,
    at: order.date_created,
    paid_at: order.date_closed || order.date_created,
    fulfillment: step,
    ship_by: ['novo', 'separado'].includes(step) ? shipBy : null,
    tracking: (shipment && shipment.tracking_number) || null,
    customer_name: (order.buyer && order.buyer.nickname) || null,
    own_stock: logistic !== 'fulfillment',
    items
  };
}

async function withDetails(shop, order) {
  const id = order.shipping && order.shipping.id;
  const isLive = id && order.status !== 'cancelled';
  const [pack, shipment, costs, sla] = await Promise.all([
    order.pack_id ? call(shop, `/packs/${order.pack_id}`, undefined, true) : null,
    // No cancelado o envio também importa: se o pacote já saiu, a peça não está na prateleira.
    id ? call(shop, `/shipments/${id}`, { headers: { 'x-format-new': 'true' } }, true) : null,
    isLive ? call(shop, `/shipments/${id}/costs`, undefined, true) : null,
    isLive ? call(shop, `/shipments/${id}/sla`, undefined, true) : null
  ]);
  const together = Math.max(1, ((pack && pack.orders) || []).length);
  const senders = (costs && costs.senders) || [];
  const mine = senders.find((one) => String(one.user_id) === String(shop.account)) || senders[0];
  return toOrder(order, {
    shipment,
    together,
    freight: isLive && !costs ? null : Number((mine && mine.cost) || 0) / together, // carrinho: um frete só para vários pedidos
    shipBy: (sla && sla.expected_date) || null
  });
}

/* ------------------------------------ loja ------------------------------------ */

export const mercadolivre = {
  id: ID,
  name: 'Mercado Livre',
  keyNames: ['client_id', 'client_secret'],
  envKeys: { client_id: 'ML_CLIENT_ID', client_secret: 'ML_CLIENT_SECRET' },
  // Endereço de volta que já está cadastrado no aplicativo do Mercado Livre.
  legacyRedirect: { env: 'ML_REDIRECT_URI', path: 'ml-auth' },
  legacyNotice: 'ml-webhook',
  pollEvery: 3 * MINUTE,

  authorizeUrl({ keys, redirectUri, state, challenge }) {
    return `https://auth.mercadolivre.com.br/authorization?${new URLSearchParams({
      response_type: 'code', client_id: keys.client_id, redirect_uri: redirectUri, state,
      code_challenge: challenge, code_challenge_method: 'S256'
    })}`;
  },

  async exchange({ keys, query, redirectUri, verifier, http }) {
    const token = await askToken({ keys, http }, {
      grant_type: 'authorization_code', code: query.get('code'), redirect_uri: redirectUri, code_verifier: verifier
    });
    const me = await http(`${API}/users/me`, { headers: { Authorization: `Bearer ${token.access_token}` } });
    return { ...token, account: token.user_id, name: (me.data && me.data.nickname) || null, extra: {} };
  },

  async refresh({ keys, token, http }) {
    const fresh = await askToken({ keys, http }, { grant_type: 'refresh_token', refresh_token: token.refresh_token });
    return { ...fresh, account: fresh.user_id };
  },

  sign: ({ shop, url, request }) => [url, { ...request, headers: { ...request.headers, Authorization: `Bearer ${shop.token}` } }],

  listings: async (shop) => (await readItems(shop, await itemIds(shop))).filter((item) => item.status !== 'closed')
    .flatMap((item) => (item.unread ? [{ item_id: item.id, unread: true }] : toListings(item))),

  listing: async (shop, id) => toListings(await readItem(shop, id)),

  /** Pedidos que mudaram desde `since` (no máximo 500, os mais novos). */
  async orders(shop, since) {
    const found = [];
    for (let offset = 0; offset < 500; offset += 50) {
      const page = await call(shop, `/orders/search?${new URLSearchParams({
        seller: shop.account,
        'order.date_last_updated.from': stamp(since),
        sort: 'date_desc',
        limit: '50',
        offset: String(offset)
      })}`);
      found.push(...(page.results || []));
      if (!(page.results || []).length || offset + 50 >= Number((page.paging && page.paging.total) || 0)) break;
    }
    return byFives(found, (order) => withDetails(shop, order));
  },

  async order(shop, id) {
    let order = await call(shop, `/orders/${id}`, undefined, true);
    if (!order) { // pode ser o número do carrinho
      const pack = await call(shop, `/packs/${id}`);
      order = await call(shop, `/orders/${pack.orders[0].id}`);
    }
    if (String(order.seller && order.seller.id) !== String(shop.account)) return null; // aviso de outra conta
    return withDetails(shop, order);
  },

  /** O aviso de envio traz o número da entrega, não o do pedido. */
  async orderOfShipment(shop, id) {
    const items = await call(shop, `/shipments/${id}/items`);
    return items && items[0] && items[0].order_id;
  },

  async setStock(shop, rows) {
    const [{ item_id: id }] = rows;
    let json = { available_quantity: rows[0].wanted };
    if (rows[0].variation_id) {
      // O Mercado Livre apaga a variação que não for citada: manda todas, mudando só as nossas.
      const wanted = new Map(rows.map((row) => [String(row.variation_id), row.wanted]));
      const item = await call(shop, `/items/${id}?attributes=id,variations`);
      json = {
        variations: (item.variations || []).map((variation) => ({
          id: variation.id,
          available_quantity: wanted.has(String(variation.id)) ? wanted.get(String(variation.id)) : variation.available_quantity
        }))
      };
    }
    await call(shop, `/items/${id}`, { method: 'PUT', json });
  },

  async setPrice(shop, changes) {
    const [{ item_id: id }] = changes;
    let json = { price: changes[0].to };
    if (changes[0].variation_id) {
      const wanted = new Map(changes.map((change) => [String(change.variation_id), change.to]));
      const item = await call(shop, `/items/${id}?attributes=id,price,variations`);
      json = { variations: (item.variations || []).map((variation) => ({ id: variation.id, price: wanted.get(String(variation.id)) || variation.price })) };
    }
    await call(shop, `/items/${id}`, { method: 'PUT', json });
  },

  /** O aviso não vem assinado. Só serve para dizer "olhe isto"; o resto é lido na API com o nosso acesso. */
  async notice({ raw, keys }) {
    let body;
    try { body = JSON.parse(raw); } catch (_) { return null; }
    const [, kind, id] = /^\/(order|item|shipment)s\/([A-Z0-9]+)$/.exec(String(body.resource || '')) || [];
    if (!id || String(body.application_id) !== String((await keys()).client_id)) return null;
    return { account: String(body.user_id), [kind]: id };
  }
};
