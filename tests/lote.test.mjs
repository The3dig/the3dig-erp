import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));

function open(...files) {
  const { window, load } = makeBrowser();
  window.ERP.Store.load();
  window.ERP.Store.clearDemoData();
  files.forEach((file) => load(`assets/js/${file}.js`));
  return window.ERP;
}

const files = (...paths) => paths.map((path, i) => ({ path, size: 1000 + i, open: async () => null }));
const known = new Set(['FUT-APT-001', 'BEL-POM-001', 'BEL-POM-001-K2']);
const summary = (group) => [group.sku, group.name, group.photos.map((photo) => photo.kind)];

test('lote: pastas do Drive viram produtos, com o papel de cada foto', () => {
  const { Bulk } = open('photos', 'bulk');
  const out = Bulk.groupFiles(files(
    '02_Produtos/FUT-APT-001 - Apito de Metal/01_Originais/IMG_1.jpg',
    '02_Produtos/FUT-APT-001 - Apito de Metal/02_Novas/Selecionadas/capa.jpg',
    '02_Produtos/FUT-APT-001 - Apito de Metal/02_Novas/uso.png',
    '02_Produtos/FUT-APT-001 - Apito de Metal/03_Videos/video.mp4',
    '02_Produtos/BEL-POM-001-K2 - Pomada (kit 2)/02_Novas/caixas.jpg',
    '02_Produtos/Luminária de Mesa/foto.jpg',
    '02_Produtos/produtos.xlsx',
    '02_Produtos/leia-me.txt'
  ), known);
  assert.deepEqual(plain(out.groups).map(summary), [
    ['FUT-APT-001', 'Apito de Metal', ['originais', 'selecionadas', 'novas']],
    ['BEL-POM-001-K2', 'Pomada (kit 2)', ['novas']],
    [null, 'Luminária de Mesa', ['soltas']]
  ]);
  assert.deepEqual(plain(out.groups[0].clips).map((clip) => [clip.name, clip.kind]), [['video.mp4', 'videos']]);
  assert.equal(out.sheets.length, 1);
  assert.equal(out.videos, 0);
  assert.equal(out.ignored, 1);
});

test('lote: vídeo só sobe de produto conhecido e se couber; sozinho não cria produto', () => {
  const { Bulk, Photos } = open('photos', 'bulk');
  const list = files('Instagram/reels.mp4', 'FUT-APT-001 - Apito/03_Videos/grande.mov', 'FUT-APT-001 - Apito/04_Referencias/loja.mp4', 'BEL-POM-001_video.mp4');
  list[1].size = Photos.VIDEO_MAX + 1;
  const out = Bulk.groupFiles(list, known);
  assert.deepEqual(plain(out.groups).map((group) => [group.sku, group.photos.length, group.clips.length]), [['BEL-POM-001', 0, 1]]);
  assert.deepEqual([out.videos, out.references], [2, 1]);
});

test('lote: foto de fornecedor e de concorrente nunca sobe', () => {
  const { Bulk } = open('photos', 'bulk');
  const out = Bulk.groupFiles(files(
    'FUT-APT-001 - Apito/04_Referencias/site.jpg',
    'FUT-APT-001 - Apito/04_Referências/Loja Fulano/anuncio.jpg',
    'FUT-APT-001 - Apito/Fotos do fornecedor/a.jpg',
    'FUT-APT-001 - Apito/Concorrentes/b.jpg',
    'FUT-APT-001 - Apito/concorrente_shopee.jpg',
    'FUT-APT-001 - Apito/02_Novas/capa.jpg'
  ), known);
  assert.equal(out.references, 5);
  assert.deepEqual(plain(out.groups).map((group) => group.photos.map((photo) => photo.name)), [['capa.jpg']]);
});

test('lote: lixo de ZIP e pasta "não usar" ficam de fora; foto solta usa o código do nome', () => {
  const { Bulk } = open('photos', 'bulk');
  const out = Bulk.groupFiles(files(
    '__MACOSX/02_Produtos/._a.jpg',
    'BEL-POM-001 - Pomada/NÃO USAR - antigas/b.jpg',
    'fut-apt-001_02_detalhe.jpg',
    'BEL-POM-001-K2_capa.jpg',
    'IMG_2030.jpg'
  ), known);
  assert.deepEqual(plain(out.groups).map((group) => [group.key, group.sku]), [
    ['FUT-APT-001', 'FUT-APT-001'], ['BEL-POM-001-K2', 'BEL-POM-001-K2'], ['soltas', null]
  ]);
});

test('lote: escolhe as melhores fotos, capa na frente, sem repetir, no máximo 9', () => {
  const { Bulk } = open('photos', 'bulk');
  const photo = (kind, name, size) => ({ kind, name, size, path: `${kind}/${name}` });
  const names = (photos) => plain(Bulk.choosePhotos({ photos })).map((item) => item.name);
  assert.deepEqual(names([
    photo('originais', 'IMG_1.jpg', 1), photo('novas', '02_uso.jpg', 2), photo('novas', '10_fim.jpg', 3),
    photo('selecionadas', '02_uso.jpg', 2), photo('selecionadas', '03_capa.jpg', 4)
  ]), ['03_capa.jpg', '02_uso.jpg', '10_fim.jpg']);
  assert.deepEqual(names([photo('originais', 'IMG_2.jpg', 1), photo('originais', 'IMG_10.jpg', 2)]), ['IMG_2.jpg', 'IMG_10.jpg'],
    'sem foto nova, usa as originais em ordem natural');
  assert.equal(names(Array.from({ length: 14 }, (_, i) => photo('novas', `${i}.jpg`, i))).length, 9);
});

test('lote: produto sem código ganha o próximo livre; nome parecido avisa', () => {
  const { Bulk } = open('photos', 'bulk');
  assert.equal(Bulk.suggestSku('Elástico de Cabelo 50 peças', new Set(['BEL-ELA-001', 'BEL-ELA-002'])), 'BEL-ELA-003');
  assert.equal(Bulk.suggestSku('Kit Garrafa Térmica', new Set()), 'CAS-GAR-001');
  const products = [{ sku: 'A', name: 'Apito de Metal 2 Peças com Cordão Laranja' }, { sku: 'B', name: 'Bola de Futebol' }];
  assert.equal(Bulk.similar('Apito metal', products).sku, 'A');
  assert.equal(Bulk.similar('Bola mágica', products), null, 'uma palavra igual não basta');
});

test('planilha: linha sem código usa o produto que já tem esse nome', () => {
  const { Bulk, Importer, Store } = open('importer', 'photos', 'bulk');
  Store.importProducts([{ sku: 'ELE-VEN-001', name: 'Mini Ventilador USB', cost: 10 }], { mode: 'merge' });
  const { products } = Importer.parse('SKU;Produto;Custo\r\n;mini ventilador usb;12\r\n;Ventilador de Mesa;40\r\n;Ventilador de Teto;90', { newSku: Bulk.rowSku(Bulk.usedSkus()) });
  assert.deepEqual(plain(products).map((product) => product.sku), ['ELE-VEN-001', 'CAS-VEN-001', 'CAS-VEN-002']);
  assert.equal(Importer.parse('SKU;Produto\r\n;Sem código').skipped[0].reason, 'Linha sem código (SKU).');
});

test('planilha: célula vazia não apaga; código de barras, peso e código novo entram', () => {
  const { Importer, Store } = open('importer');
  Store.importProducts([{ sku: 'A-1', name: 'Antigo', cost: 10, price: 30, stock: 5, packaging: { ean: '789', lote: 'x' } }], { mode: 'merge' });
  const sheet = 'SKU;Produto;Custo;Preço;Estoque;Código de barras;Peso (g)\r\nA-1;Antigo;12,50;;;;180 g\r\n;Garrafa Azul;8;20;3;7891234567895;';
  const { products } = Importer.parse(sheet, { newSku: () => 'CAS-GAR-001' });
  Store.importProducts(products, { mode: 'merge' });
  const old = Store.findBySku('A-1');
  assert.deepEqual([old.cost, old.price, old.stock], [12.5, 30, 5]);
  const fresh = Store.findBySku('CAS-GAR-001');
  assert.deepEqual([fresh.name, fresh.cost, fresh.price, fresh.stock], ['Garrafa Azul', 8, 20, 3]);
  assert.deepEqual(plain(products).map((product) => product.packaging), [{ weight_g: '180' }, { ean: '7891234567895' }]);
});
