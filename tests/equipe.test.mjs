import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBrowser } from './helpers/browser.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));
const KEY = 'the3dig.team.closed';

/** A tela Controle numa página de mentira: guarda o que foi desenhado, o que foi pedido ao banco e as janelas abertas. */
async function screen(tasks = [], before = () => {}) {
  const on = { click: [], toggle: [] };
  const body = { innerHTML: '', closest: () => ({ classList: { contains: () => true } }) };
  const document = {
    readyState: 'loading',
    // O "toggle" não sobe na página: só fica sabendo quem escuta na descida.
    addEventListener: (name, handler, down) => { if (on[name] && (name !== 'toggle' || down === true)) on[name].push(handler); },
    getElementById: (id) => (id === 'controlBody' ? body : {})
  };
  const { window, load } = makeBrowser({ document });
  const { ERP } = window;
  const asked = [];
  const opened = [];
  before(window);
  ERP.Store.load();
  ERP.Store.clearDemoData();
  ERP.SupabaseSync = { request: async (path) => { asked.push(path.split('?')[0]); return path.startsWith('tasks') ? tasks : []; } };
  ERP.Dialog = { form: async (options) => { opened.push(options); return null; } };
  ERP.Command = { renderPending() {} };
  ['photos', 'integrations', 'marks', 'control', 'team'].forEach((file) => load(`assets/js/${file}.js`));
  await ERP.Control.refresh();
  const fire = (name, target) => on[name].forEach((handler) => handler({ target }));
  return {
    Team: ERP.Team, Control: ERP.Control, window, asked, opened,
    html: () => body.innerHTML,
    /** Os cartões como a pessoa vê: [nome, cor, estado, o que vem ao lado, linha de texto]. */
    cards: () => Array.from(body.innerHTML.matchAll(/data-team="\w+"[^>]*>\s*<strong>(.*?)<\/strong>\s*<span class="status-pill tone-(\w+)">(.*?)<\/span>(?:<em>(.*?)<\/em>)?\s*<small>(.*?)<\/small>/g), (found) => found.slice(1).map((text) => text || '')),
    touch: (id) => fire('click', { closest: (asking) => (id && asking === '[data-team]' ? { dataset: { team: id } } : null) }),
    toggle: (name, open) => { fire('toggle', { open, classList: { contains: (asking) => asking === name } }); ERP.Control.render(); },
    isOpen: () => /<details class="card control-team" open>/.test(body.innerHTML)
  };
}

let made = 0;
const task = (area, status, who, more) => {
  made += 1;
  return { id: `t${made}`, area, status, who, title: `${area} ${status} ${who}`, detail: '', position: made, created_at: '2027-01-01T10:00:00Z', done_at: status === 'feito' ? '2027-01-01T12:00:00Z' : null, ...more };
};

test('equipe: os 17 cargos, sempre na mesma ordem, com uma frase curta', async () => {
  const { Team } = await screen();
  assert.deepEqual(plain(Team.board([]).map((member) => member.name)), ['Tráfego', 'Programador do ERP', 'Vigia das lojas', 'Mercado Livre', 'Shopee', 'Magalu', 'TikTok Shop', 'Amazon',
    'Fotos', 'Vídeos', 'Textos', 'Preços e lucro', 'Comprador', 'Espiões', 'Postagem', 'Atendimento', 'Conferente']);
  Team.ROLES.forEach((role) => assert.ok(role.does.length > 20 && role.does.length <= 70, `${role.name}: ${role.does.length} letras`));
  assert.equal(new Set(Team.ROLES.map((role) => role.id)).size, 17);
});

test('equipe: o cargo sai do assunto, sem ligar para maiúscula, acento ou espaço sobrando', async () => {
  const { Team } = await screen();
  const areas = {
    'Tráfego': ['Tráfego', 'TRAFEGO'],
    'Programador do ERP': ['ERP', 'erp', 'programador do erp'],
    'Vigia das lojas': ['Vigia das lojas', '  vigia   das LOJAS '],
    'Mercado Livre': ['Mercado Livre', 'Maçarico', 'macarico'],
    Shopee: ['shopee'],
    Magalu: ['Magalu'],
    'TikTok Shop': ['TikTok', 'TikTok Shop', 'tiktok shop'],
    Amazon: ['Amazon'],
    Fotos: ['Fotos', 'Fotógrafo', 'fotografo', 'Drive'],
    'Vídeos': ['Vídeos', 'videos'],
    Textos: ['Textos'],
    'Preços e lucro': ['Preço', 'Preços', 'precos', 'Preços e Lucro'],
    Comprador: ['comprador', 'Compras', 'COMPRAS'],
    'Espiões': ['Espiões', 'espiao', 'Concorrência', 'CONCORRENCIA'],
    Postagem: ['Postagem', 'TikTok afiliado', 'tiktok Afiliado'],
    Atendimento: ['Atendimento'],
    Conferente: ['conferente']
  };
  const nameOf = (area) => (Team.ROLES.find((role) => role.id === Team.roleOf(area)) || {}).name;
  Object.entries(areas).forEach(([name, list]) => list.forEach((area) => assert.equal(nameOf(area), name, `assunto "${area}"`)));
  ['Lojas', 'Equipe', 'Perguntas', 'Fotos do TikTok', '', null, undefined].forEach((area) => assert.equal(Team.roleOf(area), undefined, `assunto "${area}"`));
});

test('equipe: trabalhando vale mais que esperando você, que vale mais que a fila, que vale mais que entregue', async () => {
  const { Team } = await screen();
  const all = [task('Shopee', 'feito', 'claude'), task('Shopee', 'falta', 'claude'), task('Shopee', 'falta', 'voce'), task('Shopee', 'fazendo', 'claude')];
  const now = (tasks) => { const { state, text, extra } = Team.board(tasks).find((member) => member.name === 'Shopee'); return [state.label, state.tone, text, extra]; };
  assert.deepEqual(now(all), ['Trabalhando', 'green', 'Shopee fazendo claude', '']);
  assert.deepEqual(now(all.slice(0, 3)), ['Esperando você', 'amber', 'Shopee falta voce', '']);
  assert.deepEqual(now(all.slice(0, 2)), ['Na fila', 'blue', 'Shopee falta claude', '']);
  assert.deepEqual(now(all.slice(0, 1)), ['Livre', 'gray', 'Entregou: Shopee feito claude', '01/01']);
  assert.deepEqual(now([task('Magalu', 'fazendo', 'claude')]), ['Livre', 'gray', 'Cuida dos anúncios, dos vídeos e dos detalhes de cada produto', ''], 'tarefa de outro cargo não conta');
  assert.equal(now([task('Shopee', 'fazendo', 'voce')])[0], 'Trabalhando', 'em andamento vale de quem for');
});

test('equipe: mais de uma em andamento mostra a de menor posição e quantas mais', async () => {
  const { Team } = await screen();
  const line = (tasks) => { const { text, extra } = Team.board(tasks).find((member) => member.name === 'TikTok Shop'); return [text, extra]; };
  const doing = [task('TikTok', 'fazendo', 'claude', { title: 'B', position: 7 }), task('TikTok Shop', 'fazendo', 'claude', { title: 'A', position: 2 }), task('tiktok', 'fazendo', 'claude', { title: 'C', position: 9 })];
  assert.deepEqual(line(doing.slice(0, 2)), ['A', '+1']);
  assert.deepEqual(line(doing), ['A', '+2']);
  assert.deepEqual(line(doing.slice(0, 1)), ['B', '']);
  assert.deepEqual(line(doing.map((item) => ({ ...item, status: 'falta' }))), ['A', ''], 'só conta as que estão em andamento');
});

test('equipe: sem nada em aberto, mostra a entrega mais nova e o dia dela', async () => {
  const { Team } = await screen();
  const done = (title, done_at) => task('Textos', 'feito', 'claude', { title, done_at });
  const line = (tasks) => { const { text, extra } = Team.board(tasks).find((member) => member.name === 'Textos'); return [text, extra]; };
  assert.deepEqual(line([done('Velha', '2026-12-30T12:00:00Z'), done('Nova', '2027-01-02T12:00:00Z'), done('Do meio', '2027-01-01T12:00:00Z')]), ['Entregou: Nova', '02/01']);
  assert.deepEqual(line([done('Sem data', null)]), ['Entregou: Sem data', '']);
});

test('equipe: a linha de cima conta cargos, não tarefas', async () => {
  const { Team } = await screen();
  const top = (tasks) => Team.headline(Team.board(tasks));
  const waiting = [task('Fotos', 'falta', 'voce'), task('Drive', 'falta', 'voce'), task('Amazon', 'falta', 'voce')];
  const doing = [task('ERP', 'fazendo', 'claude'), task('ERP', 'fazendo', 'claude'), task('Shopee', 'fazendo', 'claude'), task('Tráfego', 'fazendo', 'claude')];
  assert.equal(top([...doing, ...waiting]), '3 trabalhando · 2 esperando você');
  assert.equal(top([...doing, task('Shopee', 'falta', 'voce')]), '3 trabalhando', 'quem está trabalhando não aparece como esperando');
  assert.equal(top(waiting), 'Ninguém trabalhando agora · 2 esperando você');
  assert.equal(top([task('Lojas', 'fazendo', 'claude'), task('Textos', 'feito', 'claude')]), 'Ninguém trabalhando agora');
});

test('controle: a equipe aparece em cima da lista, com as tarefas que a tela já leu', async () => {
  const s = await screen([
    task('Lojas', 'falta', 'claude', { title: 'Tarefa sem cargo' }),
    task('Fotos', 'falta', 'voce', { title: 'Tirar foto do <b>maçarico</b> "azul"' }),
    task('ERP', 'fazendo', 'claude', { title: 'Tela nova' }), task('ERP', 'fazendo', 'claude')
  ]);
  const [block, list] = s.html().split('<section class="card control-tasks">');
  assert.match(block, /<h2>Equipe<\/h2><p class="page-sub">1 trabalhando · 1 esperando você<\/p>/);
  assert.equal(s.cards().length, 17);
  assert.deepEqual(s.cards()[1], ['Programador do ERP', 'green', 'Trabalhando', '+1', 'Tela nova']);
  assert.deepEqual(s.cards()[8], ['Fotos', 'amber', 'Esperando você', '', 'Tirar foto do &lt;b&gt;maçarico&lt;/b&gt; &quot;azul&quot;']);
  assert.deepEqual(s.cards()[16], ['Conferente', 'gray', 'Livre', '', 'Confere o trabalho dos outros']);
  assert.doesNotMatch(block, /Tarefa sem cargo/);
  assert.match(list, /Tarefa sem cargo/, 'assunto que não é de ninguém continua na lista');
  s.touch('fotos');
  s.toggle('control-team', false);
  assert.deepEqual(s.asked.sort(), ['rpc/product_checklist', 'tasks'], 'nenhuma leitura a mais');
});

test('equipe: tocar no cartão abre o que o cargo faz e as tarefas dele, com as 5 entregas mais novas', async () => {
  const done = Array.from({ length: 7 }, (_, i) => task('Shopee', 'feito', 'claude', { title: `Entrega ${i + 1}`, done_at: `2027-01-0${i + 1}T12:00:00Z` }));
  const s = await screen([...done,
    task('Shopee', 'falta', 'claude', { title: 'Da fila' }), task('Shopee', 'falta', 'voce', { title: 'Sua <b>foto</b>', detail: 'Ver <i>no celular</i>' }),
    task('Shopee', 'fazendo', 'claude', { title: 'Andando' }), task('Magalu', 'fazendo', 'claude', { title: 'De outro cargo' })
  ]);
  s.touch(null);
  assert.equal(s.opened.length, 0, 'tocar fora do cartão não abre nada');
  s.touch('shopee');
  const [{ title, message, body, confirmLabel }] = s.opened;
  assert.deepEqual([title, message, confirmLabel], ['Shopee', 'Cuida dos anúncios, dos vídeos e dos detalhes de cada produto', false]);
  assert.deepEqual(Array.from(body.matchAll(/<h3[^>]*>(.*?) <span class="seg-count">(\d+)<\/span>/g), ([, name, count]) => [name, count]), [['Agora', '1'], ['Esperando você', '1'], ['Na fila', '1'], ['Entregues', '7']]);
  assert.deepEqual(Array.from(body.matchAll(/<strong>(.*?)<\/strong>/g), ([, text]) => text), ['Andando', 'Sua &lt;b&gt;foto&lt;/b&gt;', 'Da fila', 'Entrega 7', 'Entrega 6', 'Entrega 5', 'Entrega 4', 'Entrega 3']);
  assert.match(body, /foto&lt;\/b&gt;<\/strong><span>Ver &lt;i&gt;no celular&lt;\/i&gt;<\/span>/);
  assert.match(body, /As 5 mais novas/);

  s.touch('magalu');
  assert.doesNotMatch(s.opened[1].body, /Entregues|mais novas|<span>/, 'sem entregas e sem detalhe, nada sobrando');
  s.touch('amazon');
  assert.match(s.opened[2].body, /Nenhuma tarefa com este cargo/);
});

test('equipe: começa aberta, lembra que a pessoa fechou e não quebra se o aparelho não guardar nada', async () => {
  const s = await screen();
  assert.equal(s.isOpen(), true);
  s.toggle('control-team', true);
  assert.equal(s.window.localStorage.getItem(KEY), null, 'abrir a tela não grava nada');
  s.toggle('task-done', false);
  assert.equal(s.isOpen(), true, 'fechar outra parte da tela não fecha a equipe');
  s.toggle('control-team', false);
  assert.equal(s.isOpen(), false);

  const saved = s.window.localStorage.getItem(KEY);
  const later = await screen([], (window) => window.localStorage.setItem(KEY, saved));
  assert.equal(later.isOpen(), false, 'na próxima visita continua fechada');
  later.toggle('control-team', true);
  const again = await screen([], (window) => window.localStorage.setItem(KEY, later.window.localStorage.getItem(KEY)));
  assert.equal(again.isOpen(), true);

  const blocked = await screen([], (window) => {
    const { getItem, setItem } = window.localStorage;
    const refuse = (key, next) => { if (key === KEY) throw new Error('bloqueado'); return next(); };
    window.localStorage.getItem = (key) => refuse(key, () => getItem(key));
    window.localStorage.setItem = (key, value) => refuse(key, () => setItem(key, value));
  });
  assert.equal(blocked.isOpen(), true);
  blocked.toggle('control-team', false);
  assert.equal(blocked.isOpen(), false, 'vale pelo menos até sair da página');
});

test('o ERP abre sem internet: todo script da página está na lista do sw.js, e a equipe vem depois do Controle', () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const scripts = Array.from(read('index.html').matchAll(/<script src="(assets\/[^"?]+)/g), ([, path]) => path);
  const offline = read('sw.js');
  assert.deepEqual(scripts.filter((path) => !offline.includes(`'./${path}'`)), []);
  const place = (name) => scripts.indexOf(`assets/js/${name}.js`);
  assert.ok(place('dialogs') > 0 && place('control') > place('dialogs') && place('team') > place('control') && place('app') > place('team'));
});
