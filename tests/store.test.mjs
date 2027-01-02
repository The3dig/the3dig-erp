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
  // Padrão ML: 12,5% + R$ 6,85
  assert.equal(m.commission, 12.5);
  assert.equal(m.totalFees, 19.35);
  assert.equal(m.profit, 40.65);
  assert.equal(m.marginPct, 40.65);

  // A margem usa a mesma faixa de preço do simulador de compra.
  assert.equal(Store.priceMargin(28.9, 9.98, "tiktok").totalFees, 8.62); // 16% + R$ 4
  assert.equal(Store.priceMargin(60, 20, "tiktok").totalFees, 13.2);     // 12% + R$ 6
  assert.equal(Store.priceMargin(90, 20, "shopee").totalFees, 28.6);     // 14% + R$ 16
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

test('cartão da loja: vendas e lucro de hoje, 7, 15 e 30 dias', () => {
  const Store = freshStore();
  const daysAgo = (days, hour) => {
    const date = new Date();
    date.setDate(date.getDate() - days);
    date.setHours(hour, 0, 0, 0);
    return date.toISOString();
  };
  let n = 0;
  const sale = (at, channelId, unitPrice, extra = {}) => ({
    id: `v${n += 1}`, at, channel: channelId, channelId, items: [{ name: 'A', qty: 1, unitPrice, fees: 5, cost: 5, profit: unitPrice - 10 }], ...extra
  });
  Store.replaceSales([
    sale(daysAgo(0, 0), 'mercadolivre', 20),
    sale(daysAgo(6, 0), 'mercadolivre', 30),      // primeiro minuto do 7º dia: entra
    sale(daysAgo(7, 23), 'mercadolivre', 40),     // um dia antes: só em 15
    sale(daysAgo(29, 0), 'mercadolivre', 50),
    sale(daysAgo(30, 23), 'mercadolivre', 999),   // fora dos 30
    sale(daysAgo(2, 12), 'shopee', 70),           // outra loja
    sale(daysAgo(1, 12), 'mercadolivre', 888, { status: 'cancelled' })
  ]);
  const card = (days) => { const c = Store.channelDashboard('mercadolivre', days); return [c.orders, c.revenue, c.cost, c.fees, c.profit]; };
  assert.deepEqual(card(1), [1, 20, 5, 5, 10]);
  assert.deepEqual(card(7), [2, 50, 10, 10, 30]);
  assert.deepEqual(card(15), [3, 90, 15, 15, 60]);
  assert.deepEqual(card(30), [4, 140, 20, 20, 100]);
  assert.deepEqual(card(undefined), card(1), 'sem escolher nada, é o dia de hoje');
  assert.equal(Store.channelDashboard('shopee', 7).revenue, 70);
  assert.equal(Store.channelDashboard('mercadolivre', 30).noProfit, 0);

  // Venda de produto sem custo: entra no valor vendido e o cartão avisa que o lucro está incompleto.
  Store.replaceSales([
    sale(daysAgo(0, 9), 'mercadolivre', 20),
    sale(daysAgo(0, 9), 'mercadolivre', 30, { items: [{ name: 'B', qty: 1, unitPrice: 30, fees: 5 }] })
  ]);
  const { revenue, profit, noProfit } = Store.channelDashboard('mercadolivre', 1);
  assert.deepEqual([revenue, profit, noProfit], [50, 10, 1]);
});

test('segredos de marketplace nunca ficam no navegador', () => {
  const Store = freshStore();
  Store.saveMarketplace('mercadolivre', { credentials: { clientId: 'id', clientSecret: 'segredo', accessToken: 'tok' } });
  const cred = Store.state.marketplaces.mercadolivre.credentials;
  assert.equal(cred.clientSecret, '');
  assert.equal(cred.accessToken, '');
});

test('autorização vencida chega do servidor e some quando reconecta', () => {
  const Store = freshStore();
  const row = { id: 'mercadolivre', api_connected: true, enabled: true, commission_pct: 12.5, fixed_fee: 6.85 };
  Store.applyRemoteMarketplaces([{ ...row, expired: true, last_error: 'venceu' }]);
  Store.reload();
  assert.equal(Store.state.marketplaces.mercadolivre.expired, true);
  Store.applyRemoteMarketplaces([{ ...row, expired: false, last_error: null }]);
  assert.equal(Store.state.marketplaces.mercadolivre.expired, false);
});

test('marketplace conectado pelo servidor aparece como conectado', () => {
  const Store = freshStore();
  Store.applyRemoteMarketplaces([{ id: 'mercadolivre', api_connected: true, enabled: true, commission_pct: 12.5, fixed_fee: 6.85, account: 'THE3DIG' }]);
  assert.equal(Store.marketplaceStatus('mercadolivre').key, 'connected');
  assert.equal(Store.state.marketplaces.mercadolivre.credentials.account, 'THE3DIG');
  assert.equal(Store.state.marketplaces.mercadolivre.fees.commissionPct, 12.5);
});

test('vale a pena comprar: lucro por canal e % sobre o custo pago', () => {
  const Store = freshStore();
  Store.applyRemoteMarketplaces([
    { id: 'mercadolivre', commission_pct: 12.5, fixed_fee: 6.85 },
    { id: 'shopee', commission_pct: 20, fixed_fee: 4.99 },
    { id: 'tiktok', commission_pct: 16, fixed_fee: 4 }
  ]);
  const by = Object.fromEntries(Store.compareChannels({ cost: 4.99, price: 15 }).map((r) => [r.channelId, r]));
  assert.equal(by.shopee.profit, 2.02);
  assert.equal(by.shopee.costPct, 40.48);
  assert.equal(by.shopee.verdict, 'low', 'menos de R$ 3 por venda é lucro baixo');
  assert.equal(by.tiktok.profit, 3.61);
  assert.equal(by.tiktok.verdict, 'good');
  assert.equal(by.whatsapp.profit, 10.01);
  assert.equal(by.mercadolivre.profit, 3.48, 'abaixo de R$ 19 o Mercado Livre cobra uma parte do preço');

  // "Pague até" realmente deixa 20% sobre o custo.
  const max = by.tiktok.maxUnitCost;
  assert.ok(Store.purchaseQuote({ cost: max, price: 15 }, 'tiktok').costPct >= 20);
  assert.ok(Store.purchaseQuote({ cost: max + 0.02, price: 15 }, 'tiktok').costPct < 20);

  // Kit: 10 panos de R$ 1,00 vendidos a R$ 26,90 no Mercado Livre.
  const kit = Store.purchaseQuote({ cost: 1, price: 26.9, qty: 10 }, 'mercadolivre');
  assert.equal(kit.cost, 10);
  assert.equal(kit.profit, 6.69);

  // Faixas por preço.
  assert.equal(Store.purchaseQuote({ cost: 20, price: 60 }, 'tiktok').totalFees, 13.2);
  assert.equal(Store.purchaseQuote({ cost: 20, price: 90 }, 'shopee').totalFees, 28.6);
  assert.match(Store.purchaseQuote({ cost: 20, price: 90 }, 'mercadolivre').note, /Frete/);
  assert.equal(Store.purchaseQuote({ cost: 9, price: 9 }, 'whatsapp').verdict, 'loss');
});

test('taxa da loja acompanha o preço; venda direta não tem taxa', () => {
  const Store = freshStore();
  assert.equal(Store.feeAmount('mercadolivre', 29.9), 10.59);
  assert.equal(Store.feeAmount('amazon', 14.9), 4.24);
  assert.equal(Store.feeAmount('magalu', 23.9), 7.87);
  assert.equal(Store.feeAmount('shopee', 29.9), 10.97);
  assert.equal(Store.feeAmount('shopee', 85), 27.9);
  assert.equal(Store.feeAmount('whatsapp', 50), 0);
  assert.equal(Store.feeAmount('mercadolivre', 0), 0);
  assert.equal(Store.feeAmount('mercadolivre', NaN), 0);
});

test('Mercado Livre abaixo de R$ 19: a taxa toda é uma parte do preço', () => {
  const Store = freshStore();
  const fee = (price) => Store.feeAmount('mercadolivre', price);
  // Medido na tela de publicar: 17,90 → 7,71 a 7,80; 18,90 → 8,12; 19,00 → 9,13; 19,90 → 9,24 a 9,34.
  assert.deepEqual([fee(17.9), fee(18.9), fee(18.99)], [7.79, 8.22, 8.26]);
  assert.deepEqual([fee(19), fee(19.9), fee(29.9)], [9.23, 9.34, 10.59], 'de R$ 19 para cima nada mudou');
  const { commission, fixedFee, totalFees, profit } = Store.priceMargin(18.99, 5, 'mercadolivre');
  assert.deepEqual([commission, fixedFee, totalFees, profit], [8.26, 0, 8.26, 5.73]);

  // O que a pessoa configura na aba Lojas vale de R$ 19 para cima.
  Store.saveMarketplace('mercadolivre', { fees: { commissionPct: 10, fixedFee: 3 } });
  assert.deepEqual([fee(18.99), fee(19)], [8.26, 4.9]);

  // As outras lojas continuam nos mesmos limites, e nenhuma tem a faixa dos baratos.
  const pct = (channel, prices) => prices.map((price) => Store.feesForPrice(channel, price).commissionPct);
  assert.deepEqual(pct('shopee', [0, 18.99, 79.99, 80]), [20, 20, 20, 14]);
  assert.deepEqual([99.99, 100, 199.99, 200].map((price) => Store.feesForPrice('shopee', price).fixedFee), [16, 20, 20, 26]);
  assert.deepEqual(pct('tiktok', [0, 18.99, 49.99, 50]), [16, 16, 16, 12]);
  assert.deepEqual(pct('amazon', [0, 18.99, 500]), [15, 15, 15]);
});

test('a taxa dos baratos em palavras, só na loja e no preço em que ela vale', () => {
  const Store = freshStore();
  const words = 'Abaixo de R$ 19, comissão e frete juntos dão cerca de 43,5% do preço';
  assert.equal(Store.cheapFeeText('mercadolivre'), words);
  assert.equal(Store.cheapFeeText('mercadolivre', 18.99), words);
  assert.equal(Store.cheapFeeText('mercadolivre', 19), '');
  assert.equal(Store.cheapFeeText('shopee'), '');
  assert.equal(Store.cheapFeeText('whatsapp'), '');
  const note = (channel, price) => Store.purchaseQuote({ cost: 5, price }, channel).note;
  assert.deepEqual([note('mercadolivre', 15), note('mercadolivre', 19), note('shopee', 15), note('whatsapp', 15)], [words, '', '', '']);
});

test('preço para cobrir o custo: a taxa é a da faixa em que o preço cai', () => {
  const Store = freshStore();
  assert.equal(Store.priceToKeep('mercadolivre', 10), 17.7);
  assert.equal(Store.priceToKeep('mercadolivre', 12), 21.54, 'pelos 43,5% daria 21,24, que já não é barato');
  assert.equal(Store.priceToKeep('shopee', 60), 88.37);
  assert.equal(Store.priceToKeep('tiktok', 60), 75);
  assert.equal(Store.priceToKeep('amazon', 10), 14.12);
  ['mercadolivre', 'shopee', 'amazon', 'magalu', 'shein', 'tiktok'].forEach((channel) => [1, 9.9, 10.73, 10.735, 10.74, 38, 59.5, 70, 155].forEach((amount) => {
    const price = Store.priceToKeep(channel, amount);
    const left = price - Store.feeAmount(channel, price);
    assert.ok(left > amount - 0.011, `${channel}: por ${price} sobram ${left}, e precisava de ${amount}`);
  }));
  // Com uma taxa menor de R$ 19 para cima, o primeiro preço da faixa já cobre.
  Store.saveMarketplace('mercadolivre', { fees: { commissionPct: 10, fixedFee: 3 } });
  assert.equal(Store.priceToKeep('mercadolivre', 12), 19);
});

test('taxa guardada dos baratos: acerta o preço planejado, nunca a venda já gravada', () => {
  const Store = freshStore();
  Store.saveProduct({
    sku: 'BAR-1', name: 'Barato', price: 17.9, cost: 5, stock: 3, minStock: 0,
    channelPrices: { mercadolivre: { price: 17.9, fees: 9.09 }, shopee: { price: 17.9, fees: 8.57 } }
  });
  Store.saveProduct({ sku: 'CARO-1', name: 'Caro', price: 29.9, cost: 9, stock: 3, minStock: 0, channelPrices: { mercadolivre: { price: 29.9, fees: 10.59 } } });
  Store.replaceSales([{
    id: 'v1', at: new Date().toISOString(), channel: 'Mercado Livre', channelId: 'mercadolivre',
    items: [{ sku: 'BAR-1', name: 'Barato', qty: 1, unitPrice: 17.9, fees: 9.09, cost: 5, profit: 3.81 }]
  }]);
  const sales = JSON.stringify(Store.state.sales);
  assert.match(sales, /9\.09/);
  assert.equal(Store.recalcFees('mercadolivre'), 1, 'só o barato estava errado');
  const prices = JSON.parse(JSON.stringify(Store.findBySku('BAR-1').channelPrices));
  assert.deepEqual(prices, { mercadolivre: { price: 17.9, fees: 7.79 }, shopee: { price: 17.9, fees: 8.57 } });
  assert.equal(JSON.stringify(Store.state.sales), sales);
  assert.equal(Store.recalcFees('mercadolivre'), 0, 'rodar de novo não muda nada');
});

test('mudou a comissão: refaz a taxa sem mexer no preço', () => {
  const Store = freshStore();
  Store.saveProduct({
    sku: 'T-1', name: 'Teste', price: 20, cost: 5, stock: 1, minStock: 0,
    channelPrices: { shopee: { price: 20, fees: 8.5 }, whatsapp: { price: 18, fees: 0 } }
  });
  Store.saveMarketplace('shopee', { fees: { commissionPct: 10, fixedFee: 4 } });
  assert.equal(Store.recalcFees('shopee'), 1);
  assert.deepEqual({ ...Store.findBySku('T-1').channelPrices.shopee }, { price: 20, fees: 6 });
  assert.equal(Store.recalcFees('shopee'), 0, 'já estava certo');
  assert.equal(Store.recalcFees('magalu'), 0, 'sem preço nela, nada muda');
});

test('centavos: meio centavo sobe, como na planilha e no banco', () => {
  const { utils } = makeBrowser().window.ERP;
  assert.equal(utils.round2(2.235), 2.24);
  assert.equal(utils.round2(1.005), 1.01);
  assert.equal(utils.round2(-1.005), -1.01);
  assert.equal(utils.round2(10.594), 10.59);
  assert.equal(utils.round2(-0.001), 0);
  assert.equal(utils.round2(1234567.891), 1234567.89);
  assert.equal(utils.round2('x'), 0);
});
