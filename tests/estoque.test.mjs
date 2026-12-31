import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';
import { fakeEngine } from './helpers/motor.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));
const item = (sku, extra = {}) => ({ sku, name: `Produto ${sku}`, cost: 10, price: 30, stock: 5, ...extra });

/** Um aparelho com o ERP aberto, ligado ao banco falso. */
async function device(server) {
  const browser = makeBrowser({ fetch: server.fetch });
  browser.load('assets/js/supabase-sync.js');
  const { Store, SupabaseSync: Sync } = browser.window.ERP;
  Store.load();
  Store.clearDemoData();
  await Sync.autoPull();
  Store.onChange(() => Sync._internals.markDirty());
  return { Store, Sync, storage: browser.storage, find: (sku) => Store.findBySku(sku), save: () => Sync.autoPush() };
}

async function shop(products, options) {
  const server = fakeEngine(options);
  const a = await device(server);
  products.forEach((p) => {
    const saved = a.Store.saveProduct(p);
    assert.ok(saved.ok, JSON.stringify(saved.errors || saved.error || ''));
  });
  assert.ok((await a.save()).ok);
  return { server, a, stock: (sku) => [...server.db.products.values()].find((p) => p.sku === sku).stock };
}

test('produto sobe sem a quantidade; quem conta é a movimentação', async () => {
  const { server, a, stock } = await shop([item('A')]);
  const sent = server.calls.find((c) => c.method === 'POST' && c.table === 'products').body[0];
  assert.equal('stock' in sent, false);
  assert.equal(stock('A'), 5, 'cadastro com 5 chega como 5');

  a.Store.registerSale({ channelId: 'whatsapp', items: [{ productId: a.find('A').id, qty: 2, unitPrice: 30 }] });
  await a.save();
  assert.equal(stock('A'), 3);
  assert.equal(a.find('A').stock, 3);
  await a.save();
  await a.Sync.autoPull();
  assert.equal(stock('A'), 3, 'enviar de novo não baixa de novo');
  assert.equal(a.find('A').stock, 3);
});

test('dois aparelhos: tela velha não apaga a venda do outro', async () => {
  const { server, a, stock } = await shop([item('A')]);
  const b = await device(server);
  assert.equal(b.find('A').stock, 5);

  a.Store.registerSale({ channelId: 'loja', items: [{ productId: a.find('A').id, qty: 1, unitPrice: 30 }] });
  await a.save();
  // B ainda mostra 5, muda o preço e vende uma também.
  b.Store.saveProduct({ ...b.find('A'), price: 35, stock: undefined });
  b.Store.stepStock(b.find('A').id, -1);
  await b.save();
  assert.equal(stock('A'), 3, 'as duas baixas valem');
  assert.equal(b.find('A').stock, 3, 'B passa a mostrar o número certo logo depois de enviar');
  await a.Sync.autoPull();
  assert.equal(a.find('A').stock, 3);
  assert.equal(a.find('A').price, 35);
});

test('contagem vale o número contado, não a diferença', async () => {
  const { server, a, stock } = await shop([item('A')]);
  const b = await device(server);
  server.storeOrder('shopee', 'P1', 'A', 2); // banco: 3; a tela de B ainda mostra 5
  b.Store.adjustStock(b.find('A').id, 4, 'inventario', '');
  await b.save();
  assert.equal(stock('A'), 4);
  await a.Sync.autoPull();
  assert.equal(a.find('A').stock, 4);
});

test('venda feita sem internet entra depois, uma vez só', async () => {
  const { server, a, stock } = await shop([item('A')]);
  server.offline = true;
  a.Store.registerSale({ channelId: 'loja', items: [{ productId: a.find('A').id, qty: 1, unitPrice: 30 }] });
  assert.equal((await a.save()).ok, false);
  assert.equal(a.Sync.hasPendingPush(), true);
  assert.equal(a.find('A').stock, 4, 'no aparelho já baixou');

  // Volta a internet, mas a resposta do banco se perde: o aparelho tem que tentar de novo sem baixar em dobro.
  server.offline = false;
  server.loseReply = true;
  assert.equal((await a.save()).ok, false);
  server.loseReply = false;
  assert.equal((await a.Sync.autoPull()).ok, true);
  assert.equal(stock('A'), 4);
  assert.equal(a.find('A').stock, 4);
  assert.equal(server.db.sales.size, 1);
  assert.equal(a.Sync.hasPendingPush(), false);
});

test('sem internet, contou e depois vendeu: chega ao banco na mesma ordem', async () => {
  const { a, stock } = await shop([item('A')]);
  a.Store.adjustStock(a.find('A').id, 9, 'inventario', '');
  a.Store.registerSale({ channelId: 'loja', items: [{ productId: a.find('A').id, qty: 1, unitPrice: 30 }] });
  await a.save();
  assert.equal(stock('A'), 8);
});

test('venda feita enquanto outra está sendo enviada: a baixa nunca vai sem a venda', async () => {
  const { server, a, stock } = await shop([item('A')]);
  const sell = () => a.Store.registerSale({ channelId: 'loja', items: [{ productId: a.find('A').id, qty: 1, unitPrice: 30 }] });
  sell();
  let once = true;
  server.before = async (method, table) => {
    if (once && method === 'POST' && table === 'sales') {
      once = false;
      sell();
    }
  };
  await a.save();
  assert.equal(stock('A'), 3);
  assert.deepEqual([...server.db.stock_movements.values()].map((m) => m.apply), [true, true, true]);
});

test('duas abas: a leitura de uma não apaga o que a outra acabou de fazer', async () => {
  const { server, a, stock } = await shop([item('A')]);
  let once = true;
  server.before = async (method, table) => {
    if (once && method === 'GET' && table === 'sales') {
      once = false;
      // A outra aba grava no mesmo aparelho e ainda não enviou.
      const key = 'the3dig.erp.v1';
      const data = JSON.parse(a.storage.get(key));
      data.products[0].stock = 4;
      data.movements.unshift({ ...data.movements[0], id: 'mv_outra_aba', delta: -1, setTo: null, reason: 'perda', at: new Date().toISOString() });
      a.storage.set(key, JSON.stringify(data));
      a.storage.set('the3dig.sync.pending', '1');
      a.Sync._internals.onOtherTab({ key, newValue: a.storage.get(key) });
    }
  };
  await a.Sync.autoPull();
  assert.equal(stock('A'), 4);
  assert.equal(a.find('A').stock, 4);
});

test('mudança feita durante uma leitura não se perde', async () => {
  const { server, a, stock } = await shop([item('A')]);
  server.storeOrder('shopee', 'P1', 'A', 1); // banco: 4
  let once = true;
  server.before = async (method, table) => {
    if (once && method === 'GET' && table === 'sales') {
      once = false;
      a.Store.stepStock(a.find('A').id, -1);
    }
  };
  const result = await a.Sync.autoPull();
  server.before = null;
  assert.ok(result.ok);
  assert.equal(stock('A'), 3);
  assert.equal(a.find('A').stock, 3);
});

test('uma linha recusada não segura as outras nem apaga uma venda', async () => {
  const { server, a, stock } = await shop([item('A')]);
  const b = await device(server);
  a.Store.saveProduct(item('NOVO', { name: 'Criado no A' }));
  await a.save();
  // B não sabe do SKU novo, cria outro igual e ainda registra uma venda.
  b.Store.saveProduct(item('NOVO', { name: 'Criado no B' }));
  b.Store.registerSale({ channelId: 'loja', items: [{ productId: b.find('A').id, qty: 1, unitPrice: 30 }] });
  const result = await b.save();
  assert.equal(result.ok, true);
  assert.deepEqual(plain(result.rejected).map((r) => r.label), ['Produto NOVO']);
  assert.equal(stock('A'), 4, 'a venda entrou');
  await b.Sync.autoPull();
  assert.equal(b.find('NOVO').name, 'Criado no A');
  assert.equal(b.Store.state.sales.length, 1);
});

test('kit: vender baixa os componentes, aqui e no banco', async () => {
  const { a, stock } = await shop([item('POM', { stock: 5 }), item('KIT', { stock: 0, kit: [{ sku: 'pom', qty: 2 }] })]);
  assert.equal(a.find('KIT').stock, 2, 'dá para montar 2');
  a.Store.registerSale({ channelId: 'loja', items: [{ productId: a.find('KIT').id, qty: 1, unitPrice: 50 }] });
  assert.equal(a.find('POM').stock, 3);
  assert.equal(a.find('KIT').stock, 1);
  await a.save();
  assert.equal(stock('POM'), 3);
  assert.equal(a.find('KIT').stock, 1);
  assert.equal(a.Store.updateStock(a.find('KIT').id, 9).ok, false, 'ninguém digita estoque de kit');
  const refused = a.Store.saveProduct(item('KK', { kit: [{ sku: 'KIT', qty: 1 }] }));
  assert.ok(refused.errors.kit, 'kit dentro de kit é recusado');
  assert.ok(a.Store.saveProduct(item('KX', { kit: [{ sku: 'NADA', qty: 1 }] })).errors.kit, 'componente tem que existir');
});

test('vendeu sem ter: aparece negativo e no topo dos avisos', async () => {
  const { server, a } = await shop([item('A', { stock: 1 }), item('Z', { stock: 0 })]);
  server.storeOrder('mercadolivre', '1', 'A', 1);
  server.storeOrder('shopee', '2', 'A', 1);
  const result = await a.Sync.autoPull();
  assert.equal(a.find('A').stock, -1);
  assert.equal(result.newSales.length, 2);
  assert.deepEqual(plain(a.Store.stockAlerts()).map((x) => `${x.product.sku}:${x.level}`), ['A:negativo', 'Z:zerado']);
  assert.equal(a.Store.inventorySummary().units, 0, 'negativo não diminui o total de peças');
});

test('avisa venda nova e cancelada, mas não na primeira leitura nem quando o pedido só mudou de nome', async () => {
  const { server, a } = await shop([item('A')]);
  server.storeOrder('mercadolivre', '777', 'A');
  const b = await device(server);
  assert.equal(b.Store.state.sales.length, 1);
  const first = await a.Sync.autoPull();
  assert.deepEqual(plain(first.newSales).map((s) => s.externalId), ['777']);
  assert.equal((await a.Sync.autoPull()).changed, false, 'nada novo: a tela nem precisa redesenhar');

  const sale = server.db.sales.get('mercadolivre_777');
  server.db.sales.delete('mercadolivre_777');
  server.db.sales.set('outro_777', { ...sale, id: 'outro_777' });
  assert.equal((await a.Sync.autoPull()).newSales.length, 0);
  server.db.sales.get('outro_777').status = 'cancelled';
  assert.equal((await a.Sync.autoPull()).cancelledSales.length, 1);
});

test('banco muda de versão: nada é reenviado à toa e o estoque continua certo', async () => {
  const { server, a, stock } = await shop([item('A'), item('B')], { level: 4 });
  assert.equal(server.calls.find((c) => c.method === 'POST' && c.table === 'products').body[0].stock, 5, 'banco antigo recebe a quantidade');
  a.Store.stepStock(a.find('A').id, -1);
  await a.save();
  assert.equal(stock('A'), 4);

  server.db.sync_meta.get('the3dig').schema_version = 5;
  await a.Sync.autoPull();
  assert.equal(a.Sync.hasEngine(), true);
  server.calls.length = 0;
  a.Store.stepStock(a.find('A').id, -1);
  await a.save();
  assert.equal(server.calls.filter((c) => c.method === 'POST' && c.table === 'products').length, 0, 'só a movimentação vai');
  assert.equal(stock('A'), 3);
  assert.equal(stock('B'), 5);
});

test('aparelho novo não envia nada antes de ler o banco', async () => {
  const { server } = await shop([item('A')]);
  const browser = makeBrowser({ fetch: server.fetch });
  browser.load('assets/js/supabase-sync.js');
  const { Store, SupabaseSync: Sync } = browser.window.ERP;
  Store.load(); // catálogo de demonstração
  server.calls.length = 0;
  await Sync.autoPush();
  assert.equal(server.calls.filter((c) => c.method === 'POST').length, 0);
  assert.deepEqual(plain(Store.state.products).map((p) => p.sku), ['A']);
});

test('vendas de exemplo somem da tela mas ninguém apaga do banco', async () => {
  const { server, a } = await shop([item('A')]);
  server.db.sales.set('s_demo', { id: 's_demo', sale_at: new Date().toISOString(), channel: 'Shopee', items: [{ sku: 'A', name: 'A', qty: 1, unitPrice: 5 }], total: 5, status: 'paid', demo: true });
  await a.Sync.autoPull();
  assert.equal(a.Store.state.sales.length, 1, 'sem venda de verdade, o exemplo aparece');
  server.storeOrder('shopee', '1', 'A');
  await a.Sync.autoPull();
  assert.deepEqual(plain(a.Store.state.sales).map((s) => s.id), ['shopee_1']);
  a.Store.stepStock(a.find('A').id, 1);
  await a.save();
  assert.equal(server.db.sales.has('s_demo'), true);
});

test('pedido digitado que já tinha entrado pela loja não baixa duas vezes', async () => {
  const { server, a, stock } = await shop([item('A')]);
  server.storeOrder('shopee', '26XYZ', 'A');
  const sale = { channelId: 'shopee', externalId: ' #26XYZ ', items: [{ productId: a.find('A').id, qty: 1, unitPrice: 30 }], cash: 'previsto' };
  assert.equal(a.Store.registerSale(sale).ok, true, 'a tela ainda não sabia');
  await a.save();
  assert.equal(stock('A'), 4);
  await a.Sync.autoPull();
  assert.equal(a.find('A').stock, 4);
  assert.equal(a.Store.state.sales.length, 1);
  assert.match(a.Store.registerSale(sale).error, /já está no ERP/);

  const id = server.storeOrder('mercadolivre', '2000001', 'A');
  server.db.sales.get(id).aliases = ['2000009'];
  await a.Sync.autoPull();
  assert.match(a.Store.registerSale({ ...sale, channelId: 'mercadolivre', externalId: '2000009' }).error, /já está no ERP/, 'o número do carrinho é o mesmo pedido');
});

test('peça reservada para um pedido não pago: aparece e não se vende sem querer', async () => {
  const { server, a } = await shop([item('A'), item('KIT', { stock: 0, kit: [{ sku: 'A', qty: 2 }] })]);
  [...server.db.products.values()].find((p) => p.sku === 'A').reserved = 4;
  await a.Sync.autoPull();
  assert.deepEqual([a.find('A').stock, a.find('A').reserved, a.Store.freeStock(a.find('A')), a.Store.freeStock(a.find('KIT'))], [5, 4, 1, 0]);
  const sale = { channelId: 'loja', items: [{ productId: a.find('A').id, qty: 2, unitPrice: 30 }] };
  const out = a.Store.registerSale(sale);
  assert.equal(out.needsConfirm, true);
  assert.match(out.error, /A \(tem 1 e mais 4 reservadas, esperando pagamento, precisa de 2\)/);
  assert.equal(a.Store.registerSale({ ...sale, allowNegative: true }).ok, true);
});

/* ---------- regras do aparelho, sem banco ---------- */

function freshStore() {
  const { window } = makeBrowser();
  const { Store } = window.ERP;
  Store.load();
  Store.clearDemoData();
  Store.setLedger(true);
  return Store;
}

test('editar o cadastro sem tocar na quantidade não mexe no estoque', () => {
  const Store = freshStore();
  const p = Store.saveProduct(item('A')).product;
  const count = Store.movementsFor(p.id).length;
  Store.stepStock(p.id, -1);
  Store.saveProduct({ id: p.id, sku: 'A', name: 'Outro nome', price: 30, cost: 10 });
  assert.equal(p.stock, 4);
  assert.equal(p.name, 'Outro nome');
  assert.equal(Store.movementsFor(p.id).length, count + 1);
});

test('planilha sem a coluna de estoque não zera nada', () => {
  const Store = freshStore();
  const p = Store.saveProduct(item('A')).product;
  const result = Store.importProducts([{ sku: 'A', name: 'A', price: 40, cost: 11 }], { mode: 'merge' });
  assert.equal(result.updated, 1);
  assert.equal(p.price, 40);
  assert.equal(p.stock, 5);
  Store.importProducts([{ sku: 'A', name: 'A', price: 40, cost: 11, stock: 0 }], { mode: 'merge' });
  assert.equal(p.stock, 0, 'com a coluna, zero é zero');
});

test('situação sai da frente do nome e tira o produto dos avisos', () => {
  const Store = freshStore();
  Store.replaceProducts([{ id: 'p1', sku: 'V', name: '[DESCONTINUADO] Vela', price: 5, stock: 0 }]);
  const p = Store.findBySku('v');
  assert.equal(p.name, 'Vela');
  assert.equal(p.situation, 'descontinuado');
  assert.equal(Store.stockAlerts().length, 0);
  assert.equal(Store.catalogIssues().missingCost.length, 0);
});

test('trocar o SKU acompanha nos kits', () => {
  const Store = freshStore();
  const p = Store.saveProduct(item('POM')).product;
  const kit = Store.saveProduct(item('KIT', { kit: [{ sku: 'POM', qty: 2 }] })).product;
  Store.saveProduct({ ...p, sku: 'POM-9', stock: undefined });
  assert.deepEqual(plain(kit.kit), [{ sku: 'POM-9', qty: 2 }]);
  assert.equal(kit.stock, 2);
});

test('caixa: loja entra a receber sem a taxa, venda direta entra cheia, cancelar tira', () => {
  const Store = freshStore();
  const p = Store.saveProduct(item('A')).product;
  const line = [{ productId: p.id, qty: 1, unitPrice: 30 }];
  const market = Store.registerSale({ channelId: 'shopee', items: line, cash: 'previsto' }).sale;
  const direct = Store.registerSale({ channelId: 'whatsapp', items: line, cash: 'realizado' }).sale;
  const cash = Store.cashSummary();
  assert.equal(cash.receivable, Store.saleNet(market));
  assert.ok(cash.receivable < 30 && cash.receivable > 0);
  assert.equal(cash.balance, 30);
  assert.equal(Store.cancelSale(direct.id).cash.amount, 30);
  assert.equal(Store.cashSummary().balance, 0);
  assert.equal(p.stock, 4, 'cancelar devolve');
  Store.cancelSale(market.id, { restock: false });
  assert.equal(p.stock, 4, 'peça que não voltou não é devolvida');
});

test('à venda × na prateleira: vendido e não enviado continua contado na prateleira', () => {
  const Store = freshStore();
  const p = Store.saveProduct(item('POM')).product;
  const kit = Store.saveProduct(item('KIT', { kit: [{ sku: 'POM', qty: 2 }] })).product;
  const sale = Store.registerSale({ channelId: 'loja', items: [{ productId: kit.id, qty: 1, unitPrice: 50 }] }).sale;
  assert.equal(p.stock, 3);
  assert.equal(Store.reservations().get('POM'), 2);
  assert.deepEqual(plain(Store.salesToShip()).map((s) => s.id), [sale.id]);
  Store.setFulfillment(sale.id, 'enviado');
  assert.equal(Store.reservations().size, 0);
});

test('perda soma com o que veio no meio-tempo; contagem fixa', () => {
  const Store = freshStore();
  const p = Store.saveProduct(item('A')).product;
  Store.adjustStock(p.id, 3, 'perda', 'quebrou');
  assert.deepEqual([Store.movementsFor(p.id)[0].delta, Store.movementsFor(p.id)[0].setTo], [-2, null]);
  Store.adjustStock(p.id, 3, 'inventario', 'conferi');
  assert.deepEqual([Store.movementsFor(p.id)[0].delta, Store.movementsFor(p.id)[0].setTo], [0, 3], 'contagem que bateu também fica registrada');
});
