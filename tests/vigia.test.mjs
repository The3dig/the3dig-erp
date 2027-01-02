// Vigia: o que o servidor das lojas percebe sozinho e avisa uma vez só (supabase/functions/lojas/vigia.js),
// e o cartão "Atenção" do Painel (assets/js/vigia.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restDb } from '../supabase/functions/lojas/nucleo.js';
import { magalu } from '../supabase/functions/lojas/magalu.js';
import { mercadolivre } from '../supabase/functions/lojas/mercadolivre.js';
import { shopee } from '../supabase/functions/lojas/shopee.js';
import { createVigia } from '../supabase/functions/lojas/vigia.js';
import { makeBrowser } from './helpers/browser.mjs';
import { fakeDb, fakeMercadoLivre, HOST, startServer } from './helpers/loja.mjs';

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ENV = { SUPABASE_URL: HOST, ML_CLIENT_ID: '1234', ML_CLIENT_SECRET: 'segredo', ML_REDIRECT_URI: `${HOST}/functions/v1/ml-auth` };
const TEN = '2027-01-02T13:00:00Z'; // dez da manhã em Brasília
const sku = (value) => [{ id: 'SELLER_SKU', value_name: value }];

/** O servidor inteiro, com um Mercado Livre de mentira que tem um anúncio: MLB1, a pomada. */
function server(rpc = {}) {
  const clock = { at: Date.parse(TEN) };
  const ml = fakeMercadoLivre({ clock: () => clock.at });
  ml.addItem({ id: 'MLB1', title: 'Kit 2 pomadas', available_quantity: 5, attributes: sku('POM-K2') });
  const s = { ml, ...startServer({ channel: 'mercadolivre', shop: ml, clock, vars: ENV, rpc }) };
  const rows = () => s.db.tables.store_warnings || [];
  return {
    ...s,
    rows,
    /** Os avisos abertos, sem o nome da loja na frente. */
    open: () => rows().filter((row) => !row.resolved_at).map((row) => row.id.replace('mercadolivre:', '')).sort(),
    /** Volta curta do relógio: pedidos, perguntas e mensagens. */
    quick: () => { clock.at += 3 * MINUTE; return s.tick(); },
    /** Volta completa: relê também os anúncios. */
    full: () => { clock.at += 61 * MINUTE; return s.tick(); },
    complaints: () => s.db.tables.integration_log.filter((row) => row.kind === 'vigia').map((row) => row.message)
  };
}

const question = (id, more) => ({ id, item_id: 'MLB1', seller_id: 555, status: 'UNANSWERED', text: 'Serve para joelho?', date_created: TEN, deleted_from_listing: false, from: { id: 9, nickname: 'MARIA-123' }, ...more });

/* ------------------------------- guardar e avisar ------------------------------- */

test('prazo do catálogo: avisa uma vez, com a data, e sai quando a loja desiste', async () => {
  const s = server();
  s.ml.forewarned.set('MLB1', { status: 'date_defined', moderation_date: '2027-01-05T13:00:00Z' });
  await s.connect();
  s.market().hands_off = ['POM-K2']; // "não mexer" é sobre mexer: vigiar, vigia
  const body = 'Kit 2 pomadas. O Mercado Livre pode pausar este anúncio em 05/01: ele quer o produto também no catálogo.';
  assert.deepEqual(s.told, [{ title: 'Mercado Livre: anúncio pode ser pausado', body, tag: 'mercadolivre:catalogo:MLB1', hash: '#painel' }]);
  const [{ first_seen: first, last_seen: last, ...row }] = s.rows();
  assert.deepEqual(row, {
    id: 'mercadolivre:catalogo:MLB1', channel: 'mercadolivre', kind: 'catalogo', title: 'Anúncio pode ser pausado', body, until: '2027-01-05T13:00:00.000Z',
    link: 'https://vendedores.mercadolivre.com.br/anuncios/lista?page=1&search=MLB1', item_id: 'MLB1', sku: 'POM-K2'
  });
  assert.deepEqual([first, last], [new Date(TEN).toISOString(), new Date(TEN).toISOString()]);

  await s.full();
  assert.deepEqual([s.told.length, s.rows()[0].first_seen, s.rows()[0].last_seen], [1, first, new Date(s.clock.at).toISOString()], 'continua lá: não toca de novo');

  s.rows()[0].seen_at = 'a pessoa já viu';
  await s.full();
  assert.equal(s.rows()[0].seen_at, 'a pessoa já viu');
  s.ml.forewarned.get('MLB1').moderation_date = '2027-01-08T13:00:00Z';
  await s.full();
  assert.deepEqual([s.rows()[0].seen_at, s.rows()[0].until, s.told.length], [null, '2027-01-08T13:00:00.000Z', 1], 'mudou o prazo: volta para a tela, sem tocar');

  s.ml.forewarned.clear();
  await s.quick();
  assert.deepEqual(s.open(), ['catalogo:MLB1'], 'a volta curta não olha o catálogo: não pode dizer que acabou');
  await s.full();
  assert.deepEqual([s.open(), s.rows()[0].resolved_at], [[], new Date(s.clock.at).toISOString()]);

  s.rows()[0].seen_at = 'a pessoa já viu';
  s.ml.forewarned.set('MLB1', { status: 'date_expired', moderation_date: '2027-01-02T13:00:00Z' });
  await s.full();
  assert.deepEqual([s.open(), s.rows().length, s.rows()[0].seen_at, s.rows()[0].first_seen], [['catalogo:MLB1'], 1, null, new Date(s.clock.at).toISOString()], 'voltou: é novidade de novo');
  assert.match(s.told[1].title, /acabou o prazo do anúncio$/);
  assert.equal(s.told[1].body, 'Kit 2 pomadas. O Mercado Livre pode pausar este anúncio a qualquer hora: ele quer o produto também no catálogo.');
});

test('a pomada é só observada: o vigia lê e não escreve nada na loja', async () => {
  const s = server();
  const until = '2027-01-05T13:00:00Z';
  ['MLB2', 'MLB3'].forEach((id) => s.ml.addItem({ id, title: `Pomada ${id}`, status: 'paused', available_quantity: 8, attributes: sku(id) }));
  await s.connect();
  s.market().hands_off = ['POM-K2', 'MLB2', 'MLB3'];
  s.db.tables.marketplace_listings.forEach((row) => { row.wanted = 8; });
  s.ml.calls.length = 0;
  s.ml.forewarned.set('MLB1', { status: 'date_defined', moderation_date: until });
  s.ml.penalties.set('MLB2', [{ wordings: [{ type: 'REASON', value: 'Pausamos.' }] }]);
  s.ml.penalties.set('MLB3', []);
  s.ml.questions = [question(1)];
  s.ml.unread = [{ resource: '/packs/2000111/sellers/555', count: 1 }];
  s.ml.claims = [{ id: 1, resource: 'order', resource_id: 2000111, status: 'opened', type: 'mediations' }];
  const photo = () => s.db.tables.marketplace_listings.map((row) => [row.item_id, row.title, row.price, row.wanted, row.sku, row.status]);
  const before = photo();
  await s.full();
  await s.full();
  assert.deepEqual([s.open(), s.complaints()], [['catalogo:MLB1', 'mensagem:2000111:1', 'pausa:MLB2', 'pergunta:1', 'reclamacao:1'], []]);
  assert.deepEqual(s.ml.calls.filter((call) => !call.startsWith('GET ') && call !== 'POST /oauth/token'), []);
  assert.deepEqual([before.length, photo()], [3, before]);
});

test('o catálogo ainda sem data marcada não assusta ninguém, e data que já passou vale como vencida', async () => {
  const s = server();
  s.ml.forewarned.set('MLB1', { status: 'date_not_defined', moderation_date: null });
  s.ml.forewarned.set('MLB7', { status: 'date_defined', moderation_date: '2027-01-01T13:00:00Z' });
  s.ml.forewarned.set('MLB8', { status: 'date_expired', moderation_date: null });
  await s.connect();
  assert.deepEqual(s.rows().map((row) => [row.id, row.title, row.until]), [
    ['mercadolivre:catalogo:MLB7', 'Acabou o prazo do anúncio', '2027-01-01T13:00:00.000Z'], ['mercadolivre:catalogo:MLB8', 'Acabou o prazo do anúncio', null]
  ]);
  assert.match(s.rows()[0].body, /^Anúncio MLB7\. /, 'anúncio que o ERP não conhece aparece pelo número');
});

test('duas voltas do relógio que se cruzam tocam o celular uma vez só', async () => {
  const s = server();
  await s.connect();
  s.ml.questions = [question(1)];
  s.clock.at += 3 * MINUTE;
  await Promise.all([s.tick(), s.tick()]);
  assert.equal(s.told.length, 1);

  s.ml.questions = [];
  await s.quick();
  s.ml.questions = [question(1)];
  s.clock.at += 3 * MINUTE;
  await Promise.all([s.tick(), s.tick()]);
  assert.deepEqual([s.told.length, s.open()], [2, ['pergunta:1']], 'também quando o aviso volta');
});

test('até três novidades tocam uma a uma; mais que isso vira um resumo', async () => {
  const s = server();
  await s.connect();
  s.ml.questions = [question(1), question(2), question(3)];
  await s.quick();
  assert.equal(s.told.length, 3);

  s.ml.questions.push(question(4), question(5), question(6));
  s.ml.unread = [{ resource: '/packs/2000111/sellers/555', count: 1 }];
  await s.quick();
  assert.deepEqual(s.told.slice(3), [{ title: 'Mercado Livre: 4 avisos novos', body: 'Pergunta sem resposta (3)\nMensagem de cliente', tag: 'vigia-mercadolivre', hash: '#painel' }]);
  assert.equal(s.open().length, 7, 'na tela aparecem todos');
});

test('só grava quando muda alguma coisa, e uma vez por hora para dizer que continua', async () => {
  const s = server();
  s.ml.questions = [question(1)];
  await s.connect();
  const writes = [];
  const { upsert } = s.db;
  s.db.upsert = (table, rows, key) => { if (table === 'store_warnings') writes.push(rows.length); return upsert(table, rows, key); };
  await s.quick();
  await s.quick();
  assert.deepEqual(writes, []);
  await s.full();
  assert.deepEqual(writes, [1]);
  s.ml.questions[0].text = 'Serve para coluna?';
  s.rows()[0].seen_at = 'já vi';
  await s.quick();
  assert.deepEqual([writes.length, /coluna/.test(s.rows()[0].body), s.rows()[0].seen_at], [2, true, 'já vi'], 'mudou só o texto: atualiza e não volta para a tela');
});

test('resolvido há mais de trinta dias sai do banco', async () => {
  const s = server();
  await s.connect();
  const old = (id, days) => ({ id, channel: 'shopee', kind: 'anuncio', title: 'x', resolved_at: new Date(s.clock.at - days * DAY).toISOString() });
  s.db.tables.store_warnings = [old('velho', 31), old('novo', 29)];
  await s.quick();
  assert.equal(s.rows().length, 2, 'só na volta completa');
  await s.full();
  assert.deepEqual(s.rows().map((row) => row.id), ['novo']);
});

test('desligou a loja: os avisos dela saem; tocou em Atualizar: confere na hora', async () => {
  const s = server();
  s.ml.questions = [question(1)];
  await s.connect();
  s.ml.questions = [question(2)];
  s.ml.forewarned.set('MLB1', { status: 'date_defined', moderation_date: '2027-01-05T13:00:00Z' });
  await s.act('sync', { channel: 'mercadolivre' });
  await s.settle();
  assert.deepEqual(s.open(), ['catalogo:MLB1', 'pergunta:2']);
  s.db.tables.store_warnings.push({ id: 'shopee:x', channel: 'shopee', kind: 'anuncio', title: 'x', resolved_at: null });
  await s.act('disconnect', { channel: 'mercadolivre' });
  assert.deepEqual(s.open(), ['shopee:x']);

  const told = s.told.length;
  assert.equal((await s.act('sync', { channel: 'mercadolivre' })).status, 409);
  await s.settle();
  assert.equal(s.told.length, told, 'loja desligada não avisa nada');
});

/* ------------------------------ o que o Mercado Livre pede ------------------------------ */

test('pergunta sem resposta: avisa em minutos, com o texto e sem o nome de quem perguntou', async () => {
  const s = server();
  await s.connect();
  s.ml.questions = [question(1, { text: '  Serve\npara  joelho? 😀 ' }), question(2, { status: 'ANSWERED' }), question(3, { deleted_from_listing: true })];
  await s.quick();
  assert.deepEqual(s.told.map((message) => [message.title, message.body]), [['Mercado Livre: pergunta sem resposta', 'Kit 2 pomadas: “Serve para joelho? 😀”']]);
  assert.equal(s.rows()[0].link, 'https://produto.mercadolivre.com.br/MLB1');
  assert.equal(JSON.stringify(s.rows()).includes('MARIA'), false);

  s.ml.questions[0].status = 'ANSWERED';
  s.db.tables.marketplace_listings[0].permalink = 'http://sem-cadeado';
  s.ml.questions.push(question(5));
  await s.quick();
  assert.deepEqual([s.open(), s.rows()[1].link], [['pergunta:5'], null], 'respondeu: some; e só endereço https vira botão');

  s.ml.questions = [question(4, { text: '😀'.repeat(900) })];
  await s.quick();
  assert.equal([...s.rows()[2].body].length, 500);
  assert.match(s.rows()[2].body, /😀$/u, 'texto enorme é cortado sem partir o último emoji');
});

test('mensagem de cliente: mais uma na mesma conversa é outro aviso, e a conversa nunca é aberta', async () => {
  const s = server();
  await s.connect();
  s.ml.unread = [{ resource: '/packs/2000111/sellers/555', count: 1 }];
  await s.quick();
  s.ml.unread[0].count = 3;
  await s.quick();
  assert.deepEqual(s.told.map((message) => [message.title, message.body]), [
    ['Mercado Livre: mensagem de cliente', 'Pedido 2000111. Leia e responda no Mercado Livre.'],
    ['Mercado Livre: 3 mensagens de cliente', 'Pedido 2000111. Leia e responda no Mercado Livre.']
  ]);
  assert.deepEqual(s.open(), ['mensagem:2000111:3']);
  assert.equal(s.rows()[1].link, 'https://www.mercadolivre.com.br/vendas/2000111/detalhe');
  assert.equal(s.ml.count('GET /messages/packs'), 0, 'abrir marcaria como lida');
  s.ml.unread = [{ resource: '/packs/2000111/sellers/555', count: 0 }];
  await s.quick();
  assert.deepEqual(s.open(), []);
});

test('reclamação aberta: diz do que é e até quando responder', async () => {
  const s = server();
  const claim = (id, more) => ({
    id, resource: 'order', resource_id: 2000111, status: 'opened', type: 'mediations', stage: 'claim', reason_id: 'PNR3430',
    players: [
      { role: 'complainant', type: 'buyer', user_id: 9, available_actions: [{ action: 'x', mandatory: true, due_date: '2027-01-02T15:00:00.000-04:00' }] },
      { role: 'respondent', type: 'seller', user_id: 555, available_actions: [
        { action: 'refund', mandatory: false, due_date: '2027-01-03T10:00:00.000-04:00' },
        { action: 'send_message', mandatory: true, due_date: '2027-01-09T10:00:00.000-04:00' },
        { action: 'evidence', mandatory: true, due_date: '2027-01-05T10:00:00.000-04:00' }] }
    ],
    ...more
  });
  s.ml.claims = [
    claim(1), claim(2, { type: 'returns', reason_id: 'PDD9939', players: [] }),
    claim(3, { type: 'cancel_purchase', reason_id: null, resource: 'shipment' }), claim(4, { status: 'closed' })
  ];
  await s.connect();
  assert.deepEqual(s.rows().map((row) => [row.id, row.title, row.body, row.until, row.link]), [
    ['mercadolivre:reclamacao:1', 'Reclamação aberta', 'Pedido 2000111. O cliente diz que não recebeu. Responda até 05/01.', '2027-01-05T14:00:00.000Z', 'https://www.mercadolivre.com.br/vendas/2000111/detalhe'],
    ['mercadolivre:reclamacao:2', 'Devolução aberta', 'Pedido 2000111. O cliente diz que veio diferente ou com defeito. Veja no Mercado Livre se falta responder.', null, 'https://www.mercadolivre.com.br/vendas/2000111/detalhe'],
    ['mercadolivre:reclamacao:3', 'Pedido de cancelamento', 'Reclamação 3. Responda até 05/01.', '2027-01-05T14:00:00.000Z', null]
  ]);
});

test('anúncio pausado pelo Mercado Livre é diferente do que a pessoa pausou', async () => {
  const s = server();
  const reason = (value) => [{ name: 'x', id: '1', wordings: [{ type: 'REMEDY', value: 'Arrume.' }, { type: 'REASON', value }] }];
  ['MLB2', 'MLB3', 'MLB4', 'MLB5'].forEach((id) => s.ml.addItem({ id, title: `Anúncio ${id}`, status: 'paused', available_quantity: 8 }));
  await s.connect();
  s.ml.trouble = [/moderation_penalty/, 500];
  await s.full();
  assert.deepEqual([s.open(), s.complaints()], [[], []], 'sem nada parado com estoque, nem pergunta');
  s.ml.trouble = null;

  s.db.tables.marketplace_listings.forEach((row) => { row.wanted = row.item_id === 'MLB5' ? 0 : 8; });
  s.ml.penalties.set('MLB2', reason('Pausamos porque o preço mudou demais.')); // MLB3: a pessoa pausou
  s.ml.penalties.set('MLB4', reason('As fotos têm texto.'));
  s.ml.penalties.set('MLB5', reason('Pausamos.')); // sem estoque: pausado é o certo
  await s.full();
  assert.deepEqual(s.open(), ['pausa:MLB2']);
  assert.deepEqual([s.told[0].title, s.told[0].body], ['Mercado Livre: anúncio pausado pelo Mercado Livre', 'Anúncio MLB2. O motivo que ele deu: “Pausamos porque o preço mudou demais.”']);
});

/* ------------------------------ quando a leitura falha ------------------------------ */

test('leitura pela metade não dá nada por resolvido, e o que foi lido aparece', async () => {
  const s = server();
  s.ml.forewarned.set('MLB1', { status: 'date_defined', moderation_date: '2027-01-05T13:00:00Z' });
  s.ml.questions = Array.from({ length: 60 }, (_, index) => question(index + 1));
  await s.connect();
  assert.equal(s.open().length, 61, 'lê todas as páginas');

  s.ml.forewarned.set('MLB2', { status: 'date_defined', moderation_date: '2027-01-06T13:00:00Z' });
  s.ml.trouble = [/MLB1\/catalog_forewarning|questions.*offset=50/, 500];
  s.ml.questions = s.ml.questions.slice(0, 55);
  await s.full();
  assert.deepEqual([s.open().filter((id) => id.startsWith('catalogo')), s.open().filter((id) => id.startsWith('pergunta')).length], [['catalogo:MLB1', 'catalogo:MLB2'], 60]);
  assert.deepEqual([s.market().last_error, s.complaints().length], [null, 2], 'a loja não fica com erro: o vigia anota para si');
  await s.full();
  assert.equal(s.complaints().length, 2, 'uma vez por dia');

  s.ml.trouble = null;
  await s.full();
  assert.equal(s.open().length, 57, 'voltou a ler: agora sim, o que sumiu acabou');
});

test('sem permissão no aplicativo: nada aparece, nada se resolve e a loja não fica com erro', async () => {
  const s = server();
  s.ml.questions = [question(1)];
  await s.connect();
  const tokens = s.ml.count('POST /oauth/token');
  for (const status of [403, 404, 401]) {
    s.ml.trouble = [/questions|messages|claims/, status];
    await s.quick();
    s.clock.at += 20 * MINUTE; // acesso com mais de cinco minutos: em um pedido, 401 renovaria
    await s.full();
    assert.deepEqual([s.open(), s.market().last_error], [['pergunta:1'], null], `resposta ${status}`);
  }
  assert.deepEqual(s.complaints(), ['Falta permissão no aplicativo da loja para ver: pergunta, mensagem, reclamacao.'], 'uma linha por dia');
  assert.equal(s.ml.count('POST /oauth/token'), tokens, 'não gasta a chave de renovação');
  s.clock.at += DAY;
  s.ml.trouble[1] = 403;
  await s.full();
  assert.equal(s.complaints().length, 2);
});

test('o vigia quebrado não segura pedido nem estoque', async () => {
  const pushed = [];
  let queue = [];
  const s = server({ next_listings_to_push: () => queue.splice(0), listing_pushed: (args) => { pushed.push(args.p_sent); } });
  await s.connect();
  const { select } = s.db;
  s.db.select = async (table, query) => { if (table === 'store_warnings') throw new Error('tabela não existe'); return select(table, query); };
  s.ml.sell({ id: 20, item: 'MLB1' });
  queue = [{ id: 'mercadolivre:MLB1', channel: 'mercadolivre', item_id: 'MLB1', variation_id: null, wanted: 3 }];
  await s.full();
  assert.deepEqual([s.orders.map((order) => order.external_id), pushed, s.market().last_error], [['20'], [3], null]);
  await s.full();
  assert.deepEqual(s.complaints(), ['tabela não existe'], 'banco ainda sem a tabela: anota uma vez');
  s.db.select = async (table) => { throw new Error(`sem banco para ${table}`); };
  const quiet = createVigia({ db: s.db, now: () => s.clock.at });
  await quiet.look({ store: mercadolivre }, s.clock.at); // nem isso dá erro
});

test('estoque demorado não deixa o vigia para depois', async () => {
  let during = null;
  const s = server({ next_listings_to_push: async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); during = s.open(); return []; } });
  await s.connect();
  s.ml.questions = [question(1)];
  await s.quick();
  assert.deepEqual(during, ['pergunta:1']);
});

/* ---------------------------- o que vale para qualquer loja ---------------------------- */

/** Só o vigia, com o banco na memória. */
function lookout(seed, at = TEN) {
  const clock = { at: Date.parse(at) };
  const told = [];
  const db = fakeDb({ marketplaces: ['mercadolivre', 'shopee', 'magalu'].map((id) => ({ id, last_poll: at, last_sync: at })), ...seed }, {}, () => clock.at);
  const vigia = createVigia({ db, log: async () => {}, tell: async (message) => { told.push(message); }, now: () => clock.at });
  const look = (store, more, deadline = Infinity) => vigia.look({ store, ...more }, deadline);
  const open = () => (db.tables.store_warnings || []).filter((row) => !row.resolved_at).map((row) => row.id);
  return { clock, db, told, look, open };
}

test('anúncio parado com estoque: avisa com o motivo, e só quando não foi a pessoa nem a falta de estoque', async () => {
  const listing = (item, status, more) => ({ id: `mercadolivre:${item}`, channel: 'mercadolivre', source: 'api', item_id: item, title: item, sku: item, status, wanted: 5, extra: {}, ...more });
  const v = lookout({
    marketplace_listings: [
      listing('revisao', 'under_review', { extra: { motivo: 'outro, waiting_for_patch' } }), listing('inativo', 'inactive'), listing('foto', 'paused', { extra: { motivo: 'picture_download_pending' } }),
      listing('novidade', 'paused', { extra: { motivo: 'codigo_novo' } }),
      listing('pessoa', 'paused'), listing('zerou', 'paused', { extra: { motivo: 'out_of_stock' } }), listing('vendendo', 'active'), listing('encerrado', 'closed'),
      listing('sem-estoque', 'under_review', { wanted: 0 }), listing('sem-produto', 'under_review', { wanted: null }), listing('anotado', 'under_review', { source: 'manual' }),
      listing('p', 'inactive', { id: 'mercadolivre:cam:1', item_id: 'cam', title: 'Camiseta — algodão — P', wanted: 0 }), listing('m', 'inactive', { id: 'mercadolivre:cam:2', item_id: 'cam', title: 'Camiseta — algodão — M' }),
      listing('g', 'inactive', { id: 'mercadolivre:cam:3', item_id: 'cam', title: 'Camiseta — algodão — G', wanted: null })
    ]
  });
  await v.look(mercadolivre, {});
  assert.deepEqual(v.open(), [], 'sem ter relido os anúncios, não julga');
  await v.look(mercadolivre, { full: true });
  assert.deepEqual(v.db.tables.store_warnings.map((row) => [row.id.replace('mercadolivre:anuncio:', ''), row.body]), [
    ['revisao', 'revisao: o Mercado Livre pediu para corrigir alguma coisa; corrigido, ele volta. Você tem estoque e ele não está vendendo.'],
    ['inativo', 'inativo: a loja deixou inativo. Você tem estoque e ele não está vendendo.'],
    ['foto', 'foto: as fotos ainda não carregaram no Mercado Livre. Você tem estoque e ele não está vendendo.'],
    ['novidade', 'novidade: a loja pausou. Você tem estoque e ele não está vendendo.'],
    ['cam', 'Camiseta — algodão: a loja deixou inativo. Você tem estoque e ele não está vendendo.']
  ]);
  assert.deepEqual([v.told.length, v.told[0].body], [1, 'Anúncio parado (5)']);

  v.db.tables.marketplace_listings.forEach((row) => { row.status = 'active'; });
  await v.look(mercadolivre, {});
  assert.equal(v.open().length, 5);
  await v.look(mercadolivre, { full: true });
  assert.deepEqual(v.open(), []);
});

test('Shopee e Magalu: bloqueado ou em análise avisa, e o botão abre a página do vendedor', async () => {
  const listing = (channel, item, status) => ({ id: `${channel}:${item}`, channel, source: 'api', item_id: item, title: 'Bola — tamanho 5', sku: item, status, wanted: 2, extra: {} });
  const v = lookout({ marketplace_listings: [listing('shopee', '11', 'under_review'), listing('shopee', '12', 'paused'), listing('magalu', 'BOLA', 'under_review'), listing('magalu', 'REDE', 'paused')] });
  await v.look(shopee, { full: true });
  await v.look(magalu, { full: true });
  assert.deepEqual(v.db.tables.store_warnings.map((row) => [row.id, row.link]), [
    ['shopee:anuncio:11', 'https://seller.shopee.com.br/portal/product/11'],
    ['magalu:anuncio:BOLA', 'https://seller.magalu.com/products']
  ]);
  assert.match(v.told[0].title, /^Shopee: anúncio parado$/);
  assert.match(v.told[1].body, /^Bola — tamanho 5: a loja está analisando ou tirou do ar\./);
});

const sale = (id, shipBy, more) => ({
  id: `shopee_${id}`, external_id: id, channel_id: 'shopee', status: 'paid', demo: false, fulfillment: 'novo', ship_by: new Date(shipBy).toISOString(), created_at: '2027-01-01T00:00:00.000Z',
  items: [{ name: 'Pomada', qty: 2 }, { name: 'Bola', qty: 1 }], ...more
});

test('pedido para enviar hoje: o dia é o de Brasília, e o atrasado tem outro título', async () => {
  const v = lookout({
    sales: [
      sale('tarde', '2027-01-02T18:00:00Z'), sale('fim', '2027-01-03T02:59:59Z', { fulfillment: 'separado' }), sale('meia-noite', '2027-01-03T03:00:00Z'), sale('atrasado', '2027-01-01T20:00:00Z'),
      sale('amanha', '2027-01-03T03:01:00Z'), sale('saiu', '2027-01-02T18:00:00Z', { fulfillment: 'enviado' }), sale('cancelado', '2027-01-02T18:00:00Z', { status: 'cancelled' }),
      sale('demonstracao', '2027-01-02T18:00:00Z', { demo: true }), sale('outra-loja', '2027-01-02T18:00:00Z', { channel_id: 'magalu' }), sale('agora', '2027-01-02T18:00:00Z', { created_at: '2027-01-02T12:30:00.000Z' })
    ]
  });
  await v.look(shopee, {});
  assert.deepEqual(v.db.tables.store_warnings.map((row) => [row.id.replace('shopee:envio:', ''), row.title, row.body, row.until, row.link]), [
    ['tarde', 'Enviar hoje', '2× Pomada, 1× Bola. Pedido tarde. Envie até 15:00.', '2027-01-02T18:00:00.000Z', 'https://seller.shopee.com.br/portal/sale/order?type=toship'],
    ['fim', 'Enviar hoje', '2× Pomada, 1× Bola. Pedido fim. Envie até o fim do dia.', '2027-01-03T02:59:59.000Z', 'https://seller.shopee.com.br/portal/sale/order?type=toship'],
    ['meia-noite', 'Enviar hoje', '2× Pomada, 1× Bola. Pedido meia-noite. Envie até o fim do dia.', '2027-01-03T03:00:00.000Z', 'https://seller.shopee.com.br/portal/sale/order?type=toship'],
    ['atrasado', 'Envio atrasado', '2× Pomada, 1× Bola. Pedido atrasado. O prazo era 01/01.', '2027-01-01T20:00:00.000Z', 'https://seller.shopee.com.br/portal/sale/order?type=toship']
  ]);

  v.clock.at = Date.parse('2027-01-03T01:30:00Z'); // ainda é dia 2 em Brasília
  v.db.tables.store_warnings.forEach((row) => { row.seen_at = 'já vi'; });
  await v.look(shopee, {});
  assert.deepEqual(v.open().map((id) => id.replace('shopee:envio:', '')), ['tarde', 'fim', 'meia-noite', 'atrasado', 'agora'], 'o de amanhã continua fora');
  const late = v.db.tables.store_warnings[0];
  assert.deepEqual([late.title, late.seen_at, v.db.tables.store_warnings[1].seen_at, v.told.length], ['Envio atrasado', null, 'já vi', 2], 'passou da hora: volta para a tela');
});

test('o dia virou: o pedido de hoje espera as sete da manhã, mas o que saiu de noite já some', async () => {
  const v = lookout({ sales: [sale('hoje', '2027-01-03T18:00:00Z'), sale('ontem', '2027-01-02T18:00:00Z')] });
  await v.look(shopee, {});
  assert.deepEqual(v.open(), ['shopee:envio:ontem']);
  v.clock.at = Date.parse('2027-01-03T03:30:00Z'); // meia-noite e meia
  await v.look(shopee, {});
  assert.deepEqual([v.open(), v.db.tables.store_warnings[0].title], [['shopee:envio:ontem'], 'Envio atrasado'], 'o que já estava na tela não some de noite');
  v.clock.at = Date.parse('2027-01-03T09:59:00Z'); // 6h59
  v.db.tables.sales[1].fulfillment = 'enviado';
  await v.look(shopee, {});
  assert.deepEqual([v.open(), v.told.length], [[], 1]);
  v.clock.at = Date.parse('2027-01-03T10:00:00Z');
  await v.look(shopee, {});
  assert.deepEqual([v.open(), v.told.length], [['shopee:envio:hoje'], 2]);
});

test('acabou o tempo do servidor: o que não foi olhado fica como estava', async () => {
  const v = lookout({ sales: [sale('a', '2027-01-02T18:00:00Z')] });
  await v.look(shopee, {});
  v.db.tables.sales = [];
  await v.look(shopee, {}, v.clock.at - 1);
  assert.deepEqual(v.open(), ['shopee:envio:a']);
  await v.look(shopee, {}, v.clock.at);
  assert.deepEqual(v.open(), []);
});

test('loja que o ERP não consegue ler há mais de uma hora', async () => {
  const s = server();
  await s.connect();
  s.ml.down = true;
  await s.quick();
  s.clock.at += 56 * MINUTE;
  await s.tick();
  assert.deepEqual(s.open(), [], 'ainda não deu uma hora');
  await s.quick();
  assert.deepEqual(s.told.map((message) => [message.title, message.body]), [['Mercado Livre: o ERP não consegue ler a loja',
    'Faz mais de uma hora. Mercado Livre não respondeu. O ERP tenta de novo sozinho.']]);
  await s.full();
  assert.equal(s.told.length, 1);
  s.ml.down = false;
  await s.quick();
  assert.deepEqual(s.open(), []);
});

test('só os anúncios não são lidos: avisa depois de duas horas', async () => {
  const s = server();
  await s.connect();
  s.ml.refuse = /items\/search/;
  await s.full();
  s.clock.at += 58 * MINUTE;
  await s.tick();
  assert.deepEqual([s.open(), /revisão/.test(s.market().last_error)], [[], true]);
  await s.quick();
  assert.deepEqual(s.open(), ['leitura']);
});

test('acesso vencido já tocou o celular: o vigia só mostra; pedido com defeito não é loja parada', async () => {
  const s = server();
  await s.connect();
  s.clock.at += 7 * HOUR;
  s.ml.revoke();
  await s.tick();
  assert.deepEqual([s.open(), s.told.map((message) => message.title), s.rows()[0].body], [['leitura'], ['Mercado Livre precisa de você'], 'Mercado Livre: a autorização venceu. Toque em Conectar de novo.']);

  const broken = server({ apply_order: () => { throw new Error('valor inválido'); } });
  await broken.connect();
  broken.clock.at += 3 * DAY;
  broken.ml.sell({ id: 20, item: 'MLB1' });
  await broken.tick();
  assert.match(broken.market().last_error, /^O pedido 20 não entrou/);
  assert.deepEqual(broken.open(), []);
});

test('loja ligada agora há pouco, que ainda não foi lida, não conta como parada', async () => {
  const at = Date.parse(TEN);
  const v = lookout({ marketplaces: [{ id: 'shopee', last_poll: null, last_sync: null }] });
  const trouble = new Error('sem rede');
  await v.look(shopee, { trouble });
  await v.look(shopee, { trouble, shop: { connectedAt: at - 59 * MINUTE } });
  assert.deepEqual(v.open(), []);
  await v.look(shopee, { trouble, shop: { connectedAt: at - 61 * MINUTE } });
  assert.deepEqual(v.open(), ['shopee:leitura']);
});

/* --------------------------------- aviso da venda --------------------------------- */

test('a venda que leva a última peça diz que acabou', async () => {
  const moves = (ref) => [
    { id: 1, ref, name: 'Pomada', delta: -1, qty_after: 0 }, { id: 2, ref, name: 'Caixa', delta: -1, qty_after: 7 }, { id: 3, ref, name: 'Fita', delta: -2, qty_after: -1 },
    { id: 4, ref: 'outra', name: 'Bola', delta: -1, qty_after: 0 }, { id: 5, ref, name: 'Rede', delta: 1, qty_after: 0 }
  ];
  const s = server({
    apply_order: ({ p }, tables) => { tables.stock_movements = moves('v1'); return { result: p.status === 'paid' ? 'created' : 'cancelled', sale_id: 'v1', unknown: [], short: [] }; }
  });
  await s.connect();
  s.ml.sell({ id: 20, item: 'MLB1', at: new Date(s.clock.at + MINUTE).toISOString() });
  await s.quick();
  assert.match(s.told[0].body, /^1× Kit 2 pomadas\nAcabou: Pomada\. Compre mais para continuar vendendo\.\nEnviar até/);

  s.ml.orders.get('20').status = 'cancelled';
  await s.notify(s.ml.notice('/orders/20'));
  assert.doesNotMatch(s.told.at(-1).body, /Acabou/);

  const { select } = s.db;
  s.db.select = async (table, query) => { if (table === 'stock_movements') throw new Error('banco ocupado'); return select(table, query); };
  s.ml.sell({ id: 22, item: 'MLB1', at: new Date(s.clock.at + MINUTE).toISOString() });
  await s.notify(s.ml.notice('/orders/22'));
  assert.match(s.told.at(-1).body, /^1× Kit 2 pomadas\nEnviar até/, 'sem saber, o aviso da venda sai do mesmo jeito');
});

test('o banco devolve só o que entrou de novo: é o que decide quem toca o celular', async () => {
  const calls = [];
  const db = restDb({ url: HOST, key: 'sb_x', fetch: async (url, init) => { calls.push([init.method, url.replace(`${HOST}/rest/v1/`, ''), init.headers.Prefer]); return new Response('[{"id":"a"}]'); } });
  assert.deepEqual(await db.insertNew('store_warnings', [{ id: 'a' }], 'id'), [{ id: 'a' }]);
  assert.deepEqual(calls, [['POST', 'store_warnings?on_conflict=id', 'resolution=ignore-duplicates,return=representation']]);
});

/* -------------------------------- cartão do Painel -------------------------------- */

/** A tela com um documento de mentira, que só guarda o que foi desenhado. As duas primeiras lojas estão ligadas. */
async function screen(rows) {
  const elements = new Map();
  const clicks = [];
  const timers = new Map();
  const toasts = [];
  const bank = { rows, asked: 0, sent: [], fail: false, slow: null };
  const document = {
    readyState: 'loading',
    addEventListener: (name, handler) => { if (name === 'click') clicks.push(handler); },
    getElementById: (id) => {
      if (!elements.has(id)) elements.set(id, { hidden: false, innerHTML: '', textContent: '' });
      return elements.get(id);
    },
    querySelector: (selector) => document.getElementById(selector.slice(1))
  };
  const { window, load } = makeBrowser({ document });
  const { ERP } = window;
  window.setTimeout = (work) => { timers.set(timers.size + 1, work); return timers.size; };
  window.clearTimeout = (id) => timers.delete(id);
  ERP.SupabaseSync = {
    request: async (path, init = {}) => {
      if (bank.fail) throw new Error('sem internet');
      if (init.method === 'PATCH') { bank.sent.push([path, Object.keys(JSON.parse(init.body))]); return null; }
      bank.asked += 1;
      const answer = bank.rows;
      await bank.slow;
      return answer;
    }
  };
  Object.assign(ERP, {
    Toast: { danger: (title) => toasts.push(title) },
    Analytics: { stockCoverage: () => [] }, Listings: { counts: () => ({ errado: 0, erro: 0 }) }, Control: { waiting: () => [] }
  });
  ERP.Sales = { isUnlinked: () => false, isReturning: () => false };
  ERP.Store.load();
  ERP.Store.clearDemoData();
  ERP.Store.applyRemoteMarketplaces([{ id: 'mercadolivre', api_connected: true, enabled: true }, { id: 'shopee', api_connected: true, enabled: true },
    { id: 'magalu', api_connected: true, enabled: false }, { id: 'amazon', api_connected: false, enabled: true }]);
  ['vigia', 'command'].forEach((file) => load(`assets/js/${file}.js`));
  await ERP.Vigia.load();
  const html = () => document.getElementById('warningsCard').innerHTML;
  return {
    Vigia: ERP.Vigia, bank, timers, toasts, html,
    titles: () => Array.from(html().matchAll(/<strong>(.*?)<\/strong>/g), ([, title]) => title),
    pending: () => document.getElementById('pendingStrip').innerHTML,
    hidden: () => [document.getElementById('warningsCard').hidden, document.getElementById('navWarningsCount').hidden, document.getElementById('navWarningsCount').textContent],
    click: (selector, dataset) => clicks.forEach((handler) => handler({ target: { closest: (asked) => (asked === selector ? { dataset } : null) } })),
    wait: () => new Promise((resolve) => { setTimeout(resolve, 5); })
  };
}

const notice = (key, more) => ({ id: `mercadolivre:${key}`, channel: 'mercadolivre', title: key, body: '', until: null, link: null, ...more });

test('Atenção: loja, o que houve e o botão; texto de fora não vira código e só https vira endereço', async () => {
  const s = await screen([
    notice('a', { title: 'Anúncio pode ser pausado', body: 'Kit <b>2</b> pomadas', link: 'https://vendedores.mercadolivre.com.br/anuncios/lista?page=1&search=MLB1' }),
    notice('"b"', { channel: 'shopee', title: '<img src=x onerror=alert(1)>', link: 'javascript:alert(1)' }),
    notice('c', { channel: 'magalu', title: 'loja pausada no ERP' }), notice('d', { channel: 'amazon', title: 'loja desligada' })
  ]);
  assert.deepEqual(s.titles(), ['Anúncio pode ser pausado', '&lt;img src=x onerror=alert(1)&gt;']);
  assert.match(s.html(), /Mercado Livre<\/span>Kit &lt;b&gt;2&lt;\/b&gt; pomadas/);
  assert.deepEqual(Array.from(s.html().matchAll(/<a [^>]*href="([^"]*)"/g), ([, link]) => link), ['https://vendedores.mercadolivre.com.br/anuncios/lista?page=1&amp;search=MLB1']);
  assert.match(s.html(), /data-warning-seen="mercadolivre:&quot;b&quot;"/);
  assert.deepEqual(s.hidden(), [false, false, '2']);
  assert.equal(s.pending(), '', 'com aviso aberto, não diz que está tudo em dia');
});

test('Atenção: o prazo em dias do calendário, com a meia-noite contando como hoje', async () => {
  const at = (hours, days = 0) => { const day = new Date(); day.setDate(day.getDate() + days); day.setHours(hours, hours === 23 ? 59 : 0, 0, 0); return day.toISOString(); };
  const s = await screen([notice('a', { until: at(12, -1) }), notice('b', { until: at(23) }), notice('c', { until: at(24) }), notice('d', { until: at(12, 1) }), notice('e', { until: at(12, 4) })]);
  assert.deepEqual(Array.from(s.html().matchAll(/status-pill tone-(\w+)">([^<]*)/g), ([, tone, text]) => `${tone} ${text}`), ['red Prazo passou', 'red Hoje', 'red Hoje', 'red Amanhã', 'amber Em 4 dias']);
});

test('"já vi" some na hora, e volta se não gravou', async () => {
  const s = await screen([notice('a'), notice('b')]);
  s.click('[data-warning-seen]', { warningSeen: 'mercadolivre:a' });
  assert.deepEqual(s.titles(), ['b'], 'antes de o banco responder');
  await s.wait();
  assert.deepEqual([s.titles(), s.bank.sent], [['b'], [['store_warnings?id=eq.mercadolivre%3Aa', ['seen_at']]]]);

  s.bank.fail = true;
  s.click('[data-warning-seen]', { warningSeen: 'mercadolivre:b' });
  assert.deepEqual(s.hidden().slice(0, 2), [true, true]);
  await s.wait();
  assert.deepEqual([s.titles(), s.toasts.length], [['b'], 1]);
  await s.Vigia.load();
  assert.deepEqual(s.titles(), ['b'], 'sem internet, fica com o que já tinha');

  s.bank.fail = false;
  s.click('[data-warning-seen]', { warningSeen: 'mercadolivre:b' });
  await s.wait();
  assert.match(s.pending(), /Tudo em dia/);
});

test('leitura que começou antes do "já vi" não traz o aviso de volta', async () => {
  const s = await screen([notice('a'), notice('b')]);
  let answer;
  s.bank.slow = new Promise((resolve) => { answer = resolve; });
  const reading = s.Vigia.load();
  s.click('[data-warning-seen]', { warningSeen: 'mercadolivre:a' });
  await s.wait();
  answer();
  await reading;
  assert.deepEqual(s.titles(), ['b']);
});

test('lista comprida mostra os primeiros e um botão; rajada de avisos do banco vira uma leitura só', async () => {
  const s = await screen(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key) => notice(key)));
  assert.deepEqual([s.titles().length, /Mostrar todos \(7\)/.test(s.html()), s.hidden()[2]], [5, true, '7']);
  s.click('[data-warnings-all]', {});
  assert.deepEqual([s.titles().length, /Mostrar todos/.test(s.html())], [7, false]);

  s.Vigia.changed();
  s.Vigia.changed();
  assert.equal(s.timers.size, 1);
  [...s.timers.values()][0]();
  assert.equal(s.bank.asked, 2);
});
