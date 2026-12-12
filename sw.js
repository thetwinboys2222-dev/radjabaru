const CACHE_NAME = 'radjabaru-shell-v88';
const FONT_ASSETS = [
  './assets/fonts/fonts.css',
  './assets/fonts/barlow-700.woff2',
  './assets/fonts/barlow-800.woff2',
  './assets/fonts/dm-sans-400.woff2',
  './assets/fonts/dm-sans-500.woff2',
  './assets/fonts/dm-sans-600.woff2',
  './assets/fonts/dm-sans-700.woff2',
  './assets/fonts/dm-sans-800.woff2',
  './assets/fonts/montserrat-400.woff2',
  './assets/fonts/montserrat-600.woff2',
  './assets/fonts/montserrat-700.woff2',
  './assets/fonts/montserrat-900.woff2',
  './assets/fonts/plus-jakarta-sans-400.woff2',
  './assets/fonts/plus-jakarta-sans-500.woff2',
  './assets/fonts/plus-jakarta-sans-600.woff2',
  './assets/fonts/plus-jakarta-sans-700.woff2',
  './assets/fonts/plus-jakarta-sans-800.woff2',
  './assets/fonts/space-grotesk-500.woff2',
  './assets/fonts/space-grotesk-600.woff2',
  './assets/fonts/space-grotesk-700.woff2',
  './assets/fonts/fontawesome/all.min.css',
  './assets/fonts/fontawesome/fa-brands-400.woff2',
  './assets/fonts/fontawesome/fa-regular-400.woff2',
  './assets/fonts/fontawesome/fa-solid-900.woff2',
  './assets/fonts/fontawesome/fa-v4compatibility.woff2',
];

const SHELL = [
  './',
  './index.html',
  './login.html',
  './login.css?v=69',
  './login-mobile.css?v=56',
  './shared/radja-access.js',
  './manifest.json',
  './app/workspace-industrial.webp',
  './payroll/LOGORD2.png',
  './pegawai/icon-192.png',
  './pegawai/icon-512.png',
  './pegawai/icon-512-maskable.png',
  ...FONT_ASSETS,
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL).catch(() => {})));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin)
    return;
  const requestUrl = new URL(event.request.url);
  const isLoginAsset =
    requestUrl.pathname.endsWith('/login.html') ||
    requestUrl.pathname.endsWith('/login.css') ||
    requestUrl.pathname.endsWith('/login-mobile.css');
  if (isLoginAsset) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then(async (response) => {
          if (response.ok) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(event.request, response.clone());
          }
          return response;
        })
        .catch(() => caches.match(event.request)),
    );
    return;
  }
  const isInventoryReturn = requestUrl.searchParams.get('return') === 'inventory';
  if (event.request.mode === 'navigate' && isInventoryReturn) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).catch(() => caches.match('./index.html')),
    );
    return;
  }
  if (event.request.mode === 'navigate') {
    const cachedPage = caches.match(event.request, { ignoreSearch: true });
    const refreshPage = fetch(event.request).then(async (response) => {
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(event.request, response.clone());
      }
      return response;
    });
    event.waitUntil(refreshPage.then(() => undefined).catch(() => undefined));
    event.respondWith(
      (async () => {
        const cached = await cachedPage;
        if (cached) return cached;
        try {
          return await refreshPage;
        } catch {
          return (await caches.match('./index.html')) || caches.match('./login.html');
        }
      })(),
    );
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});
