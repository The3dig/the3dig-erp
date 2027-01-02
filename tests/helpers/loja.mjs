// Banco e lojas de mentira, para testar o servidor das lojas (supabase/functions/lojas) sem rede.
import { createAvisos } from '../../supabase/functions/lojas/avisos.js';
import { hmac } from '../../supabase/functions/lojas/base.js';
import { createLojas } from '../../supabase/functions/lojas/nucleo.js';

export const HOST = 'https://teste.supabase.co';
export const ERP = 'https://the3dig.github.io/the3dig-erp/';

/** Tabelas na memória que entendem os filtros usados pelo servidor. rpc: { nome: (args) => resposta }. */
export function fakeDb(seed = {}, rpc = {}, now = Date.now) {
  const tables = Object.fromEntries(Object.entries(seed).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]));
  const of = (table) => { tables[table] = tables[table] || []; return tables[table]; };
  const text = (value) => (value === null || value === undefined ? null : String(value));
  const OPS = {
    eq: (value, wanted) => text(value) === wanted,
    neq: (value, wanted) => value != null && text(value) !== wanted,
    lt: (value, wanted) => value != null && text(value) < wanted,
    lte: (value, wanted) => value != null && text(value) <= wanted,
    gte: (value, wanted) => value != null && text(value) >= wanted,
    is: (value, wanted) => (text(value) || 'null') === wanted,
    in: (value, wanted) => wanted.slice(2, -2).split('","').includes(text(value))
  };
  function matcher(query) {
    const tests = [];
    new URLSearchParams(query).forEach((raw, column) => {
      if (['select', 'order', 'limit', 'offset'].includes(column)) return;
      const not = raw.startsWith('not.');
      const rule = not ? raw.slice(4) : raw;
      const op = rule.slice(0, rule.indexOf('.'));
      if (!OPS[op]) throw new Error(`filtro desconhecido: ${column}=${raw}`);
      tests.push((row) => OPS[op](row[column], rule.slice(op.length + 1)) !== not);
    });
    return (row) => tests.every((passes) => passes(row));
  }
  const put = (table, rows, key, replace) => rows.filter((row) => {
    const found = of(table).find((old) => old[key] === row[key]);
    if (!found) of(table).push({ ...row });
    else if (replace) Object.assign(found, row);
    return !found;
  });
  const sameKeys = (rows) => { if (new Set(rows.map((row) => Object.keys(row).sort().join())).size > 1) throw new Error('All object keys must match'); };
  return {
    tables,
    select: async (table, query) => of(table).filter(matcher(query)).map((row) => ({ ...row })),
    insert: async (table, rows) => { of(table).push(...rows.map((row) => ({ created_at: new Date(now()).toISOString(), ...row }))); },
    insertNew: async (table, rows, key) => { sameKeys(rows); return put(table, rows, key, false); },
    upsert: async (table, rows, key) => { sameKeys(rows); put(table, rows, key, true); },
    update: async (table, query, values) => of(table).filter(matcher(query)).map((row) => ({ ...Object.assign(row, values) })),
    remove: async (table, query) => { const gone = matcher(query); tables[table] = of(table).filter((row) => !gone(row)); },
    rpc: async (name, args) => { if (!rpc[name]) throw new Error(`função desconhecida: ${name}`); return rpc[name](args, tables); },
    member: async (token) => (token === 'login-da-dona' ? 'pessoa-1' : null)
  };
}

/** O servidor das lojas de pé, com uma loja de mentira (`shop`) do outro lado. `told`: o que tocou no celular. */
export function startServer({ channel, shop, clock, vars, vault = [], rpc = {} }) {
  const orders = [];
  const told = [];
  const db = fakeDb({
    marketplaces: [{ id: channel, api_connected: false, enabled: false, last_error: null, expired: false, last_poll: null, last_sync: null }],
    server_vault: vault
  }, {
    apply_order: ({ p }) => {
      orders.push(JSON.parse(JSON.stringify(p)));
      return { result: p.status === 'paid' ? 'created' : 'ignored', sale_id: `${channel}_${p.external_id}`, unknown: [], short: [] };
    },
    next_listings_to_push: () => [],
    redeem_ticket: (args) => args.p_token === 'bilhete',
    ...rpc
  }, () => clock.at);
  const jobs = [];
  const lojas = createLojas({
    env: (name) => vars[name] || '', db, fetch: shop.fetch, now: () => clock.at, sleep: () => new Promise((resolve) => { setTimeout(resolve, 1); }), waitUntil: (job) => jobs.push(job),
    createAvisos: (parts) => ({ ...createAvisos(parts), send: async (message) => { told.push(message); return 1; } })
  });
  const settle = async () => { while (jobs.length) await jobs.shift(); };
  const ask = (path, init) => lojas.handle(new Request(`${HOST}/functions/v1/lojas${path}`, init));
  const act = async (action, body, headers = { Authorization: 'Bearer login-da-dona' }) => {
    const response = await ask('', { method: 'POST', headers, body: JSON.stringify({ action, ...body }) });
    return { status: response.status, ...(await response.json()) };
  };
  const tick = async (action = 'tick') => { await act(action, {}, { 'x-erp-ticket': 'bilhete' }); await settle(); };
  const notify = async (body, headers) => {
    const response = await ask(`/aviso/${channel}`, { method: 'POST', body, headers });
    const before = orders.length;
    await settle();
    return { status: response.status, waited: before === orders.length };
  };
  /** A pessoa toca em Conectar, autoriza na loja e volta. Devolve para onde o navegador foi mandado. */
  async function connect(extra = {}) {
    const { url } = await act('connect', { channel, returnUrl: ERP });
    const response = await ask(`/retorno/${channel}?${new URLSearchParams({ code: 'codigo-bom', state: new URL(url).searchParams.get('state'), ...extra })}`);
    await settle();
    orders.length = 0;
    return response.headers.get('location');
  }
  return { db, orders, told, clock, ask, act, tick, notify, settle, connect, market: () => db.tables.marketplaces[0], token: () => db.tables.marketplace_tokens[0] };
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** Mercado Livre de mentira, com as manias do verdadeiro (a chave de renovação só vale uma vez). */
export function fakeMercadoLivre({ seller = 555, nickname = 'LOJA TESTE', clock = Date.now } = {}) {
  const ml = {
    seller, items: new Map(), orders: new Map(), shipments: new Map(), packs: new Map(), calls: [], down: false, refuse: null, unreadable: new Set(), noToken: null,
    // O que a loja pede à pessoa. `forewarned` e `penalties`: número do anúncio → a data ou o texto. `trouble`: [endereço, situação] que ela responde com erro.
    questions: [], unread: [], claims: [], forewarned: new Map(), penalties: new Map(), trouble: null
  };
  let serial = 0;
  let access = null;
  let refresh = null;
  const grant = () => {
    serial += 1;
    access = `acesso-${serial}`;
    refresh = `renova-${serial}`;
    return json({ access_token: access, refresh_token: refresh, expires_in: 21600, user_id: seller });
  };
  ml.expire = () => { access = null; };
  ml.revoke = () => { access = null; refresh = null; };
  ml.count = (text) => ml.calls.filter((call) => call.startsWith(text)).length;
  ml.addItem = (item) => ml.items.set(item.id, {
    status: 'active', price: 20, available_quantity: 0, attributes: [], variations: [], shipping: { logistic_type: 'drop_off' },
    permalink: `https://produto.mercadolivre.com.br/${item.id}`, thumbnail: 'http://http2.mlstatic.com/foto.jpg', ...item
  });
  /** Alguém comprou: a loja baixa o próprio anúncio e cria o pedido. */
  ml.sell = ({ id, item: itemId, variation, qty = 1, price, fee = 0, freight = 0, pack = null, status = 'paid', shipment, at = new Date(clock()).toISOString() }) => {
    const item = ml.items.get(itemId);
    const target = variation ? item.variations.find((one) => one.id === variation) : item;
    target.available_quantity = Math.max(0, target.available_quantity - qty);
    const sku = (target.attributes || []).find((one) => one.id === 'SELLER_SKU');
    const order = {
      id, status, date_created: at, date_closed: at, date_last_updated: new Date(clock()).toISOString(), pack_id: pack, tags: ['not_delivered'],
      seller: { id: seller }, buyer: { id: 9, nickname: 'COMPRADOR' }, shipping: { id: id + 1 },
      order_items: [{ item: { id: itemId, title: item.title, variation_id: variation || null, seller_sku: sku ? sku.value_name : null }, quantity: qty, unit_price: price == null ? item.price : price, sale_fee: fee }]
    };
    ml.orders.set(String(id), order);
    if (pack) ml.packs.set(String(pack), { id: pack, orders: [...((ml.packs.get(String(pack)) || {}).orders || []), { id }] });
    ml.shipments.set(String(id + 1), {
      id: id + 1, order_id: id, status: 'ready_to_ship', substatus: 'ready_to_print', logistic: { type: 'drop_off' }, tracking_number: null,
      cost: freight, sla: new Date(Date.parse(at) + 86400000).toISOString(), ...shipment
    });
    return order;
  };
  ml.notice = (resource, extra) => JSON.stringify({ resource, user_id: seller, topic: 'orders_v2', application_id: 1234, attempts: 1, ...extra });

  ml.fetch = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    const method = init.method || 'GET';
    ml.calls.push(`${method} ${pathname}`);
    if (ml.down) throw new TypeError('sem rede');
    if (pathname === '/oauth/token') {
      if (ml.noToken) return json({ message: 'recusado', error: ml.noToken }, 400);
      const form = new URLSearchParams(init.body);
      const good = form.get('grant_type') === 'authorization_code' ? form.get('code') === 'codigo-bom' : refresh && form.get('refresh_token') === refresh;
      return good ? grant() : json({ message: 'the grant is invalid', error: 'invalid_grant' }, 400);
    }
    if ((init.headers || {}).Authorization !== `Bearer ${access}`) return json({ message: 'invalid access token' }, 401);
    if (ml.refuse && ml.refuse.test(`${method} ${pathname}`)) return json({ message: 'Validation error', cause: [{ message: 'item em revisão' }] }, 400);
    if (ml.trouble && ml.trouble[0].test(`${pathname}?${searchParams}`)) return json({ message: 'sem acesso', code: 'PA_UNAUTHORIZED_RESULT_FROM_POLICIES' }, ml.trouble[1]);
    const [, root, id, part, tail] = pathname.split('/');
    const found = (map, key) => (map.has(key) ? json(map.get(key)) : json({ message: 'not found' }, 404));
    const from = Number(searchParams.get('offset'));
    const some = (list) => list.slice(from, from + Number(searchParams.get('limit')));
    const has = (wanted) => Object.entries(wanted).every(([name, value]) => searchParams.get(name) === value);
    if (pathname === '/users/me') return json({ id: seller, nickname });
    if (root === 'users' && searchParams.has('tags')) {
      const ids = has({ tags: 'catalog_forewarning' }) ? [...ml.forewarned.keys()]
        : has({ tags: 'moderation_penalty', status: 'paused' }) ? [...ml.penalties.keys()].filter((one) => ml.items.get(one).status === 'paused') : [];
      return json({ seller_id: seller, paging: { limit: 50, offset: from, total: ids.length }, results: some(ids) });
    }
    if (pathname === '/questions/search' && has({ seller_id: String(seller), api_version: '4' })) {
      const list = ml.questions.filter((one) => !searchParams.has('status') || one.status === searchParams.get('status'));
      return json({ total: list.length, limit: 50, questions: some(list) });
    }
    if (pathname === '/messages/unread' && has({ role: 'seller', tag: 'post_sale' })) return json({ user_id: seller, results: ml.unread });
    if (pathname === '/post-purchase/v1/claims/search' && has({ 'players.user_id': String(seller), 'players.role': 'respondent' })) {
      const list = ml.claims.filter((one) => one.status === searchParams.get('status'));
      return json({ paging: { total: list.length, offset: from, limit: 50 }, data: some(list) });
    }
    if (root === 'items' && part === 'catalog_forewarning') return found(ml.forewarned, id);
    if (root === 'moderations') return found(ml.penalties, part.replace(/-ITM$/, ''));
    if (root === 'users' && part === 'items') {
      return json(searchParams.get('scroll_id') ? { results: [] } : { results: [...ml.items.keys()], scroll_id: 'mais' });
    }
    if (pathname === '/items/bulk') {
      return json(searchParams.get('ids').split(',').map((one) => (ml.unreadable.has(one)
        ? { id: one, status_code: 500, body: null }
        : { id: one, status_code: 200, body: ml.items.get(one) })));
    }
    if (root === 'items' && method === 'PUT') {
      const item = ml.items.get(id);
      const change = JSON.parse(init.body);
      if (change.variations) { // o que não veio na lista é apagado
        item.variations = change.variations.map((one) => ({ ...item.variations.find((old) => old.id === one.id), ...one }));
      } else Object.assign(item, change);
      if (change.available_quantity === 0) item.status = 'paused';
      else if (change.available_quantity > 0 && item.status === 'paused') item.status = 'active';
      return json(item);
    }
    if (root === 'items') return ml.unreadable.has(id) ? json({ message: 'forbidden' }, 403) : found(ml.items, id);
    if (pathname === '/orders/search') {
      const from = Date.parse(searchParams.get('order.date_last_updated.from'));
      const list = [...ml.orders.values()].filter((order) => Date.parse(order.date_last_updated) >= from).reverse();
      const at = Number(searchParams.get('offset'));
      return json({ results: list.slice(at, at + 50), paging: { total: list.length } });
    }
    if (root === 'orders') return found(ml.orders, id);
    if (root === 'packs') return found(ml.packs, id);
    if (root === 'shipments') {
      const shipment = ml.shipments.get(id);
      if (!shipment) return json({ message: 'not found' }, 404);
      if (part === 'costs') return json({ gross_amount: 30, senders: [{ user_id: seller, cost: shipment.cost }], receiver: { cost: 0 } });
      if (part === 'sla') return json({ status: 'on_time', expected_date: shipment.sla });
      if (part === 'items') return json([{ item_id: 'x', order_id: shipment.order_id, quantity: 1 }]);
      return json(shipment);
    }
    return json({ message: `teste: ${method} ${pathname} ${tail || ''}` }, 404);
  };
  return ml;
}

/** Shopee de mentira: confere a assinatura de cada chamada e costuma recusar com "200", como a verdadeira. */
export function fakeShopee({ shop = 777, partner = 99, key = 'chave-do-app', clock = Date.now } = {}) {
  const api = { shop, items: new Map(), models: new Map(), orders: new Map(), incomes: new Map(), calls: [], sent: [], refuse: null, noToken: null };
  let serial = 0;
  let access = null;
  let refresh = null;
  const seconds = (time) => Math.floor(time / 1000);
  const yes = (response) => json({ request_id: 'x', error: '', message: '', response });
  const no = (error, message, status = 200) => json({ request_id: 'x', error, message }, status);
  const grant = () => {
    serial += 1;
    access = `acesso-${serial}`;
    refresh = `renova-${serial}`;
    return json({ request_id: 'x', error: '', message: '', access_token: access, refresh_token: refresh, expire_in: 14400, partner_id: partner, shop_id: shop });
  };
  api.expire = () => { access = null; };
  api.count = (text) => api.calls.filter((call) => call.includes(text)).length;
  api.addItem = (item, models) => {
    api.items.set(String(item.item_id), {
      item_status: 'NORMAL', has_model: Boolean(models), image: { image_url_list: ['https://cf.shopee.com.br/file/foto'] }, is_fulfillment_by_shopee: false, ...item
    });
    if (models) api.models.set(String(item.item_id), models);
  };
  api.stockOf = (stock) => ({ summary_info: { total_reserved_stock: 0, total_available_stock: stock }, seller_stock: [{ location_id: '', stock }] });
  api.sell = ({ sn, lines, income, status = 'READY_TO_SHIP', at = clock(), ...more }) => {
    const order = {
      order_sn: sn, order_status: status, create_time: seconds(at), pay_time: seconds(at), update_time: seconds(clock()), ship_by_date: seconds(at) + 2 * 86400,
      buyer_username: 'comprador', fulfillment_flag: 'fulfilled_by_local_seller', pickup_done_time: 0, package_list: [{ logistics_status: 'LOGISTICS_READY' }],
      item_list: lines.map((line) => ({ model_id: 0, model_name: '', model_sku: '', item_sku: '', ...line })), ...more
    };
    api.orders.set(sn, order);
    if (income) api.incomes.set(sn, income);
    return order;
  };
  /** O aviso assinado, do jeito que chega no servidor do ERP. */
  api.notice = async (data, { secret = key, from = shop } = {}) => {
    const body = JSON.stringify({ data, shop_id: from, code: 3, timestamp: seconds(clock()) });
    return [body, { Authorization: await hmac(secret, `${HOST}/functions/v1/lojas/aviso/shopee|${body}`) }];
  };

  api.fetch = async (url, init = {}) => {
    const { host, pathname, searchParams: query } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    api.calls.push(`${init.method || 'GET'} ${pathname}`);
    if (host !== 'openplatform.shopee.com.br') return json({}, 404);
    const isPublic = pathname.startsWith('/api/v2/auth/');
    const signed = `${partner}${pathname}${query.get('timestamp')}${isPublic ? '' : `${query.get('access_token')}${query.get('shop_id')}`}`;
    if (query.get('partner_id') !== String(partner) || query.get('sign') !== await hmac(key, signed) || Math.abs(clock() / 1000 - query.get('timestamp')) > 300) return no('error_sign', 'Wrong sign.', 403);
    if (isPublic) {
      if (api.noToken) return no(...api.noToken);
      if (body.partner_id !== partner || body.shop_id !== shop) return no('error_auth', 'Invalid partner_id or shopid.');
      if (pathname.endsWith('/token/get') && body.code) return body.code === 'codigo-bom' ? grant() : no('error_auth', 'Invalid code');
      return refresh && body.refresh_token === refresh ? grant() : no('error_auth', 'Invalid refresh_token.');
    }
    if (query.get('access_token') !== access) return no('invalid_acceess_token', 'Invalid access_token, please have a check.', 403);
    const name = pathname.split('/').pop();
    if (api.refuse === name) return no('error_server', 'Tente mais tarde.');
    const item = api.items.get(query.get('item_id') || String((body || {}).item_id));
    const targetOf = (modelId) => (modelId ? api.models.get(String(item.item_id)).model.find((one) => one.model_id === modelId) : item);
    switch (name) {
      case 'get_shop_info': return json({ request_id: 'x', error: '', message: '', shop_name: 'LOJA SHOPEE', region: 'BR', status: 'NORMAL', auth_time: seconds(clock()), expire_time: seconds(clock()) + 365 * 86400 });
      case 'get_item_list': {
        const list = [...api.items.values()].filter((one) => query.getAll('item_status').includes(one.item_status));
        const at = Number(query.get('offset'));
        const next = at + Number(query.get('page_size'));
        return yes({ item: list.slice(at, next).map((one) => ({ item_id: one.item_id, item_status: one.item_status })), total_count: list.length, has_next_page: next < list.length, next_offset: next });
      }
      case 'get_item_base_info': return yes({ item_list: query.get('item_id_list').split(',').map((id) => api.items.get(id)).filter(Boolean) });
      case 'get_model_list': return yes(api.models.get(query.get('item_id')));
      case 'update_stock': {
        api.sent.push(body);
        const failed = body.stock_list.filter((one) => api.refuse === one.model_id).map((one) => ({ model_id: one.model_id, failed_reason: 'estoque menor que o reservado' }));
        if (!failed.length) body.stock_list.forEach((one) => { targetOf(one.model_id).stock_info_v2 = api.stockOf(one.seller_stock[0].stock); });
        return yes({ failure_list: failed, success_list: [] });
      }
      case 'update_price':
        api.sent.push(body);
        body.price_list.forEach((one) => { targetOf(one.model_id).price_info = [{ original_price: one.original_price, current_price: one.original_price }]; });
        return yes({ failure_list: [], success_list: [] });
      case 'get_order_list': {
        const [from, to] = ['time_from', 'time_to'].map((field) => Number(query.get(field)));
        if (to - from > 15 * 86400) return no('error_param', 'The time range should be less than 15 days.');
        const list = [...api.orders.values()].filter((one) => one.update_time >= from && one.update_time <= to);
        const at = Number(query.get('cursor') || 0);
        return yes({ more: at + 2 < list.length, next_cursor: at + 2 < list.length ? String(at + 2) : '', order_list: list.slice(at, at + 2).map((one) => ({ order_sn: one.order_sn })) }); // duas por página
      }
      case 'get_order_detail': return yes({ order_list: query.get('order_sn_list').split(',').map((sn) => api.orders.get(sn)).filter(Boolean) });
      case 'get_escrow_detail': {
        const income = api.incomes.get(query.get('order_sn'));
        return income ? yes({ order_sn: query.get('order_sn'), order_income: income }) : no('error_not_found', 'The order is not found.');
      }
      case 'get_tracking_number': return yes({ tracking_number: `BR${query.get('order_sn')}` });
      default: return no('error_not_found', `teste: ${pathname}`, 404);
    }
  };
  return api;
}

/** Magalu de mentira. */
export function fakeMagalu({ clock = Date.now } = {}) {
  const api = { items: new Map(), orders: new Map(), deliveries: new Map(), reports: new Map(), calls: [], sent: [], topics: [], noToken: null };
  const channel = { id: '9fe0d853-732b-4e4a-a0b0-cff988ed043d' };
  let serial = 0;
  let access = null;
  let refresh = null;
  const grant = () => {
    serial += 1;
    access = `acesso-${serial}`;
    refresh = `renova-${serial}`;
    return json({ access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 7200, scope: '', created_at: 1 });
  };
  api.revoke = () => { access = null; refresh = null; };
  api.count = (text) => api.calls.filter((call) => call.startsWith(text)).length;
  api.addItem = ({ sku, price = 20, stock = 0, ...more }) => api.items.set(sku, {
    product: { sku, title: sku, status: 'PUBLISHED', active: true, fulfillment: false, images: [{ reference: 'https://a-static.mlcdn.com.br/foto.jpg' }], url_marketplace: [{ channel, url: `https://www.magazineluiza.com.br/${sku}` }], ...more },
    price: { channel, currency: 'BRL', list_price: Math.round(price * 100), price: Math.round(price * 100), normalizer: 100 },
    stock: stock === null ? null : stock
  });
  const amount = (value) => ({ value: Math.round(value * 100), normalizer: 100, currency: 'BRL' });
  api.line = (sku, quantity, price) => ({ quantity, unit_price: amount(price), info: { sku, id: sku, name: `Produto ${sku}` } });
  api.entry = (type, category, value, more) => ({ type, category, ...amount(value), status: 'ready', ...more });
  api.sell = ({ code, items, parcels, status = 'approved', at = clock(), report }) => {
    const time = new Date(at).toISOString();
    const deliveries = (parcels || [{ items }]).map((parcel, index) => ({
      id: `uuid-${code}-${index + 1}`, code: `${code}-${index + 1}`, status: 'approved', seller: { id: 'GENPUB.loja-1', name: 'LOJA MAGALU' },
      shipping: { handling_time: { limit_date: new Date(at + (index + 2) * 86400000).toISOString() }, logistic_network: { id: 'magalu-entregas' } }, ...parcel
    }));
    const order = { id: `uuid-${code}`, code, status, created_at: time, purchased_at: time, approved_at: status === 'new' ? null : time, updated_at: new Date(clock()).toISOString(), customer: { name: 'Maria da Silva Souza' }, deliveries };
    api.orders.set(code, order);
    deliveries.forEach((one) => api.deliveries.set(one.id, { ...one, order: [{ code, id: order.id, channel }] }));
    if (report) api.reports.set(code, { extras: { order_code: code }, transactions: report });
    return order;
  };
  /** O aviso assinado. Enquanto troca de senha, o Magalu assina com as duas. */
  api.notice = async (resource, secrets) => {
    const body = JSON.stringify({ data: { status: 'approved', params: { id: 'x' }, resource }, tenant_id: 'loja-1', topic: 'orders_order' });
    const stamp = String(Math.floor(clock() / 1000));
    const signatures = await Promise.all(secrets.map(async (secret) => `sha256=${await hmac(secret, `${stamp}.${body}`)}`));
    return [body, { 'X-Signature-256': signatures.join(','), 'X-Timestamp': stamp }];
  };

  api.fetch = async (url, init = {}) => {
    const { host, pathname, searchParams: query } = new URL(url);
    const method = init.method || 'GET';
    api.calls.push(`${method} ${pathname}`);
    if (host === 'id.magalu.com') {
      if (api.noToken) return json({ error: api.noToken }, 400);
      const sent = init.headers['Content-Type'] === 'application/json' ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body));
      const good = sent.grant_type === 'authorization_code'
        ? sent.code === 'codigo-bom' && sent.redirect_uri === `${HOST}/functions/v1/lojas/retorno/magalu`
        : refresh && sent.refresh_token === refresh;
      return good && sent.client_secret === 'segredo' ? grant() : json({ error: 'invalid_grant' }, 400);
    }
    if (init.headers.Authorization !== `Bearer ${access}`) return json({ message: 'Unauthorized', slug: 'UNAUTHORIZED' }, 401);
    const body = init.body ? JSON.parse(init.body) : null;
    const missing = () => json('Document not found', 404);
    const page = (list) => {
      const at = Number(query.get('_offset'));
      return json({ meta: { page: { count: list.length, offset: at, max_limit: 100 } }, results: list.slice(at, at + Math.min(100, Number(query.get('_limit')))) });
    };
    if (pathname === '/v1/onboarding/signup') {
      api.topics.push([body.topic_id, body.webhook]);
      return json({ subscriptions: [{ id: 1, topic: body.topic_id, parameters: { url: body.webhook, secret: `whsec_${body.topic_id}` } }] }, 201);
    }
    const [root, kind, id] = decodeURIComponent(pathname).replace('/seller/v1/', '').split('/');
    if (root === 'portfolios' && kind === 'me') return json({ tenant: { id: 'GENPUB.loja-1' }, channel, seller: { id: 'loja', name: 'LOJA MAGALU' } });
    if (root === 'portfolios' && !id) return page([...api.items.values()].map((one) => one.product));
    if (root === 'portfolios') {
      const item = api.items.get(id);
      if (!item) return missing();
      if (method !== 'GET') {
        api.sent.push([method === 'PATCH' ? kind : `${method} ${kind}`, id, body]);
        // Atualizar estoque que nunca foi criado: o Magalu diz "recebido" e nada acontece.
        if (kind === 'stocks') item.stock = (item.stock === null) === (method === 'POST') ? body.quantity : item.stock;
        else Object.assign(item.price, body);
        return json({ trace_id: 't' }, 202);
      }
      if (kind === 'skus') return json(item.product);
      if (kind === 'prices') return json({ meta: {}, results: [item.price, { ...item.price, channel: { id: 'outro-site' }, price: 1 }] });
      return item.stock === null ? missing() : json({ meta: {}, results: [{ channel, quantity: item.stock, type: 'AVAILABLE' }, { channel, quantity: 9, type: 'RESERVED' }, { channel: { id: 'outro-site' }, quantity: 50, type: 'AVAILABLE' }] });
    }
    if (root === 'orders' && kind) return api.orders.has(kind) ? json(api.orders.get(kind)) : missing();
    if (root === 'orders') return page([...api.orders.values()].filter((one) => one.updated_at >= query.get('updated_at__gte')));
    if (root === 'deliveries') return api.deliveries.has(kind) ? json(api.deliveries.get(kind)) : missing();
    if (root === 'financial-analysis') return api.reports.has(id) ? json(api.reports.get(id)) : missing();
    return json({ message: `teste: ${method} ${pathname}` }, 404);
  };
  return api;
}
