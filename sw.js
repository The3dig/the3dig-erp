const CACHE_NAME = 'the3dig-erp-v3.5.0';
const PHOTO_CACHE = 'the3dig-fotos';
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
  './assets/js/dialogs.js',
  './assets/js/photos.js',
  './assets/js/zip.js',
  './assets/js/auth.js',
  './assets/js/app.js',
  './assets/js/supabase-sync.js',
  './assets/js/integrations.js',
  './assets/js/marks.js',
  './assets/js/vigia.js',
  './assets/js/alerts.js',
  './assets/js/analytics.js',
  './assets/js/sales.js',
  './assets/js/reports.js',
  './assets/js/nfe.js',
  './assets/js/inventory.js',
  './assets/js/purchases.js',
  './assets/js/customers.js',
  './assets/js/product-details.js',
  './assets/js/listings.js',
  './assets/js/bulk.js',
  './assets/js/control.js',
  './assets/js/team.js',
  './assets/js/command.js',
  './assets/icons/the3dig-icon.svg',
  './assets/icons/app-192.png',
  './assets/icons/aviso-96.png',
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
      keys.filter((key) => key !== CACHE_NAME && key !== PHOTO_CACHE).map((key) => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// O nome da miniatura vem do conteúdo da foto: trocou a foto, troca o nome. Baixou uma vez, serve sempre.
const isThumb = (url) => url.pathname.includes('/object/public/product-media/') && url.pathname.endsWith('-p.jpg');

async function thumb(request) {
  const cache = await caches.open(PHOTO_CACHE);
  const saved = await cache.match(request.url);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) cache.put(request.url, response.clone()).catch(() => {});
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (isThumb(url)) {
    event.respondWith(thumb(request));
    return;
  }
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

/* Aviso de venda ou das lojas: o servidor manda e o aparelho mostra, mesmo com o ERP fechado. */
self.addEventListener('push', (event) => {
  let message = {};
  try { message = event.data.json(); } catch (error) { /* aviso sem texto */ }
  event.waitUntil(self.registration.showNotification(message.title || 'The3dig ERP', {
    body: message.body || '',
    tag: message.tag,
    renotify: Boolean(message.tag), // o servidor só manda novidade: toca mesmo que o anterior ainda esteja na tela
    icon: './assets/icons/app-192.png',
    badge: './assets/icons/aviso-96.png',
    data: { hash: message.hash || '#painel' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { hash } = event.notification.data;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => client.url.startsWith(self.registration.scope));
    if (!open) return self.clients.openWindow(`./${hash}`);
    open.postMessage({ type: 'ABRIR', hash });
    return open.focus();
  }));
});
