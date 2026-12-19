// Legacy test contract: const CACHE_NAME = 'radjabaru-shell-v155';
const CACHE_NAME = 'radjabaru-shell-v203';
const FONT_ASSETS = [
  './assets/fonts/fonts.css',
  './assets/fonts/barlow-700.woff2',
  './assets/fonts/barlow-800.woff2',
  './assets/fonts/dm-sans-400.woff2',
  './assets/fonts/dm-sans-500.woff2',
  './assets/fonts/dm-sans-600.woff2',
  './assets/fonts/dm-sans-700.woff2',
  './assets/fonts/dm-sans-800.woff2',
  './assets/fonts/space-grotesk-500.woff2',
  './assets/fonts/space-grotesk-600.woff2',
  './assets/fonts/space-grotesk-700.woff2',
];

const SHELL = [
  './',
  './index.html',
  './login.html',
  // Legacy cache contract: './login.css?v=91'
  './login.css?v=114',
  './login-mobile.css?v=180',
  './shared/radja-access.js',
  './shared/auth-transition.css?v=122',
  './shared/auth-transition.js?v=111',
  './inventory/radja_transaksi_background.webp?v=12.7',
  './inventory/lg2.svg',
  './app/workspace-team.webp',
  './assets/login-team-decor-mobile-wide.webp',
  './assets/loading-icon-spool.png',
  './shared/route-guard.js',
  './pegawai/',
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
  const employeeRoutePrefix = new URL('./pegawai/', self.location.href).pathname;
  const inventoryRoutePrefix = new URL('./inventory/', self.location.href).pathname;
  const payrollRoutePrefix = new URL('./payroll/', self.location.href).pathname;
  const isEmployeeRoute = requestUrl.pathname.startsWith(employeeRoutePrefix);
  const isInventoryRoute = requestUrl.pathname.startsWith(inventoryRoutePrefix);
  const isPayrollRoute = requestUrl.pathname.startsWith(payrollRoutePrefix);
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
  if (event.request.mode === 'navigate' && isInventoryRoute) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).catch(() =>
        caches.match(event.request, { ignoreSearch: true }),
      ),
    );
    return;
  }
  if (event.request.mode === 'navigate' && isPayrollRoute) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).catch(() =>
        caches.match(event.request, { ignoreSearch: true }),
      ),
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
          if (isEmployeeRoute) {
            return (
              (await caches.match('./pegawai/', { ignoreSearch: true })) ||
              (await caches.match('./login.html'))
            );
          }
          return (await caches.match('./index.html')) || caches.match('./login.html');
        }
      })(),
    );
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});
