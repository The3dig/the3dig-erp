// O app.js de verdade numa página de mentira: dá para digitar nos campos, tocar nos botões e ler o que apareceu.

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

/** makeBrowser é o de browser.mjs. before recebe a página antes de o app.js abrir, para pôr nela o que o teste precisa. */
export function openApp(makeBrowser, before = () => {}) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) {
      const on = {};
      nodes.set(id, orNothing({
        id, tagName: 'INPUT', value: '', textContent: '', innerHTML: '', dataset: {},
        addEventListener: (type, handler) => { on[type] = handler; },
        fire: (type, target) => on[type]({ target, preventDefault() {} })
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
  before({ window, node, load });
  Object.assign(window, { addEventListener() {}, setInterval() {}, scrollTo() {} });
  // Estes o app.js chama sem "window." na frente.
  window.ERP.Store.load.constructor('extra', 'Object.assign(globalThis, extra)')({ location: window.location, history: { replaceState() {} }, navigator: {} });
  window.ERP.Auth = null;
  window.ERP.Alerts = { state: () => '' };
  window.ERP = orNothing(window.ERP);
  load('assets/js/app.js');
  /** Um toque em algo que só responde por este seletor. found: o elemento achado (ou só os data-* dele). */
  const button = (selector, found) => ({ closest: (asked) => (asked === selector ? found : null) });
  return {
    window, node, button,
    touch: (selector, found) => clicks.forEach((handler) => handler({ target: button(selector, found) }))
  };
}
