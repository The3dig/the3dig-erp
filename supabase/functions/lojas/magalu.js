/* The3dig ERP — Magalu, traduzido para o ERP. Documentação: developers.magalu.com */
import { badKeys, byFives, cents, feesFrom, hmac, MINUTE, Recusa, revoked } from './base.js';

const API = 'https://api.magalu.com';
const LOGIN = 'https://id.magalu.com';
const ID = 'magalu';
const NAME = 'Magalu';
const CHANNEL = '9fe0d853-732b-4e4a-a0b0-cff988ed043d'; // o site do Magazine Luiza
const PAGE = 100;

// O que o aplicativo precisa enxergar. Tem que ser a mesma lista usada ao criar o aplicativo.
const SCOPES = [
  'open:order-order-seller:read', 'open:order-delivery-seller:read', 'open:order-financial-report-seller:read',
  'open:portfolio-skus-seller:read', 'open:portfolio-stocks-seller:read', 'open:portfolio-stocks-seller:write',
  'open:portfolio-prices-seller:read', 'open:portfolio-prices-seller:write'
];
const TOPICS = ['orders_order', 'orders_delivery'];

const ITEM_STATUS = { PUBLISHED: 'active', UNPUBLISHED: 'paused', BLOCKED: 'under_review', UNDER_REVIEW: 'under_review' };
const STEPS = ['novo', 'separado', 'enviado', 'entregue'];
const STEP_OF = { new: 'novo', approved: 'novo', invoiced: 'separado', shipped: 'enviado', delivered: 'entregue' };

/* --------------------------------- conversa --------------------------------- */

function refusal(reply) {
  const data = reply.data || {};
  const details = [data.details || data.detail || []].flat().map((one) => (typeof one === 'string' ? one : one.message || one.msg)).filter(Boolean);
  return new Recusa(502, `${NAME}: ${details.join('; ') || data.error_description || data.message || data.error || `erro ${reply.status}`}`);
}

/** Lê ou grava na loja. `soft`: informação que ajuda mas não pode travar a venda (um número: só esse erro não trava). */
async function call(shop, path, request, soft) {
  const reply = await shop.call(`${API}${path}`, request);
  if (reply.ok) return reply.data;
  if (soft === true || soft === reply.status) return null;
  throw refusal(reply);
}

/** Lê todas as páginas, até `max` linhas. */
async function pages(shop, path, params, max) {
  const rows = [];
  while (rows.length < max) {
    const page = await call(shop, `${path}?${new URLSearchParams({ ...params, _limit: String(PAGE), _offset: String(rows.length) })}`);
    const found = (page && page.results) || [];
    rows.push(...found);
    if (found.length < PAGE) break;
  }
  return rows;
}

async function askToken(http, request) {
  const reply = await http(`${LOGIN}/oauth/token`, { method: 'POST', ...request });
  const data = reply.data || {};
  if (reply.ok && data.access_token) return data;
  if (data.error === 'invalid_client') throw badKeys(NAME);
  if (request.form && data.error === 'invalid_grant') throw revoked(NAME); // só na renovação: autorizar de novo resolve
  throw refusal(reply);
}

const money = (amount, field) => (amount ? Number(amount[field] || 0) / (Number(amount.normalizer) || 100) : 0);

/** Preço e quantidade vêm por canal de venda: interessa o do site do Magalu. */
function here(data) {
  const rows = (data && data.results) || [];
  const mine = rows.filter((row) => ((row.channel && row.channel.id) || row.channel) === CHANNEL);
  return mine.length ? mine : rows;
}

/* --------------------------------- anúncios --------------------------------- */

const pathOf = (kind, sku) => `/seller/v1/portfolios/${kind}/${encodeURIComponent(sku)}`;

/** Produto do Magalu → uma linha. Lá cada variação já é um SKU separado. */
export function toListing(product, prices, stocks) {
  const [price] = here(prices);
  const free = here(stocks).filter((row) => row.type !== 'RESERVED');
  const status = ITEM_STATUS[product.status] || 'closed';
  return {
    item_id: product.sku,
    sku: product.sku,
    title: product.title,
    price: price ? money(price, 'price') : null,
    stock: free.reduce((sum, row) => sum + Number(row.quantity || 0), 0),
    status: status === 'active' && product.active === false ? 'paused' : status,
    permalink: ((product.url_marketplace || []).find((one) => one.url) || {}).url,
    thumbnail: ((product.images || [])[0] || {}).reference,
    // Estoque guardado pelo Magalu é contado por ele; bloqueado ou em análise não aceita mudança.
    locked: product.fulfillment === true || !['active', 'paused'].includes(status),
    extra: { ...(product.fulfillment === true ? { full: true } : {}), ...(stocks ? {} : { novo: true }) } // novo: nunca teve estoque lá
  };
}

async function withNumbers(shop, product) {
  const [prices, stocks] = await Promise.all([
    call(shop, pathOf('prices', product.sku), undefined, true),
    call(shop, pathOf('stocks', product.sku), undefined, 404)
  ]);
  return toListing(product, prices, stocks);
}

/* ---------------------------------- pedidos --------------------------------- */

/**
 * Quanto o Magalu repassa deste pedido, pelo relatório financeiro dele: entradas menos saídas.
 * O desconto de "preço promocional" fica fora: o preço da venda já veio com ele.
 * Sem a comissão na lista, o relatório ainda está pela metade.
 */
export function netOf(report) {
  const rows = (report && report.transactions) || [];
  if (!rows.some((row) => row.type === 'DEBIT' && ['COMMISSION', 'FEES', 'FEE'].includes(row.category))) return 0;
  return cents(rows.reduce((sum, row) => {
    if (row.type === 'CREDIT') return sum + money(row, 'value');
    return row.type === 'DEBIT' && row.subcategory !== 'ABSOLUTE_DISCOUNT' ? sum - money(row, 'value') : sum;
  }, 0));
}

/** Cancelado, ou parado no caminho: é a data de postagem que diz se o pacote já tinha saído. */
const stepOf = (parcel) => STEP_OF[parcel.status] || ((parcel.shipping || {}).posting_date ? 'enviado' : 'novo');

/** Pedido do Magalu → pedido do ERP. Um pedido pode sair em mais de um pacote. */
export function toOrder(order, report) {
  const all = order.deliveries || [];
  const alive = all.filter((one) => one.status !== 'cancelled');
  const packages = alive.length ? alive : all;
  let status = 'waiting';
  if (order.status === 'cancelled' || (all.length && !alive.length)) status = 'cancelled';
  else if (['approved', 'finished'].includes(order.status)) status = 'paid';
  // Vale o pacote mais atrasado: o pedido só está entregue quando o último chegou.
  const steps = packages.map((one) => STEPS.indexOf(stepOf(one)));
  const step = order.status === 'finished' ? 'entregue' : STEPS[steps.length ? Math.min(...steps) : 0];
  const limits = packages.map((one) => ((one.shipping || {}).handling_time || {}).limit_date).filter(Boolean).sort();
  const lines = packages.flatMap((one) => one.items || []).map((item) => ({
    info: item.info || {}, qty: Number(item.quantity) || 0, price: cents(money(item.unit_price, 'value'))
  }));
  const net = netOf(report);
  const fees = net > 0 ? feesFrom(net, lines.map((one) => one.price * one.qty)) : [];
  return {
    external_id: String(order.code),
    aliases: packages.map((one) => String(one.code || '')).filter(Boolean), // na tela do Magalu o pacote leva "-1" no fim
    status,
    at: order.purchased_at || order.created_at,
    paid_at: order.approved_at || order.purchased_at || order.created_at,
    fulfillment: step,
    ship_by: ['novo', 'separado'].includes(step) ? limits[0] || null : null,
    tracking: null,
    customer_name: String((order.customer || {}).name || '').trim().split(/\s+/)[0] || null, // só o primeiro nome
    own_stock: !packages.some((one) => ((one.shipping || {}).logistic_network || {}).id === 'fulfillment'),
    items: lines.map(({ info, qty, price }, index) => ({
      sku: String(info.sku || '').trim(),
      name: info.name,
      qty,
      unit_price: price,
      fees: fees.length ? fees[index] : null,
      listing_id: info.sku ? `${ID}:${info.sku}` : null
    }))
  };
}

async function withDetails(shop, order) {
  const isPaid = ['approved', 'finished'].includes(order.status);
  return toOrder(order, isPaid ? await call(shop, `/seller/v1/financial-analysis/orders/${encodeURIComponent(order.code)}`, undefined, true) : null);
}

/* ------------------------------------ loja ------------------------------------ */

export const magalu = {
  id: ID,
  name: NAME,
  keyNames: ['client_id', 'client_secret'],
  pollEvery: 3 * MINUTE,

  // Onde a pessoa resolve, no site da loja. O Magalu não tem página própria para cada anúncio ou pedido: abre a lista.
  pages: {
    listing: () => 'https://seller.magalu.com/products',
    order: () => 'https://seller.magalu.com/pedidos'
  },

  authorizeUrl: ({ keys, redirectUri, state }) => `${LOGIN}/login?${new URLSearchParams({
    client_id: keys.client_id, redirect_uri: redirectUri, scope: SCOPES.join(' '), response_type: 'code', choose_tenants: 'true', state
  }).toString().replace(/\+/g, '%20')}`,

  async exchange({ keys, query, redirectUri, noticeUrl, http }) {
    const token = await askToken(http, {
      json: { client_id: keys.client_id, client_secret: keys.client_secret, redirect_uri: redirectUri, code: query.get('code'), grant_type: 'authorization_code' }
    });
    const ask = async (path, request) => {
      const reply = await http(`${API}${path}`, { ...request, headers: { Authorization: `Bearer ${token.access_token}` } }).catch(() => ({}));
      return (reply.ok && reply.data) || {};
    };
    const { tenant = {}, seller = {} } = await ask('/seller/v1/portfolios/me');
    // O próprio ERP pede os avisos. Não deu? As vendas entram do mesmo jeito, na busca de poucos em poucos minutos.
    const secrets = [];
    for (const topic of TOPICS) {
      const { subscriptions = [] } = await ask('/v1/onboarding/signup', { method: 'PUT', json: { topic_id: topic, webhook: noticeUrl } });
      subscriptions.forEach((one) => { if (one.parameters && one.parameters.secret) secrets.push(one.parameters.secret); });
    }
    return { ...token, account: String(tenant.id || '').split('.').pop(), name: seller.name || null, extra: secrets.length ? { secrets } : {} };
  },

  refresh: ({ keys, token, http }) => askToken(http, {
    form: { grant_type: 'refresh_token', client_id: keys.client_id, client_secret: keys.client_secret, refresh_token: token.refresh_token }
  }),

  sign: ({ shop, url, request }) => [url, { ...request, headers: { ...request.headers, Authorization: `Bearer ${shop.token}` } }],

  async listings(shop) {
    const products = await pages(shop, '/seller/v1/portfolios/skus', { _sort: 'created_at:asc' }, 10_000);
    return byFives(products.filter((one) => !['DELETING', 'DELETED'].includes(one.status)),
      (one) => withNumbers(shop, one).catch(() => ({ item_id: one.sku, unread: true })));
  },

  listing: async (shop, sku) => [await withNumbers(shop, await call(shop, pathOf('skus', sku)))],

  /** Pedidos que mudaram desde `since` (no máximo 500, os mais novos). */
  async orders(shop, since) {
    const found = await pages(shop, '/seller/v1/orders', { updated_at__gte: new Date(since).toISOString(), _sort: 'purchased_at:desc' }, 500);
    return byFives(found, (order) => withDetails(shop, order));
  },

  async order(shop, code) {
    // Venda digitada à mão pode estar com o número do pacote ("-1" no fim).
    const order = await call(shop, `/seller/v1/orders/${encodeURIComponent(String(code).replace(/-\d{1,2}$/, ''))}`);
    return order && order.code ? withDetails(shop, order) : null;
  },

  /** O aviso de entrega traz o número do pacote, não o do pedido. */
  async orderOfShipment(shop, id) {
    const delivery = await call(shop, `/seller/v1/deliveries/${encodeURIComponent(id)}`);
    const [order] = [delivery.order || []].flat();
    return order ? order.code : String(delivery.code || '').replace(/-\d{1,2}$/, '');
  },

  async setStock(shop, [row]) {
    const path = pathOf('stocks', row.item_id);
    // O Magalu responde "recebido" mesmo para o que não existe: na primeira vez, o estoque tem que ser criado.
    const isNew = (row.extra || {}).novo && !await call(shop, path, undefined, 404);
    await call(shop, path, { method: isNew ? 'POST' : 'PATCH', json: { channel: { id: CHANNEL }, quantity: row.wanted, type: 'AVAILABLE' } });
  },

  async setPrice(shop, [{ item_id: sku, to }]) {
    const [current] = here(await call(shop, pathOf('prices', sku)));
    const full = Math.max(to, current ? money(current, 'list_price') : 0); // o "de" nunca fica menor que o "por"
    await call(shop, pathOf('prices', sku), {
      method: 'PATCH',
      json: { channel: { id: CHANNEL }, currency: 'BRL', list_price: Math.round(full * 100), normalizer: 100, price: Math.round(to * 100) }
    });
  },

  /** O aviso vem assinado com as senhas que o Magalu entregou ao ligar (duas, enquanto troca de uma para outra). */
  async notice({ raw, request, extra }) {
    let body;
    try { body = JSON.parse(raw); } catch (_) { return null; }
    const [, kind, id] = /^\/seller\/v\d+\/(orders|deliveries)\/([^/?]+)/.exec(String(((body && body.data) || {}).resource || '')) || [];
    if (!id) return null;
    const given = String(request.headers.get('x-signature-256') || '').split(',').map((one) => one.trim().replace(/^sha256=/, ''));
    const signed = `${request.headers.get('x-timestamp')}.${raw}`;
    const ours = await Promise.all(((await extra()).secrets || []).map((secret) => hmac(secret, signed)));
    if (!ours.some((one) => given.includes(one))) return null;
    return { [kind === 'orders' ? 'order' : 'shipment']: decodeURIComponent(id) };
  }
};
