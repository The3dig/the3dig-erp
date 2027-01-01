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
