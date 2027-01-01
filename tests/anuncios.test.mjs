import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

test('quantidade a corrigir: loja ligada é exata; loja corrigida à mão só quando atrapalha', () => {
  const { window, load } = makeBrowser();
  load('assets/js/integrations.js');
  const isWrong = (source, stock, wanted, extra) => window.ERP.Integrations.isWrong({ source, stock, wanted, locked: false, ...extra });
  assert.equal(isWrong('api', 7, 8), true, 'ligada mostra o número certo');
  assert.equal(isWrong('api', 8, 8), false);
  assert.equal(isWrong('api', 7, 8, { locked: true }), false, 'estoque da própria loja não é nosso');

  assert.equal(isWrong('manual', 7, 8), false, 'mostrar um pouco menos não atrapalha');
  assert.equal(isWrong('manual', 4, 8), false);
  assert.equal(isWrong('manual', 3, 8), true, 'menos da metade: hora de repor');
  assert.equal(isWrong('manual', 0, 1), true, 'zerado com estoque deixa de vender');
  assert.equal(isWrong('manual', 1, 0), true, 'venderia sem ter');
  assert.equal(isWrong('manual', 9, 8), true);
  assert.equal(isWrong('manual', null, 5), false, 'quantidade ainda não anotada');
  assert.equal(isWrong('manual', 5, null), false, 'sem produto ligado não há conta');
});

test('"não mexer": o produto travado fica fora da correção daquela loja, e só dela', () => {
  const { window, load } = makeBrowser();
  load('assets/js/integrations.js');
  const { Store, Integrations } = window.ERP;
  Store.load();
  Store.importProducts([{ sku: 'POM-1', name: 'Pomada', cost: 5, price: 20, stock: 30 }], { mode: 'merge' });
  const row = { commission_pct: 12, fixed_fee: 0, api_connected: true, enabled: true, auto_stock: true };
  Store.applyRemoteMarketplaces([{ ...row, id: 'mercadolivre', hands_off: ['POM-1'] }, { ...row, id: 'shopee' }]); // banco sem a coluna também serve
  const listing = (channel, stock, wanted) => ({ id: `${channel}:1`, channel, source: 'api', sku: 'pom-1', stock, wanted, locked: false });

  assert.equal(Integrations.isHandsOff(listing('mercadolivre', 40, 30)), true);
  assert.equal(Integrations.isHandsOff(listing('shopee', 40, 30)), false);
  assert.equal(Integrations.isWrong(listing('mercadolivre', 40, 30)), false, 'mostrar outro número é escolha da pessoa');
  assert.equal(Integrations.isWrong(listing('mercadolivre', 40, 0)), true, 'acabou aqui e a loja continua vendendo: avisa');
  assert.equal(Integrations.isWrong(listing('mercadolivre', 0, 0)), false);
  assert.equal(Integrations.isWrong(listing('shopee', 40, 30)), true);
  assert.deepEqual([...Integrations.handsOffNames('mercadolivre')], ['Pomada']);
  assert.deepEqual([...Integrations.handsOffNames('shopee')], []);
});

test('"não mexer": a prévia de ligar a correção não lista o travado', async () => {
  const listings = ['mercadolivre', 'shopee'].map((channel) => ({ id: `${channel}:1`, channel, source: 'api', sku: 'POM-1', stock: 40, wanted: 30, locked: false }));
  const sent = [];
  const { window, load } = makeBrowser();
  load('assets/js/integrations.js');
  const { Store, Integrations } = window.ERP;
  window.ERP.SupabaseSync = {
    request: async (path, init) => { sent.push([path.split('?')[0], init.body && JSON.parse(init.body)]); return path.startsWith('marketplace_listings') ? listings : []; },
    refresh: async (tables) => { sent.push(['refresh', [...tables]]); }
  };
  Store.load();
  Store.importProducts([{ sku: 'POM-1', name: 'Pomada', cost: 5, price: 20, stock: 30 }], { mode: 'merge' });
  Store.applyRemoteMarketplaces([{ id: 'mercadolivre', hands_off: ['POM-1'] }]);
  await Integrations.refreshListings();
  assert.equal(Integrations.differences('mercadolivre', {}).length, 0);
  assert.equal(Integrations.differences('shopee', {}).length, 1);

  sent.length = 0;
  await Integrations.setHandsOff(listings[1], true);
  assert.deepEqual(sent[0], ['rpc/set_hands_off', { p_channel: 'shopee', p_sku: 'POM-1', p_on: true }]);
  assert.ok(sent.some(([path, tables]) => path === 'refresh' && tables[0] === 'marketplaces'), 'a lista nova vem do banco');
});
