import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

/** Dois produtos à venda e um parado. O banco é de mentira: anúncios e marcas vêm do teste. */
async function open({ listings = [], marks = [] } = {}) {
  const { window, load } = makeBrowser();
  const { ERP } = window;
  const sent = [];
  const painted = [];
  const bank = { listings, marks, fail: false };
  ERP.SupabaseSync = {
    request: async (path, init = {}) => {
      if (path.startsWith('marketplace_listings')) return bank.listings;
      if (bank.fail) throw new Error('sem internet');
      sent.push([init.method, path, init.body && JSON.parse(init.body)]);
      return null;
    },
    fetchAll: async () => bank.marks,
    flush: async () => { sent.push(['envia o que estava pendente']); }
  };
  ERP.Toast = { danger: (title) => painted.push(title) };
  ERP.App = { renderAll: () => painted.push('telas') };
  ERP.ProductDetails = { renderStores: () => painted.push('janela') };
  ERP.Store.load();
  ERP.Store.clearDemoData();
  ERP.Store.importProducts([
    { sku: 'POM-1', name: 'Pomada', cost: 5, stock: 30 },
    { sku: 'MAC-1', name: 'Maçarico', cost: 8, stock: 0 },
    { sku: 'VEL-1', name: 'Vela', cost: 1, stock: 4, situation: 'descontinuado' }
  ], { mode: 'merge' });
  ERP.Store.state.products.find((product) => product.sku === 'VEL-1').situation = 'descontinuado';
  ['integrations', 'marks'].forEach((file) => load(`assets/js/${file}.js`));
  const of = (sku) => ERP.Store.state.products.find((product) => product.sku === sku);
  const reload = async () => {
    await ERP.Integrations.refreshListings();
    await ERP.Marks.load();
  };
  await reload();
  return { ...ERP, bank, of, painted, reload, sent, state: (sku, channel) => ERP.Marks.check(of(sku), channel).state };
}

const listing = (channel, sku, extra) => ({ id: `${channel}:${sku}:${Math.random()}`, channel, sku, source: 'api', status: 'active', stock: 3, wanted: 3, ...extra });
const plain = (v) => JSON.parse(JSON.stringify(v));

test('sem marca: tem anúncio, falta arrumar; loja conhecida sem ele, falta anunciar; loja desconhecida, não sei', async () => {
  const { Marks, of, state } = await open({ listings: [listing('tiktok', 'pom-1')] });
  assert.equal(state('POM-1', 'tiktok'), 'arrumar', 'código em qualquer caixa');
  assert.equal(state('MAC-1', 'tiktok'), 'sem');
  assert.equal(state('POM-1', 'shopee'), 'fora');
  assert.equal(Marks.check(of('POM-1'), 'tiktok').note, '');
});

test('"perfeito" cai quando o anúncio some, é pausado com estoque ou vai para análise, e volta junto com ele', async () => {
  const { Marks, bank, of, reload, state } = await open({ listings: [listing('tiktok', 'POM-1'), listing('tiktok', 'MAC-1')] });
  bank.marks = [{ product_id: of('POM-1').id, channel: 'tiktok', state: 'perfeito', note: 'foto e vídeo', marked_at: '2027-01-01T12:00:00Z' }];
  const now = async (listings) => { bank.listings = listings; await reload(); return state('POM-1', 'tiktok'); };
  const other = listing('tiktok', 'MAC-1');

  assert.equal(await now([listing('tiktok', 'POM-1'), other]), 'perfeito');
  assert.deepEqual([Marks.check(of('POM-1'), 'tiktok').note, Marks.check(of('POM-1'), 'tiktok').at], ['foto e vídeo', '2027-01-01T12:00:00Z']);
  assert.equal(await now([listing('tiktok', 'POM-1', { status: 'paused', stock: 0 }), other]), 'perfeito', 'só acabou o estoque');
  assert.equal(await now([listing('tiktok', 'POM-1', { status: 'paused' }), other]), 'arrumar');
  assert.equal(await now([listing('tiktok', 'POM-1', { status: 'under_review' }), other]), 'arrumar');
  assert.match(Marks.check(of('POM-1'), 'tiktok').note, /analisando/, 'diz o motivo, não a anotação antiga');
  assert.match(Marks.check(of('POM-1'), 'tiktok').trouble, /analisando/, 'e que marcar de novo não resolve');
  assert.equal(await now([listing('tiktok', 'POM-1', { status: 'under_review' }), listing('tiktok', 'POM-1'), other]), 'perfeito', 'outro anúncio do mesmo produto está no ar');
  assert.equal(await now([other]), 'arrumar', 'o anúncio saiu da loja');
  assert.match(Marks.check(of('POM-1'), 'tiktok').trouble, /não está mais/);
  assert.equal(await now([listing('tiktok', 'POM-1', { status: null }), other]), 'perfeito', 'anúncio anotado à mão não tem situação');
  assert.equal(await now([]), 'perfeito', 'loja que o ERP não lê: vale a palavra da pessoa');
});

test('"não mexer" aparece sozinho; a marca da pessoa vale mais', async () => {
  const { Store, bank, of, reload, state } = await open({ listings: [listing('mercadolivre', 'POM-1'), listing('mercadolivre', 'MAC-1')] });
  Store.applyRemoteMarketplaces([{ id: 'mercadolivre', hands_off: ['POM-1', 'MAC-1'] }]);
  assert.equal(state('POM-1', 'mercadolivre'), 'travado');
  const mark = (sku, channel, value) => ({ product_id: of(sku).id, channel, state: value, note: '', marked_at: '2027-01-01T12:00:00Z' });
  bank.marks = [mark('POM-1', 'mercadolivre', 'perfeito'), mark('MAC-1', 'mercadolivre', 'arrumar'), mark('MAC-1', 'tiktok', 'naopode')];
  await reload();
  assert.deepEqual([state('POM-1', 'mercadolivre'), state('MAC-1', 'mercadolivre'), state('MAC-1', 'tiktok')], ['perfeito', 'arrumar', 'naopode']);
  bank.listings = [listing('mercadolivre', 'POM-1', { status: 'under_review' })];
  await reload();
  assert.equal(state('POM-1', 'mercadolivre'), 'travado', 'deixou de estar perfeito, mas continua sendo para não mexer');
});

test('conta por loja: só produto ativo; "falta anunciar" só com estoque', async () => {
  const { Marks, bank, of, reload } = await open({ listings: [listing('tiktok', 'POM-1'), listing('tiktok', 'VEL-1')] });
  const { perfeito, arrumar, sem, anunciar, fora } = Marks.progress('tiktok');
  assert.deepEqual({ perfeito, arrumar, sem, anunciar, fora }, { perfeito: 0, arrumar: 1, sem: 1, anunciar: 0, fora: 0 }, 'a vela parada não conta; o maçarico está zerado');
  of('MAC-1').stock = 2;
  assert.equal(Marks.progress('tiktok').anunciar, 1);

  assert.deepEqual(plain(Marks.stores().map((market) => market.id)), ['tiktok'], 'sem preço e sem anúncio a loja não aparece');
  of('POM-1').channelPrices = { shopee: { price: 20, fees: 5 } };
  assert.deepEqual(plain(Marks.stores().map((market) => market.id)).sort(), ['shopee', 'tiktok']);

  assert.match(Marks.summary(of('POM-1')), /nenhuma loja/);
  bank.marks = [{ product_id: of('POM-1').id, channel: 'tiktok', state: 'perfeito', note: '' }];
  await reload();
  assert.equal(Marks.summary(of('POM-1')), 'Perfeito em 1 de 2 lojas.');
  bank.marks.push({ product_id: of('POM-1').id, channel: 'shopee', state: 'naopode', note: '' });
  await reload();
  assert.equal(Marks.summary(of('POM-1')), 'Perfeito em todas as lojas.', 'a loja que não aceita o produto não entra na conta');
});

test('marcar e desmarcar: grava no banco, repinta as telas e, se falhar, avisa e não finge', async () => {
  const { Marks, bank, of, painted, sent, state } = await open({ listings: [listing('tiktok', 'POM-1')] });
  sent.length = 0;
  painted.length = 0;
  assert.equal(await Marks.save(of('POM-1'), 'tiktok', 'perfeito', 'tudo certo'), true);
  assert.deepEqual(plain(sent), [
    ['envia o que estava pendente'],
    ['POST', 'listing_marks?on_conflict=product_id,channel', [{ product_id: of('POM-1').id, channel: 'tiktok', state: 'perfeito', note: 'tudo certo' }]]
  ]);
  assert.equal(state('POM-1', 'tiktok'), 'perfeito');
  assert.deepEqual(painted, ['telas', 'janela']);

  bank.fail = true;
  assert.equal(await Marks.save(of('POM-1'), 'tiktok', '', ''), false);
  assert.equal(state('POM-1', 'tiktok'), 'perfeito', 'não gravou: continua como estava');
  assert.equal(painted.at(-1), 'A marca não foi salva');

  bank.fail = false;
  await Marks.save(of('POM-1'), 'tiktok', '', '');
  assert.deepEqual(plain(sent.at(-1)), ['DELETE', `listing_marks?product_id=eq.${of('POM-1').id}&channel=eq.tiktok`, null]);
  assert.equal(state('POM-1', 'tiktok'), 'arrumar');
});
