import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

// Banco falso que entende o suficiente do PostgREST para os testes.
function fakeSupabase({ legacy = false } = {}) {
  const db = { products: new Map(), cash_entries: new Map(), sales: new Map(), marketplaces: new Map(), sync_meta: new Map() };
  if (!legacy) ['stock_movements', 'customers', 'suppliers', 'purchases'].forEach((t) => { db[t] = new Map(); });
  const calls = [];
  async function fetch(url, init = {}) {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    const method = init.method || 'GET';
    calls.push({ method, table, url, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    assert.equal(init.headers.Authorization, 'Bearer user-token', 'toda chamada usa o token do usuário');
    const ok = (data, status = 200) => ({ ok: true, status, text: async () => (data == null ? '' : JSON.stringify(data)) });
    if (!db[table]) return { ok: false, status: 404, statusText: 'Not Found', text: async () => '{"code":"PGRST205"}' };
    if (method === 'GET') {
      return ok([...db[table].values()]);
    }
    if (method === 'POST') {
      JSON.parse(init.body).forEach((row) => db[table].set(row.id, { ...(db[table].get(row.id) || {}), ...row }));
      return ok(null, 201);
    }
    if (method === 'DELETE') {
      const ids = decodeURIComponent(u.searchParams.get('id')).replace(/^in\.\(|\)$/g, '').split(',').map((s) => s.replace(/"/g, ''));
      ids.forEach((id) => db[table].delete(id));
      return ok(null, 204);
    }
    throw new Error('método inesperado');
  }
  return { db, calls, fetch };
}

function setup(opts) {
  const sb = fakeSupabase(opts);
  const browser = makeBrowser({ fetch: sb.fetch });
  browser.load('assets/js/supabase-sync.js');
  const { Store, SupabaseSync } = browser.window.ERP;
  Store.load();
  Store.clearDemoData();
  return { ...sb, Store, Sync: SupabaseSync };
}

const product = (sku, extra = {}) => ({ sku, name: `Produto ${sku}`, cost: 10, price: 30, stock: 5, ...extra });

test('envia só o que mudou desde a última sincronização', async () => {
  const { Store, Sync, calls } = setup();
  Store.importProducts([product('A'), product('B')], { mode: 'merge' });
  await Sync.pushAll();
  const first = calls.filter((c) => c.method === 'POST' && c.table === 'products').pop();
  assert.equal(first.body.length, 2);

  calls.length = 0;
  Store.updateStock(Store.state.products.find((p) => p.sku === 'B').id, 9);
  await Sync.pushAll();
  const second = calls.filter((c) => c.method === 'POST' && c.table === 'products');
  assert.equal(second.length, 1);
  assert.deepEqual(second[0].body.map((r) => r.sku), ['B']);
});

test('excluir produto no ERP apaga no banco', async () => {
  const { Store, Sync, db } = setup();
  Store.importProducts([product('A'), product('B'), product('C')], { mode: 'merge' });
  await Sync.pushAll();
  assert.equal(db.products.size, 3);
  Store.deleteProduct(Store.state.products.find((p) => p.sku === 'B').id);
  await Sync.pushAll();
  assert.deepEqual([...db.products.values()].map((p) => p.sku).sort(), ['A', 'C']);
});

test('trava de segurança: não apaga em massa se os dados locais sumirem', async () => {
  const { Store, Sync, db } = setup();
  Store.importProducts(Array.from({ length: 20 }, (_, i) => product(`P${i}`)), { mode: 'merge' });
  await Sync.pushAll();
  Store.replaceProducts([]); // simula dados locais corrompidos/limpos
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    await Sync.pushAll();
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(db.products.size, 20, 'nada foi apagado');
});

test('leitura do banco preserva custo extra e não reenvia tudo depois', async () => {
  const { Store, Sync, db, calls } = setup();
  db.products.set('p1', {
    id: 'p1', sku: 'R-1', name: 'Remoto', cost: 4, extra_cost: 2.5, price: 19.9, stock: 8, min_stock: 1,
    competition_price: null, competition_url: '', channel: 'mercadolivre', channel_prices: {}, demo: false,
    created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-02T10:00:00.000Z'
  });
  await Sync.pullAll();
  const p = Store.state.products[0];
  assert.equal(p.id, 'p1');
  assert.equal(p.extraCost, 2.5);

  calls.length = 0;
  await Sync.pushAll();
  assert.equal(calls.filter((c) => c.method === 'POST' && c.table === 'products').length, 0, 'nada mudou, nada enviado');
});

test('envio de marketplaces não sobrescreve conexão feita pelo servidor', async () => {
  const { Store, Sync, calls } = setup();
  await Sync.pushAll();
  const row = calls.find((c) => c.method === 'POST' && c.table === 'marketplaces').body[0];
  assert.deepEqual(Object.keys(row).sort(), ['commission_pct', 'enabled', 'fixed_fee', 'id']);
  assert.ok(Store);
});

test('anexos: aceita formato novo e URLs públicas antigas', () => {
  const { Sync } = setup();
  assert.equal(Sync.receiptPath('storage:cash/c1/1-nota.pdf'), 'cash/c1/1-nota.pdf');
  assert.equal(
    Sync.receiptPath('https://x.supabase.co/storage/v1/object/public/cash-receipts/cash/c1/1-nota%20fiscal.pdf'),
    'cash/c1/1-nota fiscal.pdf'
  );
  assert.equal(Sync.receiptPath('https://outro-site.com/a.pdf'), null);
});

test('kardex, clientes e compras sobem e voltam do banco', async () => {
  const { Store, Sync, db } = setup();
  const p = Store.saveProduct(product('KX-1')).product;
  Store.adjustStock(p.id, 2, 'perda', 'quebrou');
  Store.saveCustomer({ name: 'Cliente Z', phone: '11 9999' });
  Store.savePurchase({ supplierName: 'F', items: [{ productId: p.id, sku: 'KX-1', name: p.name, qty: 3, unitCost: 9 }] });
  await Sync.pushAll();
  assert.equal(db.stock_movements.size, 2);
  const row = [...db.stock_movements.values()].find((r) => r.reason === 'perda');
  assert.equal(row.qty_before, 5);
  assert.equal(row.qty_after, 2);
  assert.equal(row.product_id, p.id);
  assert.equal(db.customers.size, 1);
  assert.equal([...db.purchases.values()][0].items.length, 1);
  // Movimento criado no servidor (ex.: venda do Mercado Livre) aparece no aparelho.
  db.stock_movements.set('m_srv', { id: 'm_srv', moved_at: new Date().toISOString(), product_id: p.id, sku: 'KX-1', delta: -1, qty_before: 2, qty_after: 1, reason: 'mercadolivre' });
  await Sync.pullAll();
  assert.equal(Store.movementsFor(p.id).length, 3);
  assert.equal(Store.state.customers[0].phone, '11 9999');
  assert.equal(Store.state.purchases.length, 1);
});

test('banco sem as tabelas novas (migração antiga) não trava a sincronização', async () => {
  const { Store, Sync, db } = setup({ legacy: true });
  Store.saveProduct(product('OLD-1'));
  Store.saveCustomer({ name: 'Sem tabela' });
  await Sync.pushAll();
  assert.equal(db.products.size, 1);
  await Sync.pullAll();
  assert.equal(Store.state.products.length, 1);
});

test('aviso das lojas: chega pelo tempo real e, sem ele, junto com a leitura de sempre', async () => {
  const sb = fakeSupabase();
  const { window, load } = makeBrowser({ fetch: sb.fetch });
  const timers = [];
  const heard = new Map();
  const channel = { on: (_, { table }, handler) => { heard.set(table, handler); return channel; }, subscribe: () => {} };
  Object.assign(window, { setInterval: () => 0, addEventListener: () => {}, setTimeout: (work) => timers.push(work) });
  window.ERP.Auth.client = { channel: () => channel };
  load('assets/js/supabase-sync.js');
  const { Store, SupabaseSync } = window.ERP;
  Store.load();
  Store.clearDemoData();
  let warned = 0;
  await SupabaseSync.start({ onWarnings: () => { warned += 1; } });
  assert.equal(warned, 1);
  await SupabaseSync.refresh(['products']);
  assert.equal(warned, 1, 'leitura de uma tabela só não traz aviso');
  const waiting = timers.length;
  heard.get('store_warnings')({});
  assert.deepEqual([warned, timers.length], [2, waiting], 'e o aviso não faz reler o resto');
});
