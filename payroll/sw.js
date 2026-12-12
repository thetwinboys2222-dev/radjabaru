const CACHE_NAME = 'payroll-radja-v3.1.1';

const FONT_ASSETS = [
  '../assets/fonts/fonts.css',
  '../assets/fonts/barlow-700.woff2',
  '../assets/fonts/barlow-800.woff2',
  '../assets/fonts/dm-sans-400.woff2',
  '../assets/fonts/dm-sans-500.woff2',
  '../assets/fonts/dm-sans-600.woff2',
  '../assets/fonts/dm-sans-700.woff2',
  '../assets/fonts/dm-sans-800.woff2',
  '../assets/fonts/montserrat-400.woff2',
  '../assets/fonts/montserrat-600.woff2',
  '../assets/fonts/montserrat-700.woff2',
  '../assets/fonts/montserrat-900.woff2',
  '../assets/fonts/plus-jakarta-sans-400.woff2',
  '../assets/fonts/plus-jakarta-sans-500.woff2',
  '../assets/fonts/plus-jakarta-sans-600.woff2',
  '../assets/fonts/plus-jakarta-sans-700.woff2',
  '../assets/fonts/plus-jakarta-sans-800.woff2',
  '../assets/fonts/space-grotesk-500.woff2',
  '../assets/fonts/space-grotesk-600.woff2',
  '../assets/fonts/space-grotesk-700.woff2',
  '../assets/fonts/fontawesome/all.min.css',
  '../assets/fonts/fontawesome/fa-brands-400.woff2',
  '../assets/fonts/fontawesome/fa-regular-400.woff2',
  '../assets/fonts/fontawesome/fa-solid-900.woff2',
  '../assets/fonts/fontawesome/fa-v4compatibility.woff2',
];

const STATIC_ASSETS = ['./', './index.html', './payroll-background.jpg', ...FONT_ASSETS];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // PENTING: jangan pakai cache.addAll() polos.
      // addAll() itu all-or-nothing -- kalau SATU SAJA file di
      // STATIC_ASSETS gagal di-fetch (404 / rename / dsb), SELURUH
      // proses install gagal, SW baru jadi "redundant", dan admin
      // tidak akan pernah lihat banner update sampai hapus cache manual.
      // Dengan Promise.allSettled, kalau ada 1 file gagal, yang lain
      // tetap ke-cache dan install tetap sukses.
      return Promise.allSettled(
        STATIC_ASSETS.map((url) =>
          fetch(url, { cache: 'no-store' })
            .then((res) => {
              if (res && res.ok) return cache.put(url, res);
              console.warn('[SW] gagal cache asset (dilewati):', url, res && res.status);
            })
            .catch((err) => console.warn('[SW] gagal fetch asset (dilewati):', url, err)),
        ),
      );
    }),
  );

  // TIDAK panggil self.skipWaiting() di sini.
  // SW baru dibiarkan "waiting" sampai admin klik tombol Update di banner
  // (lihat listener 'message' di bawah). Ini mencegah reload paksa
  // saat admin sedang input data.
});

// Terima perintah dari halaman (klik tombol "Update" di banner)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        }),
      ),
    ),
  );

  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // JANGAN INTERCEPT manifest.json & file ikon.
  // Chrome (Android WebAPK) melakukan pengecekan integritas ikon secara
  // berkala dengan fetch manifest.json + icon-192.png/icon-512.png langsung.
  // Kalau request ini kita tangkap lalu dijawab lewat cache.put()/match(),
  // header seperti ETag/Last-Modified ikut berubah/hilang saat proses clone,
  // sehingga Chrome mengira ikonnya "berubah" di SETIAP pengecekan meskipun
  // byte-nya sama persis -> muncul popup "Tinjau pembaruan ikon" berulang.
  // Biarkan browser fetch langsung ke network, tanpa campur tangan SW.
  if (
    url.pathname.endsWith('manifest.json') ||
    url.pathname.endsWith('icon-192.png') ||
    url.pathname.endsWith('icon-512.png')
  ) {
    return; // tidak panggil event.respondWith() -> browser handle sendiri
  }

  // JANGAN CACHE SUPABASE
  if (url.hostname.includes('supabase.co') || url.hostname.includes('supabase.in')) {
    event.respondWith(fetch(event.request));
    return;
  }

  // CDN
  if (
    url.hostname.includes('cdnjs.cloudflare.com')
  ) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        return (
          cached ||
          fetch(event.request).then((response) => {
            const clone = response.clone();

            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, clone);
            });

            return response;
          })
        );
      }),
    );
    return;
  }

  // HTML, CSS, JS
  event.respondWith(
    fetch(event.request, { cache: 'no-store' })
      .then((response) => {
        if (response && response.status === 200 && event.request.method === 'GET') {
          const clone = response.clone();

          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, clone);
          });
        }

        return response;
      })
      .catch(() => {
        return caches.match(event.request).then((cached) => {
          return cached || caches.match('./index.html');
        });
      }),
  );
});
