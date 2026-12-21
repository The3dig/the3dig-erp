const CACHE_NAME = 'the3dig-erp-v2.2.0';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/css/style.css',
  './assets/vendor/supabase-2.120.1.min.js',
  './assets/fonts/inter-latin-wght.woff2',
  './assets/js/config.js',
  './assets/js/store.js',
  './assets/js/importer.js',
  './assets/js/ui.js',
  './assets/js/auth.js',
  './assets/js/app.js',
  './assets/js/supabase-sync.js',
  './assets/js/integrations.js',
  './assets/js/analytics.js',
  './assets/js/sales.js',
  './assets/js/reports.js',
  './assets/js/nfe.js',
  './assets/js/media.js',
  './assets/js/inventory.js',
  './assets/js/purchases.js',
  './assets/js/customers.js',
  './assets/js/command.js',
  './assets/icons/the3dig-icon.svg',
  './assets/icons/markets/mercadolivre.png',
  './assets/icons/markets/shopee.png',
  './assets/icons/markets/amazon.png',
  './assets/icons/markets/magalu.png',
  './assets/icons/markets/shein.png',
  './assets/icons/markets/tiktok.png',
  './assets/icons/markets/whatsapp.svg',
  './assets/icons/markets/olx.svg',
  './assets/icons/markets/facebook.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Supabase (dados, login, funções) nunca passa pelo cache.
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('./index.html')));
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }))
  );
});
