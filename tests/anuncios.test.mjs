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
