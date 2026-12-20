import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

function freshStore() {
  const { window } = makeBrowser();
  const { Store } = window.ERP;
  Store.load();
  Store.clearDemoData();
  return Store;
}

test('margem: comissão % + tarifa fixa', () => {
  const Store = freshStore();
  const m = Store.priceMargin(100, 40, 'mercadolivre');
  // Padrão ML: 14% + R$ 6,50
  assert.equal(m.commission, 14);
  assert.equal(m.totalFees, 20.5);
  assert.equal(m.profit, 39.5);
  assert.equal(m.marginPct, 39.5);
});

test('importar planilha (mesclar) atualiza SKU existente sem quebrar', () => {
  const Store = freshStore();
  Store.importProducts([{ sku: 'ABC-1', name: 'Produto', cost: 10, price: 30, stock: 5, extraCost: 2 }], { mode: 'merge' });
  // Antes da correção isto lançava "src is not defined".
  const result = Store.importProducts([{ sku: 'abc-1', name: 'Produto novo', cost: 11, price: 31, stock: 7 }], { mode: 'merge' });
  assert.equal(result.ok, true);
  assert.equal(result.updated, 1);
  const p = Store.state.products.find((x) => x.sku === 'ABC-1');
  assert.equal(p.name, 'Produto novo');
  assert.equal(p.extraCost, 2, 'custo extra é preservado quando a planilha não traz a coluna');
});

test('replaceProducts (leitura do banco) preserva id, custo extra e datas', () => {
  const Store = freshStore();
  Store.replaceProducts([{
    id: 'p_remoto', sku: 'X-1', name: 'Remoto', cost: 5, extraCost: 1.5, price: 20, stock: 3,
    createdAt: '2026-01-01T00:00:00.000Z'
  }]);
  const [p] = Store.state.products;
  assert.equal(p.id, 'p_remoto');
  assert.equal(p.extraCost, 1.5);
  assert.equal(p.createdAt, '2026-01-01T00:00:00.000Z');
});

test('vendas canceladas não entram no faturamento do dia', () => {
  const Store = freshStore();
  const now = new Date().toISOString();
  Store.replaceSales([
    { id: 's1', at: now, channel: 'Mercado Livre', channelId: 'mercadolivre', items: [{ name: 'A', qty: 1, unitPrice: 50 }] },
    { id: 's2', at: now, channel: 'Mercado Livre', channelId: 'mercadolivre', status: 'cancelled', items: [{ name: 'B', qty: 1, unitPrice: 70 }] }
  ]);
  assert.equal(Store.todayTotals().revenue, 50);
  assert.equal(Store.todayTotals().orders, 1);
});

test('segredos de marketplace nunca ficam no navegador', () => {
  const Store = freshStore();
  Store.saveMarketplace('mercadolivre', { credentials: { clientId: 'id', clientSecret: 'segredo', accessToken: 'tok' } });
  const cred = Store.state.marketplaces.mercadolivre.credentials;
  assert.equal(cred.clientSecret, '');
  assert.equal(cred.accessToken, '');
});

test('marketplace conectado pelo servidor aparece como conectado', () => {
  const Store = freshStore();
  Store.applyRemoteMarketplaces([{ id: 'mercadolivre', api_connected: true, enabled: true, commission_pct: 12.5, fixed_fee: 6.85, account: 'THE3DIG' }]);
  assert.equal(Store.marketplaceStatus('mercadolivre').key, 'connected');
  assert.equal(Store.state.marketplaces.mercadolivre.credentials.account, 'THE3DIG');
  assert.equal(Store.state.marketplaces.mercadolivre.fees.commissionPct, 12.5);
});
