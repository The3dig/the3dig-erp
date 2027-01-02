/* The3dig ERP — Shopee, traduzida para o ERP. Documentação: open.shopee.com/developer-guide */
import { badKeys, byFives, cents, chunk, DAY, feesFrom, hmac, MINUTE, Recusa, revoked } from './base.js';

const API = 'https://openplatform.shopee.com.br';
const ID = 'shopee';
const NAME = 'Shopee';
const SECOND = 1000;

const ITEM_STATUS = { NORMAL: 'active', UNLIST: 'paused', BANNED: 'under_review', REVIEWING: 'under_review' };
const ORDER_FIELDS = 'buyer_username,item_list,pay_time,fulfillment_flag,pickup_done_time,package_list';

// PENDING: pago, mas a Shopee ainda confere e pede para não enviar.
const WAITING = new Set(['UNPAID', 'PENDING']);
// Situações do pacote que, para quem vende, já saíram de casa.
const HANDED_OVER = new Set(['LOGISTICS_PICKUP_DONE', 'LOGISTICS_DELIVERY_FAILED', 'LOGISTICS_LOST']);

/* --------------------------------- conversa --------------------------------- */

/** Toda chamada vai assinada com a chave do aplicativo; as da loja levam também o acesso e o número dela. */
async function signed({ keys, now }, url, token, shopId) {
  const target = new URL(url);
  const timestamp = Math.floor(now() / SECOND);
  const mine = token ? { access_token: token, shop_id: shopId } : {};
  const sign = await hmac(keys.partner_key, [keys.partner_id, target.pathname, timestamp, ...Object.values(mine)].join(''));
  Object.entries({ partner_id: keys.partner_id, timestamp, ...mine, sign }).forEach(([name, value]) => target.searchParams.set(name, String(value)));
  return target.href;
}

/** A Shopee responde 200 mesmo quando recusa: o que vale é o campo `error`. */
const isRefused = (reply) => !reply.ok || !reply.data || Boolean(reply.data.error);
const saidBy = (reply) => { const { error = '', message = '' } = reply.data || {}; return `${error} ${message}`; };

function refusal(reply) {
  const { error, message } = reply.data || {};
  if (/error_sign|partner_id/i.test(error || '')) return badKeys(NAME);
  return new Recusa(502, `${NAME}: ${message || error || `erro ${reply.status}`}`);
}

/** Lê ou grava na loja. `soft`: informação que ajuda mas não pode travar a venda. */
async function call(shop, path, request, soft) {
  const reply = await shop.call(`${API}${path}`, request);
  if (!isRefused(reply)) return reply.data.response || reply.data;
  if (soft) return null;
  throw refusal(reply);
}

async function askToken({ keys, http, now }, path, body) {
  const reply = await http(await signed({ keys, now }, `${API}${path}`), { method: 'POST', json: { ...body, partner_id: Number(keys.partner_id) } });
  if (!isRefused(reply)) return { ...reply.data, expires_in: reply.data.expire_in, account: body.shop_id };
  // Só estas respostas querem dizer "autorize de novo". Qualquer outra passa sozinha.
  if (body.refresh_token && /refresh_token|access_expired|no_linked/i.test(saidBy(reply))) throw revoked(NAME);
  throw refusal(reply);
}

/* --------------------------------- anúncios --------------------------------- */

/** Anúncio da Shopee → uma linha, ou uma linha por variação (`models` = resposta de get_model_list). */
export function toListings(item, models, shopId) {
  const isFull = item.is_fulfillment_by_shopee === true;
  const row = (entity, more) => {
    const price = (entity.price_info || [])[0] || {};
    const { seller_stock: places = [], summary_info: summary = {} } = entity.stock_info_v2 || {};
    const local = (places.find((one) => one.location_id) || {}).location_id;
    return {
      item_id: item.item_id,
      status: ITEM_STATUS[item.item_status] || 'closed',
      permalink: `https://shopee.com.br/product/${shopId}/${item.item_id}`,
      thumbnail: ((item.image || {}).image_url_list || [])[0],
      // Estoque guardado pela Shopee é contado por ela; em análise ou banido ela não aceita mudança.
      locked: isFull || !['NORMAL', 'UNLIST'].includes(item.item_status),
      price: price.current_price,
      stock: places.length ? places.reduce((sum, one) => sum + Number(one.stock || 0), 0) : Number(summary.total_available_stock || 0),
      extra: {
        ...(isFull ? { full: true } : {}),
        ...(local ? { local } : {}), // loja com depósito cadastrado: a quantidade volta para ele
        ...(price.original_price > price.current_price ? { preco_cheio: price.original_price } : {}) // em promoção
      },
      ...more
    };
  };
  if (!item.has_model) return [row(item, { title: item.item_name, sku: String(item.item_sku || '').trim() })];
  const tiers = (models && models.tier_variation) || [];
  return ((models && models.model) || []).map((model) => {
    const combo = model.model_name || (model.tier_index || [])
      .map((option, level) => ((((tiers[level] || {}).option_list || [])[option]) || {}).option).filter(Boolean).join(' / ');
    return row(model, {
      variation_id: model.model_id,
      title: combo ? `${item.item_name} — ${combo}` : item.item_name,
      sku: String(model.model_sku || item.item_sku || '').trim()
    });
  });
}

const readBase = (shop, ids, soft) => call(shop, `/api/v2/product/get_item_base_info?${new URLSearchParams({ item_id_list: ids.join(',') })}`, undefined, soft);

const rowsOf = async (shop, item) => toListings(item,
  item.has_model ? await call(shop, `/api/v2/product/get_model_list?item_id=${item.item_id}`) : null, shop.account);

async function itemIds(shop) {
  const ids = new Set();
  const states = Object.keys(ITEM_STATUS).map((status) => `&item_status=${status}`).join('');
  for (let offset = 0, page = 0; page < 100; page += 1) {
    const data = await call(shop, `/api/v2/product/get_item_list?offset=${offset}&page_size=100${states}`);
    (data.item || []).forEach((item) => ids.add(String(item.item_id)));
    if (!data.has_next_page) break;
    offset = data.next_offset;
  }
  return [...ids];
}

/** A Shopee aceita a mudança e conta no fim o que não conseguiu. */
function checkEach(data) {
  const [first] = data.failure_list || [];
  if (first) throw new Recusa(502, `${NAME}: ${first.failed_reason || 'não aceitou a mudança'}`);
}

/* ---------------------------------- pedidos --------------------------------- */

const date = (seconds) => (seconds ? new Date(seconds * SECOND).toISOString() : null);

function stepOf(order) {
  const packages = (order.package_list || []).map((one) => one.logistics_status);
  if (['TO_CONFIRM_RECEIVE', 'COMPLETED', 'TO_RETURN'].includes(order.order_status)) return 'entregue';
  if (packages.length && packages.every((status) => status === 'LOGISTICS_DELIVERY_DONE')) return 'entregue';
  // No cancelado isto também importa: se o pacote já saiu, a peça não está na prateleira.
  if (order.order_status === 'SHIPPED' || order.pickup_done_time > 0 || packages.some((status) => HANDED_OVER.has(status))) return 'enviado';
  return ['PROCESSED', 'RETRY_SHIP'].includes(order.order_status) ? 'separado' : 'novo';
}

/** Pedido da Shopee → pedido do ERP. `income` = a conta do repasse (get_escrow_detail). */
export function toOrder(order, { income = null, tracking = null } = {}) {
  const told = ((income && income.items) || []).slice();
  const isSame = (line) => (one) => String(one.item_id) === String(line.item_id) && Number(one.model_id || 0) === Number(line.model_id || 0);
  const lines = (order.item_list || []).map((line) => {
    const qty = Number(line.model_quantity_purchased) || 0;
    const at = told.findIndex(isSame(line));
    const paid = at < 0 ? null : told.splice(at, 1)[0];
    // O desconto que a Shopee banca ela repassa: para a loja, o produto saiu por este valor.
    const value = paid
      ? Number(paid.discounted_price || 0) + Number(paid.shopee_discount || 0)
      : Number(line.model_discounted_price || line.model_original_price || 0) * qty;
    return { line, qty, isTold: Boolean(paid), price: cents(qty ? value / qty : 0) };
  });
  // O repasse já vem sem comissão, taxa e frete. Só serve se cobre o pedido inteiro.
  const net = Number((income && income.escrow_amount) || 0);
  const fees = net > 0 && lines.every((one) => one.isTold) ? feesFrom(net, lines.map((one) => one.price * one.qty)) : [];
  const step = stepOf(order);
  let status = 'paid';
  if (order.order_status === 'CANCELLED') status = 'cancelled';
  else if (WAITING.has(order.order_status)) status = 'waiting';
  return {
    external_id: String(order.order_sn),
    aliases: [],
    status,
    at: date(order.create_time),
    paid_at: date(order.pay_time || order.create_time),
    fulfillment: step,
    ship_by: ['novo', 'separado'].includes(step) ? date(order.ship_by_date) : null,
    tracking,
    customer_name: order.buyer_username || null,
    own_stock: order.fulfillment_flag !== 'fulfilled_by_shopee',
    items: lines.map(({ line, qty, price }, index) => ({
      sku: String(line.model_sku || line.item_sku || '').trim(),
      name: line.model_name ? `${line.item_name} — ${line.model_name}` : line.item_name,
      qty,
      unit_price: price,
      fees: fees.length ? fees[index] : null,
      listing_id: [ID, line.item_id, line.model_id].filter(Boolean).join(':')
    }))
  };
}

async function withDetails(shop, order) {
  const number = encodeURIComponent(order.order_sn);
  const isPaid = order.order_status !== 'CANCELLED' && !WAITING.has(order.order_status);
  const [money, parcel] = await Promise.all([
    isPaid ? call(shop, `/api/v2/payment/get_escrow_detail?order_sn=${number}`, undefined, true) : null,
    ['PROCESSED', 'RETRY_SHIP', 'SHIPPED'].includes(order.order_status) ? call(shop, `/api/v2/logistics/get_tracking_number?order_sn=${number}`, undefined, true) : null
  ]);
  return toOrder(order, { income: (money && money.order_income) || null, tracking: (parcel && parcel.tracking_number) || null });
}

async function readOrders(shop, numbers) {
  const out = [];
  for (const part of chunk(numbers, 50)) {
    const data = await call(shop, `/api/v2/order/get_order_detail?${new URLSearchParams({ order_sn_list: part.join(','), response_optional_fields: ORDER_FIELDS })}`);
    out.push(...await byFives(data.order_list || [], (order) => withDetails(shop, order)));
  }
  return out;
}

/* ------------------------------------ loja ------------------------------------ */

export const shopee = {
  id: ID,
  name: NAME,
  keyNames: ['partner_id', 'partner_key'],
  pollEvery: 3 * MINUTE,

  // Onde a pessoa resolve, no site da loja. A página do pedido pede um número que a API não dá: abre a lista.
  pages: {
    listing: (id) => `https://seller.shopee.com.br/portal/product/${id}`,
    order: () => 'https://seller.shopee.com.br/portal/sale/order?type=toship'
  },

  authorizeUrl: ({ keys, redirectUri, state }) => `https://open.shopee.com.br/auth?${new URLSearchParams({
    partner_id: keys.partner_id, auth_type: 'seller', redirect_uri: redirectUri, response_type: 'code', state
  })}`,

  async exchange({ keys, query, http, now }) {
    const shopId = query.get('shop_id');
    if (!shopId) throw new Recusa(400, 'Shopee: entre com o login da loja, e não com a conta principal (a que junta várias lojas).');
    const token = await askToken({ keys, http, now }, '/api/v2/auth/token/get', { code: query.get('code'), shop_id: Number(shopId) });
    const reply = await http(await signed({ keys, now }, `${API}/api/v2/shop/get_shop_info`, token.access_token, shopId));
    const info = isRefused(reply) ? {} : reply.data;
    return { ...token, name: info.shop_name || null, extra: { until: date(info.expire_time) } };
  },

  refresh: ({ keys, token, http, now }) => askToken({ keys, http, now }, '/api/v2/auth/access_token/get',
    { refresh_token: token.refresh_token, shop_id: Number(token.external_user_id) }),

  /** A autorização da Shopee acaba em até um ano: a tela mostra o dia. */
  expires: (token) => (token.extra || {}).until || null,

  sign: async ({ shop, url, request }) => [await signed(shop, url, shop.token, shop.account), request],

  // "invalid_acceess_token" é assim mesmo, com a letra a mais.
  isExpired: (reply) => isRefused(reply) && /acc+e+ss?[ _]?token/i.test(saidBy(reply)),

  async listings(shop) {
    const out = [];
    for (const part of chunk(await itemIds(shop), 50)) {
      const data = await readBase(shop, part, true);
      const found = new Map(((data && data.item_list) || []).map((item) => [String(item.item_id), item]));
      const rows = await byFives(part, async (id) => {
        const unread = [{ item_id: id, unread: true }];
        return found.has(id) ? rowsOf(shop, found.get(id)).catch(() => unread) : unread;
      });
      out.push(...rows.flat());
    }
    return out;
  },

  async listing(shop, id) {
    const [item] = (await readBase(shop, [id])).item_list || [];
    if (!item) throw new Recusa(404, `${NAME}: o anúncio ${id} não existe mais.`);
    return rowsOf(shop, item);
  },

  /** Pedidos que mudaram desde `since`. A Shopee só deixa olhar 15 dias por vez. */
  async orders(shop, since) {
    const numbers = new Set();
    for (let from = since; from < shop.now(); from += 14 * DAY) {
      const until = Math.min(shop.now(), from + 14 * DAY);
      for (let cursor = '', page = 0; page < 50; page += 1) {
        const data = await call(shop, `/api/v2/order/get_order_list?${new URLSearchParams({
          time_range_field: 'update_time', time_from: String(Math.floor(from / SECOND)), time_to: String(Math.floor(until / SECOND)), page_size: '100', cursor
        })}`);
        (data.order_list || []).forEach((order) => numbers.add(order.order_sn));
        cursor = data.next_cursor || '';
        if (!data.more || !cursor) break;
      }
    }
    return readOrders(shop, [...numbers]);
  },

  order: async (shop, id) => (await readOrders(shop, [id]))[0] || null,

  async setStock(shop, rows) {
    checkEach(await call(shop, '/api/v2/product/update_stock', {
      method: 'POST',
      json: {
        item_id: Number(rows[0].item_id),
        stock_list: rows.map((row) => {
          const { local } = row.extra || {};
          return { model_id: Number(row.variation_id || 0), seller_stock: [{ ...(local ? { location_id: local } : {}), stock: row.wanted }] };
        })
      }
    }));
  },

  async setPrice(shop, changes) {
    const wanted = new Map(changes.map((change) => [String(change.variation_id || ''), change.to]));
    const current = await shopee.listing(shop, changes[0].item_id);
    if (current.some((row) => wanted.has(String(row.variation_id || '')) && row.extra.preco_cheio)) {
      throw new Recusa(409, `${NAME}: o anúncio está em promoção. Tire da promoção para mudar o preço.`);
    }
    checkEach(await call(shop, '/api/v2/product/update_price', {
      method: 'POST',
      json: {
        item_id: Number(changes[0].item_id),
        price_list: changes.map((change) => ({ model_id: Number(change.variation_id || 0), original_price: change.to }))
      }
    }));
  },

  /** O aviso vem assinado com o nosso endereço e a chave do aplicativo. */
  async notice({ raw, request, noticeUrl, keys }) {
    let body;
    try { body = JSON.parse(raw); } catch (_) { return null; }
    const number = ((body && body.data) || {}).ordersn;
    const { partner_key: key } = await keys();
    if (!number || !key || request.headers.get('authorization') !== await hmac(key, `${noticeUrl}|${raw}`)) return null;
    return { account: String(body.shop_id), order: String(number) };
  }
};
