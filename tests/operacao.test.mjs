import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));

function freshStore() {
  const { window } = makeBrowser();
  const { Store } = window.ERP;
  Store.load();
  Store.clearDemoData();
  return Store;
}

function addProduct(Store, sku, stock, cost = 10) {
  return Store.saveProduct({ sku, name: `Produto ${sku}`, price: 50, cost, stock, minStock: 1 }).product;
}

test('kardex: cadastro, venda, cancelamento e ajuste geram movimentações', () => {
  const Store = freshStore();
  const p = addProduct(Store, 'K-1', 10);
  const sale = Store.registerSale({ channelId: 'loja', items: [{ productId: p.id, qty: 3, unitPrice: 50 }] });
  assert.equal(sale.ok, true);
  Store.cancelSale(sale.sale.id);
  Store.adjustStock(p.id, 8, 'perda', 'caiu da prateleira');
  const moves = plain(Store.movementsFor(p.id)).map((m) => [m.reason, m.delta, m.before, m.after]);
  assert.deepEqual(moves, [
    ['perda', -2, 10, 8],
    ['cancelamento', 3, 7, 10],
    ['venda', -3, 10, 7],
    ['inicial', 10, 0, 10]
  ]);
  assert.equal(Store.movementsFor(p.id)[2].ref, sale.sale.id);
});

test('kardex: editar produto sem mudar estoque não gera movimentação', () => {
  const Store = freshStore();
  const p = addProduct(Store, 'K-2', 4);
  Store.saveProduct({ id: p.id, sku: 'K-2', name: 'Outro nome', price: 60, cost: 10, stock: 4, minStock: 1 });
  assert.equal(Store.movementsFor(p.id).length, 1);
});

test('compra: recebimento soma estoque, custo médio ponderado com frete e kardex', () => {
  const Store = freshStore();
  const p = addProduct(Store, 'C-1', 10, 10); // 10 un a R$10
  const supplier = Store.saveSupplier({ name: 'Fornecedor A', doc: '12.345.678/0001-90' }).supplier;
  const saved = Store.savePurchase({
    supplierId: supplier.id,
    freight: 20,
    items: [{ productId: p.id, sku: 'C-1', name: p.name, qty: 10, unitCost: 12 }]
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.purchase.number, 'PC-0001');
  assert.equal(saved.purchase.total, 140);
  const result = Store.receivePurchase(saved.purchase.id, { launchCash: true });
  assert.equal(result.ok, true);
  // Custo de entrada = 12 + 20/10 = 14 → médio (10*10 + 10*14)/20 = 12
  assert.equal(p.stock, 20);
  assert.equal(p.cost, 12);
  assert.equal(Store.movementsFor(p.id)[0].reason, 'compra');
  assert.equal(result.cashEntry.amount, 140);
  assert.equal(result.cashEntry.category, 'Compra de estoque');
  assert.equal(result.cashEntry.status, 'previsto');
  assert.equal(Store.receivePurchase(saved.purchase.id).ok, false, 'não recebe duas vezes');
  assert.equal(Store.deletePurchase(saved.purchase.id).ok, false, 'recebido não pode ser excluído');
});

test('compra: item fora do catálogo pede confirmação e depois cria o produto', () => {
  const Store = freshStore();
  const saved = Store.savePurchase({ supplierName: 'X', items: [{ sku: 'NOVO-9', name: 'Item novo', qty: 5, unitCost: 3 }] });
  const first = Store.receivePurchase(saved.purchase.id);
  assert.equal(first.needsProducts, true);
  const second = Store.receivePurchase(saved.purchase.id, { createMissing: true });
  assert.equal(second.ok, true);
  const p = Store.state.products.find((x) => x.sku === 'NOVO-9');
  assert.equal(p.stock, 5);
  assert.equal(p.cost, 3);
});

test('pedidos: expedição em lote ignora cancelados e lista de separação soma por SKU', () => {
  const Store = freshStore();
  const a = addProduct(Store, 'P-A', 10);
  const b = addProduct(Store, 'P-B', 10);
  const s1 = Store.registerSale({ channelId: 'loja', items: [{ productId: a.id, qty: 2, unitPrice: 50 }] }).sale;
  const s2 = Store.registerSale({ channelId: 'loja', items: [{ productId: a.id, qty: 1, unitPrice: 50 }, { productId: b.id, qty: 4, unitPrice: 50 }] }).sale;
  const s3 = Store.registerSale({ channelId: 'loja', items: [{ productId: b.id, qty: 1, unitPrice: 50 }] }).sale;
  Store.cancelSale(s3.id);
  assert.equal(s1.fulfillment, 'novo');
  const r = Store.setFulfillment([s1.id, s2.id, s3.id], 'separado');
  assert.equal(r.count, 2);
  const list = plain(Store.pickingList([s1.id, s2.id, s3.id])).map((i) => [i.sku, i.qty]);
  assert.deepEqual(list, [['P-A', 3], ['P-B', 4]]);
});

test('clientes: venda com nome novo cria cliente e soma no histórico', () => {
  const Store = freshStore();
  const a = addProduct(Store, 'CL-1', 10);
  Store.registerSale({ channelId: 'loja', customerName: 'Maria Silva', items: [{ productId: a.id, qty: 1, unitPrice: 50 }] });
  Store.registerSale({ channelId: 'loja', customerName: 'maria silva', items: [{ productId: a.id, qty: 2, unitPrice: 50 }] });
  assert.equal(Store.state.customers.length, 1);
  const stats = Store.customerStats()[0];
  assert.equal(stats.orders, 2);
  assert.equal(stats.total, 150);
  assert.equal(stats.ticket, 75);
});

test('backup inclui as coleções novas e restaura', () => {
  const Store = freshStore();
  addProduct(Store, 'B-1', 3);
  Store.saveCustomer({ name: 'Cliente B' });
  const text = JSON.stringify(Store.buildBackup());
  Store.importBackup(text);
  assert.equal(Store.state.customers.length, 1);
  assert.equal(Store.state.movements.length, 1);
});

test('compra: numeração PC- ignora números de nota fiscal', () => {
  const Store = freshStore();
  Store.savePurchase({ number: 'NF 1234', items: [{ sku: 'A', name: 'A', qty: 1, unitCost: 1 }] });
  const second = Store.savePurchase({ items: [{ sku: 'B', name: 'B', qty: 1, unitCost: 1 }] });
  assert.equal(second.purchase.number, 'PC-0001');
});

test('contagem da prateleira desconta o que já foi vendido e não saiu', () => {
  const Store = freshStore();
  const p = addProduct(Store, 'P-1', 10);
  Store.registerSale({ channelId: 'mercadolivre', items: [{ productId: p.id, qty: 2, unitPrice: 50 }], fulfillment: 'novo' });
  assert.equal(p.stock, 8);
  assert.equal(Store.countShelf(p.id, 9, 'inventario').ok, true);
  assert.equal(p.stock, 7, '9 na prateleira, 2 já têm dono');
  assert.equal(Store.countShelf(p.id, 1.5, 'inventario').ok, false);
});

test('lista de separação mostra as peças do kit, não o kit', () => {
  const Store = freshStore();
  const pomada = addProduct(Store, 'POM', 10);
  const kit = Store.saveProduct({ sku: 'POM-K2', name: 'Kit 2', price: 90, cost: 20, stock: 0, minStock: 0, kit: [{ sku: 'POM', qty: 2 }] }).product;
  const sale = Store.registerSale({ channelId: 'loja', items: [{ productId: kit.id, qty: 3, unitPrice: 90 }] });
  assert.equal(sale.ok, true);
  assert.equal(pomada.stock, 4);
  assert.deepEqual(plain(Store.pickingList([sale.sale.id])).map((i) => [i.sku, i.qty]), [['POM', 6]]);
});

test('dinheiro da loja é esperado 15 dias depois da venda', () => {
  const Store = freshStore();
  const p = addProduct(Store, 'D-1', 5);
  const at = new Date(2026, 11, 10, 12).toISOString();
  const { sale } = Store.registerSale({ channelId: 'shopee', at, cash: 'previsto', items: [{ productId: p.id, qty: 1, unitPrice: 50 }] });
  const entry = Store.state.cashEntries.find((item) => item.id === `cx_${sale.id}`);
  assert.equal(entry.status, 'previsto');
  assert.equal(entry.entryDate, '2026-12-25');
});
