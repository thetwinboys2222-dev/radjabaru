const CACHE_PREFIX = 'pegawai-radja-v';
const CACHE_NAME = 'pegawai-radja-vec996586911e';
const SHELL_FILES = [
  './',
  './index.html',
  './js/app.js',
  './factory-background.webp',
  '../inventory/radja_transaksi_background.webp?v=12.7',
  '../inventory/lg2.svg',
  '../shared/auth-transition.css?v=122',
  '../shared/auth-transition.js?v=111',
  '../shared/route-guard.js',
  '../shared/radja-access.js',
  '../assets/fonts/fonts.css',
  '../assets/fonts/plus-jakarta-sans-400.woff2',
  '../assets/fonts/plus-jakarta-sans-500.woff2',
  '../assets/fonts/plus-jakarta-sans-600.woff2',
  '../assets/fonts/plus-jakarta-sans-700.woff2',
  '../assets/fonts/plus-jakarta-sans-800.woff2',
  '../assets/fonts/fontawesome/all.min.css',
  '../assets/fonts/fontawesome/fa-brands-400.woff2',
  '../assets/fonts/fontawesome/fa-regular-400.woff2',
  '../assets/fonts/fontawesome/fa-solid-900.woff2',
  '../assets/fonts/fontawesome/fa-v4compatibility.woff2',
];
const SHELL_URLS = new Set(SHELL_FILES.map((file) => new URL(file, self.registration.scope).href));
const APP_SCOPE = new URL(self.registration.scope);
const INDEX_URL = new URL('./index.html', APP_SCOPE).href;
const APP_URL = new URL('./', APP_SCOPE).href;
const BYPASS_PATHS = [
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-512-maskable.png',
  '/apple-touch-icon.png',
];

function isCacheable(response) {
  return response && response.status === 200 && response.type !== 'opaque';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const results = await Promise.allSettled(
        SHELL_FILES.map(async (file) => {
          const request = new Request(new URL(file, APP_SCOPE), {
            method: 'GET',
            cache: 'no-store',
          });
          const response = await fetch(request);
          if (!isCacheable(response)) throw new Error('Aset shell tidak dapat dicache.');
          await cache.put(request, response.clone());
        }),
      );
      if (results.some((result) => result.status === 'rejected')) {
        throw new Error('Instalasi service worker Pegawai dibatalkan: shell belum lengkap.');
      }
    }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS_PATHS.some((path) => url.pathname.endsWith(path))) return;
  if (!SHELL_URLS.has(url.href)) return;

  if (request.mode === 'navigate' || url.href === APP_URL || url.href === INDEX_URL) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
        if (url.href === APP_URL) {
          const cachedIndex = await cache.match(INDEX_URL);
          if (cachedIndex) return cachedIndex;
        }
        try {
          return await fetch(new Request(request, { cache: 'no-store' }));
        } catch {
          return Response.error();
        }
      })(),
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      return cached || fetch(new Request(request, { cache: 'no-store' }));
    }),
  );
});
