// Banco e Mercado Livre de mentira, para testar o servidor das lojas (supabase/functions/lojas) sem rede.

/** Tabelas na memória que entendem os filtros usados pelo servidor. rpc: { nome: (args) => resposta }. */
export function fakeDb(seed = {}, rpc = {}) {
  const tables = Object.fromEntries(Object.entries(seed).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]));
  const of = (table) => { tables[table] = tables[table] || []; return tables[table]; };
  const text = (value) => (value === null || value === undefined ? null : String(value));
  const OPS = {
    eq: (value, wanted) => text(value) === wanted,
    neq: (value, wanted) => value != null && text(value) !== wanted,
    lt: (value, wanted) => value != null && text(value) < wanted,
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
  const put = (table, rows, key, replace) => rows.forEach((row) => {
    const found = of(table).find((old) => old[key] === row[key]);
    if (!found) of(table).push({ ...row });
    else if (replace) Object.assign(found, row);
  });
  return {
    tables,
    select: async (table, query) => of(table).filter(matcher(query)).map((row) => ({ ...row })),
    insert: async (table, rows) => { of(table).push(...rows.map((row) => ({ ...row }))); },
    insertNew: async (table, rows, key) => put(table, rows, key, false),
    upsert: async (table, rows, key) => put(table, rows, key, true),
    update: async (table, query, values) => of(table).filter(matcher(query)).map((row) => ({ ...Object.assign(row, values) })),
    remove: async (table, query) => { const gone = matcher(query); tables[table] = of(table).filter((row) => !gone(row)); },
    rpc: async (name, args) => { if (!rpc[name]) throw new Error(`função desconhecida: ${name}`); return rpc[name](args, tables); },
    member: async (token) => (token === 'login-da-dona' ? 'pessoa-1' : null)
  };
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** Mercado Livre de mentira, com as manias do verdadeiro (a chave de renovação só vale uma vez). */
export function fakeMercadoLivre({ seller = 555, nickname = 'LOJA TESTE', clock = Date.now } = {}) {
  const ml = { seller, items: new Map(), orders: new Map(), shipments: new Map(), packs: new Map(), calls: [], down: false, refuse: null, unreadable: new Set(), noToken: null };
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
    const [, root, id, part, tail] = pathname.split('/');
    const found = (map, key) => (map.has(key) ? json(map.get(key)) : json({ message: 'not found' }, 404));
    if (pathname === '/users/me') return json({ id: seller, nickname });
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
