import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

function setup() {
  const browser = makeBrowser();
  browser.load('assets/js/analytics.js');
  const { Store, Analytics } = browser.window.ERP;
  Store.load();
  Store.clearDemoData();
  return { Store, A: Analytics };
}

const plain = (x) => JSON.parse(JSON.stringify(x));
const day = (n) => new Date(Date.UTC(2026, 11, n, 15)).toISOString();
const sale = (id, at, channel, items, extra = {}) => ({
  id, at, channel, status: 'paid',
  items,
  total: items.reduce((s, i) => s + i.unitPrice * i.qty, 0),
  profit: items.reduce((s, i) => s + (i.profit || 0), 0),
  ...extra
});

test('resumo e por canal ignoram vendas canceladas', () => {
  const { A } = setup();
  const sales = [
    sale('1', day(10), 'WhatsApp', [{ sku: 'A', qty: 2, unitPrice: 50, profit: 40, cost: 50, fees: 10 }]),
    sale('2', day(11), 'Mercado Livre', [{ sku: 'B', qty: 1, unitPrice: 30, profit: 5, cost: 15, fees: 10 }]),
    sale('3', day(11), 'Mercado Livre', [{ sku: 'B', qty: 9, unitPrice: 30, profit: 50 }], { status: 'cancelled' })
  ];
  const s = A.summary(sales);
  assert.equal(s.revenue, 130);
  assert.equal(s.profit, 45);
  assert.equal(s.orders, 2);
  assert.equal(s.averageTicket, 65);
  assert.deepEqual(plain(A.byChannel(sales).map((c) => [c.channel, c.revenue])), [['WhatsApp', 100], ['Mercado Livre', 30]]);
});

test('curva ABC: item que cruza 80% ainda é A', () => {
  const { A } = setup();
  const sales = [
    sale('1', day(1), 'X', [{ sku: 'TOP', qty: 1, unitPrice: 70 }]),
    sale('2', day(1), 'X', [{ sku: 'MID', qty: 1, unitPrice: 20 }]),
    sale('3', day(1), 'X', [{ sku: 'LOW1', qty: 1, unitPrice: 6 }]),
    sale('4', day(1), 'X', [{ sku: 'LOW2', qty: 1, unitPrice: 4 }])
  ];
  const abc = A.abcCurve(sales);
  assert.deepEqual(plain(abc.map((r) => [r.sku, r.class])), [['TOP', 'A'], ['MID', 'A'], ['LOW1', 'B'], ['LOW2', 'C']]);
  assert.equal(abc[3].cumulativePct, 100);
});

test('previsão de ruptura e sugestão de compra', () => {
  const { A } = setup();
  const now = day(31);
  const products = [
    { id: 'a', sku: 'A', name: 'Gira rápido', stock: 10, cost: 5 },
    { id: 'b', sku: 'B', name: 'Gira devagar', stock: 100, cost: 2 },
    { id: 'c', sku: 'C', name: 'Esgotado', stock: 0, cost: 1 },
    { id: 'd', sku: 'D', name: 'Sem venda', stock: 7, cost: 3 }
  ];
  const sales = [
    sale('1', day(15), 'X', [{ sku: 'A', qty: 60, unitPrice: 1 }]), // 2/dia
    sale('2', day(20), 'X', [{ sku: 'B', qty: 30, unitPrice: 1 }]), // 1/dia
    sale('3', day(25), 'X', [{ sku: 'C', qty: 3, unitPrice: 1 }])
  ];
  const cov = A.stockCoverage(products, sales, { now, windowDays: 30, leadTimeDays: 15, coverDays: 30 });
  const bySku = Object.fromEntries(cov.map((r) => [r.sku, r]));
  assert.equal(bySku.A.daysLeft, 5);
  assert.equal(bySku.A.risk, 'critico');
  assert.equal(bySku.A.suggestion, 80); // 2/dia × 45 dias − 10
  assert.equal(bySku.A.suggestionCost, 400);
  assert.equal(bySku.B.daysLeft, 100);
  assert.equal(bySku.B.risk, 'ok');
  assert.equal(bySku.C.risk, 'ruptura');
  assert.equal(bySku.D, undefined, 'sem venda não entra na previsão');
  assert.deepEqual(plain(A.deadStock(products, sales, { now, days: 60 }).map((r) => [r.sku, r.capital])), [['D', 21]]);
});

test('registrar venda baixa estoque, calcula lucro e desconto; cancelar devolve', () => {
  const { Store } = setup();
  Store.importProducts([
    { sku: 'P1', name: 'Produto 1', cost: 10, price: 30, stock: 5 },
    { sku: 'P2', name: 'Produto 2', cost: 4, price: 10, stock: 1 }
  ], { mode: 'merge' });
  const p1 = Store.state.products.find((p) => p.sku === 'P1');
  const p2 = Store.state.products.find((p) => p.sku === 'P2');

  const blocked = Store.registerSale({ channelId: 'whatsapp', items: [{ productId: p2.id, qty: 2, unitPrice: 10 }] });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.needsConfirm, true);
  assert.equal(p2.stock, 1, 'nada muda quando bloqueia');

  const r = Store.registerSale({
    channelId: 'whatsapp',
    items: [{ productId: p1.id, qty: 2, unitPrice: 30 }, { productId: p2.id, qty: 1, unitPrice: 10 }],
    discount: 7,
    note: 'Cliente Ana'
  });
  assert.equal(r.ok, true);
  assert.equal(r.sale.total, 63);
  assert.equal(r.sale.channel, 'WhatsApp');
  assert.equal(r.sale.note, 'Cliente Ana');
  assert.equal(r.sale.items[0].unitPrice, 27); // 10% de desconto distribuído
  assert.equal(r.sale.profit, 63 - 24);
  assert.equal(p1.stock, 3);
  assert.equal(p2.stock, 0);

  const ml = Store.registerSale({ channelId: 'mercadolivre', items: [{ productId: p1.id, qty: 1, unitPrice: 100 }] });
  assert.equal(ml.sale.items[0].fees, 19.35, 'canal com taxa: 12,5% + R$ 6,85');

  const c = Store.cancelSale(r.sale.id);
  assert.equal(c.ok, true);
  assert.equal(p1.stock, 4);
  assert.equal(p2.stock, 1);
  assert.equal(Store.cancelSale(r.sale.id).ok, false, 'não cancela duas vezes');
});

test('desconto rateado não gera diferença de centavos no total', () => {
  const { Store } = setup();
  Store.importProducts([
    { sku: 'A', name: 'A', cost: 9.98, price: 23.9, stock: 10 },
    { sku: 'B', name: 'B', cost: 3.99, price: 17.9, stock: 10 }
  ], { mode: 'merge' });
  const [a, b] = ['A', 'B'].map((sku) => Store.state.products.find((p) => p.sku === sku));
  const r = Store.registerSale({ channelId: 'whatsapp', items: [{ productId: a.id, qty: 1, unitPrice: 23.9 }, { productId: b.id, qty: 3, unitPrice: 17.9 }], discount: 5 });
  assert.equal(r.sale.total, 72.6);
  assert.equal(r.sale.profit, 50.65);
});
