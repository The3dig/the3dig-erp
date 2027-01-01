// Ligação com a Shopee (supabase/functions/lojas/shopee.js), com uma Shopee de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feesFrom, hmac } from '../supabase/functions/lojas/base.js';
import { toListings, toOrder } from '../supabase/functions/lojas/shopee.js';
import { ERP, fakeShopee, HOST, startServer } from './helpers/loja.mjs';

const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
const SHOP = { shop_id: '777' };
const price = (current, original = current) => [{ original_price: original, current_price: current }];
const line = (more) => ({ item_id: 11, item_name: 'Pomada', item_sku: 'POM', model_quantity_purchased: 1, model_original_price: 20, model_discounted_price: 20, ...more });

function server(rpc = {}) {
  const clock = { at: Date.parse('2026-12-31T12:00:00Z') };
  const shopee = fakeShopee({ clock: () => clock.at });
  const vault = [{ key: 'loja:shopee', value: { partner_id: '99', partner_key: 'chave-do-app' } }, { key: 'avisos', value: { publicKey: 'chave' } }];
  shopee.addItem({ item_id: 11, item_name: 'Pomada', item_sku: 'POM', price_info: price(20), stock_info_v2: shopee.stockOf(5) });
  shopee.addItem({ item_id: 12, item_name: 'Camiseta', item_sku: 'CAM', item_status: 'UNLIST' }, {
    tier_variation: [{ name: 'Tamanho', option_list: [{ option: 'P' }, { option: 'M' }] }],
    model: [
      { model_id: 121, tier_index: [0], model_sku: 'CAM-P', price_info: price(30), stock_info_v2: shopee.stockOf(3) },
      { model_id: 122, tier_index: [1], model_sku: '', price_info: price(30), stock_info_v2: shopee.stockOf(4) }
    ]
  });
  return { shopee, ...startServer({ channel: 'shopee', shop: shopee, clock, vars: { SUPABASE_URL: HOST }, vault, rpc }) };
}

test('a assinatura bate com o exemplo público do HMAC-SHA256', async () => {
  assert.equal(await hmac('key', 'The quick brown fox jumps over the lazy dog'), 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8');
});

test('a taxa do pedido é repartida pelo valor dos itens, sem perder centavo', () => {
  assert.deepEqual(feesFrom(49.3, [40, 30]), [11.83, 8.87]);
  assert.deepEqual(feesFrom(20, [10, 10, 10]), [3.33, 3.33, 3.34]);
  assert.deepEqual(feesFrom(8.5, [20]), [11.5]);
});

test('ligar a Shopee: autoriza, traz anúncios com variações e 30 dias de pedidos', async () => {
  const s = server();
  const sold = (sn, days) => s.shopee.sell({ sn, lines: [line()], at: s.clock.at - days * DAY, update_time: Math.floor((s.clock.at - days * DAY) / 1000) });
  [['VELHO', 40], ['A', 29], ['B', 15], ['C', 14], ['D', 13], ['E', 1]].forEach(([sn, days]) => sold(sn, days));
  const { url } = await s.act('connect', { channel: 'shopee', returnUrl: ERP });
  const query = new URL(url).searchParams;
  assert.match(url, /^https:\/\/open\.shopee\.com\.br\/auth\?/);
  assert.deepEqual(['partner_id', 'auth_type', 'redirect_uri', 'response_type'].map((name) => query.get(name)), ['99', 'seller', `${HOST}/functions/v1/lojas/retorno/shopee`, 'code']);

  assert.match(await s.connect(SHOP), /ok=1/);
  assert.deepEqual([s.market().api_connected, s.market().account, s.token().external_user_id], [true, 'LOJA SHOPEE', '777']);
  assert.equal(s.token().expires_at, '2026-12-31T16:00:00.000Z', 'o acesso vale quatro horas');
  assert.deepEqual(s.db.tables.marketplace_listings.map((row) => [row.id, row.title, row.sku, row.price, row.stock, row.status, row.locked]), [
    ['shopee:11', 'Pomada', 'POM', 20, 5, 'active', false],
    ['shopee:12:121', 'Camiseta — P', 'CAM-P', 30, 3, 'paused', false],
    ['shopee:12:122', 'Camiseta — M', 'CAM', 30, 4, 'paused', false]
  ]);
  const state = (await s.act('status')).channels.shopee;
  assert.equal(state.expires, '2027-12-31T12:00:00.000Z', 'a tela mostra até quando vale a autorização');
  assert.equal(JSON.stringify(state).includes('chave-do-app'), false);

  s.market().last_poll = null;
  await s.act('sync', { channel: 'shopee' });
  assert.deepEqual(s.orders.map((order) => [order.external_id, order.count_stock]), ['A', 'B', 'C', 'D', 'E'].map((sn) => [sn, false]), 'em pedaços de até 15 dias, sem pular nem repetir, e sem mexer no estoque');
});

test('entrou com a conta que junta várias lojas: explica o que fazer', async () => {
  const s = server();
  assert.match(decodeURIComponent(await s.connect({ main_account_id: '5' })), /msg=Shopee: entre com o login da loja/);
  assert.equal(s.market().api_connected, false);
});

test('vendeu na Shopee: confere a assinatura do aviso e traz o pedido com a taxa real', async () => {
  const s = server();
  await s.connect(SHOP);
  s.clock.at += MINUTE;
  s.shopee.sell({ sn: 'V1', lines: [line()], income: { escrow_amount: 11.5, items: [{ item_id: 11, model_id: 0, discounted_price: 20, shopee_discount: 0 }] } });
  const notice = (data, options) => s.shopee.notice(data, options);
  const data = { ordersn: 'V1', status: 'READY_TO_SHIP' };
  const ignored = { status: 200, waited: true };
  assert.deepEqual(await s.notify(...await notice(data, { secret: 'chave-de-outro' })), ignored);
  assert.deepEqual(await s.notify(...await notice(data, { from: 1 })), ignored);
  assert.deepEqual(await s.notify(...await notice({ verify_info: 'teste de endereço' })), ignored);
  assert.deepEqual(await s.notify('isto não é um aviso'), ignored);
  assert.equal(s.orders.length, 0, 'aviso sem assinatura certa, ou de outra loja, não faz nada');

  await s.notify(...await notice(data));
  assert.deepEqual(s.orders.map((order) => [order.external_id, order.count_stock, order.fulfillment, order.items[0].unit_price, order.items[0].fees]), [['V1', true, 'novo', 20, 8.5]]);
});

test('pedido da Shopee: taxa pelo repasse, situação e prazo', () => {
  const order = {
    order_sn: '261231ABC', order_status: 'READY_TO_SHIP', create_time: 1798700000, pay_time: 1798700060, ship_by_date: 1798900000, buyer_username: 'ana', fulfillment_flag: 'fulfilled_by_local_seller',
    item_list: [
      line({ model_quantity_purchased: 2, model_original_price: 25 }),
      line({ item_id: 12, item_name: 'Camiseta', item_sku: 'CAM', model_id: 121, model_name: 'P', model_sku: 'CAM-P', model_original_price: 30, model_discounted_price: 30 })
    ]
  };
  const income = { escrow_amount: 49.3, items: [{ item_id: 12, model_id: 121, discounted_price: 30, shopee_discount: 0 }, { item_id: 11, model_id: 0, discounted_price: 38, shopee_discount: 2 }] };
  const money = (out) => out.items.map((item) => [item.sku, item.unit_price, item.fees]);
  const out = toOrder(order, { income });
  assert.deepEqual(money(out), [['POM', 20, 11.83], ['CAM-P', 30, 8.87]], 'o cupom que a Shopee paga volta para a loja');
  assert.deepEqual(out.items.map((item) => [item.name, item.listing_id]), [['Pomada', 'shopee:11'], ['Camiseta — P', 'shopee:12:121']]);
  assert.deepEqual([out.status, out.fulfillment, out.at, out.ship_by, out.own_stock], ['paid', 'novo', '2026-12-31T06:53:20.000Z', '2027-01-02T14:26:40.000Z', true]);

  assert.deepEqual(money(toOrder(order)), [['POM', 20, null], ['CAM-P', 30, null]], 'a conta ainda não saiu: taxa vazia, nunca zero');
  assert.deepEqual(money(toOrder(order, { income: { ...income, items: income.items.slice(1) } })).map((item) => item[2]), [null, null], 'conta pela metade não vale');
  assert.equal(money(toOrder({ ...order, item_list: [line({ model_discounted_price: 0, model_original_price: 25 })] }))[0][1], 25, 'em "leve mais", a Shopee manda o preço com desconto zerado');

  const step = (change) => { const read = toOrder({ ...order, ...change }); return [read.status, read.fulfillment]; };
  assert.deepEqual(['UNPAID', 'PENDING', 'PROCESSED', 'SHIPPED', 'TO_CONFIRM_RECEIVE', 'COMPLETED'].map((status) => step({ order_status: status })), [
    ['waiting', 'novo'], ['waiting', 'novo'], ['paid', 'separado'], ['paid', 'enviado'], ['paid', 'entregue'], ['paid', 'entregue']
  ]);
  assert.deepEqual(step({ order_status: 'CANCELLED' }), ['cancelled', 'novo']);
  assert.deepEqual(step({ order_status: 'CANCELLED', package_list: [{ logistics_status: 'LOGISTICS_DELIVERY_FAILED' }] }), ['cancelled', 'enviado'], 'cancelado com o pacote na rua: a peça não está na prateleira');
  assert.deepEqual(step({ order_status: 'IN_CANCEL' }), ['paid', 'novo'], 'pediu para cancelar, mas ainda não cancelou');
  assert.equal(toOrder({ ...order, order_status: 'SHIPPED' }).ship_by, null);
  assert.equal(toOrder({ ...order, fulfillment_flag: 'fulfilled_by_shopee' }).own_stock, false);
});

test('anúncio da Shopee: promoção, depósito e o que é controlado por ela', () => {
  const read = (more) => toListings({ item_id: 1, item_name: 'x', item_status: 'NORMAL', price_info: price(15, 20), stock_info_v2: { seller_stock: [{ location_id: 'BRZ', stock: 2 }, { location_id: 'BRA', stock: 3 }], summary_info: { total_available_stock: 4 } }, ...more }, null, 777)[0];
  const row = read();
  assert.deepEqual([row.price, row.stock, row.extra, row.locked, row.permalink], [15, 5, { local: 'BRZ', preco_cheio: 20 }, false, 'https://shopee.com.br/product/777/1']);
  assert.deepEqual([read({ item_status: 'BANNED' }), read({ item_status: 'REVIEWING' }), read({ is_fulfillment_by_shopee: true })].map((one) => [one.status, one.locked]), [['under_review', true], ['under_review', true], ['active', true]]);
  assert.equal(read({ stock_info_v2: { summary_info: { total_available_stock: 4 } } }).stock, 4);
});

test('acesso vencido renova sozinho; só a recusa de verdade pede para autorizar de novo', async () => {
  const s = server();
  await s.connect(SHOP);
  s.clock.at += 10 * MINUTE;
  s.shopee.expire();
  assert.equal((await s.act('sync', { channel: 'shopee' })).ok, true, 'a Shopee derrubou o acesso antes da hora');
  assert.equal(s.shopee.count('/auth/access_token/get'), 1);
  assert.deepEqual([s.token().refresh_token, s.token().external_user_id], ['renova-2', '777']);

  s.clock.at += 5 * 60 * MINUTE;
  for (const [reason, said] of [[['error_server', 'Tente mais tarde.'], /Shopee: Tente mais tarde/], [['error_sign', 'Wrong sign.', 403], /Trocar a chave/]]) {
    s.shopee.noToken = reason;
    assert.equal((await s.act('sync', { channel: 'shopee' })).status, 502);
    assert.deepEqual([s.token().refresh_token, s.market().expired], ['renova-2', false], reason[0]);
    assert.match(s.market().last_error, said);
  }
  s.shopee.noToken = ['error_auth', 'Invalid refresh_token.'];
  await s.act('sync', { channel: 'shopee' });
  assert.deepEqual([s.market().expired, s.market().last_error], [true, 'Shopee: a autorização venceu. Toque em Conectar de novo.']);
});

test('manda a quantidade para a Shopee; a recusa fica no anúncio', async () => {
  let queue = [];
  const pushed = [];
  const s = server({
    next_listings_to_push: () => queue.splice(0),
    listing_pushed: (args) => { pushed.push([args.p_id, args.p_sent, args.p_error]); }
  });
  await s.connect(SHOP);
  queue = [
    { id: 'a', channel: 'shopee', item_id: '12', variation_id: '121', wanted: 0, extra: {} },
    { id: 'b', channel: 'shopee', item_id: '12', variation_id: '122', wanted: 7, extra: {} },
    { id: 'c', channel: 'shopee', item_id: '11', variation_id: null, wanted: 2, extra: { local: 'BRZ' } }
  ];
  await s.tick('push');
  assert.deepEqual(s.shopee.sent.sort((a, b) => a.item_id - b.item_id), [
    { item_id: 11, stock_list: [{ model_id: 0, seller_stock: [{ location_id: 'BRZ', stock: 2 }] }] },
    { item_id: 12, stock_list: [{ model_id: 121, seller_stock: [{ stock: 0 }] }, { model_id: 122, seller_stock: [{ stock: 7 }] }] }
  ]);
  assert.deepEqual(pushed.sort(), [['a', 0, null], ['b', 7, null], ['c', 2, null]]);

  pushed.length = 0;
  s.shopee.refuse = 121;
  queue = [{ id: 'a', channel: 'shopee', item_id: '12', variation_id: '121', wanted: 1, extra: {} }];
  await s.tick('push');
  assert.deepEqual(pushed, [['a', null, 'Shopee: estoque menor que o reservado']]);
});

test('preço: em promoção a Shopee não aceita, e o ERP diz por quê', async () => {
  const s = server();
  s.shopee.items.get('11').price_info = price(20, 25);
  await s.connect(SHOP);
  s.db.tables.products = [['POM', 22], ['CAM-P', 35]].map(([code, value]) => ({ id: code, sku: code, situation: 'ativo', channel_prices: { shopee: { price: value } } }));
  const out = await s.act('prices', { channel: 'shopee', dryRun: false });
  assert.deepEqual([out.updated, out.failed.map((one) => one.sku)], [1, ['POM']]);
  assert.match(out.failed[0].error, /está em promoção/);
  assert.deepEqual(s.shopee.sent, [{ item_id: 12, price_list: [{ model_id: 121, original_price: 35 }] }]);
});

test('não deu para ler um anúncio agora: ele continua na lista', async () => {
  const s = server();
  s.shopee.addItem({ item_id: 13, item_name: 'Cabo', item_sku: 'CABO', price_info: price(10), stock_info_v2: s.shopee.stockOf(1) });
  await s.connect(SHOP);
  s.shopee.refuse = 'get_model_list';
  s.shopee.items.delete('13');
  await s.act('sync', { channel: 'shopee' });
  assert.deepEqual(s.db.tables.marketplace_listings.map((row) => row.id), ['shopee:11', 'shopee:12:121', 'shopee:12:122'], 'só sai o que sumiu da loja');
});
