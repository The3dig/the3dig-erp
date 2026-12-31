// Imitação do banco na versão 5: PostgREST + as regras do motor de estoque que importam para o aparelho.
// As regras de verdade são testadas no próprio banco, em supabase/tests/motor_de_estoque.sql.
export function fakeEngine({ level = 5 } = {}) {
  const tables = ['products', 'cash_entries', 'sales', 'marketplaces', 'sync_meta', 'stock_movements', 'customers', 'suppliers', 'purchases'];
  const db = Object.fromEntries(tables.map((name) => [name, new Map()]));
  db.sync_meta.set('the3dig', { id: 'the3dig', schema_version: level });
  const calls = [];
  const server = { db, calls, offline: false, loseReply: false, before: null };
  const strict = () => db.sync_meta.get('the3dig').schema_version >= 5;
  const bySku = (sku) => [...db.products.values()].find((p) => p.sku.toUpperCase() === String(sku).toUpperCase());

  const fail = (status, message) => ({ ok: false, status, statusText: message, text: async () => JSON.stringify({ message }) });
  const ok = (data, status = 200) => ({ ok: true, status, text: async () => (data == null ? '' : JSON.stringify(data)) });

  const insert = {
    products(row) {
      const same = bySku(row.sku);
      if (same && same.id !== row.id) return 'SKU repetido';
      const old = db.products.get(row.id);
      const stock = strict() ? (old ? old.stock : 0) : row.stock;
      db.products.set(row.id, { ...(old || {}), ...row, stock });
      return null;
    },
    sales(row) {
      const repeated = [...db.sales.values()].some((s) => s.id !== row.id && row.external_id && s.external_id === row.external_id && s.channel_id === row.channel_id);
      if (!repeated) db.sales.set(row.id, { ...(db.sales.get(row.id) || {}), ...row });
      return null;
    },
    stock_movements(row) {
      if (db.stock_movements.has(row.id)) return null;
      const next = { ...row };
      const apply = row.apply == null ? strict() : row.apply;
      const orphan = ['venda', 'cancelamento'].includes(row.reason) && row.ref && !db.sales.has(row.ref);
      const product = db.products.get(row.product_id) || bySku(row.sku);
      next.apply = apply && !orphan && Boolean(product);
      if (next.apply) {
        next.qty_before = product.stock;
        next.qty_after = row.set_to != null ? row.set_to : product.stock + row.delta;
        next.delta = next.qty_after - next.qty_before;
        product.stock = next.qty_after;
      }
      db.stock_movements.set(row.id, next);
      return null;
    }
  };

  server.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, table, url, body });
    if (server.before) await server.before(method, table);
    if (server.offline) throw new TypeError('sem internet');
    if (method === 'GET') return ok([...db[table].values()].map((row) => ({ ...row })));
    if (method === 'POST') {
      const keys = JSON.stringify(Object.keys(body[0]).sort());
      if (body.some((row) => JSON.stringify(Object.keys(row).sort()) !== keys)) return fail(400, 'All object keys must match');
      // Como no banco: ou entram todas as linhas do envio, ou nenhuma.
      const copy = new Map([...db[table]].map(([id, row]) => [id, { ...row }]));
      const products = new Map([...db.products].map(([id, row]) => [id, { ...row }]));
      const error = body.map((row) => (insert[table] ? insert[table](row)
        : (db[table].set(row.id, { ...(db[table].get(row.id) || {}), ...row }), null))).find(Boolean);
      if (error) {
        db.products = products;
        if (table !== 'products') db[table] = copy;
        return fail(409, error);
      }
      if (server.loseReply) throw new TypeError('a internet caiu antes da resposta');
      return ok(null, 201);
    }
    if (method === 'DELETE') {
      const ids = decodeURIComponent(u.searchParams.get('id')).replace(/^in\.\(|\)$/g, '').split(',').map((s) => s.replace(/"/g, ''));
      ids.forEach((id) => db[table].delete(id));
      return ok(null, 204);
    }
    throw new Error('método inesperado');
  };

  /** Pedido que chega de uma loja, como faz a função apply_order do banco. */
  server.storeOrder = (channel, externalId, sku, qty = 1, unitPrice = 20) => {
    const product = bySku(sku);
    const id = `${channel}_${externalId}`;
    db.sales.set(id, {
      id, sale_at: new Date().toISOString(), channel, channel_id: channel, external_id: externalId, status: 'paid', fulfillment: 'novo',
      items: [{ productId: product.id, sku, name: product.name, qty, unitPrice, cost: 0, fees: 0, profit: 0 }],
      total: qty * unitPrice, profit: 0, stock_applied: true, demo: false
    });
    product.stock -= qty;
    db.stock_movements.set(`m_${id}`, {
      id: `m_${id}`, moved_at: new Date().toISOString(), product_id: product.id, sku, name: product.name, delta: -qty,
      qty_before: product.stock + qty, qty_after: product.stock, reason: channel, ref: id, apply: true, set_to: null
    });
    return id;
  };
  return server;
}
