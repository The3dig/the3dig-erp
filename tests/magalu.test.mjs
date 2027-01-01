// Ligação com o Magalu (supabase/functions/lojas/magalu.js), com um Magalu de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netOf, toListing, toOrder } from '../supabase/functions/lojas/magalu.js';
import { ERP, fakeMagalu, HOST, startServer } from './helpers/loja.mjs';

const MINUTE = 60000;

function server(rpc = {}) {
  const clock = { at: Date.parse('2026-12-31T12:00:00Z') };
  const magalu = fakeMagalu({ clock: () => clock.at });
  const vault = [{ key: 'loja:magalu', value: { client_id: 'app', client_secret: 'segredo' } }, { key: 'avisos', value: { publicKey: 'chave' } }];
  return { magalu, ...startServer({ channel: 'magalu', shop: magalu, clock, vars: { SUPABASE_URL: HOST }, vault, rpc }) };
}

test('ligar o Magalu: autoriza como loja, pede os avisos e traz anúncios e pedidos', async () => {
  const s = server();
  s.magalu.addItem({ sku: 'POM', title: 'Pomada', price: 19.9, stock: 5 });
  s.magalu.addItem({ sku: 'NOVO', stock: null });
  s.magalu.addItem({ sku: 'APAGADO', status: 'DELETED' });
  for (let i = 0; i < 100; i += 1) s.magalu.addItem({ sku: `P${i}`, stock: 1 });
  s.magalu.sell({ code: '900', items: [s.magalu.line('POM', 1, 19.9)], at: s.clock.at - 9 * 24 * 60 * MINUTE });
  const { url } = await s.act('connect', { channel: 'magalu', returnUrl: ERP });
  assert.match(url, /^https:\/\/id\.magalu\.com\/login\?/);
  assert.match(url, /scope=open%3Aorder-order-seller%3Aread%20open/, 'o Magalu não aceita "+" no lugar do espaço');
  const query = new URL(url).searchParams;
  assert.deepEqual(['client_id', 'redirect_uri', 'response_type', 'choose_tenants'].map((name) => query.get(name)), ['app', `${HOST}/functions/v1/lojas/retorno/magalu`, 'code', 'true']);

  assert.match(await s.connect(), /ok=1/);
  assert.deepEqual([s.market().account, s.token().external_user_id], ['LOJA MAGALU', 'loja-1']);
  assert.deepEqual(s.magalu.topics, ['orders_order', 'orders_delivery'].map((topic) => [topic, `${HOST}/functions/v1/lojas/aviso/magalu`]));
  assert.deepEqual(s.token().extra, { secrets: ['whsec_orders_order', 'whsec_orders_delivery'] });
  assert.equal(JSON.stringify(await s.act('status')).includes('whsec'), false, 'a senha dos avisos não sai do servidor');

  const rows = s.db.tables.marketplace_listings;
  assert.equal(rows.length, 102, 'lê todas as páginas; o apagado fica fora');
  assert.deepEqual(rows.slice(0, 2).map((row) => [row.id, row.title, row.sku, row.price, row.stock, row.status, row.locked]), [
    ['magalu:POM', 'Pomada', 'POM', 19.9, 5, 'active', false],
    ['magalu:NOVO', 'NOVO', 'NOVO', 20, 0, 'active', false]
  ]);
  s.market().last_poll = null;
  await s.act('sync', { channel: 'magalu' });
  assert.deepEqual(s.orders.map((order) => [order.external_id, order.count_stock]), [['900', false]]);
});

test('vendeu no Magalu: confere a assinatura, e o aviso de entrega acha o pedido', async () => {
  const s = server();
  s.magalu.addItem({ sku: 'POM', price: 30, stock: 5 });
  await s.connect();
  s.clock.at += MINUTE;
  const { entry, line } = s.magalu;
  s.magalu.sell({ code: '901', items: [line('POM', 2, 30)], report: [entry('CREDIT', 'SALE', 60), entry('DEBIT', 'COMMISSION', 9.6), entry('DEBIT', 'FEES', 5), entry('INFO', 'TAXES', 3)] });
  const order = '/seller/v1/orders/901?updated_at__ge=2026-12-31';
  const ignored = { status: 200, waited: true };
  assert.deepEqual(await s.notify(...await s.magalu.notice(order, ['senha-errada'])), ignored);
  assert.deepEqual(await s.notify((await s.magalu.notice(order, ['whsec_orders_order']))[0]), ignored, 'sem assinatura');
  assert.deepEqual(await s.notify(...await s.magalu.notice('/seller/v1/outra-coisa/1', ['whsec_orders_order'])), ignored);
  assert.deepEqual(await s.notify('isto não é um aviso'), ignored);
  assert.equal(s.orders.length, 0);

  await s.notify(...await s.magalu.notice(order, ['whsec_nova', 'whsec_orders_order']));
  assert.deepEqual(s.orders.map((one) => [one.external_id, one.aliases, one.count_stock, one.items[0].unit_price, one.items[0].fees]), [['901', ['901-1'], true, 30, 14.6]]);

  s.magalu.orders.get('901').deliveries[0].status = 'shipped';
  await s.notify(...await s.magalu.notice('/seller/v1/deliveries/uuid-901-1?updated_at__ge=x', ['whsec_orders_delivery']));
  assert.deepEqual(s.orders.map((one) => one.fulfillment), ['novo', 'enviado']);
});

test('pedido do Magalu: pacotes, prazo e situação', () => {
  const { line, sell } = fakeMagalu({ clock: () => Date.parse('2026-12-31T12:00:00Z') });
  const read = (change, report) => toOrder(sell({ code: '1', items: [line('POM', 1, 30)], ...change }), report);
  const one = read({});
  assert.deepEqual([one.status, one.fulfillment, one.ship_by, one.customer_name, one.own_stock], ['paid', 'novo', '2027-01-02T12:00:00.000Z', 'Maria', true]);
  assert.deepEqual(one.items, [{ sku: 'POM', name: 'Produto POM', qty: 1, unit_price: 30, fees: null, listing_id: 'magalu:POM' }], 'o relatório ainda não saiu: taxa vazia, nunca zero');

  const step = (status) => read({ parcels: [{ status, items: [] }] }).fulfillment;
  assert.deepEqual(['new', 'approved', 'invoiced', 'shipped', 'delivered', 'frozen'].map(step), ['novo', 'novo', 'separado', 'enviado', 'entregue', 'novo']);
  assert.equal(read({ status: 'new' }).status, 'waiting');
  assert.equal(read({ status: 'finished' }).fulfillment, 'entregue');

  const two = read({ parcels: [{ status: 'delivered', items: [line('POM', 1, 30)] }, { status: 'approved', items: [line('CABO', 1, 10)] }] });
  assert.deepEqual([two.fulfillment, two.items.map((item) => item.sku), two.aliases], ['novo', ['POM', 'CABO'], ['1-1', '1-2']], 'só está entregue quando o último pacote chega');
  const half = read({ parcels: [{ status: 'delivered', items: [line('POM', 1, 30)] }, { status: 'cancelled', items: [line('CABO', 1, 10)] }] });
  assert.deepEqual([half.status, half.fulfillment, half.items.map((item) => item.sku)], ['paid', 'entregue', ['POM']]);

  const gone = (shipping) => { const out = read({ parcels: [{ status: 'cancelled', items: [line('POM', 1, 30)], shipping }] }); return [out.status, out.fulfillment]; };
  assert.deepEqual(gone({}), ['cancelled', 'novo']);
  assert.deepEqual(gone({ posting_date: '2026-12-31T10:00:00Z' }), ['cancelled', 'enviado'], 'já tinha sido postado: a peça está na rua');
  assert.equal(read({ parcels: [{ items: [], shipping: { logistic_network: { id: 'fulfillment' } } }] }).own_stock, false);
});

test('a taxa sai do relatório financeiro: entradas menos saídas', () => {
  const { entry, line, sell } = fakeMagalu();
  const sale = entry('CREDIT', 'SALE', 100);
  const full = { transactions: [sale, entry('CREDIT', 'PROMOTION', 4), entry('DEBIT', 'DISCOUNT', 20, { subcategory: 'ABSOLUTE_DISCOUNT' }), entry('DEBIT', 'COMMISSION', 16), entry('DEBIT', 'FEE', 5), entry('DEBIT', 'SHIPPING_COST', 13.33), entry('INFORMATIVE', 'TAXES', 7)] };
  assert.equal(netOf(full), 69.67);
  assert.equal(netOf({ transactions: [sale] }), 0, 'sem a comissão, ainda está pela metade');
  assert.equal(netOf(null), 0);
  const order = toOrder(sell({ code: '1', items: [line('POM', 2, 30), line('CABO', 1, 40)] }), full);
  assert.deepEqual(order.items.map((item) => item.fees), [18.2, 12.13]);
});

test('produto do Magalu: o que o ERP pode e o que não pode mudar', () => {
  const read = (more) => { const row = toListing({ sku: 'A', title: 'A', status: 'PUBLISHED', active: true, ...more }, null, null); return [row.status, row.locked]; };
  assert.deepEqual([read(), read({ status: 'UNPUBLISHED' }), read({ active: false }), read({ status: 'BLOCKED' }), read({ status: 'UNDER_REVIEW' }), read({ fulfillment: true })],
    [['active', false], ['paused', false], ['paused', false], ['under_review', true], ['under_review', true], ['active', true]]);
});

test('manda quantidade e preço para o site do Magalu', async () => {
  let queue = [];
  const pushed = [];
  const s = server({
    next_listings_to_push: () => queue.splice(0),
    listing_pushed: (args) => { pushed.push([args.p_id, args.p_sent, args.p_error]); }
  });
  s.magalu.addItem({ sku: 'POM', price: 19.9, stock: 5 });
  s.magalu.addItem({ sku: 'CABO', price: 50, stock: 5 });
  s.magalu.items.get('CABO').price.list_price = 7990;
  s.magalu.addItem({ sku: 'NOVO', stock: null });
  await s.connect();
  const channel = { id: '9fe0d853-732b-4e4a-a0b0-cff988ed043d' };
  const send = async (...rows) => {
    queue = rows.map(([item, wanted]) => ({ ...s.db.tables.marketplace_listings.find((row) => row.item_id === item), id: item, channel: 'magalu', item_id: item, wanted }));
    await s.tick('push');
    return s.magalu.sent.splice(0).sort();
  };
  const body = (quantity) => ({ channel, quantity, type: 'AVAILABLE' });
  assert.deepEqual(await send(['POM', 2], ['SUMIU', 1]), [['stocks', 'POM', body(2)]]);
  assert.deepEqual(pushed.sort(), [['POM', 2, null], ['SUMIU', null, 'Magalu: erro 404']]);
  // Nunca teve estoque lá: a primeira vez cria, a segunda já atualiza.
  assert.deepEqual([await send(['NOVO', 3]), await send(['NOVO', 1])], [[['POST stocks', 'NOVO', body(3)]], [['stocks', 'NOVO', body(1)]]]);
  assert.equal(s.magalu.items.get('NOVO').stock, 1);

  s.db.tables.products = [['POM', 24.9], ['CABO', 45.55]].map(([code, value]) => ({ id: code, sku: code, situation: 'ativo', channel_prices: { magalu: { price: value } } }));
  assert.equal((await s.act('prices', { channel: 'magalu', dryRun: false })).updated, 2);
  assert.deepEqual(s.magalu.sent.map(([, sku, body]) => [sku, body.list_price, body.price]).sort(), [['CABO', 7990, 4555], ['POM', 2490, 2490]], 'o preço "de" nunca fica menor que o "por"');
});

test('acesso do Magalu: renova a cada duas horas e avisa quando a autorização acaba', async () => {
  const s = server();
  await s.connect();
  s.clock.at += 3 * 60 * MINUTE;
  assert.equal((await s.act('sync', { channel: 'magalu' })).ok, true);
  assert.deepEqual([s.token().refresh_token, s.token().external_user_id, s.token().extra.secrets.length], ['renova-2', 'loja-1', 2], 'renovar não perde a senha dos avisos');

  s.clock.at += 3 * 60 * MINUTE;
  s.magalu.noToken = 'invalid_client';
  await s.act('sync', { channel: 'magalu' });
  assert.match(s.market().last_error, /Trocar a chave/);
  assert.equal(s.market().expired, false);
  s.magalu.noToken = null;
  s.magalu.revoke();
  await s.act('sync', { channel: 'magalu' });
  assert.equal(s.market().expired, true);
});

test('venda digitada com o número do pacote: o ERP acha o pedido', async () => {
  const s = server();
  await s.connect();
  s.magalu.sell({ code: '902', items: [s.magalu.line('POM', 1, 30)] });
  s.db.tables.sales = [{ id: 'mao', channel_id: 'magalu', external_id: '902-1', status: 'paid', fulfillment: 'novo', demo: false, sale_at: new Date(s.clock.at).toISOString() }];
  s.clock.at += 2 * 60 * MINUTE;
  s.magalu.orders.get('902').updated_at = '2026-01-01T00:00:00.000Z'; // só a conferência de hora em hora acha
  await s.tick();
  assert.deepEqual(s.orders.map((order) => [order.external_id, order.aliases]), [['902', ['902-1']]]);
});
