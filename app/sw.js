const CACHE_NAME = 'radja-owner-v8.8';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './workspace-industrial.webp',
  '../payroll/LOGORD2.png',
];

self.addEventListener('install', (event) => {
  // Tidak skipWaiting di sini — tunggu perintah dari user lewat postMessage
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      const hasPreviousOwnerCache = keys.some(
        (key) => key !== CACHE_NAME && key.startsWith('radja-owner-v'),
      );
      return Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
        .then(() => self.clients.claim())
        .then(async () => {
          if (!hasPreviousOwnerCache) return;
          const scopePath = new URL(self.registration.scope).pathname;
          const windows = await self.clients.matchAll({ type: 'window' });
          await Promise.all(
            windows
              .filter((client) => new URL(client.url).pathname.startsWith(scopePath))
              .map((client) => client.navigate(client.url)),
          );
        });
    }),
  );
});

// Terima perintah SKIP_WAITING dari index.html ketika user klik tombol update
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;

  if (requestUrl.pathname.endsWith('/workspace-industrial.webp')) {
    const cachedResponse = caches.match(event.request);
    const networkResponse = fetch(new Request(event.request, { cache: 'no-store' })).then(
      (response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      },
    );
    event.respondWith(cachedResponse.then((cached) => cached || networkResponse));
    event.waitUntil(
      networkResponse.catch((error) => {
        console.warn('[SW] Background image refresh failed:', error);
      }),
    );
    return;
  }

  event.respondWith(
    fetch(new Request(event.request, { cache: 'no-store' }))
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((response) => response || caches.match('./index.html')),
      ),
  );
});
