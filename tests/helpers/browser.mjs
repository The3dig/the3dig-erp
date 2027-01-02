// Carrega os scripts do ERP (feitos para o navegador) num contexto Node isolado.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** `document`: só para o teste que olha o que foi desenhado. */
export function makeBrowser({ fetch: fakeFetch, token = 'user-token', document = { readyState: 'loading', addEventListener() {} } } = {}) {
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear()
  };
  const window = {
    localStorage,
    location: { hash: '', origin: 'https://exemplo.github.io', pathname: '/erp/' },
    ERP_CONFIG: { supabaseUrl: 'https://exemplo.supabase.co', supabasePublishableKey: 'sb_publishable_test' },
    fetch: fakeFetch || (async () => { throw new Error('sem rede nos testes'); }),
    // Nada dispara sozinho nos testes: quem manda enviar ou ler é o teste.
    setTimeout: () => 0,
    clearTimeout: () => {},
    console
  };
  window.window = window;
  const context = vm.createContext({
    window,
    localStorage,
    console,
    document,
    fetch: (...args) => window.fetch(...args),
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Intl,
    URL
  });
  const load = (file) => vm.runInContext(readFileSync(root + file, 'utf8'), context, { filename: file });
  load('assets/js/store.js');
  window.ERP.Auth = { getAccessToken: async () => token, client: null };
  return { window, load, storage };
}
