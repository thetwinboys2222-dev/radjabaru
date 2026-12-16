// Service worker Pegawai — shell statis saja, data tetap live dari Supabase.
// CACHE_NAME diisi otomatis oleh tools/fingerprint-pegawai-pwa.js.
const CACHE_NAME = 'pegawai-shell-78f1cbe3b087';
const CACHE_PREFIX = 'pegawai-shell-';
const SHELL_FILES = [
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './factory-background.webp',
  '../inventory/radja_transaksi_background.webp?v=12.7',
  '../shared/auth-transition.css?v=122',
  '../shared/auth-transition.js?v=111',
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

function isExcludedRequest(request) {
  if (request.method !== 'GET') return true;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return true;
  return /supabase|\/auth\/|\/rest\/|\/rpc\/|\/storage\/|\/functions\/|api/i.test(url.pathname + url.search);
}

async function cacheShell(cache) {
  await Promise.allSettled(
    SHELL_FILES.map(async (file) => {
      const response = await fetch(new Request(file, { cache: 'no-store' }));
      if (!response.ok) throw new Error(`Asset shell gagal: ${file}`);
      await cache.put(file, response);
    }),
  );
}

self.addEventListener('install', (event) => {
  // Jangan skipWaiting otomatis. Halaman memilih waktu update melalui banner.
  event.waitUntil(caches.open(CACHE_NAME).then(cacheShell));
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
      ),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (isExcludedRequest(request)) return;

  const url = new URL(request.url);
  const isNavigation = request.mode === 'navigate' || url.pathname.endsWith('/index.html');
  if (isNavigation) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html'))),
    );
    return;
  }

  const refreshAsset = fetch(new Request(request, { cache: 'no-store' })).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
    }
    return response;
  });
  event.respondWith(caches.match(request).then((cached) => cached || refreshAsset).catch(() => refreshAsset));
  event.waitUntil(refreshAsset.catch(() => undefined));
});
