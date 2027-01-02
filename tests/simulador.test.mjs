import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBrowser } from './helpers/browser.mjs';

/** O que o teste não olha: aceita ser lido, chamado e mudado, e nunca responde nada. */
const nothing = new Proxy(() => {}, {
  get: (target, key) => {
    if (key === 'then') return undefined;
    if (key === Symbol.toPrimitive) return () => '';
    if (key === Symbol.iterator) return () => [][Symbol.iterator]();
    return nothing;
  },
  apply: () => nothing,
  set: () => true
});
const orNothing = (known) => new Proxy(known, { get: (target, key) => (key in target ? target[key] : nothing) });

/** O app.js de verdade numa página de mentira: dá para digitar nos campos, tocar nos botões e ler o que apareceu. */
function page(before = () => {}) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) {
      const on = {};
      nodes.set(id, orNothing({
        id, tagName: 'INPUT', value: '', textContent: '', innerHTML: '', dataset: {},
        addEventListener: (type, handler) => { on[type] = handler; },
        fire: (type, target) => on[type]({ target })
      }));
    }
    return nodes.get(id);
  };
  const clicks = [];
  const document = orNothing({
    querySelector: (selector) => node(selector.slice(1)), getElementById: node, querySelectorAll: () => [],
    addEventListener: (type, handler) => { if (type === 'click') clicks.push(handler); }
  });
  const { window, load } = makeBrowser({ document });
  before(window);
  Object.assign(window, { addEventListener() {}, setInterval() {}, scrollTo() {} });
  // Estes o app.js chama sem "window." na frente.
  window.ERP.Store.load.constructor('extra', 'Object.assign(globalThis, extra)')({ location: window.location, history: { replaceState() {} }, navigator: {} });
  window.ERP.Auth = null;
  window.ERP.Alerts = { state: () => '' };
  window.ERP = orNothing(window.ERP);
  load('assets/js/app.js');
  const button = (selector, dataset) => ({ closest: (asked) => (asked === selector ? { dataset } : null) });
  return {
    window, node,
    type: (id, value) => { node(id).value = value; node('simForm').fire('input', node(id)); },
    store: (id) => node('simChannelBar').fire('click', button('[data-sim-channel]', { simChannel: id })),
    search: () => node('simRivalsBar').fire('click', button('a[data-sim-search]', {})),
    touch: (selector, dataset) => clicks.forEach((handler) => handler({ target: button(selector, dataset) })),
    fees: () => [node('simCommission').value, node('simFixedFee').value],
    read: (...ids) => ids.map((id) => node(id).textContent.replace(/\s/g, ' '))
  };
}

const WORDS = 'Abaixo de R$ 19, comissão e frete juntos dão cerca de 43,5% do preço';

test('simulador: a taxa do detalhe é a da faixa do preço digitado, igual à da lista de cima', () => {
  const s = page();
  assert.deepEqual(s.fees(), ['12,5', '6,85'], 'sem preço, mostra o que está configurado');
  s.type('simCost', '10');
  s.type('simPrice', '18,99');
  assert.deepEqual(s.fees(), ['43,5', '0']);
  assert.deepEqual(s.read('simTotalFees', 'simProfit', 'simCheapFee'), ['R$ 8,26', 'R$ 0,73', WORDS]);
  assert.ok(s.node('simCompare').innerHTML.includes(WORDS));
  s.type('simPrice', '19');
  assert.deepEqual([...s.fees(), ...s.read('simTotalFees')], ['12,5', '6,85', 'R$ 9,23']);
  s.store('shopee');
  assert.deepEqual([...s.fees(), ...s.read('simCheapFee')], ['20', '4,99', ''], 'a frase é só do Mercado Livre');
  s.type('simPrice', '80');
  assert.deepEqual(s.fees(), ['14', '16']);
});

test('simulador: preço para empatar e para lucrar 20% usam a taxa da faixa em que caem', () => {
  const s = page();
  s.type('simCost', '10');
  assert.deepEqual(s.read('simBreakeven', 'simTarget20'), ['R$ 17,70', 'R$ 21,54']);
  s.type('simPrice', '15');
  assert.deepEqual(s.read('simBreakeven', 'simTarget20'), ['R$ 17,70', 'R$ 21,54'], 'o preço digitado não muda a sugestão');
});

test('simulador: a taxa que a pessoa digitou vale em tudo, até trocar de loja', () => {
  const s = page();
  s.type('simName', 'Pano');
  s.type('simCost', '10');
  s.type('simPrice', '15');
  s.type('simCommission', '10');
  s.type('simFixedFee', '2');
  assert.deepEqual(s.read('simTotalFees', 'simBreakeven', 'simTarget20'), ['R$ 3,50', 'R$ 13,33', 'R$ 15,56']);
  s.type('simPrice', '16');
  assert.deepEqual([...s.fees(), ...s.read('simTotalFees')], ['10', '2', 'R$ 3,60']);
  const saved = (window) => window.localStorage.getItem('the3dig.simulation.rivals');
  const target = (screen) => screen.node('simRivalsList').innerHTML.replace(/\s/g, ' ').match(/Preço 20%<\/em><strong>(.*?)</)[1];
  s.search();
  assert.equal(target(s), 'R$ 15,56', 'na lista de pesquisa também');
  assert.equal(target(page((window) => window.localStorage.setItem('the3dig.simulation.rivals', saved(s.window)))), 'R$ 15,56', 'e na próxima visita');

  s.store('mercadolivre');
  assert.deepEqual(s.fees(), ['43,5', '0']);
  s.search();
  assert.equal(target(s), 'R$ 21,54');
  assert.equal(target(page((window) => window.localStorage.setItem('the3dig.simulation.rivals', saved(s.window)))), 'R$ 21,54');
});

test('lojas: o cartão e a janela do Mercado Livre contam a taxa dos baratos; os das outras, não', () => {
  const s = page();
  s.window.ERP.App.navigate('marketplaces');
  const cards = s.node('marketGrid').innerHTML.split('<article').slice(1);
  assert.deepEqual(cards.filter((card) => card.includes(WORDS)).map((card) => card.match(/<h3>(.*?)<\/h3>/)[1]), ['Mercado Livre']);
  s.touch('[data-market-open]', { marketOpen: 'mercadolivre' });
  assert.equal(s.node('marketCheapFee').textContent, WORDS);
  s.touch('[data-market-open]', { marketOpen: 'shopee' });
  assert.equal(s.node('marketCheapFee').textContent, '');
});
