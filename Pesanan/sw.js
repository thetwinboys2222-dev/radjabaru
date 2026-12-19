/* RADJA Production — Service Worker (Robust Multi-Tab Update Handler) */
const CACHE_VERSION = 'radja-pwa-v14.11';
const RUNTIME_CACHE = 'radja-runtime-v14.11'; // Cache untuk dynamic content
const APP_FONT_ASSETS = [
  '../assets/fonts/fonts.css',
  '../assets/fonts/plus-jakarta-sans-400.woff2',
  '../assets/fonts/plus-jakarta-sans-500.woff2',
  '../assets/fonts/plus-jakarta-sans-600.woff2',
  '../assets/fonts/plus-jakarta-sans-700.woff2',
  '../assets/fonts/plus-jakarta-sans-800.woff2',
];

const APP_SHELL = [
  './index.html',
  './js/app.js',
  './manifest.json',
  '../shared/auth-transition.css?v=122',
  '../shared/auth-transition.js?v=111',
  '../inventory/radja_transaksi_background.webp?v=12.7',
  './radja-kids-bg.webp',
  './bg-pattern.webp',
  './icon-72.png',
  './icon-96.png',
  './icon-128.png',
  './icon-144.png',
  './icon-152.png',
  './icon-180.png',
  './icon-192.png',
  './icon-256.png',
  './icon-384.png',
  './icon-512.png',
  ...APP_FONT_ASSETS,
];

self.addEventListener('install', (event) => {
  console.log('[SW] Install event — caching app shell');
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch((err) => console.warn('[SW] Cache fail:', err)),
  );
  self.skipWaiting(); // Langsung aktif tanpa tunggu tab lama ditutup
});

self.addEventListener('activate', (event) => {
  console.log('[SW] Activate event — cleanup old caches');
  event.waitUntil(
    // Hapus SEMUA cache lama (tidak hanya beda versi)
    caches
      .keys()
      .then((keys) => {
        const toDelete = keys.filter((k) => k !== CACHE_VERSION && k !== RUNTIME_CACHE);
        console.log('[SW] Deleting old caches:', toDelete);
        return Promise.all(toDelete.map((k) => caches.delete(k)));
      })
      .then(() => {
        // Jangan mengirim notifikasi update dari event activate.
        // activate juga terjadi saat instalasi pertama dan saat SW mengambil alih
        // tab, bukan hanya ketika ada versi aplikasi baru.
      }),
  );
  self.clients.claim(); // Langsung kontrol semua client existing
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'GET_VERSION' || !event.ports?.[0]) return;
  event.ports[0].postMessage({ type: 'SW_VERSION', version: CACHE_VERSION });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Hanya handle GET dari origin sendiri
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // Manifest: selalu coba fetch fresh, fallback ke cache (utk offline)
  if (url.pathname === '/manifest.json') {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => caches.match(req) || new Response('{}', { status: 503 })),
    );
    return;
  }

  // Navigasi (page): network-first dengan timeout, fallback ke cache
  if (req.mode === 'navigate') {
    event.respondWith(
      Promise.race([
        fetch(req, { cache: 'no-store' }).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, clone));
          }
          return res;
        }),
        new Promise((resolve) => setTimeout(resolve, 5000)), // 5s timeout
      ])
        .catch(() => caches.match(req))
        .then((res) => res || caches.match('./index.html')),
    );
    return;
  }

  if (url.pathname.endsWith('/js/app.js')) {
    const cachedResponse = caches.match(req);
    const networkResponse = fetch(req, { cache: 'no-store' }).then((res) => {
      if (res.ok) {
        const clone = res.clone();
        caches.open(CACHE_VERSION).then((cache) => cache.put(req, clone));
      }
      return res;
    });
    event.respondWith(networkResponse.catch(() => cachedResponse));
    return;
  }

  if (url.pathname.endsWith('/radja-kids-bg.webp')) {
    const cachedResponse = caches.match(req);
    const networkResponse = fetch(req, { cache: 'no-store' }).then((res) => {
      if (res.ok) {
        const clone = res.clone();
        caches.open(CACHE_VERSION).then((cache) => cache.put(req, clone));
      }
      return res;
    });
    event.respondWith(cachedResponse.then((cached) => cached || networkResponse));
    event.waitUntil(
      networkResponse.catch((err) => {
        console.warn('[SW] Background image refresh failed:', err);
      }),
    );
    return;
  }

  // Aset statis: cache-first untuk first paint cepat, lalu diperbarui di belakang layar.
  const cachedAsset = caches.match(req);
  const refreshAsset = fetch(req, { cache: 'no-store' }).then((res) => {
    if (res.ok) {
      const clone = res.clone();
      caches.open(CACHE_VERSION).then((cache) => cache.put(req, clone));
    }
    return res;
  });
  event.respondWith(cachedAsset.then((cached) => cached || refreshAsset).catch(() => refreshAsset));
  event.waitUntil(refreshAsset.catch(() => undefined));
});
