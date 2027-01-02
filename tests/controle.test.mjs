import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));

function open() {
  const { window, load } = makeBrowser();
  window.ERP.Store.load();
  window.ERP.Store.clearDemoData();
  ['photos', 'integrations', 'marks', 'control'].forEach((file) => load(`assets/js/${file}.js`));
  return window.ERP;
}

const count = (extra) => ({ ready: 0, waiting: 0, kept: 0, originals: 0, videos: 0, ...extra });

test('foto: uma que vale já é "pronta"; guardada não conta', () => {
  const { Control } = open();
  assert.equal(Control.photoState(count()), 'tirar');
  assert.equal(Control.photoState(count({ kept: 7 })), 'tirar', 'só tem foto com erro: precisa de uma nova');
  assert.equal(Control.photoState(count({ originals: 2, kept: 7 })), 'fazer');
  assert.equal(Control.photoState(count({ originals: 2, waiting: 4 })), 'conferir');
  assert.equal(Control.photoState(count({ ready: 1, waiting: 3 })), 'pronta', 'chegou mais foto, mas o produto continua pronto');
});

test('o que falta: vídeo só depois da foto; kit não tem código próprio', () => {
  const { Control } = open();
  const product = (extra) => ({ sku: 'A', name: 'A', kit: [], packaging: {}, ...extra });
  const missing = (item, counts) => plain(Control.missingIn(item, count(counts)));
  assert.deepEqual(missing(product(), {}), ['tirar', 'codigo']);
  assert.deepEqual(missing(product({ packaging: { ean: '7891234567895' } }), { ready: 5 }), ['video']);
  assert.deepEqual(missing(product({ packaging: { ean: '7891234567895' } }), { ready: 5, videos: 1 }), []);
  assert.deepEqual(missing(product({ kit: [{ sku: 'B', qty: 2 }] }), { ready: 1, videos: 1 }), []);
});

test('controle: só produto ativo, o que tem em estoque primeiro, código em qualquer caixa', () => {
  const { Control, Store } = open();
  Store.importProducts([
    { sku: 'Z-1', name: 'Zíper', cost: 1, stock: 0 },
    { sku: 'B-1', name: 'Bola', cost: 1, stock: 3 },
    { sku: 'A-1', name: 'Apito', cost: 1, stock: 0 },
    { sku: 'V-1', name: 'Vela', cost: 1, stock: 9, situation: 'descontinuado' }
  ], { mode: 'merge' });
  Store.state.products.find((product) => product.sku === 'V-1').situation = 'descontinuado';
  const rows = Control.board(Store.state.products, new Map([['B-1', count({ ready: 2 })]]));
  assert.deepEqual(plain(rows.map((row) => row.product.sku)), ['B-1', 'A-1', 'Z-1']);
  assert.deepEqual(plain(rows.map((row) => row.photo)), ['pronta', 'tirar', 'tirar']);
});

test('tarefas: agora, esperando a pessoa, próximas e feitas (a última feita em cima)', () => {
  const { Control } = open();
  const task = (id, who, status, position, extra) => ({ id, who, status, position, created_at: `2027-01-01T10:0${position}:00Z`, ...extra });
  const groups = plain(Control.groupTasks([
    task('c', 'claude', 'falta', 3), task('a', 'claude', 'fazendo', 1), task('v', 'voce', 'falta', 2), task('b', 'claude', 'falta', 1),
    task('f1', 'voce', 'feito', 1, { done_at: '2027-01-01T09:00:00Z' }), task('f2', 'claude', 'feito', 2, { done_at: '2027-01-01T12:00:00Z' })
  ]));
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([id, list]) => [id, list.map((item) => item.id)])), {
    agora: ['a'], voce: ['v'], proximo: ['b', 'c'], feito: ['f2', 'f1']
  });
});

/** A tela numa página de mentira: guarda o que foi desenhado e o que mudou no banco. */
async function screen(tasks, skus) {
  const on = {};
  const body = { innerHTML: '', closest: () => ({ classList: { contains: () => true } }) };
  const input = { id: 'controlFiles', value: 'de antes', opened: 0, click() { this.opened += 1; } };
  const document = {
    readyState: 'loading',
    addEventListener: (name, handler) => { (on[name] = on[name] || []).push(handler); },
    getElementById: (id) => ({ controlBody: body, controlFiles: input }[id] || {})
  };
  const { window, load } = makeBrowser({ document });
  const { ERP } = window;
  const changes = [];
  ERP.Store.load();
  ERP.Store.clearDemoData();
  ERP.Store.importProducts(skus.map((sku) => ({ sku, name: sku, cost: 1, stock: 1 })), { mode: 'merge' });
  ERP.SupabaseSync = {
    request: async (path, { method, body: sent }) => {
      if (method === 'PATCH') {
        const id = path.split('id=eq.')[1];
        changes.push([id, JSON.parse(sent)]);
        tasks = tasks.map((item) => (item.id === id ? { ...item, ...JSON.parse(sent) } : item));
        return tasks.filter((item) => item.id === id);
      }
      return path.startsWith('tasks') ? tasks : [];
    }
  };
  ERP.Toast = { success() {}, warning() {}, danger() {} };
  ERP.Thumb = () => '<img>';
  ERP.Team = { html: () => '' };
  ERP.Command = { renderPending() {} };
  ['photos', 'integrations', 'marks', 'control'].forEach((file) => load(`assets/js/${file}.js`));
  await ERP.Control.refresh();
  const click = (name, value = '') => on.click.forEach((handler) => handler({
    target: { closest: (asking) => (asking === `[data-control-${name}]` ? { getAttribute: () => value } : null) }
  }));
  return {
    ERP, changes, click, input,
    html: () => body.innerHTML,
    photos: () => Array.from(body.innerHTML.matchAll(/class="shoot-info"><strong>(.*?)<\/strong>/g), (found) => found[1]),
    /** Toca em "Mandar fotos" e escolhe os arquivos. result: o que o envio respondeu. */
    send: async (sku, files, result) => {
      ERP.Photos.add = async () => result;
      click('send', ERP.Store.findBySku(sku).id);
      on.change.forEach((handler) => handler({ target: { id: 'controlFiles', files } }));
      for (let turn = 0; turn < 60; turn += 1) await null;
    }
  };
}

const photoTask = (sku, position, extra) => ({
  id: `foto-${sku}`, title: `Foto ${sku}`, detail: '1. Frente\n2. Verso', area: 'Fotos', who: 'voce', status: 'falta', position, created_at: '2027-01-02T10:00:00Z', ...extra
});

test('fotos para tirar: na ordem combinada, sem as prontas nem as de produto que não existe', async () => {
  const { ERP: { Control } } = await screen([], ['A-1', 'B-1', 'C-1']);
  const list = [photoTask('C-1', 1, { status: 'fazendo' }), photoTask('B-1', 3), photoTask('A-1', 2), photoTask('SUMIU', 0), photoTask('D-1', 1, { status: 'feito' }), { ...photoTask('A-1', 0), id: 'fotos-drive' }];
  assert.deepEqual(plain(Control.photoList(list).map((item) => [item.task.id, item.product.sku])), [['foto-A-1', 'A-1'], ['foto-B-1', 'B-1'], ['foto-C-1', 'C-1']], 'a que já chegou vai para o fim');
  const groups = plain(Control.groupTasks(list));
  assert.deepEqual([groups.agora, groups.voce, groups.feito].map((group) => group.map((item) => item.id)), [[], ['fotos-drive'], ['foto-D-1']], 'pedido de foto não se repete na lista de tarefas');
});

test('fotos para tirar: três por vez; mandou, aparece a próxima', async () => {
  const page = await screen(['A-1', 'B-1', 'C-1', 'D-1'].map((sku, index) => photoTask(sku, index)), ['A-1', 'B-1', 'C-1', 'D-1']);
  assert.deepEqual(page.photos(), ['Foto A-1', 'Foto B-1', 'Foto C-1']);
  assert.match(page.html(), /Faltam 4 produtos/);
  page.click('photos');
  assert.equal(page.photos().length, 4);
  page.click('photos');
  assert.equal(page.photos().length, 3);

  await page.send('A-1', [{ name: 'a.jpg' }, { name: 'b.jpg' }], { added: 2, failed: [] });
  assert.equal(page.input.opened, 1);
  assert.equal(page.input.value, '', 'escolher a mesma foto de novo precisa funcionar');
  assert.deepEqual(page.changes, [['foto-A-1', { status: 'fazendo' }]]);
  assert.deepEqual(page.photos(), ['Foto B-1', 'Foto C-1', 'Foto D-1']);
  assert.match(page.html(), /Faltam 3 produtos/);

  await page.send('B-1', [{ name: 'a.jpg' }], { added: 0, failed: ['a.jpg: sem internet'] });
  assert.equal(page.changes.length, 1, 'nada subiu: continua pedindo');
  await page.send('A-1', [{ name: 'c.jpg' }], { added: 1, failed: [] });
  assert.equal(page.changes.length, 1, 'mandou mais do mesmo produto: já estava anotado');

  await page.send('B-1', [{ name: 'a.jpg' }], { added: 1, failed: [] });
  await page.send('C-1', [{ name: 'a.jpg' }], { added: 1, failed: [] });
  assert.match(page.html(), /Falta 1 produto</);
  await page.send('D-1', [{ name: 'a.jpg' }], { added: 1, failed: [] });
  assert.match(page.html(), /Recebi todas/);
  assert.match(page.html(), /Mandar mais/);
});

test('fotos para tirar: sem pedido, o cartão não aparece', async () => {
  const page = await screen([{ ...photoTask('A-1', 1), status: 'feito' }], ['A-1']);
  assert.doesNotMatch(page.html(), /Fotos para tirar/);
});

test('papel do arquivo: vídeo guardado e vídeo marcado como foto não se misturam com as fotos', () => {
  const { Photos } = open();
  const role = (kind, mime) => Photos.roleOf({ kind, mime, url: 'https://x/a' });
  assert.deepEqual(['selecionadas', 'anuncios', 'originais', 'guardadas', 'outra', undefined].map((kind) => role(kind, 'image/jpeg')),
    ['ready', 'waiting', 'originals', 'kept', 'waiting', 'waiting']);
  assert.equal(role('anuncios', 'video/mp4'), 'video');
  assert.equal(role('guardadas', 'video/mp4'), 'kept');
  assert.equal(Photos.isImage({ kind: 'videos', url: 'https://x/a.jpg' }), false);
});

test('capa: fica a que vale; se ela saiu do anúncio, entra a próxima que vale', () => {
  const { Photos } = open();
  const photo = (url, kind) => ({ url: `https://x/${url}.jpg`, kind, mime: 'image/jpeg' });
  const media = [photo('o', 'originais'), photo('g', 'guardadas'), photo('a', 'anuncios'), photo('s1', 'selecionadas'), photo('s2', 'selecionadas')];
  assert.equal(Photos.coverOf(media, 'https://x/s2.jpg'), 'https://x/s2.jpg');
  assert.equal(Photos.coverOf(media, 'https://x/g.jpg'), 'https://x/s1.jpg');
  assert.equal(Photos.coverOf(media, 'https://x/o.jpg'), 'https://x/s1.jpg', 'chegou a pronta: troca a foto tirada pela pessoa');
  assert.equal(Photos.coverOf(media.slice(0, 2), ''), 'https://x/o.jpg');
  assert.equal(Photos.coverOf([], 'https://x/s2.jpg'), '');
});

test('miniatura: serve para a cópia leve e para a que a pessoa tirou', () => {
  const { Photos } = open();
  assert.equal(Photos.small('https://x/ab-g.jpg'), 'https://x/ab-p.jpg');
  assert.equal(Photos.small('https://x/ab-o.jpg?v=1'), 'https://x/ab-p.jpg?v=1');
  assert.equal(Photos.small('https://x/antiga.png'), 'https://x/antiga.png');
});
