// Service worker untuk Input Data — Radja Production
// Cache app shell dan background supaya app tetap kebuka
// walau sinyal jelek. Data (Supabase) TETAP butuh koneksi internet karena
// selalu diambil realtime, sengaja TIDAK dicache di sini.

const CACHE_NAME = 'input-radja-shell-v28';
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

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES).catch(() => {})),
  );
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
  const req = event.request;

  // Jangan sentuh request ke Supabase / API luar sama sekali -> selalu network,
  // biar data selalu fresh dan tidak pernah kecache basi.
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) {
    return;
  }

  // Network-first untuk file HTML utama, biar update kode langsung kepakai
  // begitu ada versi baru; fallback ke cache kalau lagi offline.
  if (req.mode === 'navigate' || req.url.includes('index.html')) {
    event.respondWith(
      fetch(new Request(req, { cache: 'no-store' }))
        .then((res) => {
          const resClone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html'))),
    );
    return;
  }

  // Cache-first untuk asset statis lain, lalu refresh tanpa menahan UI.
  const cachedAsset = caches.match(req);
  const refreshAsset = fetch(new Request(req, { cache: 'no-store' })).then((res) => {
    if (res.ok) caches.open(CACHE_NAME).then((cache) => cache.put(req, res.clone()));
    return res;
  });
  event.respondWith(cachedAsset.then((cached) => cached || refreshAsset).catch(() => refreshAsset));
  event.waitUntil(refreshAsset.catch(() => undefined));
});
