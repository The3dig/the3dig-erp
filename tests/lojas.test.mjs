// Servidor das lojas (supabase/functions/lojas), com um Mercado Livre de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createAvisos, saleMessage } from '../supabase/functions/lojas/avisos.js';
import { toListings, toOrder } from '../supabase/functions/lojas/mercadolivre.js';
import { createLojas } from '../supabase/functions/lojas/nucleo.js';
import { fakeDb, fakeMercadoLivre } from './helpers/loja.mjs';

const HOST = 'https://teste.supabase.co';
const ERP = 'https://the3dig.github.io/the3dig-erp/';
const ENV = { SUPABASE_URL: HOST, ML_CLIENT_ID: '1234', ML_CLIENT_SECRET: 'segredo', ML_REDIRECT_URI: `${HOST}/functions/v1/ml-auth` };
const MINUTE = 60000;
const sku = (value) => [{ id: 'SELLER_SKU', value_name: value }];

function server(rpc = {}, vars = ENV) {
  const clock = { at: Date.parse('2026-12-31T12:00:00Z') };
  const ml = fakeMercadoLivre({ clock: () => clock.at });
  const orders = [];
  const db = fakeDb({
    marketplaces: [{ id: 'mercadolivre', api_connected: false, enabled: false, last_error: null, expired: false, last_poll: null, last_sync: null }]
  }, {
    apply_order: ({ p }) => {
      orders.push(JSON.parse(JSON.stringify(p)));
      return { result: p.status === 'paid' ? 'created' : 'ignored', sale_id: `mercadolivre_${p.external_id}`, unknown: [], short: [] };
    },
    next_listings_to_push: () => [],
    redeem_ticket: (args) => args.p_token === 'bilhete',
    ...rpc
  });
  const jobs = [];
  const lojas = createLojas({ env: (name) => vars[name] || '', db, fetch: ml.fetch, now: () => clock.at, sleep: () => new Promise((resolve) => { setTimeout(resolve, 1); }), waitUntil: (job) => jobs.push(job) });
  const settle = async () => { while (jobs.length) await jobs.shift(); };
  const ask = (path, init) => lojas.handle(new Request(`${HOST}/functions/v1/lojas${path}`, init));
  const act = async (action, body, headers = { Authorization: 'Bearer login-da-dona' }) => {
    const response = await ask('', { method: 'POST', headers, body: JSON.stringify({ action, ...body }) });
    return { status: response.status, ...(await response.json()) };
  };
  const notify = async (body) => {
    const response = await ask('/aviso/mercadolivre', { method: 'POST', body });
    const before = orders.length;
    await settle();
    return { status: response.status, waited: before === orders.length };
  };
  async function connect() {
    const { url } = await act('connect', { channel: 'mercadolivre', returnUrl: ERP });
    const state = new URL(url).searchParams.get('state');
    const response = await ask(`/retorno/mercadolivre?code=codigo-bom&state=${state}`);
    await settle();
    orders.length = 0;
    return response.headers.get('location');
  }
  return { ml, db, orders, clock, ask, act, notify, settle, connect, market: () => db.tables.marketplaces[0], token: () => db.tables.marketplace_tokens[0] };
}

test('falta só a chave secreta: o ERP diz qual falta e aceita guardar só ela', async () => {
  const s = server({}, { ...ENV, ML_CLIENT_SECRET: '' });
  s.db.tables.server_vault = [{ key: 'avisos', value: { publicKey: 'chave' } }];
  const state = async () => (await s.act('status')).channels.mercadolivre;
  const before = await state();
  assert.deepEqual([before.ready, before.saved], [false, ['client_id']]);
  assert.deepEqual([before.returnUrl, before.noticeUrl], [ENV.ML_REDIRECT_URI, `${HOST}/functions/v1/ml-webhook`]);

  assert.equal((await s.act('keys', { channel: 'mercadolivre', keys: { client_id: '1234' } })).status, 400, 'sem a secreta não liga');
  assert.equal((await s.act('keys', { channel: 'mercadolivre', keys: { client_secret: ' segredo ' } })).status, 200);
  const after = await state();
  assert.equal(after.ready, true);
  assert.equal(JSON.stringify(after).includes('segredo'), false, 'a chave nunca volta para o navegador');
  await s.connect();
  assert.equal(s.market().api_connected, true);
});

test('chave colada errada: a volta explica, e a loja só liga depois de trocar', async () => {
  const s = server();
  s.ml.noToken = 'invalid_client';
  const back = decodeURIComponent(await s.connect());
  assert.match(back, /msg=Mercado Livre não aceitou a chave do aplicativo.*Trocar a chave/);
  assert.equal(s.market().api_connected, false);

  s.ml.noToken = null;
  assert.equal((await s.act('keys', { channel: 'mercadolivre', keys: { client_secret: 'certa' } })).ok, true);
  assert.match(await s.connect(), /ok=1/);
  assert.deepEqual(s.db.tables.server_vault.find((row) => row.key === 'loja:mercadolivre').value, { client_secret: 'certa' });
});

test('anúncio com variações vira uma linha por variação; o código do atributo vale mais', () => {
  const rows = toListings({
    id: 'MLB1', title: 'Camiseta', price: 50, status: 'active', seller_custom_field: 'GERAL',
    variations: [
      { id: 11, price: 50, available_quantity: 3, attribute_combinations: [{ value_name: 'P' }], attributes: sku('CAM-P'), seller_custom_field: 'VELHO' },
      { id: 12, available_quantity: 0, attribute_combinations: [{ value_name: 'M' }] }
    ]
  });
  assert.deepEqual(rows.map((row) => [row.variation_id, row.title, row.sku, row.price, row.stock]), [
    [11, 'Camiseta — P', 'CAM-P', 50, 3],
    [12, 'Camiseta — M', 'GERAL', 50, 0]
  ]);
  assert.equal(toListings({ id: 'MLB2', title: 'Solto', status: 'active', variations: [] })[0].sku, '');
});

test('estoque no Full, em revisão ou encerrado é da loja: o ERP não mexe', () => {
  const locked = (item) => toListings({ id: 'M', title: 'x', variations: [], ...item })[0].locked;
  assert.equal(locked({ status: 'active', shipping: { logistic_type: 'drop_off' } }), false);
  assert.equal(locked({ status: 'paused' }), false);
  assert.equal(locked({ status: 'active', shipping: { logistic_type: 'fulfillment' } }), true);
  assert.equal(locked({ status: 'under_review' }), true);
});

test('pedido do Mercado Livre: tarifa por unidade, frete, prazo e situação', () => {
  const order = {
    id: 2000001, status: 'paid', date_created: '2026-12-31T10:00:00.000-03:00', date_closed: '2026-12-31T10:05:00.000-03:00', pack_id: 777, tags: [],
    buyer: { nickname: 'ANA' },
    order_items: [
      { item: { id: 'MLB9', title: 'Apito', seller_sku: 'FUT-APT-001' }, quantity: 2, unit_price: 19.9, sale_fee: 2.39 },
      { item: { id: 'MLB8', variation_id: 5, title: 'Bola', seller_custom_field: 'BOLA' }, quantity: 1, unit_price: 30, sale_fee: 4 }
    ]
  };
  const shipment = { status: 'ready_to_ship', substatus: 'ready_to_print', tracking_number: 'BR1' };
  const out = toOrder(order, { shipment, freight: 6.85, shipBy: '2027-01-02T15:00:00Z' });
  assert.deepEqual(out.items.map((item) => [item.sku, item.fees, item.listing_id]), [
    ['FUT-APT-001', 11.63, 'mercadolivre:MLB9'],
    ['BOLA', 4, 'mercadolivre:MLB8:5']
  ]);
  assert.deepEqual([out.external_id, out.aliases, out.status, out.fulfillment, out.ship_by, out.tracking], ['2000001', ['777'], 'paid', 'novo', '2027-01-02T15:00:00Z', 'BR1']);

  const step = (status, substatus) => toOrder(order, { shipment: { status, substatus } }).fulfillment;
  assert.deepEqual([step('ready_to_ship', 'printed'), step('ready_to_ship', 'picked_up'), step('shipped'), step('not_delivered'), step('delivered')],
    ['separado', 'enviado', 'enviado', 'enviado', 'entregue']);
  const status = (change) => toOrder({ ...order, ...change }).status;
  assert.equal(status({ status: 'payment_required' }), 'waiting');
  assert.equal(status({ tags: ['fraud_risk_detected'] }), 'waiting', 'o Mercado Livre pede para não enviar');
  assert.equal(status({ status: 'cancelled' }), 'cancelled');
  assert.deepEqual(toOrder({ ...order, status: 'cancelled' }, { together: 2 }).aliases, [], 'cancelar um não cancela o carrinho todo');
  assert.equal(toOrder(order, { shipment: { ...shipment, logistic: { type: 'fulfillment' } } }).own_stock, false);
});

test('ligar a loja: autoriza, traz os anúncios e o histórico não mexe no estoque', async () => {
  const s = server();
  s.ml.addItem({ id: 'MLB1', title: 'Pomada', available_quantity: 5, attributes: sku('POM') });
  s.ml.sell({ id: 10, item: 'MLB1', at: '2026-12-30T12:00:00Z' });
  const { url } = await s.act('connect', { channel: 'mercadolivre', returnUrl: 'https://site-de-fora.com/x' });
  const query = new URL(url).searchParams;
  assert.equal(query.get('client_id'), '1234');
  assert.equal(query.get('redirect_uri'), ENV.ML_REDIRECT_URI);

  const back = await s.ask(`/retorno/mercadolivre?code=codigo-bom&state=${query.get('state')}`);
  assert.equal(back.status, 302);
  assert.equal(back.headers.get('location'), `${ERP}#marketplaces?loja=mercadolivre&ok=1`, 'só volta para o próprio ERP');
  await s.settle();
  assert.equal(s.market().api_connected, true);
  assert.equal(s.market().account, 'LOJA TESTE');
  assert.deepEqual(s.db.tables.marketplace_listings.map((row) => [row.id, row.sku, row.stock, row.thumbnail.slice(0, 6)]), [['mercadolivre:MLB1', 'POM', 4, 'https:']]);
  assert.deepEqual(s.orders.map((order) => [order.external_id, order.count_stock]).slice(0, 1), [['10', false]]);

  const again = await s.ask(`/retorno/mercadolivre?code=codigo-bom&state=${query.get('state')}`);
  assert.match(again.headers.get('location'), /msg=O%20pedido%20de%20liga/, 'o mesmo retorno não vale duas vezes');
});

test('vendeu: responde na hora, lê o pedido na loja e baixa o estoque', async () => {
  const s = server();
  s.ml.addItem({ id: 'MLB1', title: 'Pomada', price: 19.9, available_quantity: 5, attributes: sku('POM') });
  await s.connect();
  s.clock.at += MINUTE;
  s.ml.sell({ id: 20, item: 'MLB1', qty: 2, fee: 2.49, at: new Date(s.clock.at).toISOString() });

  assert.deepEqual(await s.notify(s.ml.notice('/orders/20', { application_id: 999 })), { status: 200, waited: true });
  assert.deepEqual(await s.notify(s.ml.notice('/orders/20', { user_id: 1 })), { status: 200, waited: true });
  assert.deepEqual(await s.notify('isto não é um aviso'), { status: 200, waited: true });
  assert.equal(s.orders.length, 0, 'aviso de outro aplicativo ou de outra conta não faz nada');

  await s.notify(s.ml.notice('/orders/20'));
  assert.deepEqual(s.orders.map((order) => [order.external_id, order.count_stock, order.items[0].qty, order.items[0].fees]), [['20', true, 2, 4.98]]);
  await s.notify(s.ml.notice('/shipments/21', { topic: 'shipments' }));
  assert.equal(s.orders.length, 2, 'aviso de envio relê o mesmo pedido');
});

test('pagamento que cai depois de ligar a loja baixa o estoque, mesmo com o pedido feito antes', async () => {
  const s = server();
  s.ml.addItem({ id: 'MLB1', title: 'Pomada', available_quantity: 5 });
  const order = s.ml.sell({ id: 30, item: 'MLB1', status: 'payment_in_process', at: new Date(s.clock.at - 5 * MINUTE).toISOString() });
  await s.connect();
  Object.assign(order, { status: 'paid', date_closed: new Date(s.clock.at + MINUTE).toISOString() });
  await s.notify(s.ml.notice('/orders/30'));
  assert.deepEqual(s.orders.map((one) => [one.status, one.count_stock]), [['paid', true]]);
});

test('depois da venda, lê no anúncio quanto a loja mostra; se não der, manda a quantidade certa', async () => {
  const s = server({ apply_order: ({ p }) => ({ result: p.status === 'paid' ? 'created' : p.status, sale_id: 'v1', unknown: [], short: ['POM'] }) });
  s.ml.addItem({ id: 'MLB1', title: 'Pomada', available_quantity: 1, attributes: sku('POM') });
  await s.connect();
  const listing = () => s.db.tables.marketplace_listings[0];
  s.ml.items.get('MLB1').available_quantity = 9; // alguém mexeu direto na loja
  s.ml.sell({ id: 40, item: 'MLB1', qty: 2, at: new Date(s.clock.at + MINUTE).toISOString() });
  await s.notify(s.ml.notice('/orders/40'));
  assert.equal(listing().stock, 7);
  assert.match(s.db.tables.integration_log.at(-1).message, /Pedido 40: vendeu sem ter em estoque/);

  s.ml.sell({ id: 42, item: 'MLB1', status: 'payment_in_process', at: new Date(s.clock.at + MINUTE).toISOString() });
  await s.notify(s.ml.notice('/orders/42'));
  assert.equal(listing().stock, 6, 'esperando pagamento também sai do anúncio');

  s.ml.unreadable.add('MLB1');
  s.ml.sell({ id: 44, item: 'MLB1', at: new Date(s.clock.at + MINUTE).toISOString() });
  await s.notify(s.ml.notice('/orders/44'));
  assert.equal(listing().stock, null, 'não sabe quanto a loja mostra: o banco manda a quantidade certa');
});

test('cancelado: diz se o pacote já tinha saído', async () => {
  const s = server();
  s.ml.addItem({ id: 'MLB1', title: 'Pomada', available_quantity: 5 });
  await s.connect();
  s.ml.sell({ id: 60, item: 'MLB1', status: 'cancelled', shipment: { status: 'shipped' } });
  s.ml.sell({ id: 62, item: 'MLB1', status: 'cancelled', shipment: { status: 'cancelled' } });
  s.ml.calls.length = 0;
  await s.notify(s.ml.notice('/orders/60'));
  await s.notify(s.ml.notice('/orders/62'));
  assert.deepEqual(s.orders.map((order) => [order.status, order.fulfillment]), [['cancelled', 'enviado'], ['cancelled', 'novo']]);
  assert.equal(s.ml.calls.filter((call) => /costs|sla/.test(call)).length, 0, 'não pergunta o que não vai usar');
});

test('um pedido ou um anúncio com defeito não segura os outros', async () => {
  let broken = true;
  const seen = [];
  const s = server({
    apply_order: ({ p }) => {
      if (p.external_id === '70' && broken) throw new Error('valor inválido');
      seen.push(p.external_id);
      return { result: 'unchanged', sale_id: 'v', unknown: [], short: [] };
    }
  });
  ['MLB1', 'MLB2', 'MLB3'].forEach((id) => s.ml.addItem({ id, title: id, available_quantity: 5, attributes: sku(id) }));
  await s.connect();
  const tick = async () => { await s.act('tick', {}, { 'x-erp-ticket': 'bilhete' }); await s.settle(); };
  s.clock.at += 2 * 60 * MINUTE;
  s.ml.sell({ id: 70, item: 'MLB1' });
  s.ml.sell({ id: 72, item: 'MLB1' });
  s.ml.unreadable.add('MLB2');
  s.ml.items.delete('MLB3');
  const checked = s.market().last_sync;
  await tick();
  assert.deepEqual(seen, ['72']);
  assert.match(s.market().last_error, /^O pedido 70 não entrou no ERP \(valor inválido\)/);
  assert.notEqual(s.market().last_sync, checked, 'a conferência dos anúncios acontece mesmo assim');
  assert.deepEqual(s.db.tables.marketplace_listings.map((row) => row.item_id), ['MLB1', 'MLB2'], 'o que não deu para ler fica; o que sumiu sai');

  s.clock.at += 3 * 24 * 60 * MINUTE; // três dias depois ele não relê tudo desde o começo
  await tick();
  assert.equal(s.market().last_poll, new Date(s.clock.at - 24 * 60 * MINUTE).toISOString());
  broken = false;
  s.ml.orders.get('70').date_last_updated = new Date(s.clock.at).toISOString();
  await tick();
  assert.ok(seen.includes('70'), 'consertou: entra na volta seguinte');
  assert.equal(s.market().last_error, null);
});

test('desligou e ligou no mesmo dia: a venda do intervalo baixa o estoque', async () => {
  const s = server();
  s.ml.addItem({ id: 'MLB1', title: 'Pomada', available_quantity: 5 });
  await s.connect();
  const again = async (minutes, id) => {
    await s.act('disconnect', { channel: 'mercadolivre' });
    s.clock.at += minutes * MINUTE;
    s.ml.sell({ id, item: 'MLB1', at: new Date(s.clock.at - MINUTE).toISOString() });
    const { url } = await s.act('connect', { channel: 'mercadolivre', returnUrl: ERP });
    s.orders.length = 0;
    await s.ask(`/retorno/mercadolivre?code=codigo-bom&state=${new URL(url).searchParams.get('state')}`);
    await s.settle();
    return s.orders.find((order) => order.external_id === String(id)).count_stock;
  };
  assert.equal(await again(60, 80), true);
  assert.equal(await again(3 * 24 * 60, 82), false, 'ficou dias desligada: vale a contagem de quem cuidou à mão');
});

test('acesso vencido com dois atendimentos juntos: renova uma vez só', async () => {
  const s = server();
  await s.connect();
  s.clock.at += 7 * 60 * MINUTE;
  s.ml.calls.length = 0;
  const [a, b] = await Promise.all([s.act('sync', { channel: 'mercadolivre' }), s.act('sync', { channel: 'mercadolivre' })]);
  assert.deepEqual([a.ok, b.ok], [true, true]);
  assert.equal(s.ml.count('POST /oauth/token'), 1);
  assert.equal(s.token().refresh_token, 'renova-2');
});

test('a dona cancelou a autorização: mostra o motivo e para de insistir', async () => {
  const s = server();
  await s.connect();
  s.clock.at += 7 * 60 * MINUTE;
  s.ml.revoke();
  s.ml.calls.length = 0;
  for (let i = 0; i < 3; i += 1) {
    await s.act('tick', {}, { 'x-erp-ticket': 'bilhete' });
    await s.settle();
    s.clock.at += MINUTE;
  }
  assert.equal(s.ml.calls.length, 1, 'a chave recusada não é tentada de novo');
  assert.equal(s.market().last_error, 'Mercado Livre: a autorização venceu. Toque em Conectar de novo.');
  assert.equal(s.db.tables.integration_log.filter((row) => row.kind === 'erro').length, 1, 'anota uma vez só');

  assert.equal(s.market().expired, true, 'a tela mostra Conectar de novo');
  const since = s.token().connected_at;

  assert.match(await s.connect(), /ok=1/);
  assert.deepEqual([s.market().last_error, s.market().expired], [null, false]);
  assert.equal(s.token().connected_at, since, 'as vendas do período sem acesso contam');
});

test('tropeço da loja na hora de renovar não apaga a autorização', async () => {
  const s = server();
  await s.connect();
  s.clock.at += 7 * 60 * MINUTE;
  for (const [reason, said] of [['invalid_request', /recusado/], ['invalid_client', /Trocar a chave/]]) {
    s.ml.noToken = reason;
    assert.equal((await s.act('sync', { channel: 'mercadolivre' })).status, 502);
    assert.deepEqual([s.token().refresh_token, s.market().expired], ['renova-1', false], reason);
    assert.match(s.market().last_error, said);
  }
  s.ml.noToken = null;
  assert.equal((await s.act('sync', { channel: 'mercadolivre' })).ok, true);
});

test('manda a quantidade: todas as variações vão juntas e a recusa fica no anúncio', async () => {
  let queue = [];
  const pushed = [];
  const s = server({
    next_listings_to_push: () => queue.splice(0),
    listing_pushed: (args) => { pushed.push([args.p_id, args.p_sent, args.p_error]); }
  });
  s.ml.addItem({ id: 'MLB1', title: 'Camiseta', variations: [{ id: 11, available_quantity: 3 }, { id: 12, available_quantity: 4 }] });
  s.ml.addItem({ id: 'MLB2', title: 'Em revisão', available_quantity: 9 });
  await s.connect();
  const row = (id, item, variation, wanted) => ({ id, channel: 'mercadolivre', item_id: item, variation_id: variation, wanted });
  const push = async () => { await s.act('push', {}, { 'x-erp-ticket': 'bilhete' }); await s.settle(); };

  s.ml.refuse = /^PUT \/items\/MLB2/;
  queue = [row('a', 'MLB1', '12', 0), row('b', 'MLB2', null, 1)];
  await push();
  assert.deepEqual(s.ml.items.get('MLB1').variations.map((one) => [one.id, one.available_quantity]), [[11, 3], [12, 0]]);
  assert.deepEqual(pushed.sort(), [['a', 0, null], ['b', null, 'Mercado Livre: item em revisão']]);

  // Loja sem acesso: o anúncio espera na fila, não vira erro dele.
  pushed.length = 0;
  s.clock.at += 7 * 60 * MINUTE;
  s.ml.revoke();
  queue = [row('a', 'MLB1', '11', 2)];
  await push();
  assert.deepEqual(pushed, []);
  assert.match(s.market().last_error, /venceu/);
});

test('"não mexer": mandar os preços do ERP pula o produto travado', async () => {
  const s = server();
  s.ml.addItem({ id: 'MLB1', title: 'Pomada', price: 25, attributes: sku('POM-1') });
  s.ml.addItem({ id: 'MLB2', title: 'Cabo', price: 30, attributes: sku('CAB-1') });
  await s.connect();
  s.db.tables.products = ['Pom-1', 'CAB-1'].map((code) => ({ id: code, sku: code, situation: 'ativo', channel_prices: { mercadolivre: { price: 19.9 } } }));
  s.market().hands_off = ['POM-1'];
  assert.deepEqual((await s.act('prices', { channel: 'mercadolivre', dryRun: true })).changes.map((change) => change.sku), ['CAB-1']);
  await s.act('prices', { channel: 'mercadolivre', dryRun: false });
  assert.deepEqual([s.ml.items.get('MLB1').price, s.ml.items.get('MLB2').price], [25, 19.9]);

  delete s.market().hands_off; // banco ainda sem a coluna
  assert.equal((await s.act('prices', { channel: 'mercadolivre', dryRun: true })).changes.length, 1);
});

test('só atende quem tem login no ERP ou o bilhete do banco', async () => {
  const s = server();
  assert.equal((await s.act('sync', { channel: 'mercadolivre' }, {})).status, 401);
  assert.equal((await s.act('push', {}, { 'x-erp-ticket': 'inventado' })).status, 401);
  assert.equal((await s.act('push', {}, { 'x-erp-ticket': 'bilhete' })).queued, true);
  const shein = await s.act('connect', { channel: 'shein' });
  assert.deepEqual([shein.status, shein.error], [400, 'Esta loja ainda não tem ligação automática.']);
  const offline = await s.act('sync', { channel: 'mercadolivre' });
  assert.deepEqual([offline.status, offline.error], [409, 'Mercado Livre não está ligado. Toque em Conectar.']);
  assert.equal((await s.ask('/aviso/constructor', { method: 'POST', body: '{}' })).status, 200);
});

test('aviso no celular: diz o que vendeu e o que fazer', () => {
  const order = { external_id: '1', ship_by: '2027-01-04T15:00:00Z', items: [{ name: 'Pomada', qty: 2, unit_price: 19.9 }] };
  const message = saleMessage({ name: 'Mercado Livre' }, { order, sale: 'v1', unknown: [], short: ['POM'] });
  assert.match(message.title, /^Vendeu no Mercado Livre: R\$\s39,80$/);
  assert.match(message.body, /^2× Pomada\nSem estoque: POM\. Compre para entregar ou cancele\.\nEnviar até seg/);
});

test('aviso no celular vai assinado e cifrado: só o aparelho consegue ler', { skip: !globalThis.crypto.subtle.generateKey }, async () => {
  const { subtle } = crypto;
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
  const text = (value) => new TextEncoder().encode(value);
  const phone = await subtle.generateKey(curve, true, ['deriveBits']);
  const mine = new Uint8Array(await subtle.exportKey('raw', phone.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const device = (endpoint) => ({ endpoint, p256dh: b64(mine), auth: b64(auth), failures: 0 });
  const db = fakeDb({ push_devices: [device('https://push.exemplo.com/vivo'), device('https://push.exemplo.com/morto')] });
  const sent = {};
  const avisos = createAvisos({ db, now: () => 1798700000000, http: async (_, url, request) => { sent[url] = request; return { ok: !/morto/.test(url), status: /morto/.test(url) ? 410 : 201 }; } });
  assert.equal(await avisos.send({ title: 'Vendeu!' }), 1);
  assert.deepEqual(db.tables.push_devices.map((row) => row.endpoint), ['https://push.exemplo.com/vivo'], 'aparelho que não existe mais sai da lista');

  // Assinatura: prova ao serviço de avisos que quem manda é o ERP.
  const { headers, text: sealed } = sent['https://push.exemplo.com/vivo'];
  const [, head, claims, signature, key] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(headers.Authorization);
  assert.equal(key, (await avisos.status()).publicKey);
  assert.deepEqual(JSON.parse(atob(claims)), { aud: 'https://push.exemplo.com', exp: 1798743200, sub: ERP });
  const signer = await subtle.importKey('raw', unb64(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, signer, unb64(signature), text(`${head}.${claims}`)));

  // O caminho de volta, como o navegador do celular faz.
  const theirs = sealed.slice(21, 21 + sealed[20]);
  const derive = async (secret, salt, info, size) => subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info },
    await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), size * 8);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', theirs, curve, false, []) }, phone.privateKey, 256);
  const secret = await derive(shared, auth, new Uint8Array([...text('WebPush: info\0'), ...mine, ...theirs]), 32);
  const salt = sealed.slice(0, 16);
  const reader = await subtle.importKey('raw', await derive(secret, salt, text('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const iv = await derive(secret, salt, text('Content-Encoding: nonce\0'), 12);
  const open = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv }, reader, sealed.slice(21 + sealed[20])));
  assert.equal(new TextDecoder().decode(open.slice(0, -1)), '{"title":"Vendeu!"}');
  assert.equal(open[open.length - 1], 2);
});

test('o aparelho mostra o aviso e, ao tocar, abre a tela certa', async () => {
  const listeners = {};
  const done = [];
  let windows = [];
  const self = {
    addEventListener: (name, fn) => { listeners[name] = fn; },
    registration: { scope: ERP, showNotification: async (title, options) => { done.push([title, options.body, options.tag, options.data.hash]); } },
    clients: { matchAll: async () => windows, openWindow: async (url) => { done.push(['abriu', url]); } }
  };
  vm.runInContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), vm.createContext({ self, caches: {}, URL }));
  const fire = async (name, event) => { let job; listeners[name]({ ...event, waitUntil: (promise) => { job = promise; } }); await job; };

  await fire('push', { data: { json: () => ({ title: 'Vendeu!', body: '1× Pomada', tag: 'v1', hash: '#vendas' }) } });
  await fire('push', { data: null });
  const notification = { data: { hash: '#vendas' }, close() {} };
  await fire('notificationclick', { notification });
  windows = [{ url: `${ERP}#painel`, postMessage: (message) => done.push([message.type, message.hash]), focus: async () => done.push(['focou']) }];
  await fire('notificationclick', { notification });
  assert.deepEqual(done, [['Vendeu!', '1× Pomada', 'v1', '#vendas'], ['The3dig ERP', '', undefined, '#painel'], ['abriu', './#vendas'], ['ABRIR', '#vendas'], ['focou']]);
});
