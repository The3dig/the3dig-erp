import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

// Banco falso que entende o suficiente do PostgREST para os testes.
function fakeSupabase() {
  const db = { products: new Map(), cash_entries: new Map(), sales: new Map(), marketplaces: new Map(), sync_meta: new Map() };
  const calls = [];
  async function fetch(url, init = {}) {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    const method = init.method || 'GET';
    calls.push({ method, table, url, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    assert.equal(init.headers.Authorization, 'Bearer user-token', 'toda chamada usa o token do usuário');
    const ok = (data, status = 200) => ({ ok: true, status, text: async () => (data == null ? '' : JSON.stringify(data)) });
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

function setup() {
  const sb = fakeSupabase();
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
