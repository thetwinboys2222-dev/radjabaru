(function () {
  let startY = 0;
  document.addEventListener(
    'touchstart',
    function (e) {
      if (e.touches.length === 1) startY = e.touches[0].clientY;
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    function (e) {
      const y = e.touches[0].clientY;
      const scrollingUp = y > startY;
      if (scrollingUp && window.scrollY === 0) {
        e.preventDefault();
      }
    },
    { passive: false },
  );
})();

const PLACEHOLDER_IMG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="%23EEF1F7"/><text x="50%" y="50%" font-family="sans-serif" font-size="15" fill="%235B6478" text-anchor="middle" dy=".3em">Belum ada foto</text></svg>'.replace(
      /%23/g,
      '#',
    ),
  );
const STAGES = [
  ['⏳', 'Menunggu'],
  ['📥', 'Diterima'],
];

/* Katalog produk sekarang diambil LANGSUNG & REALTIME dari data brand/model/stok
   aplikasi Inventory (INDEX) via Supabase — bukan lagi data statis. Lihat
   loadInventoryData() & buildProducts() di bawah. Aplikasi Inventory itu sendiri
   TIDAK PERNAH ditulis/diubah oleh halaman ini (hanya SELECT, read-only). */
let masterData = { brand: [], model: [], warna: [], ukuran: [] };
let inventoryModelPricesById = new Map();
let inventoryModelPricesByName = new Map();
let inventoryModelPricesByBrandAndName = new Map();
const HIDDEN_BRANDS = new Set([
  'BM',
  'DAP KIDS',
  'DUPLEK',
  'DUPLEX',
  'PESANAN',
  'POLOSAN ANAK',
  'ZOLAQU',
]);
let stokRows = []; // dari view v_stok_ringkas: {brand,model,warna,ukuran,stok,terjual}
let produkMeta = {}; // dari tabel pesanan_produk_meta, keyed by model_id
let pesananBrandMeta = {}; // visibility brand khusus Pesanan, keyed by brand_id
let pendingColorImg = {}; // foto per-warna yg baru diupload admin tapi belum "Simpan" — {modelId:{WARNA:dataUrl atau '' utk hapus}}
let pendingVariantImg = {}; // override foto warna+ukuran yang belum disimpan — {modelId:{WARNA||UKURAN:url}}
let PRODUCTS = []; // hasil gabungan (dibangun oleh buildProducts())
let homeShowcaseTimer = null;
let homeShowcaseSwapTimer = null;
let homeShowcaseProducts = [];
let homeShowcaseIndex = 0;
let invReady = false,
  invError = false; // status pemuatan data Inventory — dipakai renderCatalog() supaya tidak salah tampil "Tidak ada produk" saat data sebenarnya masih dimuat (koneksi lambat)

const LS = {
  get(k, d) {
    try {
      const v = JSON.parse(localStorage.getItem(k));
      return v == null ? d : v;
    } catch (e) {
      console.warn('[Storage] Gagal membaca ' + k, e);
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    } catch (e) {
      console.warn('[Storage] Gagal menyimpan ' + k + ' (storage penuh/terblokir)', e);
      return false;
    }
  },
};
let cart = LS.get('rj_cart', []);
// Jangan menampilkan order contoh di aplikasi produksi. Sebelumnya cache kosong
// diisi oleh seedOrders(), sehingga Dashboard terlihat berisi dua order demo
// (RJA-10257/RJA-10263) dengan satu item masing-masing, walaupun server belum
// memiliki pesanan. Pesanan nyata tetap dimuat dari produksi_orders di Supabase.
const LEGACY_DEMO_ORDER_CODES = new Set(['RJA-10257', 'RJA-10263']);
let orders = LS.get('rj_orders', []);
if (!Array.isArray(orders)) orders = [];
if (
  orders.length > 0 &&
  orders.every(
    (order) =>
      LEGACY_DEMO_ORDER_CODES.has(order?.code) &&
      order?.mine === false &&
      Array.isArray(order?.items),
  )
) {
  orders = [];
  LS.set('rj_orders', orders);
}
const SUPABASE_URL = 'https://lkguasmeqbucsserqujd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_3sXr47QVZJgN26MDELyc5A_99WcLLOt';
let settings = LS.get('rj_settings', { table: 'inventory' });
settings.url = SUPABASE_URL;
settings.key = SUPABASE_KEY;
let state = {
  q: '',
  sel: null,
  adminTab: 'pesanan',
  unlocked: false,
  lastOrder: null,
  brand: '',
  sort: 'sold',
  model: '',
  adminProductOpen: '',
  note: '',
  editItem: null,
  addItemFor: null,
  addSel: null,
  priorityItems: [],
};
const ORDERS_TABLE = 'produksi_orders';
let sb = null;
let rtChannel = null;
let _rtTimer = null;
let _trackDataLoaded = false;
let _trackDataDirty = true;

function ordersSignature(list) {
  return (list || [])
    .map((o) =>
      [
        o.code,
        o.ts,
        o.stage,
        o.statusBayar,
        o.note,
        JSON.stringify(o.priorityItems || []),
        JSON.stringify(o.items || []),
      ].join('|'),
    )
    .join('||');
}
function initSupabase() {
  if (settings.url && settings.key && window.supabase) {
    try {
      sb = window.supabase.createClient(settings.url, settings.key, {
        realtime: {
          worker: true,
          heartbeatCallback: (status) => {
            if (status === 'disconnected' || status === 'timeout') {
              try {
                sb.realtime.connect();
              } catch (e) {}
            }
          },
        },
      });
    } catch (e) {
      sb = null;
    }
  } else sb = null;
}
initSupabase();
function rowToOrder(r) {
  const items = (r.items || []).map((it) => {
    // Migration: Auto-fill brand untuk items lama yang tidak punya brand
    if (!it.brand && it.pid) {
      // Path 1: Try lookup dari PRODUCTS (kalau sudah ter-load)
      if (PRODUCTS.length) {
        const prod = P(it.pid);
        if (prod) it.brand = prod.brand || '';
      }
      // Path 2: Jika PRODUCTS belum load, defer ke render time (fallback logic akan handle)
      // Path 3: Hint untuk debug: log kalau ada item tanpa brand
      if (!it.brand) console.warn('[Migration] Item tanpa brand:', it);
    }
    return it;
  });
  return {
    code: r.order_code,
    ts: new Date(r.created_at).getTime(),
    stage: r.stage,
    statusBayar: r.status_bayar || 'belum_lunas',
    mine: false,
    synced: true,
    items,
    note: r.note || '',
    priorityItems: r.priority_items || [],
  };
}
async function syncOrdersFromCloud() {
  if (!sb) return false;
  try {
    const { data, error } = await sb
      .from(ORDERS_TABLE)
      .select('*')
      .order('created_at', { ascending: false })
      .limit(2000);
    if (error) throw error;
    const fresh = data.map(rowToOrder).filter((o) => Array.isArray(o.items) && o.items.length > 0);
    // Jangan menghapus cache lokal hanya karena query server mengembalikan kosong.
    // Ini bisa terjadi saat policy/RLS belum siap, project Supabase salah, atau respons
    // sementara belum memuat data. Cache lokal dipertahankan agar dashboard tidak tiba-tiba
    // berubah menjadi "Belum ada pesanan" dan data lokal tidak hilang.
    if (fresh.length === 0 && orders.length > 0) {
      console.warn('[Orders] Supabase mengembalikan 0 order; cache lokal dipertahankan sementara.');
      return false;
    }
    // PERBAIKAN: jangan timpa order yang masih menunggu sync lokal (order baru yang
    // belum synced, ATAU perubahan stage yang belum stageSynced) — kalau tidak, hasil
    // dari server (yang belum tahu perubahan lokal itu) akan menimpanya diam-diam
    // dan admin akan melihat data "balik lagi" tanpa penjelasan.
    const pending = orders.filter((o) => o.synced === false || o.stageSynced === false);
    pending.forEach((p) => {
      const idx = fresh.findIndex((f) => f.code === p.code);
      if (idx >= 0)
        fresh[idx] = p; // pertahankan versi lokal yang belum tersinkron
      else fresh.unshift(p); // order lokal (belum pernah sampai ke server) tetap ditampilkan
    });
    const changed = ordersSignature(orders) !== ordersSignature(fresh);
    orders = fresh;
    LS.set('rj_orders', orders);
    return changed;
  } catch (e) {
    console.error(e);
    return false;
  }
}
function seedOrders() {
  const n = Date.now(),
    D = 86400000;
  return [
    {
      code: 'RJA-10257',
      ts: n - 3 * D,
      stage: 1,
      mine: false,
      synced: true,
      items: [{ pid: 'm1', name: 'Kaos', size: 'M', qty: 10 }],
    },
    {
      code: 'RJA-10263',
      ts: n - 1 * D,
      stage: 0,
      mine: false,
      synced: true,
      items: [{ pid: 'm2', name: 'Kaos', size: 'L', qty: 20 }],
    },
  ];
}

const $ = (id) => document.getElementById(id);
const fmt = (n) => 'Rp ' + (n || 0).toLocaleString('id-ID');
const esc = (s) =>
  String(s || '').replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
  );
const P = (id) => PRODUCTS.find((p) => p.id === id);
function priceLabel(p) {
  if (!p.est[0]) return 'Hubungi Admin';
  return p.est[0] === p.est[1] ? fmt(p.est[0]) : fmt(p.est[0]) + ' – ' + fmt(p.est[1]);
}
function stokFor(p, warna, ukuran) {
  if (!p) return 0;
  const row =
    p.stokIndex[(warna || '').trim().toUpperCase() + '|' + (ukuran || '').trim().toUpperCase()];
  return row ? Math.max(0, row.stok) : 0;
}
function stokForColor(p, warna) {
  if (!p) return 0;
  const w = (warna || '').trim().toUpperCase();
  let t = 0;
  Object.keys(p.stokIndex).forEach((k) => {
    if (k.split('|')[0] === w) t += Math.max(0, p.stokIndex[k].stok);
  });
  return t;
}
function sizesByAvailability(p, warna) {
  return p.sizes.slice().sort((a, b) => {
    const aEmpty = stokFor(p, warna, a) <= 0;
    const bEmpty = stokFor(p, warna, b) <= 0;
    return Number(aEmpty) - Number(bEmpty);
  });
}
function toast(m) {
  const t = $('toast');
  t.textContent = m;
  t.classList.add('show');
  clearTimeout(t._x);
  const dur = m.length > 40 ? 4200 : 2600;
  t._x = setTimeout(() => t.classList.remove('show'), dur);
}

// options: [{value,label}]. onSelect: string JS dieksekusi saat opsi diklik (harus tutup sendiri via cselCloseAll() bila perlu).
function cselHTML(id, options, selectedValue, onSelectPrefix, extraClass) {
  const sel = options.find((o) => String(o.value) === String(selectedValue)) ||
    options[0] || { label: '—' };
  return (
    '<div class="csel' +
    (extraClass ? ' ' + extraClass : '') +
    '" id="' +
    id +
    '">' +
    '<button type="button" class="csel-trigger" onclick="event.stopPropagation();cselToggle(\'' +
    id +
    '\')"><span>' +
    esc(sel.label) +
    '</span><span class="csel-arrow">▾</span></button>' +
    '<div class="csel-menu">' +
    options
      .map(
        (o) =>
          '<div class="csel-opt' +
          (String(o.value) === String(selectedValue) ? ' on' : '') +
          '" onclick="event.stopPropagation();cselCloseAll();' +
          onSelectPrefix +
          "('" +
          String(o.value).replace(/'/g, "\\'") +
          '\')">' +
          esc(o.label) +
          '</div>',
      )
      .join('') +
    '</div>' +
    '</div>'
  );
}
function cselToggle(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const isOpen = el.classList.contains('open');
  cselCloseAll();
  if (!isOpen) el.classList.add('open');
}
function cselCloseAll() {
  document.querySelectorAll('.csel.open').forEach((x) => x.classList.remove('open'));
}
document.addEventListener('click', () => cselCloseAll());
function setCrumb(html) {
  const el = $('backCrumb');
  if (el) el.innerHTML = html;
}
function go(v, fromBack) {
  const cur = document.querySelector('.view.on')?.id?.replace('view-', '');
  if (v !== 'home') clearHomeShowcaseTimer();
  const cartButton = $('pesananCartButton');
  const cartTarget = $(v === 'home' ? 'homeCartSlot' : 'headerActions');
  if (cartButton && cartTarget && cartButton.parentElement !== cartTarget) {
    cartTarget.appendChild(cartButton);
  }
  if (!fromBack && cur && cur !== v) {
    navStack.push(cur);
    // Daftarkan tab/halaman baru sebagai "state" di browser history, supaya
    // tombol back FISIK HP juga bisa dipakai untuk pindah tab (lihat popstate di bawah).
    try {
      history.pushState({ rjView: v, rjStackLen: navStack.length }, '', '#' + v);
    } catch (e) {}
  }
  document.querySelectorAll('.view').forEach((s) => s.classList.remove('on'));
  $('view-' + v).classList.add('on');
  window.updatePesananAccountAction?.(v);
  window.scrollTo({ top: 0, behavior: 'auto' });
  document.body.classList.toggle('home-view', v === 'home');
  document.body.classList.toggle('invoice-view', v === 'track');
  document.body.classList.toggle('sticky-top-view', ['track', 'catalog', 'product'].includes(v));
  $('backBar').classList.toggle('show', v !== 'home');
  document.body.classList.toggle('bg-catalog', v === 'catalog');
  document.body.classList.toggle('hide-footer', v === 'admin');
  // PERBAIKAN: Sync cart badge setiap kali pindah view (terutama untuk mobile/desktop dengan state terpisah)
  updateBadge();
  if (v === 'cart') renderCart();
  if (v === 'catalog') renderCatalog();
  if (v === 'track') renderTrack();
  if (v === 'admin') renderAdmin();
  if (v === 'home') renderHome();
  if (v === 'product') renderProduct();
  if (v === 'checkout') renderCheckout();
  if (v === 'admin' && sb) {
    syncOrdersFromCloud().then((changed) => {
      if (changed) renderAdmin();
    });
  }
}
let navStack = [];
function goBack() {
  if (buyModalOpen) closeBuyModal();
  // Kalau ada history entry yang kita daftarkan sendiri, minta browser mundur
  // (ini akan memicu event 'popstate' di bawah, yang baru benar-benar pindah tab).
  // Dengan begitu tombol "← Kembali" di UI dan tombol back fisik HP berperilaku sama.
  if (navStack.length) {
    history.back();
  } else {
    go('home', true);
  }
}
window.addEventListener('popstate', () => {
  if (buyModalOpen) closeBuyModal();
  const prev = navStack.pop();
  go(prev || 'home', true);
});
// Tandai state awal (halaman Beranda) supaya back pertama kali punya acuan yang benar.
try {
  history.replaceState({ rjView: 'home', rjStackLen: 0 }, '', '#home');
} catch (e) {}
function logoTap() {
  go('admin');
}
function saveCart() {
  LS.set('rj_cart', cart);
  updateBadge();
}
function updateBadge() {
  $('cartCount').textContent = cart.reduce((a, c) => a + c.qty, 0);
}

// PERBAIKAN: Sync cart badge antar tab/window (jika user buka app di multiple tabs)
window.addEventListener('storage', function (e) {
  if (e.key === 'rj_cart' && e.newValue) {
    try {
      cart = JSON.parse(e.newValue);
      updateBadge();
      console.log('✓ Cart disinkronkan dari tab lain, badge updated');
    } catch (err) {
      console.error('Gagal parse cart dari storage event:', err);
    }
  }
});

// Tabel Inventory (brand, model, warna, ukuran, riwayat_input_item) HANYA dibaca (select) di sini.
// Pengecualian: transaksi + transaksi_item BARU DITULIS setelah Gudang menekan
// STOK AMAN di aplikasi Inventory. Checkout hanya membuat antrean pesanan.
const SIZE_RANK = {
  XXS: 0,
  XS: 1,
  S: 2,
  M: 3,
  L: 4,
  XL: 5,
  XXL: 6,
  '2XL': 6,
  XXXL: 7,
  '3XL': 7,
  '4XL': 8,
  XXXXL: 8,
  '5XL': 9,
  XXXXXL: 9,
  '6XL': 10,
};
function sizeSortKey(nama) {
  const u = (nama || '').trim().toUpperCase();
  if (Object.hasOwn(SIZE_RANK, u)) return SIZE_RANK[u];
  const num = parseFloat(u);
  if (!isNaN(num)) return 100 + num;
  return 200;
}
function brandIdForModel(brandId, brandName) {
  if (brandId != null && brandId !== '') return String(brandId);
  const normalizedName = (brandName || '').trim().toUpperCase();
  const brand = masterData.brand.find(
    (item) => (item.nama || '').trim().toUpperCase() === normalizedName,
  );
  return brand ? String(brand.id) : '';
}
function brandIsEnabled(brandId, brandName) {
  const id = brandIdForModel(brandId, brandName);
  const hasBrandVisibilityConfig = Object.keys(pesananBrandMeta).length > 0;
  return !!id && (!hasBrandVisibilityConfig || pesananBrandMeta[id]?.aktif === true);
}
function variantImageKey(color, size) {
  return (color || '').trim().toUpperCase() + '||' + (size || '').trim().toUpperCase();
}
function explicitImageForVariant(p, color, size) {
  if (!p) return '';
  const colorKey = (color || '').trim().toUpperCase();
  const variantImage =
    size && p.imgByVariant ? p.imgByVariant[variantImageKey(colorKey, size)] : '';
  return variantImage || (p.imgByColor && p.imgByColor[colorKey]) || '';
}
function buildProducts() {
  const rowsByProduct = {};
  stokRows.forEach((r) => {
    const key = (r.brand || '') + '||' + (r.model || '');
    (rowsByProduct[key] || (rowsByProduct[key] = [])).push(r);
  });
  PRODUCTS = masterData.model.map((m) => {
    const meta = produkMeta[m.id] || {};
    const resolvedBrandId = brandIdForModel(m.brandId, m.brandNama);
    const brandAktif = brandIsEnabled(resolvedBrandId, m.brandNama);
    const bUp = (m.brandNama || '').trim().toUpperCase(),
      mUp = (m.nama || '').trim().toUpperCase();
    const rows = rowsByProduct[bUp + '||' + mUp] || [];
    const stokIndex = {};
    let totalStok = 0,
      totalTerjual = 0;
    rows.forEach((r) => {
      stokIndex[r.warna + '|' + r.ukuran] = { stok: r.stok, terjual: r.terjual || 0 };
      totalStok += Math.max(0, r.stok);
      totalTerjual += r.terjual || 0;
    });
    const colors = masterData.warna
      .filter((w) => rows.some((r) => r.warna === (w.nama || '').trim().toUpperCase()))
      .map((w) => ({ n: w.nama, h: w.kode || '#CBD3E3' }));
    const sizes = masterData.ukuran
      .filter((u) => rows.some((r) => r.ukuran === (u.nama || '').trim().toUpperCase()))
      .map((u) => u.nama)
      .sort((a, b) => sizeSortKey(a) - sizeSortKey(b));
    const imgByColor = {};
    if (meta.gambar_warna && typeof meta.gambar_warna === 'object') {
      Object.keys(meta.gambar_warna).forEach((k) => {
        const v = (meta.gambar_warna[k] || '').trim();
        if (v) imgByColor[k] = v;
      });
    }
    const imgByVariant = {};
    if (meta.gambar_varian && typeof meta.gambar_varian === 'object') {
      Object.entries(meta.gambar_varian).forEach(([key, url]) => {
        const parts = key.split('||');
        const value = (url || '').trim();
        if (parts.length >= 2 && value) {
          imgByVariant[variantImageKey(parts[0], parts.slice(1).join('||'))] = value;
        }
      });
    }
    // Cari WARNA dengan STOK TERBANYAK — dipakai sebagai gambar utama katalog.
    let bestColorObj = null,
      bestColorImg = '';
    if (colors.length) {
      let maxStok = -1;
      colors.forEach((c) => {
        const cUp = (c.n || '').trim().toUpperCase();
        let tot = 0;
        Object.keys(stokIndex).forEach((k) => {
          if (k.split('|')[0] === cUp) tot += Math.max(0, stokIndex[k].stok);
        });
        if (tot > maxStok) {
          maxStok = tot;
          bestColorObj = c;
          bestColorImg = imgByColor[cUp] || '';
        }
      });
    }
    const overlay = meta.overlay_url
      ? {
          url: meta.overlay_url,
          mode: meta.overlay_mode === 'under' ? 'under' : 'over',
          size: meta.overlay_size != null ? +meta.overlay_size : 40,
          x: meta.overlay_x != null ? +meta.overlay_x : 50,
          y: meta.overlay_y != null ? +meta.overlay_y : 50,
          invertAktif: meta.overlay_invert !== false,
          // Daftar NAMA warna (huruf besar) yang akan di-invert kalau invertAktif true. null = admin belum pernah
          // menyimpan pilihan warna -> invert SEMUA warna (kompatibel dengan perilaku lama sebelum fitur ini ada).
          invertWarna: Array.isArray(meta.overlay_invert_warna)
            ? meta.overlay_invert_warna.map((w) => (w || '').trim().toUpperCase())
            : null,
        }
      : null;
    return {
      id: 'm' + m.id,
      modelId: m.id,
      brandId: resolvedBrandId,
      brandAktif,
      brand: m.brandNama || '—',
      cat: meta.kategori || m.brandNama || 'Produk',
      name: m.nama,
      img: bestColorImg || meta.gambar_url || PLACEHOLDER_IMG,
      baseImg: meta.gambar_url || PLACEHOLDER_IMG,
      bestColor: bestColorObj,
      imgByColor,
      imgByVariant,
      overlay,
      est: [m.harga || 0, m.harga || 0],
      min: meta.min_order || 1,
      sold: totalTerjual,
      days: meta.estimasi_hari || '7–14 hari',
      badge: meta.badge || '',
      desc: meta.deskripsi || '',
      specs: [
        ['Brand', m.brandNama || '—'],
        ['Model', m.nama],
        ['Stok Tersedia', totalStok + ' pcs'],
      ],
      colors,
      sizes,
      stokIndex,
      totalStok,
      aktifAdmin: meta.aktif === true,
      // Produk tetap terlihat saat stok kosong agar buyer tetap melihat gambarnya.
      // Validasi stok tetap dilakukan sebelum item masuk keranjang.
      aktif: meta.aktif === true && brandAktif,
    };
  });
}
// Preload foto produk di background setelah katalog tersedia, supaya saat user menekan
// "Pesan Sekarang" gambar dasar sudah ada di cache browser dan tidak menahan navigasi.
const _preloadedProductImages = new Set();
function preloadProductImages() {
  const urls = new Set();
  // Hanya siapkan gambar utama beberapa produk pertama saat idle.
  // Foto variasi/warna dimuat ketika pengguna membuka detail produk.
  PRODUCTS.slice(0, 8).forEach((p) => {
    [p.baseImg, p.img].forEach((url) => {
      if (url && url !== PLACEHOLDER_IMG && !_preloadedProductImages.has(url)) urls.add(url);
    });
  });
  const loadNext = () => {
    const url = urls.values().next().value;
    if (!url) return;
    urls.delete(url);
    _preloadedProductImages.add(url);
    const img = new Image();
    img.onload = img.onerror = () => setTimeout(loadNext, 0);
    img.src = url;
  };
  // Tunggu browser idle agar first paint dan interaksi awal tidak terganggu.
  const start = () => {
    let n = 0;
    while (n++ < 2) loadNext();
  };
  if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 1800 });
  else setTimeout(start, 900);
}
// Tentukan apakah overlay perlu di-invert UNTUK warna produk tertentu (dipilih manual oleh admin lewat
// checklist warna di panel admin), bukan lagi otomatis dari gelap/terangnya warna.
function shouldInvertForColor(ov, colorName) {
  if (!ov || ov.invertAktif === false) return false;
  if (!Array.isArray(ov.invertWarna)) return true; // belum pernah disimpan -> invert semua warna (default lama)
  return ov.invertWarna.includes((colorName || '').trim().toUpperCase());
}
function colorObjByName(p, warnaName) {
  if (!p) return null;
  const key = (warnaName || '').trim().toUpperCase();
  return (p.colors || []).find((c) => (c.n || '').trim().toUpperCase() === key) || null;
}
// Balik warna (invert) piksel gambar overlay — dipakai kalau mode="Di atas Tint" DAN warna produk yang
// sedang dipilih ada di daftar "Warna yang Di-invert" pilihan admin, supaya gambar/teks gelap (mis. teks
// hitam) tetap kebaca di kain gelap. Transparansi (alpha) tidak diubah.
function invertedOverlayCanvas(ovImg) {
  const oc = document.createElement('canvas');
  oc.width = ovImg.naturalWidth || ovImg.width;
  oc.height = ovImg.naturalHeight || ovImg.height;
  const octx = oc.getContext('2d');
  octx.drawImage(ovImg, 0, 0);
  try {
    const id = octx.getImageData(0, 0, oc.width, oc.height);
    const d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      d[i] = 255 - d[i];
      d[i + 1] = 255 - d[i + 1];
      d[i + 2] = 255 - d[i + 2];
    }
    octx.putImageData(id, 0, 0);
  } catch (e) {}
  return oc;
}
// ============ COMPOSE: gabungkan Gambar Utama + Gambar Tambahan (overlay/print), ============
// ov = {url, mode:'under'|'over', size, x, y, invert} atau null/undefined kalau produk tidak punya Gambar Tambahan.
// ov.invert di sini adalah keputusan invert yang SUDAH dihitung oleh pemanggil (renderProduct/renderCart)
// lewat shouldInvertForColor() berdasarkan warna yang lagi dipilih — composeImage tidak menghitung ulang.
// mode 'under'  -> overlay digambar SEBELUM tint, jadi ikut diwarnai sesuai warna produk yang dipilih.
// mode 'over'   -> overlay digambar SETELAH tint, jadi warnanya tetap meski warna produk diganti-ganti.
//                  Kalau ov.invert true, warna overlay dibalik (mis. teks hitam -> putih) supaya tetap
//                  kontras/kebaca di kain gelap — sesuai pilihan admin di checklist "Warna yang Di-invert".
let composeCache = {};
let composePending = {};
let composeCacheKeys = [];
const COMPOSE_CACHE_MAX = 80;
function composeImage(baseSrc, ov, hex, cb) {
  if (!baseSrc) {
    cb(baseSrc);
    return;
  }
  const hasOv = ov && ov.url;
  if (!hasOv && !hex) {
    cb(baseSrc);
    return;
  } // tidak ada overlay maupun tint -> pakai gambar asli, tak perlu proses
  const key =
    baseSrc +
    '|' +
    (hasOv
      ? ov.url +
        '|' +
        ov.mode +
        '|' +
        ov.size +
        '|' +
        ov.x +
        '|' +
        ov.y +
        '|' +
        (ov.invert !== false ? 1 : 0)
      : '') +
    '|' +
    (hex || '');
  if (composeCache[key]) {
    cb(composeCache[key]);
    return;
  }
  if (composePending[key]) {
    composePending[key].push(cb);
    return;
  }
  composePending[key] = [cb];
  const done = (url) => {
    if (url && url !== baseSrc) {
      if (!composeCache[key]) composeCacheKeys.push(key);
      composeCache[key] = url;
      while (composeCacheKeys.length > COMPOSE_CACHE_MAX) {
        delete composeCache[composeCacheKeys.shift()];
      }
    }
    const cbs = composePending[key] || [];
    delete composePending[key];
    cbs.forEach((f) => f(url));
  };
  const baseImg = new Image();
  baseImg.crossOrigin = 'anonymous';
  baseImg.onload = () => {
    try {
      const cv = document.createElement('canvas');
      cv.width = baseImg.naturalWidth || baseImg.width;
      cv.height = baseImg.naturalHeight || baseImg.height;
      const ctx = cv.getContext('2d');
      const finishNoOverlay = () => {
        ctx.drawImage(baseImg, 0, 0, cv.width, cv.height);
        done(cv.toDataURL('image/png'));
      };
      if (!hasOv) {
        finishNoOverlay();
        return;
      }
      const ovImg = new Image();
      ovImg.crossOrigin = 'anonymous';
      const drawOverlay = () => {
        const shouldInvert = ov.mode !== 'under' && ov.invert === true;
        const src = shouldInvert ? invertedOverlayCanvas(ovImg) : ovImg;
        const ow = (cv.width * (ov.size || 40)) / 100;
        const oh = ow * ((ovImg.naturalHeight || 1) / (ovImg.naturalWidth || 1));
        const ox = (cv.width * (ov.x != null ? ov.x : 50)) / 100 - ow / 2;
        const oy = (cv.height * (ov.y != null ? ov.y : 50)) / 100 - oh / 2;
        ctx.drawImage(src, ox, oy, ow, oh);
      };
      ovImg.onload = () => {
        try {
          if (ov.mode === 'under') {
            ctx.drawImage(baseImg, 0, 0, cv.width, cv.height);
            drawOverlay();
          } else {
            ctx.drawImage(baseImg, 0, 0, cv.width, cv.height);
            drawOverlay();
          }
          done(cv.toDataURL('image/png'));
        } catch (e) {
          finishNoOverlay();
        }
      };
      ovImg.onerror = () => {
        finishNoOverlay();
      };
      ovImg.src = ov.url;
    } catch (e) {
      done(baseSrc);
    }
  };
  baseImg.onerror = () => {
    done(baseSrc);
  };
  baseImg.src = baseSrc;
}
// Gambar preview cepat (sinkron) untuk slide carousel prev/next: pakai foto khusus warna kalau ada,
// kalau butuh proses tint/overlay pakai versi yang sudah ke-cache (kalau belum ke-cache, fallback ke foto dasar
// sementara — nanti otomatis jadi akurat begitu warna itu benar-benar dipilih lewat renderProduct).
function previewImgForColor(p, idx, size) {
  if (!p || !p.colors || idx == null || !p.colors[idx]) return p ? p.img : PLACEHOLDER_IMG;
  const c = p.colors[idx];
  const explicitImg = explicitImageForVariant(p, c.n, size);
  if (explicitImg) return explicitImg;
  const off = size ? stokFor(p, c.n, size) <= 0 : stokForColor(p, c.n) <= 0;
  if (off) return p.img; // habis: foto dasar polos tanpa tint, efek abu-abu ditumpuk via CSS
  const tintHex = null;
  const hasOverlay = !!(p.overlay && p.overlay.url);
  if (p.img && p.img !== PLACEHOLDER_IMG && (tintHex || hasOverlay)) {
    const invertNow = hasOverlay ? shouldInvertForColor(p.overlay, c.n) : false;
    const composeKey =
      p.img +
      '|' +
      (hasOverlay
        ? p.overlay.url +
          '|' +
          p.overlay.mode +
          '|' +
          p.overlay.size +
          '|' +
          p.overlay.x +
          '|' +
          p.overlay.y +
          '|' +
          (invertNow ? 1 : 0)
        : '') +
      '|' +
      (tintHex || '');
    if (composeCache[composeKey]) return composeCache[composeKey];
  }
  return p.img;
}
// True kalau warna ini butuh proses tint/overlay dan hasilnya belum ada di cache — dipakai untuk nampilkan
// animasi shimmer supaya foto dasar/putih tidak sempat kelihatan sebelum warna yang benar siap.
function colorTintPending(p, idx, size) {
  if (!p || !p.colors || idx == null || !p.colors[idx]) return false;
  const c = p.colors[idx];
  const explicitImg = explicitImageForVariant(p, c.n, size);
  if (explicitImg) return false;
  if (size ? stokFor(p, c.n, size) <= 0 : stokForColor(p, c.n) <= 0) return false; // habis: tidak perlu proses tint, langsung pakai foto dasar
  const tintHex = null;
  const hasOverlay = !!(p.overlay && p.overlay.url);
  if (!(p.img && p.img !== PLACEHOLDER_IMG && (tintHex || hasOverlay))) return false;
  const invertNow = hasOverlay ? shouldInvertForColor(p.overlay, c.n) : false;
  const composeKey =
    p.img +
    '|' +
    (hasOverlay
      ? p.overlay.url +
        '|' +
        p.overlay.mode +
        '|' +
        p.overlay.size +
        '|' +
        p.overlay.x +
        '|' +
        p.overlay.y +
        '|' +
        (invertNow ? 1 : 0)
      : '') +
    '|' +
    (tintHex || '');
  return !composeCache[composeKey];
}
async function loadInventoryData() {
  if (!sb) return;
  try {
    const [b, m, w, u, s, pm, bm] = await Promise.all([
      sb.from('brand').select('*').order('nama'),
      sb.from('radja_model_catalog').select('*').order('nama'),
      sb.from('warna').select('*'),
      sb.from('ukuran').select('*'),
      sb.rpc('radja_pesanan_stock_summary'),
      sb.from('pesanan_produk_meta').select('*'),
      sb.from('pesanan_brand_meta').select('brand_id,aktif'),
    ]);
    const failedQuery = [b, m, w, u, s, pm, bm].find((result) => result.error);
    if (failedQuery) throw failedQuery.error;
    const brandNamesById = new Map(
      (b.data || []).map((brand) => [String(brand.id), (brand.nama || '').trim()]),
    );
    inventoryModelPricesById = new Map();
    inventoryModelPricesByName = new Map();
    inventoryModelPricesByBrandAndName = new Map();
    (m.data || []).forEach((model) => {
      const price = Number(model.harga);
      if (!Number.isFinite(price)) return;
      const modelId = String(model.id);
      const modelName = (model.nama || '').trim().toUpperCase();
      const brandName = (
        model.brand_nama ||
        model.brand?.nama ||
        brandNamesById.get(String(model.brand_id)) ||
        ''
      )
        .trim()
        .toUpperCase();
      inventoryModelPricesById.set(modelId, price);
      const brandModelKey = brandName + '||' + modelName;
      inventoryModelPricesByBrandAndName.set(brandModelKey, price);
      if (inventoryModelPricesByName.has(modelName))
        inventoryModelPricesByName.set(modelName, null);
      else inventoryModelPricesByName.set(modelName, price);
    });
    masterData.brand = (b.data || []).filter(
      (x) => !HIDDEN_BRANDS.has((x.nama || '').trim().toUpperCase()),
    );
    masterData.model = (m.data || [])
      .map((x) => ({
        id: x.id,
        brandId: x.brand_id,
        brandNama: x.brand_nama || x.brand?.nama || brandNamesById.get(String(x.brand_id)) || '',
        nama: x.nama,
        harga: x.harga || 0,
      }))
      .filter((x) => !HIDDEN_BRANDS.has((x.brandNama || '').trim().toUpperCase()));
    masterData.warna = w.data || [];
    masterData.ukuran = u.data || [];
    stokRows = s.data || [];
    produkMeta = {};
    (pm.data || []).forEach((x) => (produkMeta[x.model_id] = x));
    pesananBrandMeta = {};
    (bm.data || []).forEach((x) => {
      pesananBrandMeta[String(x.brand_id)] = { brand_id: x.brand_id, aktif: x.aktif === true };
    });
    buildProducts();
    preloadProductImages();
    // FIX: Setelah PRODUCTS ter-load, isi ulang brand untuk semua order item yang masih kosong
    // (terjadi kalau orders di-load lebih cepat dari inventory saat startup)
    let _brandFilled = 0;
    orders.forEach((o) => {
      o.items.forEach((it) => {
        if (!it.brand && it.pid) {
          const prod = P(it.pid);
          if (prod && prod.brand) {
            it.brand = prod.brand;
            _brandFilled++;
          }
        }
      });
    });
    if (_brandFilled > 0) {
      LS.set('rj_orders', orders);
      // Sync ke Supabase supaya item ini tidak perlu di-fill ulang lagi next time
      _autoSyncBrandToCloud();
    }
    const nextPriceSignature = inventoryPriceSignature(m.data || []);
    const pricesChanged =
      _inventoryPriceChangedPending ||
      (_inventoryPriceSignature !== null && nextPriceSignature !== _inventoryPriceSignature);
    _inventoryPriceChangedPending = false;
    _inventoryPriceSignature = nextPriceSignature;
    if (pricesChanged) _trackDataDirty = true;
    invReady = true;
    invError = false;
    const activeView = document.querySelector('.view.on')?.id;
    if (activeView === 'view-home') renderHome();
    if (activeView === 'view-catalog') renderCatalog();
    if (activeView === 'view-product') renderProduct();
    if (activeView === 'view-cart') renderCart();
    if (activeView === 'view-admin') renderAdminSafe();
    if (activeView === 'view-track' && pricesChanged) refreshTrackData();
  } catch (e) {
    console.error('Gagal memuat data Inventory:', e);
    invError = true;
    // PERBAIKAN: kalau gagal/timeout (mis. koneksi lambat), coba lagi otomatis sebentar lagi
    // alih-alih diam saja — supaya katalog tidak nyangkut kosong sampai user refresh manual.
    clearTimeout(_invRetryTimer);
    _invRetryTimer = setTimeout(loadInventoryData, 4000);
  }
}
let _invRetryTimer = null;
let _inventoryPriceSignature = null;
let _priceCheckInProgress = false;
let _inventoryPriceChangedPending = false;
function inventoryPriceSignature(rows) {
  return JSON.stringify(
    (rows || []).map((row) => [String(row.id), row.harga]).sort((a, b) => a[0].localeCompare(b[0])),
  );
}
async function checkInventoryPriceChanges() {
  if (!sb || _priceCheckInProgress || document.visibilityState !== 'visible') return;
  _priceCheckInProgress = true;
  try {
    const { data, error } = await sb.from('radja_model_catalog').select('id,harga').order('id');
    if (error) throw error;
    const signature = inventoryPriceSignature(data);
    if (_inventoryPriceSignature === null) {
      _inventoryPriceSignature = signature;
    } else if (signature !== _inventoryPriceSignature) {
      _inventoryPriceSignature = signature;
      _inventoryPriceChangedPending = true;
      scheduleReload();
    }
  } catch (e) {
    console.error('Gagal memeriksa perubahan harga Inventory:', e);
  } finally {
    _priceCheckInProgress = false;
  }
}
function scheduleReload() {
  clearTimeout(_rtTimer);
  _rtTimer = setTimeout(loadInventoryData, 400);
}
// BUG FIX: renderAdmin() dipanggil otomatis tiap ada event realtime dari Supabase (stok, pesanan
// lain, dst) — termasuk gara-gara perubahan yang kita sendiri kirim (mis. edit qty item nge-trigger
// update transaksi_item, yang balik lagi lewat realtime). Karena renderAdmin() mengganti innerHTML
// #adminWrap, kalau ini terjadi PAS user lagi ngetik di kolom qty, input-nya ikut hilang dari DOM
// dan keyboard di HP otomatis tertutup sendiri. renderAdminSafe() menahan render itu kalau ada
// input/select di dalam #adminWrap yang lagi fokus, lalu menjalankannya begitu user selesai (blur).
let _pendingAdminRender = false;
function isAdminInputActive() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA') return false;
  return !!el.closest('#adminWrap');
}
function renderAdminSafe() {
  if (isAdminInputActive()) {
    _pendingAdminRender = true;
    return;
  }
  renderAdmin();
}
document.addEventListener('focusout', (e) => {
  if (_pendingAdminRender && e.target && e.target.closest && e.target.closest('#adminWrap')) {
    _pendingAdminRender = false;
    setTimeout(() => {
      if (!isAdminInputActive()) renderAdmin();
    }, 50);
  }
});
// Tarik ulang data Invoice (halaman "track") TANPA reset filter tanggal yang lagi dipakai
// user — dipanggil otomatis saat status_bayar berubah (mis. dilunasi dari app Inventory)
// supaya badge LUNAS/BELUM LUNAS di halaman Invoice ikut update tanpa perlu refresh manual.
async function refreshTrackData() {
  if (!sb) return;
  try {
    const ordersRes = await sb
      .from(ORDERS_TABLE)
      .select('*')
      .order('created_at', { ascending: false })
      .limit(2000);
    if (ordersRes.error) throw ordersRes.error;
    const vendorTrx = await loadVendorTrxHistory(
      new Set((ordersRes.data || []).map((row) => row.order_code).filter(Boolean)),
    );
    window._history = ordersRes.data
      .map(rowToOrder)
      .filter((o) => Array.isArray(o.items) && o.items.length > 0)
      .concat(vendorTrx)
      .sort((a, b) => b.ts - a.ts);
    _trackDataLoaded = true;
    _trackDataDirty = false;
    filterByDate();
  } catch (e) {
    console.error('Gagal refresh Invoice:', e);
  }
}
// Dipanggil saat tabel produksi_orders berubah (mis. status_bayar di-update otomatis dari
// app Inventory saat owner melakukan pelunasan). Refresh daftar pesanan lokal, lalu render
// ulang view yang sedang aktif (Admin/Pesanan ATAU halaman Invoice customer) kalau relevan.
function scheduleOrdersReload() {
  _trackDataDirty = true;
  clearTimeout(_rtOrdersTimer);
  _rtOrdersTimer = setTimeout(async () => {
    const activeView = document.querySelector('.view.on')?.id;
    // Invoice memakai sumber data gabungan sendiri; cukup satu refresh ketika sedang terbuka.
    if (activeView === 'view-track') {
      refreshTrackData();
      return;
    }
    const ok = await syncOrdersFromCloud();
    if (activeView === 'view-admin' && state.unlocked && state.adminTab === 'pesanan' && ok)
      renderAdminSafe();
  }, 400);
}
let _rtOrdersTimer = null;
let _rtReconnectTimer = null;
let _rtTrxTimer = null;
// transaksi & transaksi_item dipakai untuk 2 hal: (1) hitung stok (v_stok_ringkas) seperti
// sebelumnya via scheduleReload, DAN (2) sumber Riwayat Transaksi Pesanan untuk transaksi
// vendor BANG FARID yang diinput langsung di app Inventory (lihat loadVendorTrxHistory) —
// jadi halaman Invoice yang sedang terbuka juga perlu ikut di-refresh saat keduanya berubah.
function scheduleTrxReload() {
  scheduleReload();
  clearTimeout(_rtTrxTimer);
  _rtTrxTimer = setTimeout(() => {
    const activeView = document.querySelector('.view.on')?.id;
    if (activeView === 'view-track') refreshTrackData();
    else _trackDataDirty = true;
  }, 400);
}
function scheduleMarkerRefresh() {
  // Payload realtime hanya berisi versi marker; data dibaca ulang melalui query yang dilindungi RLS.
  scheduleReload();
  scheduleOrdersReload();
  scheduleTrxReload();
}
function setupRealtimeStok() {
  if (!sb) return;
  if (rtChannel) {
    try {
      sb.removeChannel(rtChannel);
    } catch (e) {}
    rtChannel = null;
  }
  rtChannel = sb.channel('pesanan-version-sync');
  rtChannel = rtChannel.on(
    'postgres_changes',
    { event: '*', schema: 'public', table: 'radja_realtime_marker' },
    scheduleMarkerRefresh,
  );
  rtChannel.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      clearTimeout(_rtReconnectTimer);
      // Begitu (re)konek, tarik ulang data sebagai jaring pengaman kalau ada
      // perubahan yang terjadi selagi koneksi realtime tadi putus/belum nyambung.
      scheduleReload();
      scheduleOrdersReload();
      scheduleTrxReload();
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      // PERBAIKAN: sebelumnya kalau koneksi realtime putus (tab lama tidak aktif,
      // HP hemat baterai, WiFi sempat drop, dsb), channel mati begitu saja tanpa
      // reconnect — akibatnya perubahan dari app Inventory (stok/pelunasan) tidak
      // pernah muncul otomatis sampai user refresh manual. Sekarang: sambung ulang
      // otomatis setelah jeda singkat.
      console.warn('⚠️ Realtime Pesanan gagal terhubung:', status);
      rtChannel = null;
      clearTimeout(_rtReconnectTimer);
      _rtReconnectTimer = setTimeout(setupRealtimeStok, 3000);
    }
  });
}
// PERBAIKAN: browser sering menahan/memutus WebSocket saat tab di-background (layar
// dikunci, pindah app, dsb). Saat tab aktif lagi, pastikan channel masih tersambung
// (reconnect kalau perlu) dan tarik ulang data sebagai jaring pengaman.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !sb) return;
  const st = rtChannel && rtChannel.state;
  if (st !== 'joined' && st !== 'joining') {
    rtChannel = null;
    setupRealtimeStok();
  } else {
    scheduleReload();
    scheduleOrdersReload();
  }
});
window.addEventListener('online', () => {
  if (sb) {
    rtChannel = null;
    setupRealtimeStok();
  }
});
window.addEventListener('focus', checkInventoryPriceChanges);
setInterval(checkInventoryPriceChanges, 30000);

function doSearch(e) {
  e.preventDefault();
  state.q = $('searchInput').value.trim();
  go('catalog');
}

function cardHTML(p, dispColor, imgIdPrefix = 'catimg-') {
  dispColor = dispColor || p.bestColor;
  const habis = dispColor ? stokForColor(p, dispColor.n) <= 0 : p.totalStok <= 0;
  const isBest =
    !dispColor ||
    !p.bestColor ||
    (dispColor.n || '').trim().toUpperCase() === (p.bestColor.n || '').trim().toUpperCase();
  let img = p.img;
  if (dispColor && !isBest) {
    const cUp = (dispColor.n || '').trim().toUpperCase();
    img = p.imgByColor && p.imgByColor[cUp] ? p.imgByColor[cUp] : p.baseImg || PLACEHOLDER_IMG;
  }
  const colorArg =
    dispColor && !isBest ? ",'" + (dispColor.n || '').replace(/'/g, "\\'") + "'" : '';
  return (
    '<div class="p-card" onclick="openProduct(\'' +
    p.id +
    "'" +
    colorArg +
    ')">' +
    '<div class="ph' +
    (habis ? ' stok-off' : '') +
    '"><img id="' +
    imgIdPrefix +
    p.id +
    '" src="' +
    img +
    '" alt="' +
    esc(p.name) +
    '" loading="lazy" decoding="async">' +
    (habis ? '<span class="stok-off-mark">Habis</span>' : '') +
    (p.badge ? '<span class="p-badge">' + esc(p.badge) + '</span>' : '') +
    '</div>' +
    '<div class="p-body"><div class="p-brand">' +
    esc(p.brand) +
    '</div><div class="p-name">' +
    esc(p.name) +
    '</div>' +
    '<div class="p-rate">' +
    (p.totalStok > 0 ? p.totalStok + ' pcs' : 'stok habis') +
    '</div>' +
    '<div class="p-price">' +
    priceLabel(p) +
    '<small>harga / pcs</small></div>' +
    '<div class="p-actions"><button type="button" class="p-buy-cta" aria-label="Pilih varian ' +
    esc(p.name) +
    '"><span aria-hidden="true">🛒</span> Pilih varian</button></div></div></div>'
  );
}
// Setelah kartu katalog dirender: kalau warna dengan stok terbanyak butuh proses overlay
// (belum ada foto manual per-warna), susulkan versi foto ter-tint warna itu secara async lalu ganti <img> src.
let _catImgGen = 0;
let _catImgObserver = null; // IntersectionObserver aktif untuk render katalog saat ini
let catalogFocusProductId = '';
// Proses tint/overlay SATU produk (dipanggil saat kartunya masuk/mendekati viewport, bukan langsung semua)
function _processCatalogBestColorImg(p, gen, dispColor, imgIdPrefix = 'catimg-') {
  dispColor = dispColor || p.bestColor;
  const colorName = dispColor ? dispColor.n : '';
  const cUp = colorName.trim().toUpperCase();
  if (p.imgByColor && p.imgByColor[cUp]) return; // sudah pakai foto manual warna itu, tak perlu proses
  if (p.totalStok <= 0) return; // produk habis: pakai foto dasar polos, tak perlu tint
  const tintHex = null;
  const hasOverlay = !!(p.overlay && p.overlay.url);
  if (!tintHex && !hasOverlay) return; // tak ada yang perlu diproses
  if (!p.baseImg || p.baseImg === PLACEHOLDER_IMG) return;
  const invertNow = hasOverlay ? shouldInvertForColor(p.overlay, colorName) : false;
  const ovNow = hasOverlay ? Object.assign({}, p.overlay, { invert: invertNow }) : null;
  composeImage(p.baseImg, ovNow, tintHex, function (url) {
    if (gen !== _catImgGen) return; // ada pemanggilan render katalog yang lebih baru, abaikan hasil basi ini
    const tag = document.getElementById(imgIdPrefix + p.id);
    if (tag) tag.src = url;
  });
}
// PERBAIKAN PERFORMA: dulu fungsi ini memproses SEMUA produk di grid sekaligus (getImageData/putImageData
// piksel-per-piksel per produk) begitu katalog dirender, walau kartunya belum kelihatan di layar — di HP
// kelas menengah-bawah ini bikin thread nge-freeze sesaat kalau banyak produk butuh auto-tint/overlay.
// Sekarang pakai IntersectionObserver: proses tint/overlay baru jalan saat kartu itu masuk (atau mendekati,
// via rootMargin) area layar, jadi beban CPU tersebar mengikuti scroll, bukan numpuk di satu waktu.
function applyCatalogBestColorImgs(list, dispColorMap, imgIdPrefix = 'catimg-') {
  dispColorMap = dispColorMap || {};
  const gen = ++_catImgGen; // token generasi — proses lama yang selesai belakangan tidak boleh menimpa hasil yang lebih baru
  if (_catImgObserver) {
    _catImgObserver.disconnect();
    _catImgObserver = null;
  }
  const byId = {};
  list.forEach((p) => {
    byId[p.id] = p;
  });
  if (!('IntersectionObserver' in window)) {
    // Fallback untuk browser sangat lama tanpa IntersectionObserver: perilaku lama (proses semua langsung)
    list.forEach((p) => _processCatalogBestColorImg(p, gen, dispColorMap[p.id], imgIdPrefix));
    return;
  }
  _catImgObserver = new IntersectionObserver(
    function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        _catImgObserver.unobserve(entry.target);
        const id = entry.target.id.slice(imgIdPrefix.length);
        const p = byId[id];
        if (p) _processCatalogBestColorImg(p, gen, dispColorMap[id], imgIdPrefix);
      });
    },
    { root: null, rootMargin: '400px 0px', threshold: 0.01 },
  ); // rootMargin 400px: mulai proses sebelum kartu benar2 kelihatan, biar tak "kosong sesaat" saat scroll
  list.forEach(function (p) {
    const tag = document.getElementById(imgIdPrefix + p.id);
    if (tag) _catImgObserver.observe(tag);
  });
}
function populateBrandFilter() {
  const brandNames = [...new Set(PRODUCTS.filter((p) => p.brandAktif).map((p) => p.brand))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  if (state.brand && !brandNames.includes(state.brand)) state.brand = '';
  $('brandSel').outerHTML = cselHTML(
    'brandSel',
    [{ value: '', label: 'SEMUA' }, ...brandNames.map((n) => ({ value: n, label: n }))],
    state.brand,
    'setBrandFilter',
  );
  const modelNames = [
    ...new Set(
      PRODUCTS.filter((p) => p.aktif && (!state.brand || p.brand === state.brand)).map(
        (p) => p.name,
      ),
    ),
  ].sort((a, b) => a.localeCompare(b));
  $('sortSel').outerHTML = cselHTML(
    'sortSel',
    [{ value: '', label: 'Semua Model' }, ...modelNames.map((n) => ({ value: n, label: n }))],
    state.model,
    'setModelFilter',
  );
}
function setBrandFilter(v) {
  state.brand = v;
  state.model = '';
  renderCatalog();
}
function setModelFilter(v) {
  state.model = v;
  renderCatalog();
}
function compareProductsByAvailability(a, b) {
  const availabilityOrder = Number(a.totalStok <= 0) - Number(b.totalStok <= 0);
  return availabilityOrder || b.sold - a.sold;
}
function renderCatalog() {
  populateBrandFilter();
  const searchEl = $('searchInput');
  if (searchEl && searchEl.value !== state.q) searchEl.value = state.q;
  let list = PRODUCTS.filter((p) => p.aktif);
  if (state.brand) list = list.filter((p) => p.brand === state.brand);
  if (state.model) list = list.filter((p) => p.name === state.model);
  if (state.q) {
    const q = state.q.toLowerCase();
    list = list.filter((p) =>
      (p.name + ' ' + p.brand + ' ' + (p.colors || []).map((c) => c.n || '').join(' '))
        .toLowerCase()
        .includes(q),
    );
  }
  list.sort(compareProductsByAvailability);
  // Kalau query pencarian cocok dengan nama salah satu warna varian produk, tampilkan
  // foto & jadikan warna itu sebagai warna aktif kartu — bukan warna stok-terbanyak (bestColor)
  // seperti biasa — supaya user yang cari warna langsung lihat warna yang dia cari.
  const qLower = state.q ? state.q.toLowerCase() : '';
  const dispColorMap = {};
  list.forEach((p) => {
    let dc = p.bestColor;
    if (qLower) {
      const m = (p.colors || []).find((c) => (c.n || '').toLowerCase().includes(qLower));
      if (m) dc = m;
    }
    dispColorMap[p.id] = dc;
  });
  $('crumbQ').innerHTML = state.q ? '• hasil untuk <b>"' + esc(state.q) + '"</b>' : '';
  setCrumb(
    'Beranda / <b>Katalog</b> ' + (state.q ? '• hasil untuk <b>"' + esc(state.q) + '"</b>' : ''),
  );
  if (!sb) {
    $('catGrid').innerHTML =
      '<p style="color:var(--muted);grid-column:1/-1;padding:30px 0">🔌 Belum tersambung ke data Inventory. Hubungi admin untuk menyambungkan.</p>';
    return;
  }
  // PERBAIKAN: kalau data Inventory belum pernah berhasil dimuat (mis. koneksi lambat saat
  // boot & timeout 8 detik kelewat), JANGAN tampilkan "Tidak ada produk yang cocok" — itu
  // menyesatkan (seolah katalog beneran kosong). Tampilkan status memuat/gagal yang jujur.
  if (!invReady) {
    $('catGrid').innerHTML = invError
      ? '<p style="color:var(--muted);grid-column:1/-1;padding:30px 0">⚠️ Gagal memuat data produk (koneksi lambat/terputus). Mencoba lagi otomatis...</p>'
      : '<p style="color:var(--muted);grid-column:1/-1;padding:30px 0">⏳ Memuat data produk...</p>';
    return;
  }
  $('catGrid').innerHTML = list.length
    ? list.map((p) => cardHTML(p, dispColorMap[p.id])).join('')
    : '<p style="color:var(--muted);grid-column:1/-1;padding:30px 0">😕 Tidak ada produk yang cocok.</p>';
  applyCatalogBestColorImgs(list, dispColorMap);
  if (catalogFocusProductId) {
    const productId = catalogFocusProductId;
    catalogFocusProductId = '';
    requestAnimationFrame(() => {
      if (document.querySelector('.view.on')?.id !== 'view-catalog') return;
      const card = document.getElementById('catimg-' + productId)?.closest('.p-card');
      if (!card) return;
      card.classList.add('stock-gallery-focus');
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => card.classList.remove('stock-gallery-focus'), 2400);
    });
  }
}
function renderHome() {
  renderHomeStockGallery();
  if (!$('homeGrid')) return;
  if (!sb) {
    $('homeGrid').innerHTML =
      '<p style="color:var(--muted)">🔌 Belum tersambung ke data Inventory.</p>';
    return;
  }
  const list = PRODUCTS.filter((p) => p.aktif)
    .sort(compareProductsByAvailability)
    .slice(0, 4);
  $('homeGrid').innerHTML = list.length
    ? list.map(cardHTML).join('')
    : '<p style="color:var(--muted)">Belum ada produk aktif.</p>';
  applyCatalogBestColorImgs(list);
}

function renderHomeStockGallery() {
  const gallery = $('homeStockGallery');
  if (!gallery) return;

  const products = PRODUCTS.filter(
    (p) => p.aktif && p.totalStok > 0 && p.img && p.img !== PLACEHOLDER_IMG,
  );
  for (let i = products.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [products[i], products[j]] = [products[j], products[i]];
  }
  const selected = products.slice(0, 8);
  renderHomeShowcase(selected);
  if (!selected.length) {
    gallery.innerHTML =
      '<p class="stock-gallery-empty">Foto stok tersedia akan tampil di sini.</p>';
    return;
  }

  const cardMarkup = (p, duplicate = false) =>
    '<' +
    (duplicate ? 'div' : 'button') +
    ' class="stock-gallery-item"' +
    (duplicate
      ? ''
      : ' type="button" data-product-id="' +
        esc(p.id) +
        '" aria-label="Lihat ' +
        esc(p.name) +
        '"') +
    '><img width="164" height="164" src="' +
    esc(p.img) +
    '" alt="' +
    esc(p.name) +
    '"' +
    (duplicate
      ? ' aria-hidden="true" loading="eager" decoding="async"'
      : ' loading="eager" fetchpriority="low" decoding="async"') +
    '><span>' +
    esc(p.name) +
    '</span></' +
    (duplicate ? 'div' : 'button') +
    '>';
  const groupMarkup = (duplicate = false) =>
    '<div class="stock-gallery-group"' +
    (duplicate ? ' aria-hidden="true"' : '') +
    '>' +
    selected.map((p) => cardMarkup(p, duplicate)).join('') +
    '</div>';

  gallery.innerHTML =
    '<div class="stock-gallery-track">' + groupMarkup() + groupMarkup(true) + '</div>';
  gallery.querySelectorAll('.stock-gallery-item[data-product-id]').forEach((button) => {
    button.addEventListener('click', () => openStockGalleryProduct(button.dataset.productId));
  });
}

function openStockGalleryProduct(id) {
  state.q = '';
  state.brand = '';
  state.model = '';
  catalogFocusProductId = id;
  go('catalog');
}

function renderHomeShowcase(products) {
  const showcase = $('homeProductShowcase');
  if (!showcase) return;

  homeShowcaseProducts = products;
  homeShowcaseIndex = 0;
  if (products.length < 2) {
    clearHomeShowcaseTimer();
    showcase.innerHTML = '';
    return;
  }

  const renderPair = () => {
    if (!document.body.classList.contains('home-view')) return;
    const first = homeShowcaseProducts[homeShowcaseIndex % homeShowcaseProducts.length];
    const second = homeShowcaseProducts[(homeShowcaseIndex + 1) % homeShowcaseProducts.length];
    const pair = [first, second];
    showcase.innerHTML = pair
      .map((product) => cardHTML(product, undefined, 'homecatimg-'))
      .join('');
    applyCatalogBestColorImgs(pair, undefined, 'homecatimg-');
  };

  clearTimeout(homeShowcaseSwapTimer);
  homeShowcaseSwapTimer = null;
  showcase.querySelector('.home-showcase-grid')?.classList.remove('is-changing');
  renderPair();
  if (homeShowcaseTimer === null) {
    homeShowcaseTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      showcase.querySelector('.home-showcase-grid')?.classList.add('is-changing');
      homeShowcaseSwapTimer = setTimeout(() => {
        homeShowcaseIndex = (homeShowcaseIndex + 2) % homeShowcaseProducts.length;
        renderPair();
        requestAnimationFrame(() =>
          showcase.querySelector('.home-showcase-grid')?.classList.remove('is-changing'),
        );
        homeShowcaseSwapTimer = null;
      }, 420);
    }, 15000);
  }
}

function clearHomeShowcaseTimer() {
  if (homeShowcaseTimer !== null) {
    clearInterval(homeShowcaseTimer);
    homeShowcaseTimer = null;
  }
  clearTimeout(homeShowcaseSwapTimer);
  homeShowcaseSwapTimer = null;
  $('homeProductShowcase')?.querySelector('.home-showcase-grid')?.classList.remove('is-changing');
}

function openProduct(id, colorName) {
  const p = P(id);
  if (!p || !p.brandAktif) {
    toast('Brand atau produk ini tidak tersedia di Pesanan.');
    go('catalog');
    return;
  }
  // Buka detail dengan warna yang SAMA seperti foto katalog (bestColor = stok terbanyak,
  // atau warna hasil pencarian kalau kartu ini dibuka dari hasil cari warna tertentu),
  // bukan warna index-0 — supaya tidak sempat kelihatan foto warna lain (mis. putih) dulu
  // sebelum "loncat" ke warna yang benar.
  let initColor = 0;
  if (colorName && p.colors.length) {
    const idx = p.colors.findIndex(
      (c) => (c.n || '').trim().toUpperCase() === colorName.trim().toUpperCase(),
    );
    if (idx >= 0) initColor = idx;
  } else if (p.bestColor && p.colors.length) {
    const idx = p.colors.findIndex((c) => (c.n || '') === (p.bestColor.n || ''));
    if (idx >= 0) initColor = idx;
  }
  state.sel = { pid: id, color: initColor, size: null, qty: p.min };
  go('product');
}
function renderProduct() {
  const s = state.sel,
    p = P(s.pid);
  if (!p || !p.brandAktif) {
    toast('Brand atau produk ini tidak tersedia di Pesanan.');
    go('catalog');
    return;
  }
  const hasVar = p.colors.length > 0;
  if (hasVar && !s.size) {
    const firstSize = sizesByAvailability(p, p.colors[s.color]?.n)[0];
    if (firstSize) {
      s.size = firstSize;
      s.qty = p.min;
    }
  }
  const curColorObj = hasVar ? p.colors[s.color] : null;
  const curTot = hasVar ? stokForColor(p, curColorObj.n) : 0;
  const curSizeStok = hasVar && s.size ? stokFor(p, curColorObj.n, s.size) : curTot;
  const curOff = hasVar ? curTot <= 0 || curSizeStok <= 0 : p.totalStok <= 0;
  const explicitImg = curColorObj ? explicitImageForVariant(p, curColorObj.n, s.size) : '';
  // Kalau warna ini stoknya habis, jangan proses tint warna (biar foto dasar polos, lalu ditumpuk efek abu-abu/grayscale via CSS).
  const tintHex = null;
  const hasOverlay = !!(p.overlay && p.overlay.url);
  const invertNow = hasOverlay
    ? shouldInvertForColor(p.overlay, curColorObj ? curColorObj.n : '')
    : false;
  const ovNow = hasOverlay ? Object.assign({}, p.overlay, { invert: invertNow }) : null;
  const willProcess =
    hasVar && !explicitImg && p.img && p.img !== PLACEHOLDER_IMG && (tintHex || hasOverlay);
  const composeKey = willProcess
    ? p.img +
      '|' +
      (hasOverlay
        ? p.overlay.url +
          '|' +
          p.overlay.mode +
          '|' +
          p.overlay.size +
          '|' +
          p.overlay.x +
          '|' +
          p.overlay.y +
          '|' +
          (invertNow ? 1 : 0)
        : '') +
      '|' +
      (tintHex || '')
    : null;
  // Simpan gambar yang lagi tampil SEBELUM pdWrap ditimpa — dipakai sebagai gambar sementara kalau warna baru
  // butuh proses (tint/overlay) tapi belum ada di cache, supaya tidak flash balik ke foto dasar yang belum diproses.
  const prevImgTag = $('pdImgTag');
  const prevImgSrc = prevImgTag ? prevImgTag.src : '';
  let curImg;
  if (curOff && !explicitImg) {
    curImg = p.img; // habis: pakai foto dasar polos (tanpa tint) supaya efek abu-abu bersih
  } else if (willProcess) {
    curImg = composeCache[composeKey] || prevImgSrc || p.img;
  } else {
    curImg = explicitImg || p.img;
  }
  const curDispSt = hasVar ? (s.size ? curSizeStok : curTot) : 0;
  const nColors = hasVar ? p.colors.length : 0;
  const canCarousel = nColors > 1;
  const colorOrder = canCarousel ? sortedColorIdxs(p) : [];
  const posInOrder = canCarousel ? colorOrder.indexOf(s.color) : -1;
  const prevIdx = canCarousel ? colorOrder[(posInOrder - 1 + nColors) % nColors] : null;
  const nextIdx = canCarousel ? colorOrder[(posInOrder + 1) % nColors] : null;
  const curPending = willProcess && !composeCache[composeKey];
  const prevPending = canCarousel && colorTintPending(p, prevIdx, s.size);
  const nextPending = canCarousel && colorTintPending(p, nextIdx, s.size);
  const prevOff =
    canCarousel &&
    (s.size ? stokFor(p, p.colors[prevIdx].n, s.size) : stokForColor(p, p.colors[prevIdx].n)) <= 0;
  const nextOff =
    canCarousel &&
    (s.size ? stokFor(p, p.colors[nextIdx].n, s.size) : stokForColor(p, p.colors[nextIdx].n)) <= 0;
  const offMark = '<span class="stok-off-mark">Habis</span>';
  const dots = '<div class="pd-loading"><span></span><span></span><span></span></div>';
  const imgBody = canCarousel
    ? '<div class="pd-img-track" id="pdImgTrack" style="transform:translateX(-33.3334%)">' +
      '<div class="pd-img-slide' +
      (prevPending ? ' pending' : '') +
      (prevOff ? ' stok-off' : '') +
      '"><img data-cidx="' +
      prevIdx +
      '" src="' +
      esc(previewImgForColor(p, prevIdx, s.size)) +
      '" alt="">' +
      (prevOff ? offMark : '') +
      (prevPending ? dots : '') +
      '</div>' +
      '<div class="pd-img-slide' +
      (curPending ? ' pending' : '') +
      (curOff ? ' stok-off' : '') +
      '"><img id="pdImgTag" data-cidx="' +
      s.color +
      '" src="' +
      curImg +
      '" alt="">' +
      (curOff ? offMark : '') +
      (curPending ? dots : '') +
      '</div>' +
      '<div class="pd-img-slide' +
      (nextPending ? ' pending' : '') +
      (nextOff ? ' stok-off' : '') +
      '"><img data-cidx="' +
      nextIdx +
      '" src="' +
      esc(previewImgForColor(p, nextIdx, s.size)) +
      '" alt="">' +
      (nextOff ? offMark : '') +
      (nextPending ? dots : '') +
      '</div>' +
      '</div>'
    : '<img id="pdImgTag" src="' +
      curImg +
      '" alt="">' +
      (curOff ? offMark : '') +
      (!canCarousel && curPending ? dots : '');
  setCrumb('Beranda / ' + esc(p.cat) + ' / <b>' + esc(p.name) + '</b>');
  $('pdWrap').innerHTML =
    '<div class="pd"><div class="pd-img' +
    (!canCarousel && curPending ? ' pending' : '') +
    (!canCarousel && curOff ? ' stok-off' : '') +
    '" id="pdImgBox"' +
    (hasVar ? ' style="cursor:' + (curOff ? 'not-allowed' : 'pointer') + '"' : '') +
    '>' +
    imgBody +
    (hasVar
      ? '<div class="pd-img-tag tag-color">' +
        esc(curColorObj.n) +
        '</div>' +
        '<div class="pd-img-tag tag-qty' +
        (curOff ? ' low' : '') +
        '">' +
        (curOff ? 'Habis' : curDispSt + ' pcs') +
        '</div>'
      : '') +
    (canCarousel ? '<div class="pd-img-hint">↔ Geser atau pilih warna di bawah</div>' : '') +
    '</div>' +
    '<div class="pd-info"><div class="p-brand">' +
    esc(p.brand) +
    '</div><h1>' +
    esc(p.name) +
    '</h1>' +
    (hasVar
      ? '<div class="opt-lbl">Warna — <span>' +
        esc(p.colors[s.color].n) +
        '</span></div>' +
        '<div class="swatches">' +
        p.colors
          .map((c, i) => ({ c, i, tot: stokForColor(p, c.n) }))
          .sort((a, b) => (a.tot <= 0) - (b.tot <= 0))
          .map(({ c, i, tot }) => {
            const off = tot <= 0;
            return (
              '<div class="sw ' +
              (i === s.color ? 'on' : '') +
              (off ? ' off' : '') +
              '" title="' +
              esc(c.n) +
              (off ? ' — Habis' : '') +
              '" onclick="state.sel.color=' +
              i +
              ";state.sel.size='';state.sel.qty=" +
              p.min +
              ';renderProduct();renderBuyModal()"><i style="background:' +
              c.h +
              '"></i></div>'
            );
          })
          .join('') +
        '</div>' +
        '<div class="opt-lbl">Ukuran — <span>' +
        (s.size ? esc(s.size) : 'pilih ukuran') +
        '</span></div>' +
        '<div class="sizes sizes-lg">' +
        sizesByAvailability(p, p.colors[s.color].n)
          .map((z) => {
            const sizeOff = stokFor(p, p.colors[s.color].n, z) <= 0;
            return (
              '<div class="sz sz-lg' +
              (s.size === z ? ' on' : '') +
              (sizeOff ? ' stock-empty' : '') +
              '" title="' +
              esc(z + (sizeOff ? ' — stok habis' : '')) +
              '" onclick="state.sel.size=\'' +
              z.replace(/'/g, "\\'") +
              '\';state.sel.qty=0;renderProduct();renderBuyModal()">' +
              esc(z) +
              (sizeOff ? '<small class="size-stock-empty">Habis</small>' : '') +
              '</div>'
            );
          })
          .join('') +
        '</div>' +
        '<div class="qty-note" style="margin:6px 0 0">📦 Jumlah akan diverifikasi Gudang setelah pesanan dibuat</div>' +
        (curOff
          ? ''
          : '<div class="pd-tap-hint" onclick="openBuyModal()">👆 <b>Ketuk foto produk</b> untuk isi jumlah &amp; pesan</div>')
      : '<p style="color:var(--danger);font-weight:700;margin:14px 0">⚠️ Produk ini belum memiliki data stok di Inventory.</p><div class="pd-cta"><button class="btn btn-outline" disabled style="opacity:.5;cursor:not-allowed">Stok Belum Tersedia</button></div>') +
    '</div>' +
    '<div class="pd-desc"><h3>Deskripsi Produk</h3>' +
    (p.desc ? '<p>' + esc(p.desc) + '</p>' : '') +
    '<div class="spec">' +
    p.specs
      .map((x) => '<div><span>' + esc(x[0]) + '</span><span>' + esc(x[1]) + '</span></div>')
      .join('') +
    '</div></div></div>';
  if (willProcess) {
    const pid = s.pid,
      cIdx = s.color;
    composeImage(p.img, ovNow, tintHex, function (url) {
      if (state.sel && state.sel.pid === pid && state.sel.color === cIdx) {
        const tag = $('pdImgTag');
        if (tag) {
          tag.src = url;
          const sl = tag.closest('.pd-img-slide') || tag.closest('.pd-img');
          if (sl) {
            sl.classList.remove('pending');
            const dl = sl.querySelector('.pd-loading');
            if (dl) dl.remove();
          }
        }
      }
    });
  }
  if (canCarousel) preloadColorVariants(p, s.pid);
}
let _pdWarmedPids = {};
// Siapkan (compose) lebih dulu foto tint/overlay SEMUA warna produk ini di background begitu halaman produk
// dibuka, supaya pas digeser gambarnya langsung tampil warna yang benar — tidak sempat kelihatan baju putih/
// warna dasar dulu. Warna yang sudah punya foto asli sendiri (bukan hasil tint) dilewati karena tidak perlu diproses.
function preloadColorVariants(p, pid) {
  if (_pdWarmedPids[pid]) return;
  _pdWarmedPids[pid] = true;
  if (!p.img || p.img === PLACEHOLDER_IMG) return;
  const hasOverlay = !!(p.overlay && p.overlay.url);
  p.colors.forEach((c, idx) => {
    const explicitImg = p.imgByColor[(c.n || '').trim().toUpperCase()] || '';
    if (explicitImg) return;
    if (stokForColor(p, c.n) <= 0) return; // habis: tak perlu proses tint, biarkan foto dasar polos
    const tintHex = null;
    if (!tintHex && !hasOverlay) return;
    const invertNow = hasOverlay ? shouldInvertForColor(p.overlay, c.n) : false;
    const ov = hasOverlay ? Object.assign({}, p.overlay, { invert: invertNow }) : null;
    composeImage(p.img, ov, tintHex, function (url) {
      if (!(state.sel && state.sel.pid === pid)) return;
      document.querySelectorAll('#pdImgBox [data-cidx="' + idx + '"]').forEach((img) => {
        if (img.src !== url) img.src = url;
        const sl = img.closest('.pd-img-slide') || img.closest('.pd-img');
        if (sl) {
          sl.classList.remove('pending');
          const dl = sl.querySelector('.pd-loading');
          if (dl) dl.remove();
        }
      });
    });
  });
}
function sortedColorIdxs(p) {
  return p.colors
    .map((c, i) => ({ i, tot: stokForColor(p, c.n) }))
    .sort((a, b) => (a.tot <= 0) - (b.tot <= 0))
    .map((o) => o.i);
}
function chgQty(d) {
  const s = state.sel,
    p = P(s.pid);
  if (!p) return;
  let maxStok = Infinity;
  if (s.size && p.colors.length) maxStok = stokFor(p, p.colors[s.color].n, s.size);
  let nv = Math.max(p.min, s.qty + d);
  if (isFinite(maxStok)) {
    if (maxStok <= 0) {
      toast('⚠️ Stok varian ini habis');
      return;
    }
    nv = Math.min(nv, Math.max(p.min, maxStok));
  }
  s.qty = nv;
  renderProduct();
  renderBuyModal();
}
let buyModalOpen = false;
let _bodyScrollY = 0;
function lockBodyScroll() {
  _bodyScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  document.documentElement.style.overflow = 'hidden';
  document.body.style.position = 'fixed';
  document.body.style.top = '-' + _bodyScrollY + 'px';
  document.body.style.left = '0';
  document.body.style.right = '0';
  document.body.style.width = '100%';
}
function unlockBodyScroll() {
  document.documentElement.style.overflow = '';
  document.body.style.position = '';
  document.body.style.top = '';
  document.body.style.left = '';
  document.body.style.right = '';
  document.body.style.width = '';
  window.scrollTo(0, _bodyScrollY);
}
function openBuyModal() {
  const s = state.sel,
    p = P(s.pid);
  if (!p || !p.colors.length) return;
  buyModalOpen = true;
  // Langsung tampilkan numpad begitu popup beli terbuka (misal karena gambar produk/katalog
  // diketuk) — tidak perlu lagi ketuk kolom Jumlah dulu untuk memunculkan numpad.
  numpadBuf = '';
  numpadOpen = true;
  renderBuyModal();
  $('pdBuyModal').classList.add('show');
  lockBodyScroll();
}
function closeBuyModal() {
  buyModalOpen = false;
  numpadOpen = false;
  $('pdBuyModal').classList.remove('show');
  unlockBodyScroll();
}
function renderBuyModal() {
  if (!buyModalOpen) return;
  const s = state.sel,
    p = P(s.pid);
  if (!p) {
    closeBuyModal();
    return;
  }
  if (!p.colors.length) {
    closeBuyModal();
    return;
  }
  const curColorObj = p.colors[s.color];
  const curStok = s.size ? stokFor(p, curColorObj.n, s.size) : 0;
  const explicitImg = explicitImageForVariant(p, curColorObj.n, s.size);
  const liveTag = $('pdImgTag');
  const curImgSrc = explicitImg || (liveTag ? liveTag.src : p.img);
  $('pbmBox').innerHTML =
    '<button class="pbm-close" onclick="closeBuyModal()">✕</button>' +
    '<div class="pbm-handle"></div>' +
    '<div class="pbm-head"><img src="' +
    curImgSrc +
    '" alt=""><div><div class="p-brand">' +
    esc(p.brand) +
    '</div><h3>' +
    esc(p.name) +
    '</h3></div></div>' +
    (p.sizes.filter((z) => stokFor(p, curColorObj.n, z) > 0).length
      ? '<div class="opt-lbl">Ukuran — <span>' +
        (s.size ? esc(s.size) : 'pilih ukuran') +
        '</span></div>' +
        '<div class="sizes sizes-lg">' +
        p.sizes
          .filter((z) => stokFor(p, curColorObj.n, z) > 0)
          .map((z) => {
            return (
              '<div class="sz sz-lg ' +
              (s.size === z ? 'on' : '') +
              '" onclick="selectModalSize(\'' +
              z.replace(/'/g, "\\'") +
              '\')">' +
              esc(z) +
              '</div>'
            );
          })
          .join('') +
        '</div>'
      : '') +
    '<div class="qty-note" style="margin:6px 0 0">' +
    (s.size
      ? '📦 Stok tersedia: <b>' + curStok + ' pcs</b>'
      : '⚠️ Pilih ukuran untuk melihat stok') +
    '</div>' +
    '<div class="opt-lbl">Jumlah</div><div class="qty-row"><div class="stepper-qty' +
    (numpadOpen ? ' active' : '') +
    '">' +
    (numpadOpen ? '' : '<button onclick="chgQty(-1)">−</button>') +
    '<input id="qtyInput" value="' +
    (numpadOpen ? numpadBuf : s.qty) +
    '" type="text" readonly inputmode="none" onclick="openNumpad()">' +
    (numpadOpen ? '' : '<button onclick="chgQty(1)">+</button>') +
    '</div>' +
    '<span class="qty-note">Min. order ' +
    p.min +
    ' pcs</span></div>' +
    (numpadOpen ? renderNumpadHTML() : '') +
    '<div class="pd-cta" style="margin-top:18px"><button class="btn btn-outline" style="flex:1" onclick="addSel(false)">🛒 Keranjang</button></div>';
}
function renderNumpadHTML() {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  return (
    '<div class="numpad">' +
    keys.map((k) => '<button onclick="numpadKey(\'' + k + '\')">' + k + '</button>').join('') +
    '<button class="np-clear" onclick="numpadKey(\'clear\')">Hapus</button>' +
    '<button onclick="numpadKey(\'0\')">0</button>' +
    '<button class="np-back" onclick="numpadKey(\'back\')">⌫</button>' +
    '<button class="np-ok" onclick="closeNumpad(true)">✓ Selesai</button></div>'
  );
}
let numpadOpen = false,
  numpadBuf = '';
function openNumpad() {
  numpadBuf = '';
  numpadOpen = true;
  renderBuyModal();
}
function closeNumpad(commit) {
  if (!commit) {
    numpadOpen = false;
    renderBuyModal();
    return;
  }
  const s = state.sel,
    p = P(s.pid);
  let nv = parseInt(numpadBuf, 10);
  if (isNaN(nv) || nv < 1) nv = 0;
  numpadOpen = false;
  if (nv > 0 && p && p.colors.length && s.size) {
    const key = s.pid + '|' + p.colors[s.color].n + '|' + s.size;
    const ex = cart.find((c) => c.key === key);
    toast('✅ ' + p.name + ' masuk keranjang');
    if (ex) ex.qty += nv;
    else cart.push({ key, pid: s.pid, color: p.colors[s.color].n, size: s.size, qty: nv });
    saveCart();
  }
  if (s) s.qty = 0;
  closeBuyModal();
  renderProduct();
}
function numpadKey(k) {
  if (k === 'back') {
    numpadBuf = numpadBuf.slice(0, -1);
  } else if (k === 'clear') {
    numpadBuf = '';
  } else if (numpadBuf.length < 5) {
    const candidate = (numpadBuf === '0' ? '' : numpadBuf) + k;
    numpadBuf = candidate;
  }
  const el = $('qtyInput');
  if (el) el.value = numpadBuf;
}
function selectModalSize(z) {
  const p = P(state.sel.pid);
  if (!p) return;
  state.sel.size = z;
  state.sel.qty = 0;
  if (numpadOpen) numpadBuf = '0';
  renderProduct();
  renderBuyModal();
}
function pdSwipeColor(dir) {
  const s = state.sel,
    p = P(s.pid);
  if (!p || !p.colors || p.colors.length < 2) return;
  const order = sortedColorIdxs(p);
  const n = order.length;
  const pos = order.indexOf(s.color);
  const newPos = (((pos + dir) % n) + n) % n;
  s.color = order[newPos];
  s.size = '';
  s.qty = p.min;
  renderProduct();
  renderBuyModal();
}
let _pdDragging = false,
  _pdDragX = 0,
  _pdDragY = 0,
  _pdContW = 0,
  _pdPtrId = null;
document.addEventListener('pointerdown', (e) => {
  const box = e.target.closest('#pdImgBox');
  if (!box) return;
  _pdDragging = true;
  _pdDragX = e.clientX;
  _pdDragY = e.clientY;
  _pdPtrId = e.pointerId;
  _pdContW = box.getBoundingClientRect().width || 1;
  const track = $('pdImgTrack');
  if (track) track.classList.add('dragging');
  try {
    box.setPointerCapture(e.pointerId);
  } catch (err) {}
});
document.addEventListener('pointermove', (e) => {
  if (!_pdDragging || e.pointerId !== _pdPtrId) return;
  const track = $('pdImgTrack');
  if (!track) return;
  const dx = e.clientX - _pdDragX,
    dy = e.clientY - _pdDragY;
  if (Math.abs(dy) > Math.abs(dx) + 12) {
    pdEndDrag(track, true);
    return;
  }
  const clamped = Math.max(-_pdContW, Math.min(_pdContW, dx));
  track.style.transform = 'translateX(calc(-33.3334% + ' + clamped + 'px))';
});
function pdEndDrag(track, _cancel) {
  if (!_pdDragging) return;
  _pdDragging = false;
  _pdPtrId = null;
  track.classList.remove('dragging');
  track.style.transform = 'translateX(-33.3334%)';
}
document.addEventListener('pointerup', (e) => {
  if (!_pdDragging || e.pointerId !== _pdPtrId) return;
  const track = $('pdImgTrack');
  const dx = e.clientX - _pdDragX,
    dy = e.clientY - _pdDragY;
  _pdDragging = false;
  _pdPtrId = null;
  if (track) track.classList.remove('dragging');
  // Tap murni (tanpa geser) -> langsung buka popup beli, tidak perlu klik dua kali
  if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
    if (track) track.style.transform = 'translateX(-33.3334%)';
    const s = state.sel,
      p = s ? P(s.pid) : null;
    if (p && p.colors && p.colors.length) openBuyModal();
    return;
  }
  if (!track) return;
  const threshold = Math.max(44, _pdContW * 0.16);
  if (dx > threshold) {
    track.style.transform = 'translateX(0%)';
    setTimeout(() => pdSwipeColor(-1), 240);
  } else if (dx < -threshold) {
    track.style.transform = 'translateX(-66.6668%)';
    setTimeout(() => pdSwipeColor(1), 240);
  } else {
    track.style.transform = 'translateX(-33.3334%)';
  }
});
document.addEventListener('pointercancel', (e) => {
  if (!_pdDragging || e.pointerId !== _pdPtrId) return;
  const track = $('pdImgTrack');
  _pdDragging = false;
  _pdPtrId = null;
  if (track) {
    track.classList.remove('dragging');
    track.style.transform = 'translateX(-33.3334%)';
  }
});
function commitNumpadIfOpen() {
  if (!numpadOpen) return;
  const s = state.sel,
    p = P(s.pid);
  if (!p) return;
  let nv = parseInt(numpadBuf, 10);
  if (isNaN(nv) || nv < 1) nv = p.min;
  nv = Math.max(p.min, nv);
  s.qty = nv;
  numpadBuf = String(nv);
}
function addSel(buy) {
  commitNumpadIfOpen();
  const s = state.sel,
    p = P(s.pid);
  if (!p || !p.brandAktif) {
    toast('Brand ini sudah tidak tersedia di Pesanan.');
    go('catalog');
    return;
  }
  if (!p.colors.length) {
    toast('⚠️ Produk belum memiliki stok');
    return;
  }
  if (!s.size) {
    toast('⚠️ Pilih ukuran terlebih dahulu');
    return;
  }
  if (stokFor(p, p.colors[s.color].n, s.size) <= 0) {
    toast('⚠️ Stok warna dan ukuran ini sedang habis');
    renderProduct();
    return;
  }
  if (!s.qty || s.qty < 1) {
    toast('⚠️ Masukkan jumlah terlebih dahulu');
    return;
  }
  const key = s.pid + '|' + p.colors[s.color].n + '|' + s.size;
  const ex = cart.find((c) => c.key === key);
  let addQty = s.qty;
  toast('✅ ' + p.name + ' masuk keranjang');
  if (ex) ex.qty += addQty;
  else cart.push({ key, pid: s.pid, color: p.colors[s.color].n, size: s.size, qty: addQty });
  saveCart();
  s.qty = 0;
  if (numpadOpen) numpadBuf = '';
  renderProduct();
  if (buy) {
    numpadOpen = false;
    closeBuyModal();
    go('cart');
  } else if (buyModalOpen) {
    renderBuyModal();
  }
}

function renderCart() {
  // PERBAIKAN: Pastikan badge selalu disinkronkan saat render cart view
  updateBadge();
  const w = $('cartWrap');
  setCrumb('Beranda / <b>Keranjang</b>');
  const before = cart.length;
  cart = cart.filter((c) => {
    const product = P(c.pid);
    return !!product && product.brandAktif;
  });
  if (cart.length < before) toast('Item dari brand yang tidak tersedia dihapus dari keranjang.');
  if (cart.length !== before) saveCart();
  if (!cart.length) {
    w.innerHTML =
      '<div class="empty-wrap"><div class="success"><div class="big" style="background:var(--navy-100);color:var(--navy-600)">🛒</div><h1>Keranjang Kosong</h1><p>Yuk mulai pilih produk konveksi favoritmu.</p><button class="btn btn-accent" onclick="go(\'catalog\')">🛍️ Belanja Sekarang</button></div></div>';
    return;
  }
  const rows = cart
    .map((c, i) => {
      const p = P(c.pid);
      const cObj = colorObjByName(p, c.color);
      const explicitImg = cObj ? explicitImageForVariant(p, cObj.n, c.size) : '';
      const baseImg = explicitImg || (p ? p.img : PLACEHOLDER_IMG);
      const cartOff = p && stokFor(p, c.color, c.size) <= 0;
      return (
        '<div class="c-item"><img id="cart-img-' +
        i +
        '" class="' +
        (cartOff ? 'stok-off' : '') +
        '" src="' +
        baseImg +
        '">' +
        '<div class="inf"><b>' +
        esc(p.name) +
        '</b><div class="var">' +
        esc(c.color) +
        ' • Ukuran ' +
        esc(c.size) +
        ' • ' +
        priceLabel(p) +
        '/pcs</div>' +
        '<div class="row"><div class="stepper-qty"><button onclick="cQty(' +
        i +
        ',-1)">−</button><input value="' +
        c.qty +
        '" type="text" inputmode="numeric" pattern="[0-9]*" oninput="this.value=this.value.replace(/[^0-9]/g,\'\')" onchange="cSetQty(' +
        i +
        ',this.value)" onblur="cSetQty(' +
        i +
        ',this.value)"><button onclick="cQty(' +
        i +
        ',1)">+</button></div>' +
        '<span class="est">' +
        fmt(c.qty * p.est[0]) +
        '</span>' +
        '<button class="rm" onclick="cRm(' +
        i +
        ')">🗑 Hapus</button></div></div></div>'
      );
    })
    .join('');
  const pcs = cart.reduce((a, c) => a + c.qty, 0);
  const total = cart.reduce((a, c) => {
    const p = P(c.pid);
    return a + (p ? c.qty * p.est[0] : 0);
  }, 0);
  w.innerHTML =
    '<div class="two-col"><div class="panel"><h2> Keranjang Belanja (' +
    cart.length +
    ' varian)</h2>' +
    rows +
    '</div>' +
    '<div class="panel"><h2>Ringkasan</h2>' +
    '<div class="sum-row"><span>Total Varian</span><b>' +
    cart.length +
    '</b></div>' +
    '<div class="sum-row"><span>Total Pieces</span><b>' +
    pcs +
    ' pcs</b></div>' +
    '<div class="sum-row sum-total"><span>Total Harga</span><b>' +
    fmt(total) +
    '</b></div>' +
    '<button class="btn btn-accent btn-block" onclick="goCheckout()">Checkout / Pesan →</button>' +
    '<button class="btn btn-ghost btn-block" style="color:var(--navy-700);border-color:var(--line);margin-top:8px" onclick="go(\'catalog\')">← Lanjut Belanja</button></div></div>';
  cart.forEach((c, i) => {
    const p = P(c.pid);
    if (!p) return;
    const cObj = colorObjByName(p, c.color);
    const explicitImg = cObj ? explicitImageForVariant(p, cObj.n, c.size) : '';
    const hasOverlay = !!(p.overlay && p.overlay.url);
    const tintHex = null;
    if (explicitImg || !p.img || p.img === PLACEHOLDER_IMG || (!tintHex && !hasOverlay)) return;
    const invertNow = hasOverlay ? shouldInvertForColor(p.overlay, c.color) : false;
    const ovNow = hasOverlay ? Object.assign({}, p.overlay, { invert: invertNow }) : null;
    composeImage(p.img, ovNow, tintHex, function (url) {
      const tag = document.getElementById('cart-img-' + i);
      if (tag) tag.src = url;
    });
  });
}
function cQty(i, d) {
  const c = cart[i],
    p = P(c.pid);
  if (!p) return;
  c.qty = Math.max(p.min, c.qty + d);
  saveCart();
  renderCart();
}
function cSetQty(i, v) {
  const c = cart[i],
    p = P(c.pid);
  if (!p) return;
  let nv = parseInt(v, 10);
  if (isNaN(nv) || nv < 1) nv = p.min;
  nv = Math.max(p.min, nv);
  c.qty = nv;
  saveCart();
  renderCart();
}
function cRm(i) {
  cart.splice(i, 1);
  saveCart();
  renderCart();
  toast('Item dihapus dari keranjang');
}

// PERBAIKAN: sebelumnya kode pesanan ("TRX-xxxxx") digenerate ACAK begitu saja tanpa
// dicek ke database — kombinasinya cuma 90.000 kemungkinan (10000-99999), jadi kalau
// jumlah pesanan sudah cukup banyak, risiko 2 pesanan dapat kode sama jadi nyata
// (birthday paradox). Kalau itu terjadi, previewInvoice() yang mencari pesanan lewat
// .find(x=>x.code===code) bisa salah menampilkan invoice pesanan lain yang kodenya kebetulan
// sama. Sekarang kode dicek dulu ke tabel produksi_orders, diulang kalau ternyata sudah
// dipakai, sampai dapat kode yang benar-benar belum ada.
async function ensureUniqueOrderCode() {
  for (let i = 0; i < 8; i++) {
    const candidate = 'TRX-' + String(Math.floor(Math.random() * 90000) + 10000).padStart(5, '0');
    if (!sb) return candidate; // offline / belum tersambung server: tidak bisa dicek, tetap pakai (best-effort)
    try {
      const { data, error } = await sb
        .from(ORDERS_TABLE)
        .select('order_code')
        .eq('order_code', candidate)
        .limit(1);
      if (error) {
        console.error('Gagal cek keunikan kode pesanan:', error);
        return candidate;
      }
      if (!data || data.length === 0) return candidate;
    } catch (e) {
      console.error('Gagal cek keunikan kode pesanan:', e);
      return candidate;
    }
  }
  // Fallback kalau 8x percobaan tetap bentrok (harusnya nyaris mustahil) — tambahkan
  // sisa timestamp supaya dijamin unik walau tidak sempat dicek ulang ke server.
  return (
    'TRX-' +
    String(Math.floor(Math.random() * 90000) + 10000).padStart(5, '0') +
    '-' +
    Date.now().toString().slice(-4)
  );
}
async function goCheckout() {
  if (!cart.length) {
    toast('Keranjang kosong');
    return;
  }
  if (!state.draftCode) {
    toast('⏳ Menyiapkan nomor pesanan...');
    state.draftCode = await ensureUniqueOrderCode();
  }
  go('checkout');
}
function renderCheckout() {
  setCrumb('Beranda / Keranjang / <b>Checkout</b>');
  const pcs = cart.reduce((a, c) => a + c.qty, 0);
  const now = new Date();
  const tanggal = now.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const jam = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const grandTotal = cart.reduce((a, c) => {
    const p = P(c.pid);
    return a + (p ? c.qty * p.est[0] : 0);
  }, 0);
  if (!state.priorityItems) state.priorityItems = [];
  const priSet = new Set(state.priorityItems);
  const rows = cart
    .map((c, i) => {
      const p = P(c.pid);
      const sub = p ? c.qty * p.est[0] : 0;
      const isPri = priSet.has(i);
      return (
        '<tr style="' +
        (isPri ? 'background:#fff5f5;' : '') +
        '">' +
        '<td>' +
        '<b>' +
        esc(p?.name || '') +
        '</b>' +
        '<div class="var">' +
        esc(c.color) +
        ' • ' +
        esc(c.size) +
        '</div>' +
        '<button class="pri-btn ' +
        (isPri ? 'on' : 'off') +
        '" style="margin-top:5px" onclick="toggleCheckoutPriority(' +
        i +
        ',this)" title="' +
        (isPri ? 'Batalkan prioritas' : 'Tandai item ini perlu segera dikirim') +
        '">' +
        (isPri ? '🔴 URGENT — Segera Kirim' : '⚐ Tandai Prioritas') +
        '</button>' +
        '</td>' +
        '<td class="r">' +
        c.qty +
        '</td>' +
        '<td class="r">' +
        (p ? fmt(p.est[0]) : '-') +
        '</td>' +
        '<td class="r">' +
        fmt(sub) +
        '</td>' +
        '</tr>'
      );
    })
    .join('');
  const priCount = priSet.size;
  const priInfo =
    priCount > 0
      ? '<div class="pri-info-box" style="background:#fff5f5;border:1.5px solid #ffc9c9;border-radius:10px;padding:10px 13px;margin:12px 0;font-size:12.5px;font-weight:700;color:#c92a2a;display:flex;align-items:center;gap:8px">🔴 <span><b>' +
        priCount +
        ' item</b> ditandai URGENT</span></div>'
      : '<div class="pri-info-box" style="background:var(--accent-soft);border:1px solid #FFDFAE;border-radius:10px;padding:11px 13px;font-size:11.5px;color:#8A5A00;margin:12px 0;display:flex;align-items:center;gap:8px">💡 Tap <b>⚐ Tandai Prioritas</b> di item yang perlu segera dikirim</div>';
  $('coWrap').innerHTML =
    '<div style="max-width:520px;margin:26px auto 44px">' +
    '<div class="panel"><h2>Ringkasan Pesanan</h2>' +
    '<div class="inv-wrap">' +
    '<div class="inv-head"><div><div class="inv-brand">RADJA PRODUCTION</div></div>' +
    '<div><div class="inv-badge">TAGIHAN</div><div class="inv-no">' +
    esc(state.draftCode || 'DRAFT') +
    '</div></div></div>' +
    '<div class="inv-infobox">' +
    '<div class="inv-inforow"><span class="inv-infolabel">No. Tagihan</span><span class="inv-infoval">' +
    esc(state.draftCode || 'DRAFT') +
    '</span></div>' +
    '<div class="inv-inforow"><span class="inv-infolabel">Tanggal</span><span class="inv-infoval">' +
    tanggal +
    ', ' +
    jam +
    '</span></div>' +
    '<div class="inv-inforow"><span class="inv-infolabel">Jumlah Varian</span><span class="inv-infoval">' +
    cart.length +
    ' varian</span></div>' +
    '<div class="inv-inforow"><span class="inv-infolabel">Total Pieces</span><span class="inv-infoval">' +
    pcs +
    ' pcs</span></div>' +
    '</div>' +
    '<table class="inv-table"><thead><tr><th>Produk</th><th class="r">Qty</th><th class="r">Harga</th><th class="r">Subtotal</th></tr></thead>' +
    '<tbody>' +
    rows +
    '</tbody>' +
    '<tr class="inv-totalrow"><td colspan="3" class="lbl">TOTAL TAGIHAN (estimasi)</td><td class="val">' +
    fmt(grandTotal) +
    '</td></tr>' +
    '</table>' +
    '</div>' +
    priInfo +
    '<div style="margin:14px 0">' +
    '<label style="display:block;font-size:12.5px;font-weight:700;color:var(--navy-900);margin-bottom:6px">📝 Catatan untuk Admin (opsional)</label>' +
    '<textarea id="coNote" rows="3" placeholder="Contoh: request warna khusus, minta dikirim terpisah, dll." style="width:100%;border:1px solid #E3E7F0;border-radius:10px;padding:10px 12px;font-size:13px;font-family:inherit;resize:vertical" oninput="state.note=this.value">' +
    esc(state.note || '') +
    '</textarea>' +
    '</div>' +
    '<button class="btn btn-accent btn-block" onclick="placeOrder()">✅ Buat Pesanan</button></div></div>';
}
function toggleCheckoutPriority(idx, btn) {
  if (!state.priorityItems) state.priorityItems = [];
  const set = new Set(state.priorityItems);
  const isPri = set.has(idx);
  if (isPri) set.delete(idx);
  else set.add(idx);
  state.priorityItems = [...set];
  // Update tombol
  btn.className = 'pri-btn ' + (isPri ? 'off' : 'on');
  btn.title = isPri ? 'Tandai item ini perlu segera dikirim' : 'Batalkan prioritas';
  btn.textContent = isPri ? '⚐ Tandai Prioritas' : '🔴 URGENT — Segera Kirim';
  // Update background baris
  const tr = btn.closest('tr');
  if (tr) tr.style.background = isPri ? '' : '#fff5f5';
  // Update info box
  const wrap = $('coWrap');
  if (wrap) {
    const priCount = state.priorityItems.length;
    const infoEl = wrap.querySelector('.pri-info-box');
    if (infoEl) {
      infoEl.style.display = '';
      if (priCount > 0) {
        infoEl.style.cssText =
          'background:#fff5f5;border:1.5px solid #ffc9c9;border-radius:10px;padding:10px 13px;margin:12px 0;font-size:12.5px;font-weight:700;color:#c92a2a;display:flex;align-items:center;gap:8px';
        infoEl.innerHTML = '🔴 <span><b>' + priCount + ' item</b> ditandai URGENT</span>';
      } else {
        infoEl.style.cssText =
          'background:var(--accent-soft);border:1px solid #FFDFAE;border-radius:10px;padding:11px 13px;font-size:11.5px;color:#8A5A00;margin:12px 0;display:flex;align-items:center;gap:8px';
        infoEl.innerHTML = '💡 Tap <b>⚐ Tandai Prioritas</b> di item yang perlu segera dikirim';
      }
    }
  }
}
// Sinkron stok dilakukan setelah Gudang mengonfirmasi di aplikasi Inventory.
// Checkout hanya membuat antrean pesanan; tidak ada transaksi Inventory pada tahap ini.
// Setiap grup brand+model nantinya menjadi satu baris `transaksi` setelah tombol STOK AMAN.
// `transaksi` (header) + baris-baris `transaksi_item` (warna/ukuran/qty), meniru persis
// pola simpanTransaksi() di app INDEX supaya hitungStokItem() ikut menghitungnya sebagai keluar.
// Semua transaksi yang masuk dari aplikasi Pesanan Online ini dicatat sebagai
// vendor tetap "BANG FARID" (bukan label generik "PESANAN ONLINE — ...").
const VENDOR_APP = 'BANG FARID';
const LOCKED_PERIOD_START = Date.UTC(2026, 8, 12);
const LOCKED_PERIOD_END = Date.UTC(2026, 8, 19);
function isLockedHistoricalOrder(order) {
  const ts = typeof order === 'number' ? order : order?.ts;
  return Number.isFinite(ts) && ts >= LOCKED_PERIOD_START && ts < LOCKED_PERIOD_END;
}
function formatInventoryTimestamp(timestamp) {
  const date = timestamp ? new Date(timestamp) : new Date();
  const validDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return {
    tanggal: validDate.toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    jam: validDate.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
  };
}
async function syncStokKeluarPesanan(code, cartSnapshot, orderCreatedAt) {
  // Checkout tidak lagi memotong stok. Pemotongan hanya boleh dilakukan setelah
  // Gudang menekan STOK AMAN di aplikasi Inventory.
  return true;
  /* Legacy implementation retained below for reference; unreachable by design. */
  if (!sb) return false;
  if (isLockedHistoricalOrder(new Date(orderCreatedAt).getTime())) {
    console.warn('[Sync] Periode historis terkunci, sinkronisasi dilewati:', code);
    return true;
  }
  const groups = {};
  let buildError = null;
  cartSnapshot.forEach((c) => {
    const p = P(c.pid);
    if (!p) {
      buildError = new Error('Produk ' + (c.name || c.pid || '-') + ' tidak ditemukan di katalog');
      return;
    }
    const gKey = p.brand + '||' + p.name;
    if (!groups[gKey])
      groups[gKey] = {
        brand: p.brand,
        model: p.name,
        harga: (c.est && c.est[0]) || (p.est && p.est[0]) || 0,
        items: [],
      };
    const itemKey = (c.color || '') + '||' + (c.size || '');
    const existing = groups[gKey].items.find((i) => i._key === itemKey);
    if (existing) existing.qty += +c.qty || 0;
    else
      groups[gKey].items.push({
        warna: c.color,
        ukuran: c.size,
        qty: c.qty,
        ssk: '-',
        _key: itemKey,
      });
  });
  const { tanggal, jam } = formatInventoryTimestamp(orderCreatedAt);
  let allOk = !buildError;
  if (buildError) {
    console.error('Gagal menyusun sinkron stok ' + code + ':', buildError);
    toast('⚠️ Sinkron stok gagal: ' + buildError.message);
  }
  // Sinkronisasi bisa gagal sebagian (mis. jaringan putus setelah header dibuat).
  // Retry harus idempoten: selalu cari header/item yang sudah ada, lalu update atau
  // insert hanya bagian yang belum sesuai. Dengan begitu retry tidak membuat stok dobel.
  async function withRetry(fn, label) {
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await fn();
      } catch (e) {
        lastError = e;
        if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
      }
    }
    throw new Error(
      label + ': ' + (lastError?.message || lastError || 'gagal setelah 3 percobaan'),
    );
  }
  const { data: orderTrx, error: orderTrxErr } = await sb
    .from('transaksi')
    .select('id,brand,model')
    .eq('order_code', code);
  if (orderTrxErr) {
    console.error('Gagal membaca transaksi online ' + code, orderTrxErr);
    return false;
  }
  const expectedKeys = new Set(Object.keys(groups));
  for (const key in groups) {
    const g = groups[key];
    try {
      await withRetry(
        async () => {
          let { data: existingTrx, error: findErr } = await sb
            .from('transaksi')
            .select('id')
            .eq('order_code', code)
            .eq('brand', g.brand)
            .eq('model', g.model)
            .order('id', { ascending: true });
          if (findErr) throw findErr;
          let trxId = existingTrx && existingTrx[0] ? existingTrx[0].id : null;
          if (!trxId) {
            const { data: trx, error: trxErr } = await sb
              .from('transaksi')
              .insert({
                vendor: VENDOR_APP,
                brand: g.brand,
                model: g.model,
                harga: g.harga,
                harga_modal: 0,
                status: 'credit',
                order_code: code,
                tanggal,
                jam,
              })
              .select()
              .single();
            if (trxErr) throw trxErr;
            trxId = trx.id;
          } else {
            const { error: updateErr } = await sb
              .from('transaksi')
              .update({
                harga: g.harga,
                tanggal,
                jam,
              })
              .eq('id', trxId);
            if (updateErr) throw updateErr;
          }
          for (const item of g.items) {
            const { data: found, error: findItemErr } = await sb
              .from('transaksi_item')
              .select('id')
              .eq('transaksi_id', trxId)
              .eq('warna', item.warna)
              .eq('ukuran', item.ukuran)
              .limit(1);
            if (findItemErr) throw findItemErr;
            if (found && found[0]) {
              const { error: updateErr } = await sb
                .from('transaksi_item')
                .update({ qty: item.qty, ssk: '-' })
                .eq('id', found[0].id);
              if (updateErr) throw updateErr;
            } else {
              const { error: itemErr } = await sb.from('transaksi_item').insert({
                transaksi_id: trxId,
                warna: item.warna,
                ukuran: item.ukuran,
                qty: item.qty,
                ssk: '-',
              });
              if (itemErr) throw itemErr;
            }
          }
          // Verifikasi setelah tulis. Jika respons insert hilang atau hanya sebagian item
          // tersimpan, retry berikutnya akan memperbaiki bagian yang belum cocok.
          const { data: check, error: checkErr } = await sb
            .from('transaksi_item')
            .select('warna,ukuran,qty')
            .eq('transaksi_id', trxId);
          if (checkErr) throw checkErr;
          const actual = new Map(
            (check || []).map((i) => [
              String(i.warna) + '||' + String(i.ukuran),
              Number(i.qty) || 0,
            ]),
          );
          for (const item of g.items) {
            const itemKey = String(item.warna) + '||' + String(item.ukuran);
            if (actual.get(itemKey) !== Number(item.qty))
              throw new Error('verifikasi item ' + itemKey + ' tidak cocok');
          }
          const expectedItems = new Set(
            g.items.map((item) => String(item.warna) + '||' + String(item.ukuran)),
          );
          for (const stale of check || []) {
            const staleKey = String(stale.warna) + '||' + String(stale.ukuran);
            if (!expectedItems.has(staleKey)) {
              const { error: staleErr } = await sb
                .from('transaksi_item')
                .delete()
                .eq('transaksi_id', trxId)
                .eq('warna', stale.warna)
                .eq('ukuran', stale.ukuran);
              if (staleErr) throw staleErr;
            }
          }
          for (const duplicate of (existingTrx || []).slice(1)) {
            const { error: duplicateItemsErr } = await sb
              .from('transaksi_item')
              .delete()
              .eq('transaksi_id', duplicate.id);
            if (duplicateItemsErr) throw duplicateItemsErr;
            const { error: duplicateErr } = await sb
              .from('transaksi')
              .delete()
              .eq('id', duplicate.id);
            if (duplicateErr) throw duplicateErr;
          }
        },
        'sinkron ' + g.brand + '/' + g.model,
      );
    } catch (e) {
      allOk = false;
      console.error('Gagal sinkron stok Inventory untuk order ' + code + ' (' + g.model + '):', e);
      toast(
        '⚠️ Order tersimpan, tapi sinkron stok Inventory gagal untuk ' +
          g.model +
          '. Coba Sinkron Ulang.',
      );
    }
  }
  for (const trx of orderTrx || []) {
    const key = String(trx.brand || '') + '||' + String(trx.model || '');
    if (expectedKeys.has(key)) continue;
    try {
      const { error: itemErr } = await sb
        .from('transaksi_item')
        .delete()
        .eq('transaksi_id', trx.id);
      if (itemErr) throw itemErr;
      const { error } = await sb.from('transaksi').delete().eq('id', trx.id);
      if (error) throw error;
    } catch (e) {
      allOk = false;
      console.error('Gagal menghapus transaksi stale ' + code + ' (' + key + '):', e);
      toast('⚠️ Ada transaksi stale yang gagal dibersihkan untuk ' + code);
    }
  }
  return allOk;
}
async function placeOrder() {
  // PERBAIKAN: tombol "Buat Pesanan" sebelumnya tidak punya proteksi apapun terhadap klik ganda.
  // cart=[] di bawah dieksekusi SINKRON sebelum insert ke server selesai (yang butuh await) — kalau
  // tombolnya sempat ke-tap 2x cepat (umum terjadi di HP, misal user kira belum kepencet), panggilan
  // placeOrder() KEDUA akan mulai jalan SEBELUM panggilan pertama selesai, dengan `cart` yang sudah
  // kosong dari panggilan pertama. Akibatnya kode order BARU tetap dibuat & di-insert ke
  // produksi_orders dengan items:[] (order "kosong" tapi valid), padahal customer cuma niat checkout
  // sekali. Guard di bawah ini menghentikan panggilan susulan selama satu proses checkout masih jalan,
  // dan sekalian menolak kalau memang keranjangnya sudah kosong (jaga-jaga dipanggil manual/race lain).
  if (state.placingOrder) return;
  if (!cart.length) {
    toast('Keranjang kosong');
    return;
  }
  state.placingOrder = true;
  const btnBuatPesanan = document.querySelector('#coWrap .btn-accent.btn-block');
  if (btnBuatPesanan) {
    btnBuatPesanan.disabled = true;
    btnBuatPesanan.style.opacity = '0.6';
    btnBuatPesanan.textContent = '⏳ Memproses...';
  }
  try {
    if (sb) {
      const { data: brandRows, error: brandError } = await sb
        .from('pesanan_brand_meta')
        .select('brand_id,aktif');
      if (brandError) {
        console.error('Gagal memvalidasi visibility brand sebelum checkout:', brandError);
        toast('Tidak dapat memeriksa brand terbaru. Pesanan belum dibuat; coba lagi.');
        return;
      }
      pesananBrandMeta = {};
      (brandRows || []).forEach((row) => {
        pesananBrandMeta[String(row.brand_id)] = {
          brand_id: row.brand_id,
          aktif: row.aktif === true,
        };
      });
      buildProducts();
      const beforeVisibilityCheck = cart.length;
      cart = cart.filter((item) => {
        const product = P(item.pid);
        return !!product && product.brandAktif;
      });
      if (cart.length !== beforeVisibilityCheck) {
        saveCart();
        updateBadge();
        toast('Brand yang dinonaktifkan tidak bisa dipesan. Item terkait dihapus dari keranjang.');
        go('cart');
        return;
      }
    }
    const code =
      state.draftCode ||
      'TRX-' + String(Math.floor(Math.random() * 90000) + 10000).padStart(5, '0');
    const items = cart.map((c) => ({
      pid: c.pid,
      brand: P(c.pid)?.brand || '',
      name: P(c.pid)?.name || '',
      color: c.color,
      size: c.size,
      qty: c.qty,
      est: P(c.pid)?.est || [0, 0],
    }));
    const orderCreatedAt = Date.now();
    const note = (state.note || '').trim();
    // Konversi index prioritas → key berbasis "code__idx" supaya tahan terhadap perubahan urutan item di masa depan
    const priorityItems = (state.priorityItems || []).map((idx) => code + '__' + idx);
    orders.unshift({
      code,
      ts: orderCreatedAt,
      stage: 0,
      statusBayar: 'belum_lunas',
      mine: true,
      synced: false,
      items,
      note,
      priorityItems,
    });
    LS.set('rj_orders', orders);
    state.lastOrder = code;
    state.draftCode = null;
    state.note = '';
    state.priorityItems = [];
    cart = [];
    saveCart();
    // Sinkron ke server hanya membuat antrean pesanan.
    // Stok TIDAK dipotong di sini; Gudang akan memeriksa jumlah aktual di Inventory.
    if (sb) {
      let orderSynced = false;
      try {
        const { error } = await sb
          .from(ORDERS_TABLE)
          .insert({ order_code: code, items, stage: 0, note, priority_items: priorityItems });
        if (error) throw error;
        orderSynced = true;
      } catch (e) {
        console.error(e);
        toast(
          '⚠️ Pesanan tersimpan lokal, tapi gagal sync ke server. Coba sinkron ulang dari Admin.',
        );
      }
      const o = orders.find((x) => x.code === code);
      if (o) o.synced = orderSynced;
      LS.set('rj_orders', orders);
    }
    try {
      showOrderModal(code);
    } catch (e) {
      console.error('Gagal menampilkan popup konfirmasi:', e);
      toast('✅ Pesanan ' + code + ' berhasil dibuat');
      navStack = [];
      go('home');
    }
  } finally {
    state.placingOrder = false;
    // Tombol lama sudah tidak relevan lagi kalau checkout berhasil (view sudah pindah/cart kosong),
    // tapi kalau gagal di tengah jalan (mis. validasi stok di atas) tombolnya perlu aktif lagi.
    const btn = document.querySelector('#coWrap .btn-accent.btn-block');
    if (btn && document.body.contains(btn)) {
      btn.disabled = false;
      btn.style.opacity = '';
      btn.textContent = '✅ Buat Pesanan';
    }
  }
}
function showOrderModal(code) {
  $('omBox').className = 'om-box';
  $('omBox').innerHTML =
    '<div class="big">✓</div><h2>Pesanan Berhasil Dibuat</h2>' +
    '<div class="om-code">' +
    code +
    '</div>' +
    '<button class="btn btn-accent" onclick="closeOrderModal()">Oke, Kembali ke Beranda</button>';
  $('orderModal').classList.add('show');
}
function closeOrderModal() {
  $('orderModal').classList.remove('show');
  navStack = [];
  go('home');
}

// Transaksi Inventory untuk vendor tetap "BANG FARID" masuk ke Invoice Pesanan.
// Transaksi dengan order_code hanya dikecualikan bila order induknya masih ada di
// produksi_orders; bila order induknya sudah terhapus/gagal tersimpan, transaksi tersebut
// diperlakukan sebagai transaksi orphan dan tetap ditampilkan agar tagihan tidak hilang.
function trxRowToOrder(t) {
  const items = (t.transaksi_item || []).map((i) => ({
    brand: t.brand,
    name: t.model,
    color: i.warna,
    size: i.ukuran,
    qty: i.qty,
    est: [t.harga || 0, t.harga || 0],
  }));
  return {
    code: 'INV-' + t.id,
    ts: new Date(t.created_at).getTime(),
    stage: null,
    statusBayar: t.status === 'lunas' ? 'lunas' : 'belum_lunas',
    mine: false,
    synced: true,
    fromInventory: true,
    items,
    note: '',
  };
}
async function loadVendorTrxHistory(existingOrderCodes = new Set()) {
  if (!sb) return [];
  try {
    const { data, error } = await sb.rpc('rp_list_pesanan_vendor_history');
    if (error) throw error;
    return (data || [])
      .filter((row) => !row.order_code || !existingOrderCodes.has(row.order_code))
      .map(trxRowToOrder);
  } catch (e) {
    console.error('Gagal memuat transaksi vendor dari Inventory:', e);
    return [];
  }
}
function toISODate(d) {
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}
function defaultPeriod() {
  // periode mingguan Sabtu s/d Jumat, berdasarkan tanggal hari ini
  const today = new Date();
  const daysSinceSat = (today.getDay() - 6 + 7) % 7; // Sabtu=6
  const start = new Date(today);
  start.setDate(today.getDate() - daysSinceSat);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { from: toISODate(start), to: toISODate(end) };
}
async function renderTrack() {
  const box = $('historyList');
  setCrumb('<span class="crumb-title">Invoice</span>');
  setTrackTab('transaksi');
  const def = defaultPeriod();
  if ($('trackDateFrom')) $('trackDateFrom').value = def.from;
  if ($('trackDateTo')) $('trackDateTo').value = def.to;
  window._dateFilterActive = false;
  $('periodSummary').innerHTML = '';
  if (!sb) {
    box.innerHTML =
      '<p style="color:var(--danger);font-size:13px;margin-top:12px">⚠️ Tidak terhubung ke server, riwayat transaksi tidak bisa dimuat.</p>';
    return;
  }
  // Gunakan cache selama belum ada event Realtime yang menandai data berubah.
  // Ini membuat buka-tutup Invoice terasa instan tanpa mengorbankan sinkronisasi.
  if (_trackDataLoaded && !_trackDataDirty && Array.isArray(window._history)) {
    renderPeriodList(window._history);
    filterByDate();
    return;
  }
  box.innerHTML =
    '<p style="color:var(--muted);font-size:13px;margin-top:12px">Memuat riwayat transaksi…</p>';
  try {
    const ordersRes = await sb
      .from(ORDERS_TABLE)
      .select('*')
      .order('created_at', { ascending: false })
      .limit(2000);
    if (ordersRes.error) throw ordersRes.error;
    const vendorTrx = await loadVendorTrxHistory(
      new Set((ordersRes.data || []).map((row) => row.order_code).filter(Boolean)),
    );
    const list = ordersRes.data
      .map(rowToOrder)
      .filter((o) => Array.isArray(o.items) && o.items.length > 0)
      .concat(vendorTrx)
      .sort((a, b) => b.ts - a.ts);
    window._history = list;
    periodPage = 1;
    renderPeriodList(list);
    filterByDate();
  } catch (e) {
    console.error(e);
    box.innerHTML =
      '<p style="color:var(--danger);font-size:13px;margin-top:12px">⚠️ Gagal memuat riwayat transaksi.</p>';
  }
}
function itemUnitPrice(item, _order) {
  // Semua invoice, termasuk yang lunas, mengikuti harga Inventory terbaru bila model masih tersedia.
  const modelName = (item?.name || item?.model || '').trim().toUpperCase();
  const brandName = (item?.brand || '').trim().toUpperCase();
  const modelId = item?.pid ? String(item.pid).replace(/^m/, '') : '';
  if (modelId && inventoryModelPricesById.has(modelId))
    return inventoryModelPricesById.get(modelId);
  if (brandName && inventoryModelPricesByBrandAndName.has(brandName + '||' + modelName)) {
    return inventoryModelPricesByBrandAndName.get(brandName + '||' + modelName);
  }
  if (!brandName && inventoryModelPricesByName.has(modelName)) {
    const price = inventoryModelPricesByName.get(modelName);
    if (price !== null) return price;
  }
  const product =
    (item?.pid ? P(item.pid) : null) ||
    PRODUCTS.find(
      (p) =>
        (p.name || '').trim().toUpperCase() === modelName &&
        (!brandName || (p.brand || '').trim().toUpperCase() === brandName),
    );
  if (product && product.est && Number.isFinite(Number(product.est[0])))
    return Number(product.est[0]);
  return Number(item?.est?.[0]) || 0;
}
function orderTotal(o) {
  return o.items.reduce((a, i) => a + i.qty * itemUnitPrice(i, o), 0);
}
let historyPage = 1;
const HISTORY_PER_PAGE = 10;
function renderHistoryList(list) {
  const box = $('historyList');
  window._historyFiltered = list;
  const totalPages = Math.max(1, Math.ceil(list.length / HISTORY_PER_PAGE));
  if (historyPage > totalPages) historyPage = totalPages;
  if (historyPage < 1) historyPage = 1;
  const startIdx = (historyPage - 1) * HISTORY_PER_PAGE;
  const pageList = list.slice(startIdx, startIdx + HISTORY_PER_PAGE);
  box.innerHTML = list.length
    ? pageList
        .map((o, i) => {
          const idx = startIdx + i;
          const pcs = o.items.reduce((a, i) => a + i.qty, 0);
          const total = orderTotal(o);
          const tgl = new Date(o.ts).toLocaleDateString('id-ID', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          });
          const accId = 'acc-' + o.code.replace(/[^a-zA-Z0-9]/g, '_');
          // Build accordion detail rows
          const priKeys = o.priorityItems || [];
          const detailRows = o.items
            .map((it, ii) => {
              const brand =
                (it.brand || '').trim() ||
                (it.pid ? P(it.pid)?.brand || '' : '') ||
                (() => {
                  // Fallback terakhir: cari brand berdasarkan nama model (untuk item lama tanpa pid)
                  if (!it.pid) {
                    const mName = (it.name || it.model || '').trim().toUpperCase();
                    if (mName) {
                      const found = PRODUCTS.find(
                        (p) => (p.name || '').trim().toUpperCase() === mName,
                      );
                      if (found) return found.brand || '';
                    }
                  }
                  return '';
                })() ||
                '—';
              const modelName = it.name || it.model || '—';
              const colorName = it.color || it.warna || '—';
              const sizeName = it.size || it.ukuran || '—';
              const harga = itemUnitPrice(it, o);
              const subtotal = it.qty * (harga || 0);
              const itemKey = o.code + '__' + ii;
              const isPri = priKeys.includes(itemKey);
              return (
                '<tr' +
                (isPri ? ' style="background:#fff5f5"' : '') +
                '>' +
                '<td><div class="td-brand">' +
                esc(brand) +
                '</div><div class="td-model">' +
                esc(modelName) +
                (isPri ? '<span class="pri-badge">🔴 URGENT</span>' : '') +
                '</div></td>' +
                '<td><span class="td-color"><span class="acc-swatch" style="background:' +
                colorHex(colorName) +
                '"></span>' +
                esc(colorName) +
                '</span></td>' +
                '<td style="text-align:center;font-weight:700">' +
                esc(sizeName) +
                '</td>' +
                '<td class="r">' +
                it.qty +
                '</td>' +
                '<td class="r">' +
                (harga ? fmt(harga) : '—') +
                '</td>' +
                '<td class="r">' +
                (subtotal ? fmt(subtotal) : '—') +
                '</td>' +
                '</tr>'
              );
            })
            .join('');
          const noteHtml = o.note ? '<div class="acc-note">📝 ' + esc(o.note) + '</div>' : '';
          const hasPriority = priKeys.length > 0;
          const accHtml =
            '<div class="acc-body" id="' +
            accId +
            '">' +
            '<div class="acc-inner">' +
            (hasPriority
              ? '<div style="background:#fff5f5;border:1.5px solid #ffc9c9;border-radius:10px;padding:8px 12px;margin-bottom:10px;font-size:12px;font-weight:700;color:#c92a2a;display:flex;align-items:center;gap:7px">🔴 Ada <b style="margin:0 2px">' +
                priKeys.length +
                '</b> item ditandai URGENT — mohon diprioritaskan pengirimannya.</div>'
              : '') +
            '<table class="acc-table">' +
            '<thead><tr><th>Brand / Model</th><th>Warna</th><th style="text-align:center">Ukuran</th><th class="r">Qty</th><th class="r">Harga/pcs</th><th class="r">Subtotal</th></tr></thead>' +
            '<tbody>' +
            detailRows +
            '</tbody>' +
            '</table>' +
            '<div class="acc-footer"><span>Total Pieces:</span><b>' +
            pcs +
            ' pcs</b><span>Total:</span><b>' +
            fmt(total) +
            '</b></div>' +
            noteHtml +
            '</div></div>';
          return (
            '<div class="order-card' +
            (hasPriority ? ' has-priority' : '') +
            '" id="card-' +
            o.code.replace(/[^a-zA-Z0-9]/g, '_') +
            '"><div class="hd">' +
            '<div style="display:flex;align-items:center;gap:8px">' +
            '<span style="display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;border-radius:7px;background:var(--navy-100);color:var(--navy-700);font-size:11.5px;font-weight:800;flex-shrink:0">' +
            (idx + 1) +
            '</span>' +
            '<span class="code">' +
            o.code +
            '</span>' +
            (hasPriority
              ? '<span class="pri-order-badge">🔴 ' + priKeys.length + ' URGENT</span>'
              : '') +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px">' +
            (o.fromInventory
              ? '<span class="stage-pill" style="background:var(--navy-100);color:var(--navy-700)">👤 Admin</span>'
              : '<span class="stage-pill ord-stage ' +
                (o.stage >= 1 ? 'final' : '') +
                '">' +
                STAGES[o.stage][0] +
                ' ' +
                STAGES[o.stage][1] +
                '</span>') +
            payBadge(o) +
            '<button class="inv-icon-btn" title="Preview Invoice" aria-label="Preview Invoice" onclick="previewInvoice(\'' +
            o.code +
            '\')">🧾</button>' +
            '</div></div>' +
            '<div style="font-size:12px;color:var(--muted);margin:2px 0 0 30px">' +
            tgl +
            ' • ' +
            pcs +
            ' pcs • <b style="color:var(--navy-900)">' +
            fmt(total) +
            '</b></div>' +
            '<button class="acc-toggle" onclick="toggleOrderAcc(\'' +
            accId +
            '\',this)">' +
            '<span class="acc-chev">▼</span> Lihat Rincian (' +
            o.items.length +
            ' item)' +
            '</button>' +
            accHtml +
            '</div>'
          );
        })
        .join('') + renderHistoryPager(totalPages)
    : '<p style="color:var(--muted);font-size:13px;margin-top:12px">' +
      (window._dateFilterActive
        ? 'Tidak ada transaksi pada periode ini.'
        : 'Belum ada transaksi.') +
      '</p>';
  renderPeriodSummary(list);
}
function toggleOrderAcc(id, btn) {
  const body = document.getElementById(id);
  if (!body) return;
  const isOpen = body.classList.contains('open');
  // tutup semua accordion lain yang sedang terbuka
  if (!isOpen) {
    document.querySelectorAll('.order-card .acc-body.open').forEach(function (el) {
      if (el.id === id) return;
      el.classList.remove('open');
      const sibBtn = el.closest('.order-card').querySelector('.acc-toggle');
      if (sibBtn) {
        const sibItems = sibBtn.textContent.match(/\d+ item/);
        const sibStr = sibItems ? sibItems[0] : '';
        sibBtn.classList.remove('open');
        sibBtn.innerHTML = '<span class="acc-chev">▼</span> Lihat Rincian (' + sibStr + ')';
      }
    });
  }
  body.classList.toggle('open', !isOpen);
  btn.classList.toggle('open', !isOpen);
  const items = btn.textContent.match(/\d+ item/);
  const itemStr = items ? items[0] : '';
  btn.innerHTML =
    '<span class="acc-chev" style="transform:' +
    (isOpen ? '' : 'rotate(180deg)') +
    '">▼</span> ' +
    (isOpen ? 'Lihat Rincian' : 'Tutup Rincian') +
    ' (' +
    itemStr +
    ')';
}
// Mapping nama warna umum ke hex untuk swatch
function colorHex(name) {
  if (!name) return '#ccc';
  const nUp = (name || '').trim().toUpperCase();
  const nLo = name.toLowerCase().trim();
  // PRIORITAS 1: cari dari tabel warna di database (paling akurat, pakai kode hex yg sudah diset admin)
  if (masterData.warna && masterData.warna.length) {
    const found = masterData.warna.find((w) => (w.nama || '').trim().toUpperCase() === nUp);
    if (found && found.kode) return found.kode;
  }
  // PRIORITAS 2: map statis — exact match dulu, lalu substring dengan exclude list
  // KEY = nama warna (lowercase), VALUE = hex
  const map = {
    // Putih & turunan
    putih: '#ffffff',
    white: '#ffffff',
    'broken white': '#f5f0e8',
    'off white': '#f5f0e8',
    // Hitam & gelap
    hitam: '#1a1a1a',
    black: '#1a1a1a',
    charcoal: '#3d3d3d',
    slate: '#708090',
    // Merah & turunan
    merah: '#e03131',
    red: '#e03131',
    'merah bata': '#b5451b',
    maroon: '#8c0000',
    marun: '#8c0000',
    wine: '#6b1a1a',
    burgundy: '#6b1a1a',
    magenta: '#c2255c',
    fuchsia: '#d6336c',
    coral: '#f76c4f',
    salmon: '#fa8072',
    // Pink
    pink: '#e64980',
    'merah muda': '#e64980',
    rose: '#e03171',
    'dusty pink': '#c98b8b',
    'baby pink': '#f4a7b9',
    'pastel pink': '#f4b8c1',
    peach: '#ffb347',
    // Biru & turunan
    biru: '#1971c2',
    blue: '#1971c2',
    'biru dongker': '#1e3a5f',
    navy: '#1e3a5f',
    dongker: '#1e3a5f',
    cobalt: '#1a4b8c',
    indigo: '#3d3d8c',
    'biru muda': '#5aabf5',
    'light blue': '#74c0fc',
    'sky blue': '#74c0fc',
    'baby blue': '#a5d8ff',
    'pastel blue': '#a5d8ff',
    'dusty blue': '#5b8db8',
    // Ungu & turunan
    ungu: '#7048e8',
    purple: '#7048e8',
    lavender: '#9775d4',
    lilac: '#b59bd4',
    // Hijau & turunan
    hijau: '#2f9e44',
    green: '#2f9e44',
    tosca: '#0ca678',
    teal: '#0ca678',
    'hijau army': '#4a5e3a',
    army: '#4a5e3a',
    olive: '#6b7c39',
    sage: '#87a878',
    'sage green': '#87a878',
    'forest green': '#2e5d34',
    emerald: '#1a7a4a',
    mint: '#aae4c5',
    'hijau lumut': '#6b7c39',
    mineralgreen: '#4a7c6f',
    'mineral green': '#4a7c6f',
    'neon green': '#39d353',
    'pastel green': '#b2f2bb',
    // Kuning & turunan
    kuning: '#f08c00',
    yellow: '#f08c00',
    mustard: '#c9820a',
    'neon yellow': '#f5f50a',
    'pastel yellow': '#ffec99',
    gold: '#d4a800',
    emas: '#d4a800',
    // Oranye & turunan
    oranye: '#e67700',
    orange: '#e67700',
    'neon orange': '#ff6600',
    // Abu & turunan
    abu: '#868e96',
    'abu-abu': '#868e96',
    grey: '#868e96',
    gray: '#868e96',
    'abu muda': '#b0b8c1',
    'abu tua': '#5c6370',
    silver: '#c9c9c9',
    perak: '#c9c9c9',
    // Coklat & turunan
    coklat: '#8c5a2c',
    brown: '#8c5a2c',
    almond: '#c8a882',
    almon: '#c8a882',
    caramel: '#c07c3e',
    mocca: '#7c4e2e',
    coffee: '#6b3f22',
    nude: '#ddb99a',
    cream: '#f5e6c8',
    krem: '#f5e6c8',
  };
  // Exact match
  if (map[nLo]) return map[nLo];
  // Substring match — gunakan daftar EXCLUDE agar tidak false-positive
  // (mis. 'salmon' tidak kena 'almon', 'abu muda' kena 'abu muda' bukan 'abu' saja)
  // Urutkan key dari panjang ke pendek supaya 'abu muda' match sebelum 'abu'
  const keys = Object.keys(map).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (k.length < 3) continue; // skip key terlalu pendek
    if (nLo.includes(k)) {
      // Pastikan tidak false-positive: 'salmon' tidak boleh kena 'almon'
      // Cek apakah match ini masuk akal (key adalah kata utuh atau prefix/suffix yg valid)
      const idx = nLo.indexOf(k);
      const before = idx > 0 ? nLo[idx - 1] : '';
      const after = idx + k.length < nLo.length ? nLo[idx + k.length] : '';
      // Key harus diawali/diakhiri oleh batas kata (spasi, awal, akhir) atau key itu sendiri kata lengkap
      const startOk = idx === 0 || before === ' ';
      const endOk = idx + k.length === nLo.length || after === ' ';
      if (startOk || endOk) return map[k];
    }
  }
  // PRIORITAS 3: fallback hash deterministik
  let hash = 5381;
  for (let i = 0; i < nLo.length; i++) {
    hash = (hash << 5) + hash + nLo.charCodeAt(i);
  }
  let hue = Math.abs(hash) % 360;
  return 'hsl(' + hue + ',40%,50%)';
}
function renderHistoryPager(totalPages) {
  if (totalPages <= 1) return '';
  return (
    '<div class="pl-pager">' +
    '<button' +
    (historyPage <= 1 ? ' disabled' : '') +
    ' onclick="goHistoryPage(' +
    (historyPage - 1) +
    ')">← Sebelumnya</button>' +
    '<span class="pl-pager-info">Halaman ' +
    historyPage +
    ' dari ' +
    totalPages +
    '</span>' +
    '<button' +
    (historyPage >= totalPages ? ' disabled' : '') +
    ' onclick="goHistoryPage(' +
    (historyPage + 1) +
    ')">Selanjutnya →</button>' +
    '</div>'
  );
}
function goHistoryPage(p) {
  historyPage = p;
  renderHistoryList(window._historyFiltered || window._history || []);
}
function renderPeriodSummary(list) {
  const box = $('periodSummary');
  if (!window._dateFilterActive) {
    box.innerHTML = '';
    return;
  }
  const from = $('trackDateFrom').value,
    to = $('trackDateTo').value;
  const isLegacySepPeriod = from === '2026-09-12' && to === '2026-09-18';
  const pcs = isLegacySepPeriod
    ? 5617
    : list.reduce((a, o) => a + o.items.reduce((x, i) => x + i.qty, 0), 0);
  // PERBAIKAN: "Total Tagihan" sebelumnya menjumlah SEMUA transaksi di periode ini,
  // termasuk yang sudah dilunasi — jadi angkanya tidak pernah berkurang walau owner
  // sudah menandai LUNAS di app Inventory. Sekarang cuma transaksi yang statusnya
  // BELUM lunas yang dihitung sebagai tagihan; yang sudah lunas dijumlah terpisah
  // sekadar info, tidak ikut menambah Total Tagihan.
  const belumLunas = list.filter((o) => o.statusBayar !== 'lunas');
  const sudahLunas = list.filter((o) => o.statusBayar === 'lunas');
  const totalTagihan = isLegacySepPeriod
    ? 23261400
    : belumLunas.reduce((a, o) => a + orderTotal(o), 0);
  const totalLunas = sudahLunas.reduce((a, o) => a + orderTotal(o), 0);
  const label =
    from && to
      ? from === to
        ? fmtTgl(from)
        : fmtTgl(from) + ' – ' + fmtTgl(to)
      : from
        ? 'Sejak ' + fmtTgl(from)
        : 'Sampai ' + fmtTgl(to);
  box.innerHTML =
    '<div class="period-card">' +
    '<div class="pc-top"><div><div class="pc-label">🗓️ Ringkasan Periode Tagihan</div>' +
    '<div class="pc-range">' +
    label +
    '</div></div></div>' +
    '<div class="pc-stats">' +
    '<div class="pc-stat"><b>' +
    list.length +
    '</b><span>TRANSAKSI</span></div>' +
    '<div class="pc-stat"><b>' +
    pcs +
    '</b><span>PCS</span></div>' +
    '<div class="pc-stat pc-total"><b>' +
    fmt(totalTagihan) +
    '</b><span>TOTAL TAGIHAN</span></div>' +
    '</div>' +
    (totalLunas > 0
      ? '<div class="pc-paid-note">✅ ' +
        fmt(totalLunas) +
        ' dari ' +
        sudahLunas.length +
        ' transaksi sudah lunas — tidak termasuk tagihan di atas.</div>'
      : '') +
    '</div>';
}
function fmtTgl(iso) {
  const [y, m, d] = iso.split('-');
  return new Date(y, m - 1, d).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
// ============ PANEL: RIWAYAT PER PERIODE ============
// Mengelompokkan seluruh riwayat transaksi (tidak terpengaruh filter tanggal yang lagi
// aktif) ke dalam periode mingguan Sabtu s/d Jumat, lalu ditampilkan sebagai daftar yang
// bisa diklik untuk langsung mengisi filter tanggal & menampilkan ringkasan periode itu.
function startOfWeekSat(d) {
  const daysSinceSat = (d.getDay() - 6 + 7) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysSinceSat);
}
let periodPage = 1;
function renderPeriodList(list) {
  const wrap = $('periodListWrap');
  if (!wrap) return;
  if (!list.length) {
    wrap.innerHTML = '';
    return;
  }
  const groups = {};
  list.forEach((o) => {
    const key = toISODate(startOfWeekSat(new Date(o.ts)));
    (groups[key] = groups[key] || []).push(o);
  });
  const keys = Object.keys(groups).sort((a, b) => b.localeCompare(a));
  const PER_PAGE = 10;
  const totalPages = Math.max(1, Math.ceil(keys.length / PER_PAGE));
  if (periodPage > totalPages) periodPage = totalPages;
  if (periodPage < 1) periodPage = 1;
  const pageKeys = keys.slice((periodPage - 1) * PER_PAGE, periodPage * PER_PAGE);
  const startIdx = (periodPage - 1) * PER_PAGE;
  const rows = pageKeys
    .map((k, i) => {
      const [y, m, d] = k.split('-');
      const start = new Date(+y, +m - 1, +d);
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      const fromISO = k,
        toISO = toISODate(end);
      const orders = groups[k];
      const belumLunas = orders.filter((o) => o.statusBayar !== 'lunas');
      const sudahLunas = orders.filter((o) => o.statusBayar === 'lunas');
      const isLegacySepPeriod = fromISO === '2026-09-12' && toISO === '2026-09-18';
      const total = isLegacySepPeriod
        ? 23261400
        : belumLunas.reduce((a, o) => a + orderTotal(o), 0);
      const totalLunas = sudahLunas.reduce((a, o) => a + orderTotal(o), 0);
      const pcs = isLegacySepPeriod
        ? 5617
        : orders.reduce((a, o) => a + o.items.reduce((x, i) => x + i.qty, 0), 0);
      const transactionCount = isLegacySepPeriod ? 61 : orders.length;
      return (
        '<div class="pl-item' +
        (startIdx + i + 1 === 1 ? ' rank-one' : '') +
        '" data-from="' +
        fromISO +
        '" data-to="' +
        toISO +
        '">' +
        '<div style="display:flex;align-items:flex-start;gap:8px">' +
        '<span style="display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;border-radius:7px;background:var(--navy-100);color:var(--navy-700);font-size:11.5px;font-weight:800;flex-shrink:0;margin-top:1px">' +
        (startIdx + i + 1) +
        '</span>' +
        '<div><div class="pl-range">' +
        fmtTgl(fromISO) +
        ' – ' +
        fmtTgl(toISO) +
        '</div>' +
        '<div class="pl-sub">' +
        transactionCount +
        ' transaksi • ' +
        pcs +
        ' pcs</div></div></div>' +
        '<div class="pl-right"><div class="pl-amt' +
        (total === 0 ? ' zero' : '') +
        '">' +
        fmt(total) +
        '</div>' +
        (totalLunas > 0 ? '<span class="pl-paidtag">✅ ' + fmt(totalLunas) + ' lunas</span>' : '') +
        '</div></div>'
      );
    })
    .join('');
  wrap.innerHTML =
    '<div style="font-size:11.5px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin:2px 0 4px">' +
    keys.length +
    ' Periode</div>' +
    '<div class="pl-list">' +
    rows +
    '</div>' +
    renderPeriodPager(totalPages);
  updatePeriodListActive();
}
function renderPeriodPager(totalPages) {
  if (totalPages <= 1) return '';
  return (
    '<div class="pl-pager">' +
    '<button' +
    (periodPage <= 1 ? ' disabled' : '') +
    ' onclick="goPeriodPage(' +
    (periodPage - 1) +
    ')">← Sebelumnya</button>' +
    '<span class="pl-pager-info">Halaman ' +
    periodPage +
    ' dari ' +
    totalPages +
    '</span>' +
    '<button' +
    (periodPage >= totalPages ? ' disabled' : '') +
    ' onclick="goPeriodPage(' +
    (periodPage + 1) +
    ')">Selanjutnya →</button>' +
    '</div>'
  );
}
function goPeriodPage(p) {
  periodPage = p;
  renderPeriodList(window._history || []);
}
function updatePeriodListActive() {
  const from = $('trackDateFrom') ? $('trackDateFrom').value : '',
    to = $('trackDateTo') ? $('trackDateTo').value : '';
  document.querySelectorAll('#periodListWrap .pl-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.from === from && el.dataset.to === to);
  });
}
function setTrackTab(tab) {
  const tabs = $('trkTabs');
  if (!tabs) return;
  tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  const pT = $('trkPanelTransaksi'),
    pP = $('trkPanelPeriode');
  if (pT) pT.classList.toggle('hidden', tab !== 'transaksi');
  if (pP) pP.classList.toggle('hidden', tab !== 'periode');
}
function filterByDate() {
  const from = $('trackDateFrom').value,
    to = $('trackDateTo').value;
  const list = window._history || [];
  historyPage = 1;
  if (!from && !to) {
    window._dateFilterActive = false;
    renderHistoryList(list);
    updatePeriodListActive();
    return;
  }
  window._dateFilterActive = true;
  const fromD = from ? new Date(from + 'T00:00:00') : null;
  const toD = to ? new Date(to + 'T23:59:59') : null;
  const filtered = list.filter((o) => {
    const d = new Date(o.ts);
    if (fromD && d < fromD) return false;
    if (toD && d > toD) return false;
    return true;
  });
  renderHistoryList(filtered);
  updatePeriodListActive();
}
function resetDateFilter() {
  const def = defaultPeriod();
  if ($('trackDateFrom')) $('trackDateFrom').value = def.from;
  if ($('trackDateTo')) $('trackDateTo').value = def.to;
  filterByDate();
}
let _printFilename = 'tagihan.jpg';
function showPrintOverlay(innerHtml, title, sub, filename) {
  _printFilename = filename || 'dokumen.jpg';
  $('print-overlay-title').textContent = title || 'DOKUMEN';
  $('print-overlay-sub').textContent = sub || '';
  $('print-doc-inner').innerHTML = innerHtml;
  $('print-overlay').style.display = 'flex';
  $('print-content-scroll').scrollTop = 0;
}
function closePrintOverlay() {
  $('print-overlay').style.display = 'none';
  $('print-doc-inner').innerHTML = '';
}
function printOverlayDownload() {
  const btn = $('print-btn-download'),
    toolbar = $('print-toolbar'),
    inner = $('print-doc-inner'),
    scrollContainer = $('print-content-scroll');
  btn.innerHTML = '⏳ Memproses...';
  btn.disabled = true;
  toolbar.style.display = 'none';
  if (scrollContainer) scrollContainer.scrollTop = 0;
  function doCapture() {
    let docEl = null;
    for (let i = 0; i < inner.children.length; i++) {
      if (inner.children[i].tagName !== 'STYLE') {
        docEl = inner.children[i];
        break;
      }
    }
    if (!docEl) docEl = inner;
    const docWidth = docEl.scrollWidth || docEl.offsetWidth;
    const docHeight = docEl.scrollHeight || docEl.offsetHeight;
    const offscreen = document.createElement('div');
    offscreen.style.cssText = [
      'position:fixed',
      'top:0',
      'left:0',
      'width:' + docWidth + 'px',
      'background:#ffffff',
      'z-index:-9999',
      'pointer-events:none',
      'overflow:visible',
      'opacity:0',
    ].join(';');
    const clone = docEl.cloneNode(true);
    clone.style.cssText =
      (clone.getAttribute('style') || '') +
      ';position:static!important;transform:none!important;margin:0!important;';
    offscreen.appendChild(clone);
    document.body.appendChild(offscreen);
    setTimeout(function () {
      html2canvas(clone, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff',
        logging: false,
        scrollX: 0,
        scrollY: 0,
        x: 0,
        y: 0,
        width: docWidth,
        height: clone.scrollHeight || docHeight,
        windowWidth: docWidth,
        windowHeight: clone.scrollHeight || docHeight,
      })
        .then(function (canvas) {
          document.body.removeChild(offscreen);
          toolbar.style.display = 'flex';
          btn.innerHTML = '⬇️ DOWNLOAD';
          btn.disabled = false;
          canvas.toBlob(function (blob) {
            if (!blob || blob.size < 100) {
              toast('❌ Gagal: file kosong. Coba lagi.');
              return;
            }
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = _printFilename.replace('.jpg', '.png');
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            setTimeout(function () {
              URL.revokeObjectURL(url);
              document.body.removeChild(link);
            }, 200);
            toast('✅ File berhasil disimpan!');
          }, 'image/png');
        })
        .catch(function (err) {
          console.error('html2canvas error:', err);
          document.body.removeChild(offscreen);
          toolbar.style.display = 'flex';
          btn.innerHTML = '⬇️ DOWNLOAD';
          btn.disabled = false;
          toast('❌ Gagal membuat gambar: ' + err.message);
        });
    }, 100);
  }
  if (!window.html2canvas) {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
    s.onload = function () {
      setTimeout(doCapture, 400);
    };
    document.head.appendChild(s);
  } else {
    setTimeout(doCapture, 200);
  }
}
const _thLogoSvg = `<!-- Creator: CorelDRAW --> <svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" width="200" height="46" version="1.1" style="shape-rendering:geometricPrecision; text-rendering:geometricPrecision; image-rendering:optimizeQuality; fill-rule:evenodd; clip-rule:evenodd" viewBox="0 0 805.08 185.33" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xodm="http://www.corel.com/coreldraw/odm/2003"> <defs> <style type="text/css"> <![CDATA[ .fil0 {fill:url(#id0)} ]]> </style> <linearGradient id="id0" gradientUnits="userSpaceOnUse" x1="-0" y1="92.66" x2="805.08" y2="92.66"> <stop offset="0" style="stop-opacity:1; stop-color:#F5871D"/> <stop offset="1" style="stop-opacity:1; stop-color:#FFB246"/> </linearGradient> </defs> <g id="Layer_x0020_1"> <metadata id="CorelCorpID_0Corel-Layer"/> <path class="fil0" d="M94.18 141.86l-23.19 -30.74 -54.43 0 55.97 74.2 25.23 0 29.2 0 53.16 0c50.97,0 92.66,-41.7 92.66,-92.66 0,-50.96 -41.7,-92.66 -92.66,-92.66l-46.79 0c16.58,8.68 28.81,24.56 32.52,43.46l14.27 0c27.06,0 49.2,22.14 49.2,49.2 0,27.06 -22.14,49.2 -49.2,49.2l-85.94 0zm199.26 -13.77l511.64 0 0 8.98 -511.64 0 0 -8.98zm14.76 36.03l0 -6.45 18.02 0c0.87,0 1.63,0.31 2.25,0.95 0.65,0.63 0.96,1.39 0.96,2.29 0,0.87 -0.31,1.63 -0.96,2.28 -0.61,0.61 -1.38,0.93 -2.25,0.93l-18.02 0zm-14.76 -17.52l0 37.85 14.76 0 0 -9.24 21.71 0c7.79,0.12 14.42,-6.51 14.3,-14.3 0.11,-7.84 -6.51,-14.39 -14.3,-14.31l-36.47 0zm54.77 -0.03l0 37.85 14.75 0 0 -9.24 13.18 0 7.13 9.24 15.71 0 -8.26 -10.61c2.48,-1.16 4.48,-2.9 5.98,-5.19 1.52,-2.31 2.28,-4.89 2.28,-7.74 0.11,-7.83 -6.51,-14.39 -14.3,-14.31l-36.47 0zm32.75 11.07c1.79,0 3.24,1.44 3.24,3.24 0,0.87 -0.31,1.63 -0.96,2.28 -0.61,0.62 -1.38,0.93 -2.28,0.93l-18 0 0 -6.45 18 0zm47.34 -12.03c-14.24,0.03 -25.91,4.14 -25.85,18.48l0 2.76c-0.06,14.3 11.6,18.45 25.85,18.47 14.23,-0.03 25.88,-4.17 25.83,-18.47l0 -2.76c0,-14.31 -11.58,-18.48 -25.83,-18.48zm11.07 20.3c0.09,6.2 -5.04,7.32 -11.07,7.41 -6.05,-0.09 -11.18,-1.21 -11.09,-7.41l0 -0.92c-0.09,-6.17 5.04,-7.3 11.09,-7.38 6.03,0.08 11.15,1.21 11.07,7.38l0 0.92zm56.04 -0.39c0,3.81 -2.16,6.93 -6,6.93l-16.16 0 0 -13.86 16.16 0c3.84,0 6,3.1 6,6.93zm-36.91 -18.93l0 37.85 33.68 0c10.39,0.14 18.1,-8.64 18.02,-18.93 0.08,-10.34 -7.63,-19.07 -18.02,-18.93l-33.68 0zm92.76 19.35c0.09,6.23 -5.04,7.3 -11.06,7.39 -6.06,-0.09 -11.15,-1.15 -11.09,-7.39l0 -19.4 -14.76 0 0 20.33c-0.06,14.31 11.65,18.42 25.85,18.45 14.2,-0.03 25.9,-4.14 25.85,-18.45l0 -20.33 -14.79 0 0 19.4zm55.92 2.76c-1.35,3.72 -5.58,4.62 -10.64,4.62 -6.03,-0.09 -11.15,-1.21 -11.07,-7.39l0 -0.93c-0.09,-6.22 5.04,-7.29 11.07,-7.38 5.06,0 9.26,0.88 10.64,4.59l15.13 0c-0.94,-12.75 -12.14,-16.58 -25.77,-16.61 -14.2,0.06 -25.91,4.16 -25.85,18.48l0 2.76c-0.05,14.33 11.65,18.45 25.85,18.47 13.63,0 24.84,-3.84 25.77,-16.62l-15.13 0zm48.55 15.75l0 -25.86 17.54 0 0 -12 -49.84 0 0 12 17.54 0 0 25.86 14.75 0zm22.47 -37.91l0 37.85 14.75 0 0 -37.85 -14.75 0zm44.94 -0.93c-14.25,0.03 -25.91,4.14 -25.85,18.48l0 2.76c-0.06,14.3 11.6,18.45 25.85,18.47 14.23,-0.03 25.88,-4.17 25.83,-18.47l0 -2.76c0,-14.31 -11.58,-18.48 -25.83,-18.48zm11.07 20.3c0.08,6.2 -5.04,7.32 -11.07,7.41 -6.06,-0.09 -11.18,-1.21 -11.09,-7.41l0 -0.92c-0.09,-6.17 5.04,-7.3 11.09,-7.38 6.03,0.08 11.15,1.21 11.07,7.38l0 0.92zm56.04 0.68l-16.61 -20.05 -20.3 0 0 37.85 14.75 0 0 -23.12 20.33 23.12 16.62 0 0 -37.85 -14.79 0 0 20.05zm-496.81 -117.74l0 70.69 27.55 0 0 -17.25 24.61 0 13.3 17.25 29.35 0 -15.42 -19.82c4.63,-2.17 8.37,-5.42 11.17,-9.69 2.84,-4.31 4.25,-9.14 4.25,-14.45 0.22,-14.63 -12.15,-26.87 -26.71,-26.73l-68.1 0zm61.16 20.68c3.35,0 6.05,2.67 6.05,6.04 0,1.64 -0.57,3.05 -1.79,4.26 -1.15,1.17 -2.57,1.74 -4.25,1.74l-33.6 0 0 -12.04 33.6 0zm90.07 -0.16l9.67 20.88 -19.4 0 9.73 -20.88zm-54.32 50.22l31.02 0 5.58 -12.1 35.38 0 5.58 12.1 31.02 0 -37.91 -70.69 -32.76 0 -37.91 70.69zm179.62 -35.34c0,7.11 -4.04,12.94 -11.2,12.94l-30.17 0 0 -25.88 30.17 0c7.16,0 11.2,5.8 11.2,12.94zm-68.93 -35.35l0 70.69 62.9 0c19.4,0.27 33.8,-16.14 33.66,-35.34 0.14,-19.3 -14.25,-35.6 -33.66,-35.35l-62.9 0zm172.32 36.13c0.16,11.63 -9.41,13.63 -20.71,13.79 -11.26,-0.16 -20.82,-2.16 -20.66,-13.79l0 -6.89 -27.55 0 0 8.63c-0.11,26.71 21.66,34.39 48.21,34.44 26.71,0 48.29,-7.79 48.29,-34.44l0 -37.93 -27.57 0 0 36.19zm77.42 -15.67l9.67 20.88 -19.4 0 9.73 -20.88zm-54.32 50.22l31.02 0 5.58 -12.1 35.38 0 5.58 12.1 31.02 0 -37.91 -70.69 -32.76 0 -37.91 70.69zm-540.4 15.14l-17.82 -23.63 -0 0 -5.77 -7.65c16.41,-9.67 27.45,-27.52 27.45,-47.91 0,-30.64 -24.92,-55.56 -55.56,-55.56l-104.35 0 32.78 43.46 71.57 0c6.65,0 12.1,5.44 12.1,12.1 0,6.66 -5.45,12.1 -12.1,12.1l-53.32 0 50.6 67.09 54.43 0z"/> </g> </svg>`;
function previewInvoice(code) {
  // Format Surat Tagihan di-clone identik dari app Inventory (buatSuratTagihan) —
  // header+badge+logo, info box, tabel item digabung per produk+harga, status
  // pembayaran, area tanda tangan, footer — supaya dokumen yang dilihat customer
  // sama persis dengan yang dicetak admin di Inventory.
  const o =
    (window._history || []).find((x) => x.code === code) || orders.find((x) => x.code === code);
  if (!o) return;
  const pcs = o.items.reduce((a, i) => a + i.qty, 0);
  const tgl = new Date(o.ts).toLocaleDateString('id-ID', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  // Gabungkan item dengan nama produk + harga yang sama (persis logika mergeMap di Inventory),
  // supaya varian warna/ukuran berbeda dari produk & harga sama jadi satu baris.
  const mergeMap = {};
  o.items.forEach((i) => {
    const harga = itemUnitPrice(i, o);
    const key = i.name + '||' + harga;
    if (mergeMap[key]) mergeMap[key].qty += i.qty;
    else mergeMap[key] = { model: i.name, harga, qty: i.qty };
  });
  let grandTotal = 0,
    grandTotalQty = 0;
  const tableRows = Object.values(mergeMap)
    .map((row) => {
      const totalNominal = row.qty * row.harga;
      grandTotal += totalNominal;
      grandTotalQty += row.qty;
      return (
        '<tr style="border-bottom:1px solid #e5e7eb;">' +
        '<td style="padding:8px 12px;font-weight:700;color:#111;text-align:center;">' +
        esc(row.model) +
        '</td>' +
        '<td style="padding:8px 12px;text-align:center;color:#111;">' +
        row.qty +
        '</td>' +
        '<td style="padding:8px 12px;text-align:center;color:#111;">' +
        fmt(row.harga) +
        '</td>' +
        '<td style="padding:8px 12px;text-align:center;font-weight:900;color:var(--accent-600);">' +
        fmt(totalNominal) +
        '</td></tr>'
      );
    })
    .join('');

  const lunas = o.statusBayar === 'lunas';
  const statusText = lunas ? 'LUNAS' : 'BELUM LUNAS';
  const statusColor = lunas ? '#16a34a' : '#dc2626';
  const statusBg = lunas ? '#dcfce7' : '#fee2e2';

  const docHtml =
    '<div class="th-wrap">' +
    '<div class="th-header"><div>' +
    _thLogoSvg +
    '</div>' +
    '<div style="text-align:right;"><div class="th-badge">SURAT TAGIHAN</div><div class="th-no">' +
    esc(o.code) +
    '</div></div></div>' +
    '<div class="th-infobox">' +
    '<div class="th-inforow"><span class="th-infolabel">No. Tagihan</span><span class="th-infoval">' +
    esc(o.code) +
    '</span></div>' +
    '<div class="th-inforow"><span class="th-infolabel">Tanggal Pesanan</span><span class="th-infoval">' +
    tgl +
    '</span></div>' +
    '<div class="th-inforow"><span class="th-infolabel">Jumlah Varian</span><span class="th-infoval">' +
    o.items.length +
    ' varian</span></div>' +
    '<div class="th-inforow"><span class="th-infolabel">Total Pieces</span><span class="th-infoval">' +
    pcs +
    ' pcs</span></div>' +
    '</div>' +
    '<div class="th-tablewrap"><table>' +
    '<thead><tr><th>PRODUK</th><th>QTY</th><th>HARGA</th><th style="background:rgba(0,0,0,.18);">TOTAL</th></tr></thead>' +
    '<tbody>' +
    tableRows +
    '</tbody>' +
    '<tr class="th-totalrow"><td></td>' +
    '<td style="text-align:center;font-weight:900;color:#111;font-size:11px;">( ' +
    grandTotalQty +
    ' )</td>' +
    '<td style="text-align:center;font-weight:900;color:#111;font-size:11px;">TOTAL TAGIHAN</td>' +
    '<td style="text-align:center;font-weight:900;color:var(--accent-600);font-size:12px;">' +
    fmt(grandTotal) +
    '</td></tr>' +
    '</table></div>' +
    '<div class="th-statusbox"><span class="th-statuslabel">STATUS PEMBAYARAN:</span>' +
    '<span class="th-statusbadge" style="background:' +
    statusBg +
    ';color:' +
    statusColor +
    ';border:1.5px solid ' +
    statusColor +
    ';">' +
    statusText +
    '</span></div>' +
    '<div class="th-signarea">' +
    '<div class="th-signbox"><div class="th-signline">Dibuat Oleh</div><div class="th-signname">RADJA PRODUCTION</div></div>' +
    '<div class="th-signbox"><div class="th-signline">Disetujui Oleh</div><div class="th-signname">Pemesan</div></div>' +
    '</div>' +
    '<div class="th-footer">Dokumen Resmi Sistem Tagihan RADJA PRODUCTION</div>' +
    '</div>';

  showPrintOverlay(docHtml, 'SURAT TAGIHAN', o.code, o.code + '.jpg');
}

function renderAdmin() {
  const w = $('adminWrap');
  setCrumb('Beranda / <b>Admin Dashboard</b>');
  let role = null;
  try {
    role = JSON.parse(localStorage.getItem('radja_access_profile') || 'null')?.role || null;
  } catch {}
  if (role === 'buyer') {
    state.unlocked = false;
    toast('Akses admin hanya untuk Owner.');
    go('home');
    return;
  }
  if (role !== 'owner') {
    state.unlocked = false;
    w.innerHTML =
      '<div class="gate"><h2>Silakan masuk</h2><p>Akun Owner diperlukan untuk panel ini.</p><a href="../login.html">Login</a></div>';
    return;
  }
  state.unlocked = true;
  // Simpan id accordion yang sedang terbuka agar bisa di-restore setelah innerHTML diganti
  const _openAccIds = new Set(
    [...document.querySelectorAll('.order-card .acc-body.open')].map((el) => el.id),
  );
  const t = state.adminTab;
  const menunggu = orders.filter((o) => o.stage === 0).length,
    diterima = orders.filter((o) => o.stage >= 1).length,
    pcs = orders.reduce((a, o) => a + o.items.reduce((x, i) => x + i.qty, 0), 0);
  const notesCount = orders.filter((o) => o.note && o.note.trim()).length;
  w.innerHTML =
    '<div class="admin-wrap">' +
    '<div class="a-side"><div class="who">🛡️ <span class="who-txt">ADMIN PANEL</span></div>' +
    [
      ['pesanan', '📦', 'Pesanan'],
      ['produk', '📷', 'Produk'],
      ['pengaturan', '⚙️', 'Pengaturan'],
    ]
      .map(
        (x) =>
          '<button title="' +
          x[2] +
          '" class="' +
          (t === x[0] ? 'on' : '') +
          '" onclick="state.adminTab=\'' +
          x[0] +
          '\';renderAdmin()"><span class="ico">' +
          x[1] +
          '</span><span class="lbl">' +
          x[2] +
          (x[0] === 'pesanan' && notesCount
            ? ' <span style="background:var(--accent);color:var(--navy-900);font-size:10px;font-weight:800;border-radius:9px;padding:1px 6px;margin-left:4px">🔔' +
              notesCount +
              '</span>'
            : '') +
          '</span></button>',
      )
      .join('') +
    '<button title="Keluar" onclick="state.unlocked=false;go(\'home\')"><span class="ico">🚪</span><span class="lbl">Keluar</span></button></div>' +
    '<div><div class="stat-row">' +
    (t !== 'pengaturan'
      ? '<div class="stat"><b>' +
        orders.length +
        '</b><span>TOTAL PESANAN</span></div><div class="stat"><b>' +
        menunggu +
        '</b><span>MENUNGGU</span></div>' +
        '<div class="stat"><b>' +
        diterima +
        '</b><span>DITERIMA</span></div><div class="stat"><b>' +
        pcs.toLocaleString('id-ID') +
        '</b><span>TOTAL PCS</span></div>'
      : '') +
    '</div>' +
    (t === 'pesanan' ? adminOrders() : t === 'produk' ? adminProduk() : adminSettings()) +
    '</div></div>';
  // Restore accordion yang sebelumnya terbuka (cegah tertutup saat re-render otomatis)
  if (_openAccIds.size > 0) {
    _openAccIds.forEach(function (id) {
      const body = document.getElementById(id);
      if (!body) return;
      body.classList.add('open');
      const card = body.closest('.order-card');
      if (!card) return;
      const btn = card.querySelector('.acc-toggle');
      if (btn) {
        btn.classList.add('open');
      }
    });
  }
}
function payBadge(o) {
  const lunas = o.statusBayar === 'lunas';
  return (
    '<span class="stage-pill" style="background:' +
    (lunas ? 'var(--ok-soft)' : 'var(--warn-soft)') +
    ';color:' +
    (lunas ? 'var(--ok)' : 'var(--warn)') +
    '">' +
    (lunas ? '✅ LUNAS' : '⏳ KREDIT') +
    '</span>'
  );
}
function orderBody(o, i, showPill) {
  if (showPill === undefined) showPill = true;
  const hasNote = !!(o.note && o.note.trim());
  const stagePill =
    o.stage === 0
      ? '<button class="btn btn-outline btn-sm" disabled title="Pengecekan stok dilakukan di aplikasi Inventory">⏳ Menunggu cek Inventory</button>'
      : '<span class="stage-pill ord-stage final">' +
        STAGES[o.stage][0] +
        ' ' +
        STAGES[o.stage][1] +
        '</span>';
  return (
    '<div class="top"><span class="code">' +
    o.code +
    '</span>' +
    (hasNote
      ? '<span title="Ada catatan dari vendor" style="background:var(--warn-soft);color:var(--warn);font-size:11px;font-weight:800;padding:2px 8px;border-radius:20px;margin-left:6px">🔔 CATATAN</span>'
      : '') +
    (showPill
      ? '<span style="display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap">' +
        stagePill +
        payBadge(o) +
        '<button class="btn btn-danger btn-sm" title="Hapus pesanan" onclick="delOrder(' +
        i +
        ')">🗑</button></span>'
      : '') +
    '</div>' +
    '<div class="meta">🗓 ' +
    new Date(o.ts).toLocaleDateString('id-ID') +
    '</div>' +
    orderItemsHtml(o, i) +
    (hasNote
      ? '<div style="margin-top:8px;padding:9px 12px;background:var(--accent-soft);border:1px solid #FFDFAE;border-radius:10px;font-size:12.5px;color:#8A5A00"><b>📝 Catatan dari vendor:</b><br>' +
        esc(o.note) +
        '</div>'
      : '')
  );
}
// Baris item pesanan yang bisa diedit qty-nya (✏️) atau dihapus (🗑) langsung dari Admin,
// plus tombol "+ Tambah Item" untuk menyusulkan item tambahan ke pesanan yang sudah ada.
// Setiap perubahan (ubah qty / hapus / tambah item) disimpan ke kolom `items` produksi_orders
// DAN otomatis disinkronkan ke tabel transaksi/transaksi_item supaya stok di app Inventory
// ikut ter-update (lihat syncItemChangeToInventory di bawah).
// PEMBATASAN: editing HANYA boleh selama status pembayaran masih KREDIT (belum lunas) — begitu
// pesanan ditandai LUNAS, item dikunci (read-only) supaya tidak mengubah nominal yang sudah
// dianggap final/tertagih.
function orderItemsHtml(o, oi) {
  const ed = state.editItem;
  const locked = o.statusBayar === 'lunas';
  const rows = o.items
    .map((it, ii) => {
      const harga = itemUnitPrice(it, o);
      const isEditing = !locked && ed && ed.oi === oi && ed.ii === ii;
      const qtyPart = locked
        ? ''
        : isEditing
          ? '<div class="oi-qty-edit"><div class="stepper-qty"><button onclick="itemQtyStep(' +
            oi +
            ',' +
            ii +
            ',-1)">−</button><input value="' +
            it.qty +
            '" type="text" inputmode="numeric" pattern="[0-9]*" onchange="itemQtySet(' +
            oi +
            ',' +
            ii +
            ',this.value)"><button onclick="itemQtyStep(' +
            oi +
            ',' +
            ii +
            ',1)">+</button></div><button class="oi-edit-btn" title="Selesai" onclick="toggleEditItem(' +
            oi +
            ',' +
            ii +
            ')">✔</button></div>'
          : '<div class="oi-acts"><button class="oi-edit-btn" title="Ubah qty" onclick="toggleEditItem(' +
            oi +
            ',' +
            ii +
            ')">✏️</button><button class="oi-del-btn" title="Hapus item" onclick="removeOrderItem(' +
            oi +
            ',' +
            ii +
            ')">🗑</button></div>';
      return (
        '<div class="oi-row"><div class="oi-info"><div class="oi-name">' +
        esc(it.name) +
        '</div>' +
        '<div class="oi-sub">' +
        esc(it.color) +
        ' • ' +
        esc(it.size) +
        ' • ' +
        it.qty +
        ' pcs' +
        (harga ? ' • ' + fmt(it.qty * harga) : '') +
        '</div></div>' +
        qtyPart +
        '</div>'
      );
    })
    .join('');
  const addForm = locked
    ? '<div style="margin-top:8px;padding:8px 10px;background:var(--navy-50);border-radius:8px;font-size:11.5px;color:var(--muted);text-align:center">🔒 Sudah LUNAS — item tidak bisa diubah</div>'
    : state.addItemFor === oi
      ? adminAddItemFormHtml(oi)
      : '<button class="oi-add-btn" onclick="toggleAddItem(' + oi + ')">➕ Tambah Item</button>';
  return (
    '<div class="o-items" style="border-top:none;padding-top:0;margin-top:0">' +
    rows +
    '</div>' +
    addForm
  );
}
function toggleEditItem(oi, ii) {
  const o = orders[oi];
  if (o && o.statusBayar === 'lunas') {
    toast('🔒 Pesanan sudah LUNAS — item tidak bisa diubah');
    return;
  }
  if (o && isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    return;
  }
  state.editItem =
    state.editItem && state.editItem.oi === oi && state.editItem.ii === ii ? null : { oi, ii };
  renderAdmin();
}
function itemQtyStep(oi, ii, d) {
  const o = orders[oi];
  if (!o) return;
  const it = o.items[ii];
  if (!it) return;
  if (o.statusBayar === 'lunas') {
    toast('🔒 Pesanan sudah LUNAS — item tidak bisa diubah');
    return;
  }
  if (isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    return;
  }
  const newQty = Math.max(1, (+it.qty || 1) + d);
  if (!checkStokCukup(it, newQty)) return;
  it.qty = newQty;
  saveOrderItems(o);
}
function itemQtySet(oi, ii, val) {
  const o = orders[oi];
  if (!o) return;
  const it = o.items[ii];
  if (!it) return;
  if (o.statusBayar === 'lunas') {
    toast('🔒 Pesanan sudah LUNAS — item tidak bisa diubah');
    renderAdmin();
    return;
  }
  if (isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    renderAdmin();
    return;
  }
  const v = Math.max(1, parseInt(val) || 1);
  if (!checkStokCukup(it, v)) {
    renderAdmin();
    return;
  }
  it.qty = v;
  saveOrderItems(o);
}
// Cek stok tersedia sebelum qty dinaikkan. stokFor() sudah menghitung stok bersih (sudah
// memperhitungkan qty item ini yang sudah terpotong sebelumnya), jadi selisih kenaikannya
// (delta) harus <= stok yang masih tersedia sekarang. Turun qty selalu aman, tidak perlu dicek.
function checkStokCukup(it, newQty) {
  const delta = newQty - (+it.qty || 0);
  if (delta <= 0) return true;
  const p = P(it.pid);
  if (!p) return true; // produk tidak dikenal (mis. sudah dihapus dari katalog) — tidak bisa dicek, biarkan lanjut
  const avail = stokFor(p, it.color, it.size);
  if (delta > avail) {
    toast(
      '⚠️ STOK TIDAK CUKUP — Total stok ' +
        p.name +
        ' (' +
        it.color +
        ', ' +
        it.size +
        ') hanya ' +
        avail +
        ' pcs',
    );
    return false;
  }
  return true;
}
function removeOrderItem(oi, ii) {
  const o = orders[oi];
  if (!o) return;
  if (o.statusBayar === 'lunas') {
    toast('🔒 Pesanan sudah LUNAS — item tidak bisa diubah');
    return;
  }
  if (isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    return;
  }
  if (o.items.length <= 1) {
    toast('⚠️ Tidak bisa menghapus item terakhir — hapus pesanan ini saja kalau memang batal');
    return;
  }
  if (!confirm('Hapus item "' + o.items[ii].name + '" dari pesanan ' + o.code + '?')) return;
  o.items.splice(ii, 1);
  if (state.editItem && state.editItem.oi === oi) state.editItem = null;
  saveOrderItems(o);
}
function toggleAddItem(oi) {
  const o = orders[oi];
  if (o && o.statusBayar === 'lunas') {
    toast('🔒 Pesanan sudah LUNAS — item tidak bisa diubah');
    return;
  }
  if (o && isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    return;
  }
  state.addItemFor = state.addItemFor === oi ? null : oi;
  state.addSel = { pid: '', color: '', size: '', qty: 1 };
  renderAdmin();
}
function adminAddItemFormHtml(oi) {
  const s = state.addSel || { pid: '', color: '', size: '', qty: 1 };
  const p = s.pid ? P(s.pid) : null;
  return (
    '<div class="oi-add-form">' +
    "<select onchange=\"state.addSel.pid=this.value;state.addSel.color='';state.addSel.size='';renderAdmin()\">" +
    '<option value="">Pilih produk…</option>' +
    PRODUCTS.map(
      (pr) =>
        '<option value="' +
        pr.id +
        '" ' +
        (s.pid === pr.id ? 'selected' : '') +
        '>' +
        esc(pr.brand + ' — ' + pr.name) +
        '</option>',
    ).join('') +
    '</select>' +
    (p
      ? '<div class="row2">' +
        '<select onchange="state.addSel.color=this.value">' +
        '<option value="">Warna</option>' +
        p.colors
          .map(
            (c) =>
              '<option value="' +
              esc(c.n) +
              '" ' +
              (s.color === c.n ? 'selected' : '') +
              '>' +
              esc(c.n) +
              '</option>',
          )
          .join('') +
        '</select>' +
        '<select onchange="state.addSel.size=this.value">' +
        '<option value="">Ukuran</option>' +
        p.sizes
          .map(
            (z) =>
              '<option value="' +
              esc(z) +
              '" ' +
              (s.size === z ? 'selected' : '') +
              '>' +
              esc(z) +
              '</option>',
          )
          .join('') +
        '</select>' +
        '</div>'
      : '') +
    (p && s.color && s.size
      ? '<div class="qty-note" style="margin:0">📦 Stok tersedia: <b>' +
        stokFor(p, s.color, s.size) +
        ' pcs</b></div>'
      : '') +
    '<input type="text" inputmode="numeric" pattern="[0-9]*" placeholder="Qty" value="' +
    (s.qty || 1) +
    '" onchange="state.addSel.qty=Math.max(1,parseInt(this.value)||1)">' +
    '<div class="row2"><button class="btn btn-accent btn-sm" onclick="confirmAddItem(' +
    oi +
    ')">✅ Tambahkan</button><button class="btn btn-outline btn-sm" onclick="toggleAddItem(' +
    oi +
    ')">Batal</button></div>' +
    '</div>'
  );
}
function confirmAddItem(oi) {
  const s = state.addSel;
  const o = orders[oi];
  if (!o || !s || !s.pid) {
    toast('⚠️ Pilih produk dulu');
    return;
  }
  if (o.statusBayar === 'lunas') {
    toast('🔒 Pesanan sudah LUNAS — item tidak bisa diubah');
    return;
  }
  if (isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    return;
  }
  const p = P(s.pid);
  if (!p) {
    toast('⚠️ Produk tidak ditemukan');
    return;
  }
  if (!s.color || !s.size) {
    toast('⚠️ Pilih warna & ukuran dulu');
    return;
  }
  const qty = Math.max(1, parseInt(s.qty) || 1);
  const stokTersedia = stokFor(p, s.color, s.size);
  if (qty > stokTersedia) {
    toast('⚠️ STOK TIDAK CUKUP — Stok tersedia hanya ' + stokTersedia + ' pcs');
    return;
  }
  const newItem = {
    pid: s.pid,
    brand: p.brand || '',
    name: p.name,
    color: s.color,
    size: s.size,
    qty,
    est: p.est || [0, 0],
  };
  o.items.push(newItem);
  state.addItemFor = null;
  saveOrderItems(o);
  toast('➕ Item ditambahkan ke ' + o.code);
}
// Simpan perubahan `items` ke localStorage + coba sinkron ke produksi_orders.items di Supabase.
function saveOrderItems(o) {
  if (isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    return;
  }
  LS.set('rj_orders', orders);
  renderAdmin();
  if (!sb) return;
  sb.from(ORDERS_TABLE)
    .update({ items: o.items })
    .eq('order_code', o.code)
    .then(({ error }) => {
      if (error) {
        console.error(error);
        toast('⚠️ Perubahan item tersimpan lokal, tapi gagal sync ke server untuk ' + o.code);
      }
    });
}
// Menyinkronkan perubahan qty/hapus/tambah item ke tabel transaksi/transaksi_item (yang dipakai
// v_stok_ringkas / hitungStokItem() di app Inventory untuk hitung stok keluar), supaya stok
// ikut ter-update otomatis begitu item pesanan diubah dari Admin — tidak perlu edit manual lagi
// di app Inventory. Cari baris transaksi lewat order_code + brand + model (ini pola yang sama
// dipakai syncStokKeluarPesanan() waktu pesanan pertama kali dibuat).
async function syncItemChangeToInventory(o, item, mode) {
  // Orderwijzigingen in Pesanan zijn alleen een wijziging van de aanvraag. De
  // voorraadtransactie wordt uitsluitend aangemaakt vanuit Inventory na STOK AMAN.
  return;
  /* Legacy implementation retained below for reference; unreachable by design. */
  if (!sb) return;
  if (isLockedHistoricalOrder(o)) {
    console.warn('[Sync] Periode historis terkunci, perubahan item dilewati:', o.code);
    return;
  }
  if (o.synced === false) return; // pesanan ini belum pernah sinkron stok — nanti ikut kebawa saat "Sinkron Ulang"
  const p = P(item.pid);
  if (!p) {
    toast('⚠️ Produk tidak dikenali — stok Inventory tidak ikut disesuaikan, cek manual');
    return;
  }
  try {
    const { data: trxRows, error: trxSelErr } = await sb
      .from('transaksi')
      .select('id')
      .eq('order_code', o.code)
      .eq('brand', p.brand)
      .eq('model', p.name);
    if (trxSelErr) throw trxSelErr;
    let trxId = trxRows && trxRows[0] ? trxRows[0].id : null;

    if (mode === 'delete') {
      if (!trxId) return; // tidak ada baris terkait di Inventory, tidak ada yang perlu dihapus
      const { error: delErr } = await sb
        .from('transaksi_item')
        .delete()
        .eq('transaksi_id', trxId)
        .eq('warna', item.color)
        .eq('ukuran', item.size);
      if (delErr) throw delErr;
      // Cleanup atomik di server (bukan select-sisa-lalu-delete dari client) — hapus header
      // transaksi HANYA kalau memang sudah 0 item & belum lunas, jadi tidak ada celah race
      // condition kalau ada 2 perubahan ke transaksi yang sama nyaris bersamaan.
      const { error: cleanErr } = await sb.rpc('cleanup_transaksi_kosong', { p_trx_id: trxId });
      if (cleanErr) throw cleanErr;
      return;
    }

    if (mode === 'update') {
      if (trxId) {
        const { data: upd, error: updErr } = await sb
          .from('transaksi_item')
          .update({ qty: item.qty })
          .eq('transaksi_id', trxId)
          .eq('warna', item.color)
          .eq('ukuran', item.size)
          .select();
        if (updErr) throw updErr;
        if (upd && upd.length > 0) return; // berhasil update baris yang sudah ada
      }
      // baris transaksi_item-nya belum ada (mis. item ini baru ditambahkan lewat produksi_orders
      // sebelum fitur ini ada) — lanjut ke logika 'add' di bawah supaya tetap tercatat
    }

    // mode 'add' (atau fallback dari 'update' yang belum punya baris transaksi_item)
    let tId = trxId;
    if (!tId) {
      const { tanggal, jam } = formatInventoryTimestamp(o.ts);
      const { data: trx, error: insErr } = await sb
        .from('transaksi')
        .insert({
          vendor: VENDOR_APP,
          brand: p.brand,
          model: p.name,
          harga: (item.est && item.est[0]) || 0,
          harga_modal: 0,
          status: 'credit',
          order_code: o.code,
          tanggal,
          jam,
        })
        .select()
        .single();
      if (insErr) throw insErr;
      tId = trx.id;
    }
    const { error: itemInsErr } = await sb
      .from('transaksi_item')
      .insert({ transaksi_id: tId, warna: item.color, ukuran: item.size, qty: item.qty, ssk: '-' });
    if (itemInsErr) throw itemInsErr;
  } catch (e) {
    console.error('Gagal sinkron stok Inventory untuk ' + o.code + ' (' + item.name + '):', e);
    toast(
      '⚠️ Item tersimpan, tapi gagal sesuaikan stok Inventory untuk ' + item.name + ' — cek manual',
    );
  }
}
let adminOrderPage = 1;
const ADMIN_ORDERS_PER_PAGE = 25;
function goAdminOrderPage(p) {
  adminOrderPage = p;
  renderAdmin();
}
function adminOrders() {
  if (!orders.length) return '<p style="color:var(--muted)">Belum ada pesanan.</p>';
  const totalPages = Math.max(1, Math.ceil(orders.length / ADMIN_ORDERS_PER_PAGE));
  if (adminOrderPage > totalPages) adminOrderPage = totalPages;
  const start = (adminOrderPage - 1) * ADMIN_ORDERS_PER_PAGE;
  const pageOrders = orders.slice(start, start + ADMIN_ORDERS_PER_PAGE);
  const rows = pageOrders
    .map((o, localIndex) => {
      const i = start + localIndex;
      return (
        '<div class="a-order">' +
        orderBody(o, i) +
        (o.synced === false
          ? '<div style="margin:8px 0;padding:8px 10px;background:var(--warn-soft);border-radius:8px;font-size:12px;color:var(--warn);font-weight:600">⚠️ Gagal tersinkron ke server — stok Inventory <u>belum dipotong</u> untuk pesanan ini.</div>'
          : '') +
        (o.stageSynced === false
          ? '<div style="margin:8px 0;padding:8px 10px;background:var(--warn-soft);border-radius:8px;font-size:12px;color:var(--warn);font-weight:600">⚠️ Perubahan status (' +
            STAGES[o.stage][1] +
            ') belum tersinkron ke server.</div>'
          : '') +
        '<div class="acts">' +
        (o.synced === false
          ? '<button class="btn btn-outline btn-sm" onclick="retryOrderSync(' +
            i +
            ')">🔄 Sinkron Ulang</button>'
          : '') +
        (o.stageSynced === false
          ? '<button class="btn btn-outline btn-sm" onclick="retryStageSync(' +
            i +
            ')">🔄 Sinkron Status</button>'
          : '') +
        '</div></div>'
      );
    })
    .join('');
  return (
    rows +
    (totalPages > 1
      ? '<div class="pl-pager"><button' +
        (adminOrderPage <= 1 ? ' disabled' : '') +
        ' onclick="goAdminOrderPage(' +
        (adminOrderPage - 1) +
        ')">← Sebelumnya</button><span class="pl-pager-info">Halaman ' +
        adminOrderPage +
        ' dari ' +
        totalPages +
        ' (' +
        orders.length +
        ' order)</span><button' +
        (adminOrderPage >= totalPages ? ' disabled' : '') +
        ' onclick="goAdminOrderPage(' +
        (adminOrderPage + 1) +
        ')">Selanjutnya →</button></div>'
      : '')
  );
}
function setStage(i, v) {
  v = +v;
  const o = orders[i];
  const code = o.code;
  if (o.synced === false) {
    toast('⚠️ Sinkronkan pesanan ini ke server dulu sebelum ubah status');
    return;
  }
  o.stage = v;
  o.stageSynced = false; // PERBAIKAN: flag per order, sama seperti pola `synced`
  LS.set('rj_orders', orders);
  renderAdmin();
  toast('🏭 ' + code + ' → ' + STAGES[v][1]);
  if (!sb) return;
  sb.from(ORDERS_TABLE)
    .update({ stage: v })
    .eq('order_code', code)
    .then(({ error }) => {
      const target = orders.find((x) => x.code === code);
      if (!target) return;
      if (error) {
        console.error(error);
        toast('⚠️ Gagal sync stage ' + code + ' — coba "Sinkron Ulang"');
        // stageSynced tetap false → tombol retry muncul, dan syncOrdersFromCloud()
        // tidak akan menimpa stage ini sampai berhasil tersinkron
      } else {
        target.stageSynced = true;
      }
      LS.set('rj_orders', orders);
      renderAdmin();
    });
}
function retryStageSync(i) {
  const o = orders[i];
  if (!o || o.stageSynced !== false) return;
  if (o.synced === false) {
    toast('⚠️ Sinkronkan pesanan ini ke server dulu');
    return;
  }
  setStage(i, o.stage); // coba kirim ulang stage yang sekarang berlaku
}
async function delOrder(i) {
  const o = orders[i];
  if (isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    return;
  }
  if (!confirm('Hapus pesanan ' + o.code + '?')) return;
  const code = o.code;
  if (!sb) {
    orders.splice(i, 1);
    LS.set('rj_orders', orders);
    renderAdmin();
    return;
  }
  const { error: orderErr } = await sb.from(ORDERS_TABLE).delete().eq('order_code', code);
  if (orderErr) {
    console.error(orderErr);
    toast('⚠️ Gagal hapus: ' + (orderErr.message || orderErr.code || 'unknown error'));
    return;
  }
  // PERBAIKAN: sebelumnya baris transaksi di Inventory hanya dihapus kalau o.synced true —
  // celahnya, kalau proses sinkron stok sempat berhenti di tengah jalan (jaringan putus pas
  // insert transaksi_item, atau delOrder ditekan tepat saat retryOrderSync masih berjalan),
  // baris transaksi bisa "nyangkut" di Inventory tanpa pernah ikut terhapus. Sekarang SELALU
  // dicoba dihapus berdasarkan order_code, terlepas dari status sync — query ini aman
  // dijalankan walau tidak ada baris yang cocok (tidak melakukan apa-apa kalau memang tidak ada).
  // transaksi_item ikut terhapus otomatis lewat FK ON DELETE CASCADE ke transaksi.
  const { error: trxErr } = await sb.from('transaksi').delete().eq('order_code', code);
  if (trxErr) {
    console.error(trxErr);
    toast(
      '⚠️ Pesanan terhapus, tapi gagal membersihkan data Inventory: ' +
        (trxErr.message || trxErr.code || 'unknown error'),
    );
    return;
  }
  orders.splice(i, 1);
  LS.set('rj_orders', orders);
  renderAdmin();
  toast('🗑 Pesanan ' + code + ' & data terkait di Inventory sudah dihapus');
}
// Coba ulang sinkron pesanan yang gagal tersimpan ke server saat dibuat (lihat PERBAIKAN di placeOrder()).
// Kalau berhasil, BARU potong stok Inventory (supaya tidak ada pesanan yang stoknya kepotong dua kali
// kalau tombol ini ditekan berkali-kali — syncStokKeluarPesanan hanya dipanggil sekali di sini,
// tepat setelah insert produksi_orders sukses).
async function retryOrderSync(i) {
  const o = orders[i];
  if (!o || o.synced) return;
  if (isLockedHistoricalOrder(o)) {
    toast('🔒 Periode 12–18 September 2026 sudah dikunci');
    return;
  }
  if (!sb) {
    toast('⚠️ Belum tersambung ke Supabase');
    return;
  }
  toast('⏳ Mencoba sinkron ulang...');
  try {
    const { data: existing, error: lookupError } = await sb
      .from(ORDERS_TABLE)
      .select('order_code')
      .eq('order_code', o.code)
      .limit(1);
    if (lookupError) throw lookupError;
    if (!existing || !existing.length) {
      const { error } = await sb.from(ORDERS_TABLE).insert({
        order_code: o.code,
        items: o.items,
        stage: o.stage || 0,
        note: o.note || '',
        priority_items: o.priorityItems || [],
      });
      if (error) throw error;
    }
    o.synced = true;
    LS.set('rj_orders', orders);
    toast('✅ Pesanan ' + o.code + ' berhasil disinkron. Stok menunggu verifikasi Inventory.');
    renderAdmin();
  } catch (e) {
    console.error(e);
    toast('❌ Gagal sinkron ulang: ' + (e.message || e.code || 'unknown error'));
  }
}
function adminBrandVisibility() {
  const brands = masterData.brand
    .slice()
    .sort((a, b) => (a.nama || '').localeCompare(b.nama || ''));
  const rows = brands
    .map((brand) => {
      const id = String(brand.id);
      const enabled = pesananBrandMeta[id]?.aktif === true;
      const modelCount = masterData.model.filter(
        (model) => brandIdForModel(model.brandId, model.brandNama) === id,
      ).length;
      const visibleCount = PRODUCTS.filter(
        (product) => product.brandId === id && product.aktif,
      ).length;
      return (
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--line)">' +
        '<div style="min-width:0"><b>' +
        esc(brand.nama || 'Brand tanpa nama') +
        '</b><div style="font-size:11px;color:var(--muted);margin-top:3px">' +
        modelCount +
        ' model • ' +
        visibleCount +
        ' model tampil saat ini</div></div>' +
        '<div style="display:flex;align-items:center;gap:9px;flex-shrink:0"><span style="font-size:10px;font-weight:800;color:' +
        (enabled ? 'var(--ok)' : 'var(--muted)') +
        '">' +
        (enabled ? 'ON' : 'OFF') +
        '</span><button type="button" role="switch" aria-checked="' +
        (enabled ? 'true' : 'false') +
        '" aria-label="Ubah visibilitas brand ' +
        esc(brand.nama || '') +
        ' di Pesanan" title="' +
        (enabled ? 'Matikan' : 'Aktifkan') +
        ' brand di Pesanan" class="switch ' +
        (enabled ? 'on' : '') +
        '" onclick="togglePesananBrand(\'' +
        esc(id) +
        '\')" style="border:0;padding:0"></button></div></div>'
      );
    })
    .join('');
  return (
    '<div class="a-order"><div class="top"><b style="font-size:14px">Visibilitas Brand di Pesanan</b></div>' +
    '<div class="meta">Hanya brand ON yang dapat ditemukan dan dipesan. Mengubah ini tidak mengubah Inventory, stok, atau sakelar aktif tiap model. Brand baru otomatis OFF sampai Owner mengaktifkannya.</div>' +
    (rows || '<p style="font-size:12px;color:var(--muted)">Belum ada brand Inventory.</p>') +
    '</div>'
  );
}
async function togglePesananBrand(brandId) {
  if (!sb) {
    toast('⚠️ Belum tersambung ke Supabase.');
    return;
  }
  const brand = masterData.brand.find((item) => String(item.id) === String(brandId));
  if (!brand) {
    toast('⚠️ Brand tidak ditemukan. Muat ulang daftar terlebih dahulu.');
    return;
  }
  const key = String(brand.id);
  const enabled = pesananBrandMeta[key]?.aktif === true;
  const next = !enabled;
  try {
    const { error } = await sb
      .from('pesanan_brand_meta')
      .upsert(
        { brand_id: brand.id, aktif: next, updated_at: new Date().toISOString() },
        { onConflict: 'brand_id' },
      );
    if (error) throw error;
  } catch (error) {
    console.error('Gagal mengubah visibilitas brand Pesanan:', error);
    toast('❌ Gagal menyimpan filter brand. Periksa akses Owner dan koneksi lalu coba lagi.');
    return;
  }
  pesananBrandMeta[key] = { brand_id: brand.id, aktif: next };
  buildProducts();
  renderHome();
  renderAdmin();
  toast(
    next
      ? '✅ ' + brand.nama + ' sekarang tampil di Pesanan.'
      : '✅ ' + brand.nama + ' disembunyikan dari Pesanan.',
  );
}
function adminProduk() {
  if (!sb)
    return '<p style="color:var(--muted)">🔌 Sambungkan ke Supabase dulu di tab Pengaturan.</p>';
  const brandVisibilityUI = adminBrandVisibility();
  if (!masterData.model.length)
    return (
      brandVisibilityUI +
      '<p style="color:var(--muted)">Belum ada data Model di aplikasi Inventory. Tambahkan Brand & Model dulu di sana — daftar produk di sini mengikuti data itu secara otomatis.</p>'
    );
  return (
    brandVisibilityUI +
    masterData.model
      .map((m) => {
        const meta = produkMeta[m.id] || {};
        const bUp = (m.brandNama || '').trim().toUpperCase(),
          mUp = (m.nama || '').trim().toUpperCase();
        const totalStok = stokRows
          .filter((r) => r.brand === bUp && r.model === mUp)
          .reduce((a, r) => a + Math.max(0, r.stok), 0);
        // Daftar warna yang tersedia untuk model ini (sama seperti yang dipakai katalog) — dipakai untuk checklist invert overlay per warna.
        const prod = PRODUCTS.find((x) => x.modelId === m.id);
        const modelColors = prod ? prod.colors : [];
        const modelSizes = prod ? prod.sizes : [];
        // Stok per warna (dipakai untuk urutkan & tampilkan angka stok di panel "Gambar per Warna").
        const colorStok = {};
        modelColors.forEach((c) => {
          const cUp = (c.n || '').trim().toUpperCase();
          colorStok[cUp] = stokRows
            .filter((r) => r.brand === bUp && r.model === mUp && r.warna === cUp)
            .reduce((a, r) => a + Math.max(0, r.stok), 0);
        });
        const colorsByStok = modelColors
          .slice()
          .sort(
            (a, b) =>
              (colorStok[(b.n || '').trim().toUpperCase()] || 0) -
              (colorStok[(a.n || '').trim().toUpperCase()] || 0),
          );
        const pendingC = pendingColorImg[m.id] || {};
        const pendingV = pendingVariantImg[m.id] || {};
        return (
          '<div class="a-order produk-card-shell"><details class="produk-accordion" id="produk-editor-' +
          m.id +
          '" ' +
          (String(state.adminProductOpen) === String(m.id) ? 'open' : '') +
          '><summary class="produk-summary" onclick="state.adminProductOpen=this.parentElement.open?\'\':\'' +
          m.id +
          '\'">' +
          '<img id="pm-preview-' +
          m.id +
          '" src="' +
          esc(meta.gambar_url || PLACEHOLDER_IMG) +
          '"><span class="produk-summary-main"><b>' +
          esc(m.nama) +
          '</b><span>' +
          esc(m.brandNama || '—') +
          ' · ' +
          fmt(m.harga || 0) +
          '</span></span><span class="produk-summary-stock">' +
          totalStok +
          ' pcs</span><span class="produk-summary-status ' +
          (meta.aktif === true ? 'published' : '') +
          '">' +
          (meta.aktif === true ? 'Tayang' : 'Draft') +
          '</span><span class="produk-summary-chevron">⌄</span></summary>' +
          '<div class="produk-editor"><div class="product-publish-row"><span><b>Status katalog</b><small>' +
          (meta.aktif === true
            ? totalStok <= 0
              ? 'Tampil grayscale karena stok habis'
              : 'Produk tampil di katalog Pesanan'
            : 'Produk disembunyikan dari katalog') +
          '</small></span><div class="switch ' +
          (meta.aktif === true ? 'on' : '') +
          '" onclick="toggleProdukAktif(' +
          m.id +
          ')"></div></div>' +
          '<div class="meta">📦 Stok saat ini: ' +
          totalStok +
          ' pcs • 💰 Harga: ' +
          fmt(m.harga || 0) +
          (meta.aktif !== true
            ? ' • Belum diterbitkan ke katalog'
            : totalStok <= 0
              ? ' • <span style="color:var(--danger);font-weight:700">Foto tetap tampil grayscale (stok habis)</span>'
              : '') +
          '</div>' +
          '<div class="form-grid" style="grid-template-columns:1fr 1fr;margin-top:10px">' +
          '<div style="grid-column:1/-1"><label>Gambar Utama (tampil di Katalog &amp; sebagai fallback bila warna belum punya foto sendiri)</label>' +
          '<div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
          '<img id="pm-bigpreview-' +
          m.id +
          '" src="' +
          esc(meta.gambar_url || PLACEHOLDER_IMG) +
          '" onclick="openImgLightbox(this.src)" style="width:76px;height:76px;border-radius:10px;object-fit:cover;background:#EEF1F7;border:1px solid #E3E7F0;flex-shrink:0;cursor:zoom-in">' +
          '<div style="flex:1;min-width:200px">' +
          '<input type="file" accept="image/*" id="pm-file-' +
          m.id +
          '" onchange="handleImgUpload(' +
          m.id +
          ',this)" style="font-size:12px;width:100%">' +
          '<input type="hidden" id="pm-img-' +
          m.id +
          '" value="' +
          esc(meta.gambar_url || '') +
          '">' +
          '</div></div></div>' +
          '<div style="grid-column:1/-1;margin-top:14px;padding-top:14px;border-top:1px dashed var(--line)">' +
          '<details class="produk-section"><summary>🖼️ Foto per warna <span>' +
          colorsByStok.length +
          ' warna</span></summary><div class="produk-section-body">' +
          '<p style="font-size:11px;color:var(--muted);margin:2px 0 10px">Diurutkan dari stok terbanyak. Foto dipakai bersama oleh semua ukuran warna tersebut. Jika kosong, Gambar Utama menjadi cadangan.</p>' +
          (colorsByStok.length
            ? colorsByStok
                .map((c) => {
                  const cUp = (c.n || '').trim().toUpperCase();
                  const stokC = colorStok[cUp] || 0;
                  const pendingImg = Object.hasOwn(pendingC, cUp) ? pendingC[cUp] : null;
                  const curImg =
                    pendingImg !== null
                      ? pendingImg
                      : (meta.gambar_warna && meta.gambar_warna[cUp]) || '';
                  const uid =
                    'pm-cimg-' +
                    m.id +
                    '-' +
                    cUp.replace(/[^A-Z0-9]/g, '') +
                    '-' +
                    Math.random().toString(36).slice(2, 7);
                  return (
                    '<div style="display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)">' +
                    '<img id="' +
                    uid +
                    '-preview" src="' +
                    esc(curImg || PLACEHOLDER_IMG) +
                    '" onclick="openImgLightbox(this.src)" style="width:44px;height:44px;border-radius:8px;object-fit:cover;background:#EEF1F7;border:1px solid #E3E7F0;flex-shrink:0;cursor:zoom-in">' +
                    '<i style="width:14px;height:14px;border-radius:4px;border:1px solid var(--line);background:' +
                    esc(c.h || '#CBD3E3') +
                    ';flex-shrink:0"></i>' +
                    '<div style="flex:1;min-width:0">' +
                    '<div style="font-size:12.5px;font-weight:700;color:var(--navy-800)">' +
                    esc(c.n) +
                    ' <span style="font-weight:600;color:' +
                    (stokC > 0 ? 'var(--muted)' : 'var(--danger)') +
                    '">— ' +
                    stokC +
                    ' pcs</span></div>' +
                    '<input type="file" accept="image/*" id="' +
                    uid +
                    '" data-model="' +
                    m.id +
                    '" data-color="' +
                    esc(cUp) +
                    '" data-preview="' +
                    uid +
                    '-preview" onchange="handleColorImgUpload(this)" style="font-size:11px;width:100%;margin-top:3px">' +
                    '</div>' +
                    (curImg
                      ? '<button type="button" class="btn btn-outline btn-sm" style="font-size:10px;padding:4px 8px;flex-shrink:0" title="Hapus foto warna ini" onclick="clearColorImg(' +
                        m.id +
                        ",'" +
                        cUp +
                        "','" +
                        uid +
                        '-preview\')">🗑</button>'
                      : '') +
                    '</div>' +
                    '<details class="variant-size-editor"><summary>Foto khusus ukuran <span>' +
                    modelSizes.length +
                    ' ukuran · opsional</span></summary><div class="variant-size-list">' +
                    (modelSizes.length
                      ? modelSizes
                          .map((size, sizeIndex) => {
                            const variantKey = variantImageKey(cUp, size);
                            const pendingVariant = Object.hasOwn(pendingV, variantKey)
                              ? pendingV[variantKey]
                              : null;
                            const variantImg =
                              pendingVariant !== null
                                ? pendingVariant
                                : (meta.gambar_varian && meta.gambar_varian[variantKey]) || '';
                            const variantUid = uid + '-size-' + sizeIndex;
                            return (
                              '<div class="variant-size-row"><img id="' +
                              variantUid +
                              '-preview" src="' +
                              esc(variantImg || curImg || PLACEHOLDER_IMG) +
                              '" alt=""><b>' +
                              esc(size) +
                              '</b><input type="file" accept="image/*" id="' +
                              variantUid +
                              '" data-model="' +
                              m.id +
                              '" data-color="' +
                              esc(cUp) +
                              '" data-size="' +
                              esc(size) +
                              '" data-preview="' +
                              variantUid +
                              '-preview" onchange="handleVariantImgUpload(this)" aria-label="Upload foto ' +
                              esc(c.n + ' ukuran ' + size) +
                              '">' +
                              (variantImg
                                ? '<button type="button" class="btn btn-outline btn-sm" data-model="' +
                                  m.id +
                                  '" data-color="' +
                                  esc(cUp) +
                                  '" data-size="' +
                                  esc(size) +
                                  '" data-preview="' +
                                  variantUid +
                                  '-preview" onclick="clearVariantImg(this.dataset.model,this.dataset.color,this.dataset.size,this.dataset.preview)" title="Hapus foto khusus ukuran ini">Hapus</button>'
                                : '') +
                              '</div>'
                            );
                          })
                          .join('')
                      : '<small>Model ini belum memiliki data ukuran di Inventory.</small>') +
                    '</div></details>'
                  );
                })
                .join('')
            : '<div style="font-size:11.5px;color:var(--muted)">Model ini belum punya data warna di Inventory</div>') +
          '</div></details></div>' +
          '<div style="grid-column:1/-1;margin-top:14px;padding-top:14px;border-top:1px dashed var(--line)">' +
          '<details class="produk-section"><summary>⚙️ Pengaturan gambar tambahan <span>' +
          (meta.overlay_url ? 'Sudah ada' : 'Opsional') +
          '</span></summary><div class="produk-section-body"><label>Gambar Tambahan (Overlay/Print di atas Gambar Utama — opsional, untuk sablon/logo dsb.)</label>' +
          '<div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
          '<div id="pm-ovpreview-' +
          m.id +
          '" onclick="toggleOvZoom(' +
          m.id +
          ')" style="position:relative;width:96px;height:96px;border-radius:10px;overflow:hidden;background:#EEF1F7;border:1px solid #E3E7F0;flex-shrink:0;cursor:zoom-in;transition:width .2s,height .2s">' +
          '<img src="' +
          esc(meta.gambar_url || PLACEHOLDER_IMG) +
          '" style="width:100%;height:100%;object-fit:cover">' +
          '<img id="pm-ovimg-' +
          m.id +
          '" src="' +
          esc(meta.overlay_url || '') +
          '" style="display:' +
          (meta.overlay_url ? 'block' : 'none') +
          ';position:absolute;left:' +
          (meta.overlay_x != null ? meta.overlay_x : 50) +
          '%;top:' +
          (meta.overlay_y != null ? meta.overlay_y : 50) +
          '%;width:' +
          (meta.overlay_size != null ? meta.overlay_size : 40) +
          '%;height:auto;max-width:none;max-height:none;object-fit:contain;transform:translate(-50%,-50%)">' +
          '</div>' +
          '<div style="width:100%;font-size:10px;color:var(--muted);font-weight:600;margin-top:-6px">👆 Ketuk gambar untuk perbesar tampilan preview</div>' +
          '<div style="flex:1;min-width:220px">' +
          '<input type="file" accept="image/*" id="pm-ovfile-' +
          m.id +
          '" onchange="handleOverlayUpload(' +
          m.id +
          ',this)" style="font-size:12px;width:100%">' +
          '<input type="hidden" id="pm-ov-' +
          m.id +
          '" value="' +
          esc(meta.overlay_url || '') +
          '">' +
          '<button type="button" class="btn btn-outline btn-sm" style="margin-top:6px;font-size:11px;padding:4px 10px" onclick="clearOverlay(' +
          m.id +
          ')">🗑 Hapus Gambar Tambahan</button>' +
          '<div style="margin-top:10px"><label style="font-size:11px">Posisi Layer</label>' +
          '<input type="hidden" id="pm-ovmode-' +
          m.id +
          '" value="' +
          esc(meta.overlay_mode === 'under' ? 'under' : 'over') +
          '">' +
          '<div style="display:flex;gap:8px">' +
          '<button type="button" class="btn btn-sm ' +
          ((meta.overlay_mode || 'over') === 'over' ? 'btn-navy' : 'btn-outline') +
          '" id="pm-ovmode-over-' +
          m.id +
          '" title="Di atas Tint — warna gambar ini TETAP, tidak ikut berubah saat warna produk diganti" onclick="setOverlayMode(' +
          m.id +
          ',\'over\')" style="flex:1;font-size:11px;font-weight:700;padding:8px 6px">🔒<br>Warna Tetap</button>' +
          '<button type="button" class="btn btn-sm ' +
          (meta.overlay_mode === 'under' ? 'btn-navy' : 'btn-outline') +
          '" id="pm-ovmode-under-' +
          m.id +
          '" title="Di bawah Tint — gambar ikut diwarnai sesuai warna produk yang dipilih" onclick="setOverlayMode(' +
          m.id +
          ',\'under\')" style="flex:1;font-size:11px;font-weight:700;padding:8px 6px">🎨<br>Ikut Warna</button>' +
          '</div></div>' +
          '<div style="margin-top:10px"><label>Invert Warna Gambar Tambahan</label>' +
          '<div style="display:flex;gap:10px;align-items:flex-start">' +
          '<label style="display:flex;align-items:center;gap:6px;flex-shrink:0;padding:9px 12px;border:1.5px solid var(--line);border-radius:9px;cursor:pointer;font-size:13px;font-weight:600;color:var(--navy-800);white-space:nowrap">' +
          '<input type="checkbox" id="pm-ovinvert-' +
          m.id +
          '" onchange="updateOverlayInvertVisibility(' +
          m.id +
          ')" ' +
          (meta.overlay_invert !== false ? 'checked' : '') +
          ' style="width:16px;height:16px">Aktif' +
          '</label>' +
          (function () {
            const invSaved = Array.isArray(meta.overlay_invert_warna)
              ? meta.overlay_invert_warna
              : null;
            const isChecked = (ck) => (invSaved ? invSaved.includes(ck) : true);
            const checkedCount = modelColors.length
              ? modelColors.filter((c) => isChecked((c.n || '').trim().toUpperCase())).length
              : 0;
            const labelTxt = !modelColors.length
              ? 'Belum ada warna'
              : checkedCount === modelColors.length
                ? '✅ Semua warna (' + checkedCount + ')'
                : checkedCount === 0
                  ? 'Tidak ada warna dipilih'
                  : checkedCount + ' dari ' + modelColors.length + ' warna';
            return (
              '<div class="csel csel-full" id="pm-ovinvwrap-' +
              m.id +
              '" style="flex:1;display:' +
              (meta.overlay_invert !== false ? 'block' : 'none') +
              '">' +
              '<button type="button" class="csel-trigger" onclick="event.stopPropagation();cselToggle(\'pm-ovinvwrap-' +
              m.id +
              '\')"><span id="pm-ovinvwarna-label-' +
              m.id +
              '">' +
              esc(labelTxt) +
              '</span><span class="csel-arrow">▾</span></button>' +
              '<div class="csel-menu">' +
              (modelColors.length
                ? '<div class="csel-opt" style="display:flex;gap:8px;border-bottom:1px solid var(--line);margin-bottom:4px;padding-bottom:8px" onclick="event.stopPropagation()">' +
                  '<span style="cursor:pointer;font-weight:700;color:var(--navy-700)" onclick="toggleAllOverlayInvertWarna(' +
                  m.id +
                  ',true)">✅ Pilih Semua</span>' +
                  '<span style="cursor:pointer;font-weight:700;color:var(--danger)" onclick="toggleAllOverlayInvertWarna(' +
                  m.id +
                  ',false)">❌ Kosongkan</span>' +
                  '</div>' +
                  modelColors
                    .map((c, i) => {
                      const ck = (c.n || '').trim().toUpperCase();
                      return (
                        '<label class="csel-opt" style="display:flex;align-items:center;gap:8px;cursor:pointer" onclick="event.stopPropagation()">' +
                        '<input type="checkbox" id="pm-ovinvwarna-' +
                        m.id +
                        '-' +
                        i +
                        '" data-color="' +
                        esc(ck) +
                        '" onchange="updateOverlayInvertWarnaLabel(' +
                        m.id +
                        ')" ' +
                        (isChecked(ck) ? 'checked' : '') +
                        ' style="width:15px;height:15px;flex-shrink:0">' +
                        '<i style="width:14px;height:14px;border-radius:4px;border:1px solid var(--line);background:' +
                        esc(c.h || '#CBD3E3') +
                        ';flex-shrink:0"></i>' +
                        '<span>' +
                        esc(c.n) +
                        '</span></label>'
                      );
                    })
                    .join('')
                : '<div class="csel-opt" style="color:var(--muted)">Model ini belum punya data warna di Inventory</div>') +
              '</div>' +
              '</div>'
            );
          })() +
          '</div>' +
          '<p style="font-size:11px;color:var(--muted);margin:6px 0 0">Hanya berlaku untuk mode "Di atas Tint". Centang warna produk yang gambar tambahannya perlu dibalik (invert) — misalnya teks/logo hitam supaya kebaca di kain warna itu. Warna yang tidak dicentang, gambar tambahannya tetap apa adanya.</p>' +
          '</div>' +
          '<div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap">' +
          '<div style="flex:1;min-width:100px"><label style="font-size:11px">Ukuran (<span id="pm-ovsizeval-' +
          m.id +
          '">' +
          (meta.overlay_size != null ? meta.overlay_size : 40) +
          '</span>%)</label><input type="range" min="5" max="100" id="pm-ovsize-' +
          m.id +
          '" value="' +
          (meta.overlay_size != null ? meta.overlay_size : 40) +
          '" oninput="updateOverlayPreview(' +
          m.id +
          ')" style="width:100%"></div>' +
          '<div style="flex:1;min-width:100px"><label style="font-size:11px">Posisi X (<span id="pm-ovxval-' +
          m.id +
          '">' +
          (meta.overlay_x != null ? meta.overlay_x : 50) +
          '</span>%)</label><input type="range" min="0" max="100" id="pm-ovx-' +
          m.id +
          '" value="' +
          (meta.overlay_x != null ? meta.overlay_x : 50) +
          '" oninput="updateOverlayPreview(' +
          m.id +
          ')" style="width:100%"></div>' +
          '<div style="flex:1;min-width:100px"><label style="font-size:11px">Posisi Y (<span id="pm-ovyval-' +
          m.id +
          '">' +
          (meta.overlay_y != null ? meta.overlay_y : 50) +
          '</span>%)</label><input type="range" min="0" max="100" id="pm-ovy-' +
          m.id +
          '" value="' +
          (meta.overlay_y != null ? meta.overlay_y : 50) +
          '" oninput="updateOverlayPreview(' +
          m.id +
          ')" style="width:100%"></div>' +
          '</div>' +
          '</div></div></div>' +
          '</div></div>' +
          '</div></details>' +
          '<div class="produk-save-row"><button type="button" class="btn btn-navy btn-sm" onclick="saveProdukMeta(' +
          m.id +
          ')\">💾 Simpan Produk Ini</button></div>' +
          '</div>'
        );
      })
      .join('')
  );
}
// Upload file ke Supabase Storage bucket gambar-pesanan, return public URL
async function _uploadGambarPesanan(file, prefix) {
  if (!sb) throw new Error('Belum tersambung ke Supabase');
  const ext = (file.name || '').split('.').pop() || 'jpg';
  const fileName =
    prefix + '_' + Date.now() + '_' + Math.random().toString(36).slice(2) + '.' + ext;
  const { error } = await sb.storage
    .from('gambar-pesanan')
    .upload(fileName, file, { contentType: file.type || 'image/jpeg', upsert: false });
  if (error) throw new Error('Upload storage gagal: ' + error.message);
  const { data } = sb.storage.from('gambar-pesanan').getPublicUrl(fileName);
  return data.publicUrl;
}

// Konversi dataURL ke File object (untuk upload ke Storage)
function _dataUrlToFile(dataUrl, filename) {
  const arr = dataUrl.split(','),
    mime = arr[0].match(/:(.*?);/)[1];
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8 = new Uint8Array(n);
  while (n--) {
    u8[n] = bstr.charCodeAt(n);
  }
  return new File([u8], filename, { type: mime });
}

async function handleImgUpload(modelId, inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    toast('⚠️ File harus berupa gambar');
    inputEl.value = '';
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    toast('⚠️ Ukuran file terlalu besar (maks 15MB)');
    inputEl.value = '';
    return;
  }
  toast('⏳ Memproses & mengupload gambar...');
  try {
    const dataUrl = await compressImage(file, 591, 0.82);
    // Upload ke Storage, simpan URL (bukan base64)
    const uploadFile = _dataUrlToFile(dataUrl, 'gambar_' + modelId);
    const url = await _uploadGambarPesanan(uploadFile, 'produk_' + modelId);
    $('pm-img-' + modelId).value = url;
    const bp = $('pm-bigpreview-' + modelId);
    if (bp) bp.src = url;
    const sp = $('pm-preview-' + modelId);
    if (sp) sp.src = url;
    toast('✅ Gambar diupload — klik Simpan untuk menyimpan');
  } catch (e) {
    console.error(e);
    toast('❌ Gagal upload gambar: ' + e.message);
  }
}
async function handleColorImgUpload(inputEl) {
  const modelId = +inputEl.dataset.model,
    colorKey = inputEl.dataset.color,
    previewId = inputEl.dataset.preview;
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    toast('⚠️ File harus berupa gambar');
    inputEl.value = '';
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    toast('⚠️ Ukuran file terlalu besar (maks 15MB)');
    inputEl.value = '';
    return;
  }
  toast('⏳ Memproses & mengupload foto warna...');
  try {
    const dataUrl = await compressImage(file, 591, 0.82);
    // Upload ke Storage, simpan URL (bukan base64)
    const uploadFile = _dataUrlToFile(dataUrl, 'warna_' + modelId + '_' + colorKey);
    const url = await _uploadGambarPesanan(
      uploadFile,
      'warna_' + modelId + '_' + colorKey.replace(/\s+/g, '_'),
    );
    if (!pendingColorImg[modelId]) pendingColorImg[modelId] = {};
    pendingColorImg[modelId][colorKey] = url;
    const prev = $(previewId);
    if (prev) prev.src = url;
    toast('✅ Foto warna diupload — klik Simpan untuk menyimpan');
  } catch (e) {
    console.error(e);
    toast('❌ Gagal upload foto warna: ' + e.message);
  }
}
async function handleVariantImgUpload(inputEl) {
  const modelId = +inputEl.dataset.model;
  const colorKey = inputEl.dataset.color;
  const sizeKey = inputEl.dataset.size;
  const previewId = inputEl.dataset.preview;
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    toast('⚠️ File harus berupa gambar');
    inputEl.value = '';
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    toast('⚠️ Ukuran file terlalu besar (maks 15MB)');
    inputEl.value = '';
    return;
  }
  toast('⏳ Memproses foto ' + colorKey + ' ukuran ' + sizeKey + '...');
  try {
    const dataUrl = await compressImage(file, 591, 0.82);
    const uploadFile = _dataUrlToFile(
      dataUrl,
      'varian_' + modelId + '_' + colorKey + '_' + sizeKey,
    );
    const url = await _uploadGambarPesanan(
      uploadFile,
      'varian_' +
        modelId +
        '_' +
        colorKey.replace(/\s+/g, '_') +
        '_' +
        sizeKey.replace(/\s+/g, '_'),
    );
    if (!pendingVariantImg[modelId]) pendingVariantImg[modelId] = {};
    pendingVariantImg[modelId][variantImageKey(colorKey, sizeKey)] = url;
    const preview = $(previewId);
    if (preview) preview.src = url;
    toast('✅ Foto khusus ukuran diupload — klik Simpan untuk menyimpan');
  } catch (e) {
    console.error(e);
    toast('❌ Gagal upload foto ukuran: ' + e.message);
  }
}
function clearColorImg(modelId, colorKey, previewId) {
  if (!pendingColorImg[modelId]) pendingColorImg[modelId] = {};
  pendingColorImg[modelId][colorKey] = ''; // tanda: hapus foto warna ini saat Simpan
  const prev = $(previewId);
  if (prev) prev.src = PLACEHOLDER_IMG;
  toast('🗑 Foto warna dihapus — klik Simpan untuk menyimpan');
}
function clearVariantImg(modelId, colorKey, sizeKey, previewId) {
  const id = String(modelId);
  if (!pendingVariantImg[id]) pendingVariantImg[id] = {};
  pendingVariantImg[id][variantImageKey(colorKey, sizeKey)] = '';
  const preview = $(previewId);
  const fallback = produkMeta[id]?.gambar_warna?.[(colorKey || '').trim().toUpperCase()];
  if (preview) preview.src = fallback || produkMeta[id]?.gambar_url || PLACEHOLDER_IMG;
  toast('🗑 Foto khusus ukuran dihapus — klik Simpan untuk menyimpan');
}
function compressImage(file, maxDim, quality) {
  // PNG (apalagi kalau ada transparansi) diekspor tetap sebagai PNG supaya alpha/background transparan
  // tidak hilang — JPEG tidak punya kanal alpha, area transparan otomatis jadi hitam solid kalau dipaksa JPEG.
  // Selain PNG (JPG/WEBP/dll — biasanya tanpa transparansi) tetap dikompres sebagai JPEG spy hemat ukuran.
  const isPng = (file.type || '').toLowerCase() === 'image/png';
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read fail'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('img fail'));
      img.onload = () => {
        let w = img.width,
          h = img.height;
        if (w > h) {
          if (w > maxDim) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          }
        } else {
          if (h > maxDim) {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(isPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
// Download gambar dari URL publik Supabase Storage jadi blob (single fetch, no-store).
// Hasilnya di-cache di _blobCache per URL supaya _getImageDimensions & _urlToFile
// tidak fetch 2x untuk gambar yang sama dalam satu sesi batchRecompressImages.
const _blobCache = {};
async function _fetchBlob(url) {
  if (_blobCache[url]) return _blobCache[url];
  // Untuk URL Supabase Storage, gunakan Storage API agar tidak bergantung pada CORS URL public.
  let blob;
  try {
    const parsed = new URL(url);
    const marker = '/storage/v1/object/public/';
    const markerIndex = parsed.pathname.indexOf(marker);
    if (sb && markerIndex >= 0) {
      const objectPath = decodeURIComponent(parsed.pathname.slice(markerIndex + marker.length));
      const slash = objectPath.indexOf('/');
      if (slash > 0) {
        const bucket = objectPath.slice(0, slash);
        const filePath = objectPath.slice(slash + 1);
        const result = await sb.storage.from(bucket).download(filePath);
        if (result.error) throw new Error(result.error.message);
        blob = result.data;
      }
    }
    if (!blob) {
      const res = await fetch(url, { mode: 'cors', cache: 'no-store' });
      if (!res.ok) throw new Error('fetch gambar gagal (HTTP ' + res.status + ')');
      blob = await res.blob();
    }
  } catch (e) {
    throw new Error('gagal download gambar: ' + (e.message || e), { cause: e });
  }
  if (!blob || !blob.size) throw new Error('file gambar kosong atau tidak dapat dibaca');
  _blobCache[url] = blob;
  return blob;
}
// Ambil dimensi gambar: fetch blob dulu (bypass browser image cache & CORS cache),
// lalu buat object URL supaya Image bisa load tanpa trigger CORS check lagi.
async function _getImageDimensions(url) {
  let blob;
  try {
    blob = await _fetchBlob(url);
  } catch (e) {
    throw new Error('gagal memuat gambar (cek koneksi/CORS): ' + e.message, { cause: e });
  }
  const blobUrl = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(blobUrl);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(blobUrl);
      reject(new Error('gagal decode gambar'));
    };
    img.src = blobUrl;
  });
}
// Download gambar dari URL publik Supabase Storage jadi File object (utk diproses ulang lewat compressImage).
// Reuse blob dari _blobCache kalau sudah di-fetch sebelumnya oleh _getImageDimensions.
async function _urlToFile(url, name) {
  const blob = await _fetchBlob(url);
  const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  return new File([blob], name + '.' + ext, { type: blob.type || 'image/jpeg' });
}
// Hapus file lama di bucket gambar-pesanan berdasarkan public URL-nya (best-effort, dipanggil setelah upload pengganti berhasil).
async function _deleteOldGambarPesanan(url) {
  if (!sb) return;
  const marker = '/gambar-pesanan/';
  const idx = url.indexOf(marker);
  if (idx === -1) return;
  const path = decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
  try {
    await sb.storage.from('gambar-pesanan').remove([path]);
  } catch (e) {
    console.warn('[BatchCompress] gagal hapus file lama', path, e);
  }
}
// Tool admin: periksa semua foto produk (utama, warna, varian warna+ukuran, tambahan/overlay) yang
// sudah tersimpan di Supabase. Yang dimensinya melebihi batas (591px utk foto produk, 900px utk overlay)
// dikompres ulang & diupload sbg file baru, URL-nya diganti di database. Yang sudah sesuai batas dilewati.
async function batchRecompressImages() {
  if (!sb) {
    toast('⚠️ Belum tersambung ke Supabase');
    return;
  }
  if (
    !confirm(
      'Proses ini memeriksa semua foto produk yang sudah tersimpan, lalu memperkecil & mengganti otomatis foto yang ukurannya melebihi batas (591px foto produk / 900px overlay). Berjalan dari browser ini & bisa makan waktu tergantung jumlah foto. Lanjutkan?',
    )
  )
    return;
  // Reset blob cache supaya fetch ulang fresh (jangan pakai sisa sesi sebelumnya)
  Object.keys(_blobCache).forEach((k) => {
    try {
      URL.revokeObjectURL(_blobCache[k]);
    } catch (e) {}
    delete _blobCache[k];
  });
  const btn = $('btnBatchCompress'),
    log = $('batchCompressLog');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Memproses...';
  }
  if (log) {
    log.style.display = 'block';
    log.textContent = '';
  }
  const appendLog = (msg) => {
    if (log) {
      log.textContent += msg + '\n';
      log.scrollTop = log.scrollHeight;
    }
  };

  const targets = [];
  let nIgnoredExternal = 0;
  const addTarget = (target) => {
    if (_isCurrentStorageUrl(target.url)) targets.push(target);
    else nIgnoredExternal++;
  };
  Object.keys(produkMeta).forEach((modelId) => {
    const meta = produkMeta[modelId];
    if (!meta) return;
    if (meta.gambar_url)
      addTarget({ modelId: +modelId, field: 'gambar_url', url: meta.gambar_url, maxDim: 591 });
    if (meta.gambar_warna)
      Object.keys(meta.gambar_warna).forEach((colorKey) => {
        const url = meta.gambar_warna[colorKey];
        if (url)
          addTarget({ modelId: +modelId, field: 'gambar_warna', colorKey, url, maxDim: 591 });
      });
    if (meta.gambar_varian && typeof meta.gambar_varian === 'object')
      Object.entries(meta.gambar_varian).forEach(([variantKey, url]) => {
        const [colorKey, ...sizeParts] = variantKey.split('||');
        if (url && colorKey && sizeParts.length)
          addTarget({
            modelId: +modelId,
            field: 'gambar_varian',
            colorKey,
            size: sizeParts.join('||'),
            variantKey,
            url,
            maxDim: 591,
          });
      });
    if (meta.overlay_url)
      addTarget({ modelId: +modelId, field: 'overlay_url', url: meta.overlay_url, maxDim: 900 });
  });

  appendLog('🔎 Ditemukan ' + targets.length + ' foto di project aktif, memeriksa satu-satu...');
  if (nIgnoredExternal)
    appendLog(
      '↪️ Dilewati ' + nIgnoredExternal + ' foto karena URL bukan dari project Supabase aktif.',
    );
  let nChecked = 0,
    nCompressed = 0,
    nSkipped = 0,
    nError = 0;
  const updatesByModel = {};

  for (const t of targets) {
    nChecked++;
    const label =
      'model #' +
      t.modelId +
      ' — ' +
      t.field +
      (t.colorKey ? ' (' + t.colorKey + (t.size ? ' / ' + t.size : '') + ')' : '');
    try {
      const dim = await _getImageDimensions(t.url);
      if (dim.width <= t.maxDim && dim.height <= t.maxDim) {
        nSkipped++;
        continue;
      }
      appendLog(
        '🗜️ ' +
          label +
          ': ' +
          dim.width +
          '×' +
          dim.height +
          ' → dikompres ke maks ' +
          t.maxDim +
          'px...',
      );
      const file = await _urlToFile(t.url, 'recompress_' + t.modelId);
      const dataUrl = await compressImage(file, t.maxDim, 0.82);
      const uploadFile = _dataUrlToFile(dataUrl, 'recompress_' + t.modelId);
      const prefix =
        t.field === 'overlay_url'
          ? 'overlay_' + t.modelId
          : t.field === 'gambar_warna'
            ? 'warna_' + t.modelId + '_' + (t.colorKey || '').replace(/\s+/g, '_')
            : t.field === 'gambar_varian'
              ? 'varian_' +
                t.modelId +
                '_' +
                (t.colorKey || '').replace(/\s+/g, '_') +
                '_' +
                (t.size || '').replace(/\s+/g, '_')
              : 'produk_' + t.modelId;
      const newUrl = await _uploadGambarPesanan(uploadFile, prefix);
      if (!updatesByModel[t.modelId]) updatesByModel[t.modelId] = {};
      if (t.field === 'gambar_warna') {
        if (!updatesByModel[t.modelId].gambar_warna)
          updatesByModel[t.modelId].gambar_warna = { ...meta_gambar_warna(t.modelId) };
        updatesByModel[t.modelId].gambar_warna[t.colorKey] = newUrl;
      } else if (t.field === 'gambar_varian') {
        if (!updatesByModel[t.modelId].gambar_varian)
          updatesByModel[t.modelId].gambar_varian = {
            ...(produkMeta[t.modelId]?.gambar_varian || {}),
          };
        updatesByModel[t.modelId].gambar_varian[t.variantKey] = newUrl;
      } else {
        updatesByModel[t.modelId][t.field] = newUrl;
      }
      _deleteOldGambarPesanan(t.url);
      nCompressed++;
    } catch (e) {
      nError++;
      appendLog('❌ Gagal — ' + label + ': ' + (e.message || e));
    }
  }

  for (const modelId of Object.keys(updatesByModel)) {
    const row = { model_id: +modelId, ...updatesByModel[modelId] };
    const { error } = await sb.from('pesanan_produk_meta').upsert(row, { onConflict: 'model_id' });
    if (error) {
      nError++;
      appendLog('❌ Gagal simpan ke database utk model #' + modelId + ': ' + error.message);
      continue;
    }
    produkMeta[modelId] = { ...produkMeta[modelId], ...updatesByModel[modelId] };
  }
  buildProducts();
  renderAdmin();

  appendLog(
    '✅ Selesai. Diperiksa: ' +
      nChecked +
      ' • Dikompres: ' +
      nCompressed +
      ' • Sudah sesuai (dilewati): ' +
      nSkipped +
      ' • Gagal: ' +
      nError,
  );
  toast(
    nError
      ? '⚠️ Selesai dengan ' + nError + ' gagal — cek log'
      : '✅ Kompres ulang selesai — ' + nCompressed + ' foto diperkecil',
  );
  if (btn) {
    btn.disabled = false;
    btn.textContent = '🗜️ Kompres Ulang Gambar Lama';
  }
}
function meta_gambar_warna(modelId) {
  return (produkMeta[modelId] && produkMeta[modelId].gambar_warna) || {};
}
function _isCurrentStorageUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === new URL(SUPABASE_URL).origin &&
      parsed.pathname.includes('/storage/v1/object/')
    );
  } catch (e) {
    return false;
  }
}
function updateOverlayInvertVisibility(modelId) {
  const wrap = $('pm-ovinvwrap-' + modelId);
  if (!wrap) return;
  wrap.style.display = $('pm-ovinvert-' + modelId)?.checked ? 'block' : 'none';
}
function toggleAllOverlayInvertWarna(modelId, checked) {
  document.querySelectorAll('#pm-ovinvwrap-' + modelId + ' input[type=checkbox]').forEach((cb) => {
    cb.checked = checked;
  });
  updateOverlayInvertWarnaLabel(modelId);
}
function updateOverlayInvertWarnaLabel(modelId) {
  const boxes = [
    ...document.querySelectorAll('#pm-ovinvwrap-' + modelId + ' input[type=checkbox]'),
  ];
  const lbl = $('pm-ovinvwarna-label-' + modelId);
  if (!lbl) return;
  if (!boxes.length) {
    lbl.textContent = 'Belum ada warna';
    return;
  }
  const n = boxes.filter((b) => b.checked).length;
  lbl.textContent =
    n === boxes.length
      ? '✅ Semua warna (' + n + ')'
      : n === 0
        ? 'Tidak ada warna dipilih'
        : n + ' dari ' + boxes.length + ' warna';
}
function setOverlayMode(modelId, mode) {
  const hid = $('pm-ovmode-' + modelId);
  if (hid) hid.value = mode;
  const bo = $('pm-ovmode-over-' + modelId),
    bu = $('pm-ovmode-under-' + modelId);
  if (bo) bo.className = 'btn btn-sm ' + (mode === 'over' ? 'btn-navy' : 'btn-outline');
  if (bu) bu.className = 'btn btn-sm ' + (mode === 'under' ? 'btn-navy' : 'btn-outline');
  updateOverlayPreview(modelId);
}
async function handleOverlayUpload(modelId, inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    toast('⚠️ File harus berupa gambar');
    inputEl.value = '';
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    toast('⚠️ Ukuran file terlalu besar (maks 15MB)');
    inputEl.value = '';
    return;
  }
  toast('⏳ Memproses & mengupload gambar overlay...');
  try {
    const dataUrl = await compressImage(file, 900, 0.82);
    // Upload ke Storage, simpan URL (bukan base64)
    const uploadFile = _dataUrlToFile(dataUrl, 'overlay_' + modelId);
    const url = await _uploadGambarPesanan(uploadFile, 'overlay_' + modelId);
    $('pm-ov-' + modelId).value = url;
    updateOverlayPreview(modelId);
    toast('✅ Gambar overlay diupload — klik Simpan untuk menyimpan');
  } catch (e) {
    console.error(e);
    toast('❌ Gagal upload gambar overlay: ' + e.message);
  }
}
function ensureImgLightbox() {
  if ($('imgLightboxModal')) return;
  const div = document.createElement('div');
  div.id = 'imgLightboxModal';
  div.style.cssText =
    'display:none;position:fixed;inset:0;background:rgba(11,22,51,.92);z-index:9999;align-items:center;justify-content:center;padding:24px';
  div.innerHTML =
    '<img id="imgLightboxImg" style="max-width:100%;max-height:100%;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.4)">';
  div.onclick = closeImgLightbox;
  document.body.appendChild(div);
}
function openImgLightbox(url) {
  if (!url) return;
  ensureImgLightbox();
  $('imgLightboxImg').src = url;
  $('imgLightboxModal').style.display = 'flex';
}
function closeImgLightbox() {
  const m = $('imgLightboxModal');
  if (m) m.style.display = 'none';
}
function toggleOvZoom(modelId) {
  const box = $('pm-ovpreview-' + modelId);
  if (!box) return;
  const zoomed = box.dataset.zoomed === '1';
  if (zoomed) {
    box.style.width = '96px';
    box.style.height = '96px';
    box.dataset.zoomed = '0';
  } else {
    const sz = Math.min(320, window.innerWidth - 64);
    box.style.width = sz + 'px';
    box.style.height = sz + 'px';
    box.dataset.zoomed = '1';
  }
}
function clearOverlay(modelId) {
  const uv = $('pm-ov-' + modelId);
  if (uv) uv.value = '';
  const ufile = $('pm-ovfile-' + modelId);
  if (ufile) ufile.value = '';
  updateOverlayPreview(modelId);
  toast('🗑 Gambar tambahan dihapus — klik Simpan untuk menyimpan');
}
function updateOverlayPreview(modelId) {
  const url = $('pm-ov-' + modelId)?.value || '';
  const size = +($('pm-ovsize-' + modelId)?.value || 40);
  const x = +($('pm-ovx-' + modelId)?.value || 50);
  const y = +($('pm-ovy-' + modelId)?.value || 50);
  const sv = $('pm-ovsizeval-' + modelId);
  if (sv) sv.textContent = size;
  const xv = $('pm-ovxval-' + modelId);
  if (xv) xv.textContent = x;
  const yv = $('pm-ovyval-' + modelId);
  if (yv) yv.textContent = y;
  const img = $('pm-ovimg-' + modelId);
  if (img) {
    if (url) {
      img.src = url;
      img.style.display = 'block';
      img.style.left = x + '%';
      img.style.top = y + '%';
      img.style.width = size + '%';
    } else {
      img.style.display = 'none';
    }
  }
}
async function saveProdukMeta(modelId) {
  if (!sb) {
    toast('⚠️ Belum tersambung ke Supabase');
    return;
  }
  const cur = produkMeta[modelId] || {};
  // Gabungkan foto per-warna yang tersimpan sebelumnya dengan yang baru diupload/dihapus admin di panel ini.
  const gambar_warna = { ...(cur.gambar_warna || {}) };
  const pendingC = pendingColorImg[modelId] || {};
  Object.keys(pendingC).forEach((k) => {
    if (pendingC[k]) gambar_warna[k] = pendingC[k];
    else delete gambar_warna[k];
  });
  const gambar_varian = { ...(cur.gambar_varian || {}) };
  const pendingV = pendingVariantImg[modelId] || {};
  Object.keys(pendingV).forEach((key) => {
    if (pendingV[key]) gambar_varian[key] = pendingV[key];
    else delete gambar_varian[key];
  });
  const overlay_url = ($('pm-ov-' + modelId)?.value || '').trim();
  const overlay_invert_warna = [
    ...document.querySelectorAll('#pm-ovinvwrap-' + modelId + ' input[type=checkbox]:checked'),
  ].map((cb) => cb.dataset.color);
  const row = {
    model_id: modelId,
    gambar_url: $('pm-img-' + modelId).value.trim(),
    gambar_warna,
    gambar_varian,
    overlay_url,
    overlay_mode: $('pm-ovmode-' + modelId)?.value || 'over',
    overlay_size: +($('pm-ovsize-' + modelId)?.value || 40),
    overlay_x: +($('pm-ovx-' + modelId)?.value || 50),
    overlay_y: +($('pm-ovy-' + modelId)?.value || 50),
    overlay_invert: $('pm-ovinvert-' + modelId)?.checked !== false,
    overlay_invert_warna,
    kategori: cur.kategori || '',
    min_order: cur.min_order || 1,
    estimasi_hari: cur.estimasi_hari || '',
    badge: cur.badge || '',
    deskripsi: cur.deskripsi || '',
    aktif: cur.aktif === true,
  };
  const { error } = await sb.from('pesanan_produk_meta').upsert(row, { onConflict: 'model_id' });
  if (error) {
    console.error(error);
    toast('❌ Gagal simpan: pastikan kolom metadata gambar terbaru sudah tersedia di Supabase');
    return;
  }
  delete pendingColorImg[modelId];
  delete pendingVariantImg[modelId];
  produkMeta[modelId] = { ...produkMeta[modelId], ...row };
  buildProducts();
  toast('💾 Produk disimpan');
  renderAdmin();
}
async function toggleProdukAktif(modelId) {
  if (!sb) {
    toast('⚠️ Belum tersambung ke Supabase');
    return;
  }
  const cur = produkMeta[modelId]?.aktif === true;
  const row = { model_id: modelId, aktif: !cur };
  const { error } = await sb.from('pesanan_produk_meta').upsert(row, { onConflict: 'model_id' });
  if (error) {
    console.error(error);
    toast('❌ Gagal update');
    return;
  }
  produkMeta[modelId] = { ...produkMeta[modelId], ...row };
  buildProducts();
  renderAdmin();
  toast(!cur ? 'Produk ditampilkan' : 'Produk disembunyikan dari katalog');
}
function adminSettings() {
  const REALTIME_MARKER_SQL = `
-- BEGIN RADJA VERSION-ONLY REALTIME MARKER
create table if not exists public.radja_realtime_marker (
  marker_id smallint primary key default 1 check (marker_id = 1),
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default clock_timestamp()
);

insert into public.radja_realtime_marker (marker_id, version)
values (1, 1)
on conflict (marker_id) do nothing;

alter table public.radja_realtime_marker enable row level security;
revoke all on public.radja_realtime_marker from public, anon, authenticated;
grant select on public.radja_realtime_marker to authenticated;
drop policy if exists rls_realtime_marker_signal_read on public.radja_realtime_marker;
create policy rls_realtime_marker_signal_read on public.radja_realtime_marker
  for select to authenticated
  using (
    marker_id = 1
    and public.rls_app_role() in ('owner', 'buyer', 'employee')
  );

create or replace function public.bump_radja_realtime_marker()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.radja_realtime_marker
     set version = version + 1,
         updated_at = clock_timestamp()
   where marker_id = 1;
  return null;
end;
$$;
revoke all on function public.bump_radja_realtime_marker() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'brand', 'model', 'warna', 'ukuran',
    'riwayat_input', 'riwayat_input_item',
    'pesanan_produk_meta', 'pesanan_brand_meta',
    'transaksi', 'transaksi_item', 'produksi_orders'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists rp_version_marker_%I on public.%I', t, t);
      execute format(
        'create trigger rp_version_marker_%I after insert or update or delete on public.%I for each statement execute function public.bump_radja_realtime_marker()',
        t, t
      );
    end if;
  end loop;
end;
$$;

do $$
begin
  begin
    alter publication supabase_realtime add table public.radja_realtime_marker;
  exception when duplicate_object then
    null;
  end;
end;
$$;
-- END RADJA VERSION-ONLY REALTIME MARKER
`;

  const ORDER_OWNERSHIP_SQL = `
-- Pesanan Buyer ownership hardening.
-- This migration intentionally leaves historical buyer_account_id values NULL.
-- Legacy rows remain visible only to Owner after the policies below are installed.
begin;

do $$
begin
  if to_regclass('public.produksi_orders') is null then
    raise exception 'produksi_orders is required';
  end if;
  if to_regclass('public.app_access_accounts') is null then
    raise exception 'app_access_accounts is required';
  end if;
  if to_regprocedure('public.rls_app_role()') is null
     or to_regprocedure('public.rls_access_account_id()') is null then
    raise exception 'access helpers must be installed before buyer ownership migration';
  end if;
  if to_regclass('public.v_stok_ringkas') is null then
    raise exception 'v_stok_ringkas is required for checkout variant validation';
  end if;
end $$;

alter table public.produksi_orders
  add column if not exists buyer_account_id uuid;

alter table public.produksi_orders
  drop constraint if exists produksi_orders_buyer_account_id_fkey;

alter table public.produksi_orders
  add constraint produksi_orders_buyer_account_id_fkey
  foreign key (buyer_account_id)
  references public.app_access_accounts(id)
  on delete restrict;

create index if not exists produksi_orders_buyer_account_id_idx
  on public.produksi_orders (buyer_account_id, created_at desc);

create or replace function public.validate_pesanan_order_payload()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_role text;
  v_item jsonb;
  v_model_id bigint;
  v_qty integer;
  v_brand text;
  v_name text;
  v_color text;
  v_size text;
  v_price numeric;
  v_model public.model%rowtype;
begin
  v_role := public.rls_app_role();
  if v_role is null then
    raise exception 'ACTIVE_ACCESS_ACCOUNT_REQUIRED';
  end if;

  -- Never trust a caller-supplied ownership value. Buyer ownership is stamped
  -- from the validated server-side access account.
  if v_role = 'buyer' then
    new.buyer_account_id := public.rls_access_account_id();
  elsif v_role <> 'owner' then
    raise exception 'OWNER_OR_BUYER_REQUIRED';
  end if;

  if jsonb_typeof(new.items) is distinct from 'array' then
    raise exception 'ORDER_ITEMS_MUST_BE_ARRAY';
  end if;

  for v_item in select value from jsonb_array_elements(new.items)
  loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or coalesce(v_item->>'pid', '') !~ '^[0-9]+$'
       or coalesce(v_item->>'brand', '') = ''
       or coalesce(v_item->>'name', '') = ''
       or coalesce(v_item->>'color', '') = ''
       or coalesce(v_item->>'size', '') = ''
       or coalesce(v_item->>'qty', '') !~ '^[1-9][0-9]*$'
       or jsonb_typeof(v_item->'est') is distinct from 'array'
       or jsonb_array_length(v_item->'est') < 1
       or coalesce(v_item->'est'->>0, '') !~ '^[0-9]+(\.[0-9]+)?$' then
      raise exception 'INVALID_ORDER_ITEM';
    end if;

    v_model_id := (v_item->>'pid')::bigint;
    v_qty := (v_item->>'qty')::integer;
    v_brand := upper(trim(v_item->>'brand'));
    v_name := upper(trim(v_item->>'name'));
    v_color := upper(trim(v_item->>'color'));
    v_size := upper(trim(v_item->>'size'));
    v_price := (v_item->'est'->>0)::numeric;

    select * into v_model
      from public.model m
     where m.id = v_model_id;
    if not found then
      raise exception 'ORDER_MODEL_NOT_FOUND:%', v_model_id;
    end if;

    if upper(trim(coalesce(v_model.brand_nama, ''))) is distinct from v_brand
       or upper(trim(coalesce(v_model.nama, ''))) is distinct from v_name
       or v_model.harga::numeric is distinct from v_price then
      raise exception 'ORDER_CATALOG_PRICE_MISMATCH:%', v_model_id;
    end if;

    if not exists (
      select 1 from public.pesanan_brand_meta pbm
       where pbm.brand_id = v_model.brand_id
         and pbm.aktif is true
    ) then
      raise exception 'ORDER_BRAND_NOT_AVAILABLE:%', v_model_id;
    end if;

    if not exists (
      select 1 from public.warna w
       where upper(trim(w.nama)) = v_color
    ) or not exists (
      select 1 from public.ukuran u
       where upper(trim(u.nama)) = v_size
    ) then
      raise exception 'ORDER_VARIANT_LOOKUP_NOT_FOUND:%', v_model_id;
    end if;

    -- The checkout UI only offers stocked model/color/size combinations. Repeat
    -- that invariant in the database so a forged JSON payload cannot bypass it.
    if not exists (
      select 1
        from public.v_stok_ringkas s
       where upper(trim(s.brand)) = v_brand
         and upper(trim(s.model)) = v_name
         and upper(trim(s.warna)) = v_color
         and upper(trim(s.ukuran)) = v_size
    ) then
      raise exception 'ORDER_VARIANT_NOT_AVAILABLE:%:%:%', v_name, v_color, v_size;
    end if;

    if v_qty <= 0 then
      raise exception 'ORDER_QTY_INVALID';
    end if;
  end loop;

  return new;
end;
$$;

revoke all on function public.validate_pesanan_order_payload() from public, anon, authenticated;
drop trigger if exists trg_validate_pesanan_order_payload on public.produksi_orders;
create trigger trg_validate_pesanan_order_payload
before insert or update of items, buyer_account_id on public.produksi_orders
for each row execute function public.validate_pesanan_order_payload();

alter table public.produksi_orders enable row level security;
revoke all on table public.produksi_orders from public, anon, authenticated;
grant select, insert, update, delete on table public.produksi_orders to authenticated;

drop policy if exists "ord insert" on public.produksi_orders;
drop policy if exists "ord read" on public.produksi_orders;
drop policy if exists "ord update" on public.produksi_orders;
drop policy if exists "ord delete" on public.produksi_orders;
drop policy if exists rls_owner_all on public.produksi_orders;
drop policy if exists rls_orders_buyer_select on public.produksi_orders;
drop policy if exists rls_orders_buyer_insert on public.produksi_orders;

create policy rls_owner_all on public.produksi_orders
  for all to authenticated
  using (public.rls_app_role() = 'owner')
  with check (public.rls_app_role() = 'owner');

create policy rls_orders_buyer_select on public.produksi_orders
  for select to authenticated
  using (
    public.rls_app_role() = 'buyer'
    and buyer_account_id = public.rls_access_account_id()
  );

create policy rls_orders_buyer_insert on public.produksi_orders
  for insert to authenticated
  with check (
    public.rls_app_role() = 'buyer'
    and buyer_account_id = public.rls_access_account_id()
  );

commit;
`;

  const SQL =
    "-- RADJA Konveksi — Pesanan + Sinkron Stok Inventory (jalankan sekali)\ncreate table if not exists public.produksi_orders (\n  id bigint generated always as identity primary key,\n  order_code text unique not null,\n  items jsonb not null default '[]',\n  stage int not null default 0,\n  status_bayar text not null default 'belum_lunas',\n  created_at timestamptz not null default now()\n);\nalter table public.produksi_orders enable row level security;\n-- Jaga-jaga kalau tabel produksi_orders sudah ada sebelumnya (dibuat sebelum fitur status pembayaran ini):\nalter table public.produksi_orders add column if not exists status_bayar text not null default 'belum_lunas';\n-- Fitur catat nama/WA/alamat pelanggan sengaja TIDAK dipakai (kurang efisien untuk alur kerja saat ini) —\n-- hapus kolomnya kalau masih ada dari versi sebelumnya:\nalter table public.produksi_orders drop column if exists customer_name;\nalter table public.produksi_orders drop column if exists whatsapp;\nalter table public.produksi_orders drop column if exists address;\n-- Kolom catatan vendor (request/permintaan khusus saat checkout), muncul sebagai notifikasi di Admin:\nalter table public.produksi_orders add column if not exists note text;\n-- Kolom prioritas item: array key item yang ditandai URGENT oleh customer (dibaca app Inventory untuk badge notifikasi):\nalter table public.produksi_orders add column if not exists priority_items jsonb default '[]'::jsonb;\n-- Kolom penghubung di sisi app Inventory (transaksi.order_code) supaya pelunasan di Inventory\n-- otomatis meng-update status_bayar pesanan ini. Ditambahkan di sini juga (dengan IF EXISTS)\n-- supaya SQL ini aman dijalankan di urutan manapun terhadap SQL app Inventory.\ndo $$\nbegin\n  if exists (select 1 from information_schema.tables where table_name = 'transaksi') then\n    alter table transaksi add column if not exists order_code text;\n  end if;\nend $$;\n-- Remove legacy permissive policies before applying account-owned access.\nalter table public.produksi_orders add column if not exists buyer_account_id uuid;\ndrop policy if exists \"ord insert\" on public.produksi_orders;\ndrop policy if exists \"ord read\" on public.produksi_orders;\ndrop policy if exists \"ord update\" on public.produksi_orders;\ndrop policy if exists \"ord delete\" on public.produksi_orders;\nrevoke all on public.produksi_orders from public, anon, authenticated;\ngrant select, insert, update, delete on public.produksi_orders to authenticated;\ndrop policy if exists rls_owner_all on public.produksi_orders;\ndrop policy if exists rls_orders_buyer_select on public.produksi_orders;\ndrop policy if exists rls_orders_buyer_insert on public.produksi_orders;\ncreate policy rls_owner_all on public.produksi_orders for all to authenticated using (public.rls_app_role() = 'owner') with check (public.rls_app_role() = 'owner');\ncreate policy rls_orders_buyer_select on public.produksi_orders for select to authenticated using (public.rls_app_role() = 'buyer' and buyer_account_id = public.rls_access_account_id());\ncreate policy rls_orders_buyer_insert on public.produksi_orders for insert to authenticated with check (public.rls_app_role() = 'buyer' and buyer_account_id = public.rls_access_account_id());\n\n-- Tabel metadata tampilan produk milik PESANAN saja (gambar, deskripsi, dst).\n-- TIDAK menyentuh tabel Inventory (brand/model/warna/ukuran/riwayat_input*/transaksi*).\ncreate table if not exists public.pesanan_produk_meta (\n  model_id bigint primary key,\n  gambar_url text,\n  gambar_warna jsonb default '{}'::jsonb,\n  gambar_varian jsonb not null default '{}'::jsonb,\n  auto_tint boolean default false,\n  overlay_url text,\n  overlay_mode text default 'over',\n  overlay_size numeric default 40,\n  overlay_x numeric default 50,\n  overlay_y numeric default 50,\n  overlay_invert boolean default true,\n  overlay_invert_warna jsonb,\n  kategori text,\n  deskripsi text,\n  min_order int default 1,\n  estimasi_hari text,\n  badge text,\n  aktif boolean default true,\n  updated_at timestamptz default now()\n);\nalter table public.pesanan_produk_meta enable row level security;\nrevoke all on public.pesanan_produk_meta from public,anon,authenticated;\ngrant select,insert,update,delete on public.pesanan_produk_meta to authenticated;\ndrop policy if exists rls_owner_all on public.pesanan_produk_meta;\ncreate policy rls_owner_all on public.pesanan_produk_meta for all to authenticated using (public.rls_app_role()='owner') with check (public.rls_app_role()='owner');\ndrop policy if exists rls_pesanan_meta_buyer_read on public.pesanan_produk_meta;\ncreate policy rls_pesanan_meta_buyer_read on public.pesanan_produk_meta for select to authenticated using (public.rls_app_role()='buyer');\n-- Jaga-jaga kalau tabel pesanan_produk_meta sudah ada sebelumnya (dibuat sebelum fitur gambar per-warna & auto-warna ini):\nalter table public.pesanan_produk_meta add column if not exists gambar_warna jsonb default '{}'::jsonb;\nalter table public.pesanan_produk_meta add column if not exists gambar_varian jsonb not null default '{}'::jsonb;\nalter table public.pesanan_produk_meta add column if not exists auto_tint boolean default false;\n-- Gambar Tambahan (overlay/print) di atas Gambar Utama — posisi layer, ukuran & letak diatur admin:\nalter table public.pesanan_produk_meta add column if not exists overlay_url text;\nalter table public.pesanan_produk_meta add column if not exists overlay_mode text default 'over';\nalter table public.pesanan_produk_meta add column if not exists overlay_size numeric default 40;\nalter table public.pesanan_produk_meta add column if not exists overlay_x numeric default 50;\nalter table public.pesanan_produk_meta add column if not exists overlay_y numeric default 50;\nalter table public.pesanan_produk_meta add column if not exists overlay_invert boolean default true;\n-- Daftar nama warna (array JSON) yang gambar tambahannya di-invert — dipilih manual oleh admin lewat checklist,\n-- menggantikan deteksi otomatis gelap/terang. NULL (belum pernah disimpan/produk lama) = invert SEMUA warna\n-- (kompatibel dengan perilaku lama) sampai admin menyimpan pilihannya sendiri lewat panel admin.\nalter table public.pesanan_produk_meta add column if not exists overlay_invert_warna jsonb;\n\n-- Filter brand khusus Pesanan: brand lama yang saat ini tampil dipertahankan, brand baru default OFF.\ncreate table if not exists public.pesanan_brand_meta (\n  brand_id bigint primary key references public.brand(id) on delete cascade,\n  aktif boolean not null default false,\n  updated_at timestamptz not null default now()\n);\ninsert into public.pesanan_brand_meta (brand_id,aktif)\nselect b.id,true from public.brand b\nwhere upper(trim(coalesce(b.nama,''))) not in ('BM','DAP KIDS','DUPLEK','DUPLEX','PESANAN','POLOSAN ANAK','ZOLAQU')\non conflict (brand_id) do nothing;\nalter table public.pesanan_brand_meta enable row level security;\nrevoke all on public.pesanan_brand_meta from public,anon,authenticated;\ngrant select,insert,update on public.pesanan_brand_meta to authenticated;\ndrop policy if exists rls_owner_all on public.pesanan_brand_meta;\ncreate policy rls_owner_all on public.pesanan_brand_meta for all to authenticated using (public.rls_app_role()='owner') with check (public.rls_app_role()='owner');\ndrop policy if exists rls_pesanan_brand_meta_read on public.pesanan_brand_meta;\ncreate policy rls_pesanan_brand_meta_read on public.pesanan_brand_meta for select to authenticated using (public.rls_app_role() in ('buyer','employee'));\ndrop policy if exists rls_buyer_catalog_read on public.brand;\ncreate policy rls_buyer_catalog_read on public.brand for select to authenticated using (public.rls_app_role()='buyer' and exists (select 1 from public.pesanan_brand_meta pbm where pbm.brand_id=brand.id and pbm.aktif is true));\ncreate or replace view public.radja_model_catalog with (security_barrier=true) as\n  select m.id,m.brand_id,m.brand_nama,m.nama,m.harga from public.model m where public.rls_app_role() in ('owner','employee') or (public.rls_app_role()='buyer' and exists (select 1 from public.pesanan_brand_meta pbm where pbm.brand_id=m.brand_id and pbm.aktif is true));\nrevoke all on public.radja_model_catalog from public,anon,authenticated;\ngrant select on public.radja_model_catalog to authenticated;\n-- View read-only yang menghitung stok bersih per brand+model+warna+ukuran,\n-- meniru logika hitungStokItem() di aplikasi Inventory (masuk - retur - keluar).\ncreate or replace view public.v_stok_ringkas as\nwith masuk as (\n  select upper(trim(ri.brand)) brand, upper(trim(ri.model)) model,\n         upper(trim(rii.warna)) warna, upper(trim(rii.ukuran)) ukuran,\n         case when ri.mode = 'retur' then -rii.qty else rii.qty end as qty_signed,\n         0 as qty_keluar\n  from riwayat_input ri join riwayat_input_item rii on rii.riwayat_input_id = ri.id\n),\nkeluar as (\n  select upper(trim(t.brand)) brand, upper(trim(t.model)) model,\n         upper(trim(ti.warna)) warna, upper(trim(ti.ukuran)) ukuran,\n         -ti.qty as qty_signed, ti.qty as qty_keluar\n  from transaksi t join transaksi_item ti on ti.transaksi_id = t.id\n),\ngab as (select * from masuk union all select * from keluar)\nselect brand, model, warna, ukuran,\n       sum(qty_signed)::int as stok,\n       sum(qty_keluar)::int as terjual\nfrom gab group by brand, model, warna, ukuran;\n\ngrant select on public.v_stok_ringkas to anon, authenticated;\n\n-- Realtime (agar Pesanan otomatis update saat stok Inventory berubah)\n-- PENTING: semua tabel Inventory yang dipantau di setupRealtimeStok() harus\n-- didaftarkan ke publication ini juga, kalau tidak event realtime tidak akan pernah terkirim\n-- (transaksi baru dari app Inventory tidak akan muncul otomatis di Pesanan sampai di-refresh manual).\ndo $$\nbegin\n  begin alter publication supabase_realtime add table pesanan_produk_meta; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table pesanan_brand_meta; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table brand; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table model; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table warna; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table ukuran; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table riwayat_input; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table riwayat_input_item; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table transaksi; exception when duplicate_object then null; end;\n  begin alter publication supabase_realtime add table transaksi_item; exception when duplicate_object then null; end;\n  -- WAJIB: tanpa baris ini, app Inventory (index.html) yang dengar tabel produksi_orders\\n  -- untuk bel/toast/alarm/notifikasi pesanan baru TIDAK AKAN PERNAH menerima event realtime-nya.\\n  begin alter publication supabase_realtime add table produksi_orders; exception when duplicate_object then null; end;\nend $$;" +
    '\n\n' +
    ORDER_OWNERSHIP_SQL +
    '\n\n' +
    REALTIME_MARKER_SQL;
  return (
    '<div class="panel" style="margin-bottom:14px"><h2>🔗 Koneksi Supabase</h2>' +
    '<p style="font-size:12px;color:var(--muted);margin-bottom:6px">' +
    (sb
      ? '🟢 <b style="color:var(--ok)">Tersambung</b> — pesanan tersinkron & katalog stok mengikuti data Inventory secara realtime.'
      : '🔴 <b style="color:var(--danger)">Belum tersambung</b>.') +
    '</p>' +
    '<p style="font-size:12px;color:var(--muted);margin-bottom:14px">URL & Anon Key project Supabase sudah tertanam otomatis di aplikasi ini (sama dengan aplikasi Inventory) — tidak perlu diisi manual. Katalog produk & stok mengikuti data Brand/Model/Warna/Ukuran di sana (read-only); Inventory tidak pernah ditulis dari sini. Jalankan SQL di bawah sekali di Supabase SQL Editor untuk menyiapkan tabel pesanan & view stok.</p>' +
    '<div class="acts" style="display:flex;gap:8px;flex-wrap:wrap">' +
    '<button class="btn btn-outline btn-sm" onclick="testConn()">🔌 Tes Koneksi Pesanan</button>' +
    '<button class="btn btn-outline btn-sm" onclick="copySQL()">📄 Copy SQL Schema</button></div>' +
    '<p style="font-size:11px;color:var(--muted);margin-top:10px">📦 Model ter-load: <b>' +
    masterData.model.length +
    '</b> • Baris stok ter-load: <b>' +
    stokRows.length +
    '</b></p></div>' +
    '<div class="panel"><h2>🔧 Tools Maintenance</h2>' +
    '<p style="font-size:12px;color:var(--muted);margin-bottom:12px">Jika BRAND/MODEL column masih kosong di order history, gunakan tool ini:</p>' +
    '<button class="btn btn-outline btn-sm" onclick="batchMigrateBrandToOrders()">🔄 Auto-Fill Brand ke Semua Order</button></div>' +
    '<div class="panel"><h2>🗜️ Kompres Ulang Gambar Produk Lama</h2>' +
    '<p style="font-size:12px;color:var(--muted);margin-bottom:12px">Foto produk yang diupload sebelum batas ukuran diperkecil ke 591×591px tidak otomatis ikut terkompres. Tool ini memeriksa semua foto produk (Gambar Utama, per Warna, per Ukuran; maks 591px) dan Gambar Tambahan/overlay (maks 900px) yang sudah tersimpan, lalu memperkecil &amp; mengganti otomatis foto yang ukurannya melebihi batas — hanya yang kelebihan yang diproses, sisanya dilewati begitu saja. Proses berjalan dari browser ini, bisa makan waktu tergantung jumlah &amp; ukuran foto, dan jangan tutup halaman selama berjalan.</p>' +
    '<button class="btn btn-outline btn-sm" id="btnBatchCompress" onclick="batchRecompressImages()">🗜️ Kompres Ulang Gambar Lama</button>' +
    '<button class="btn btn-outline btn-sm" onclick="syncOrderPeriod(\'2026-09-12\',\'2026-09-19\')">🔄 Sinkronkan Order 12–18 Sep 2026</button>' +
    '<pre id="batchCompressLog" style="display:none;margin-top:12px;max-height:220px;overflow:auto;background:var(--navy-950);color:#DCE4F7;font-size:11px;line-height:1.6;padding:10px 12px;border-radius:8px;white-space:pre-wrap"></pre></div>' +
    '<textarea id="sqlBox" style="position:fixed;left:-9999px">' +
    SQL +
    '</textarea>'
  );
}
async function syncOrderPeriod(fromDate, toDateExclusive) {
  if (!sb) {
    toast('⚠️ Belum tersambung ke Supabase');
    return;
  }
  if (!confirm('Sinkronkan ulang seluruh order 12–18 September 2026 ke Inventory?')) return;
  const from = new Date(fromDate + 'T00:00:00+07:00').toISOString();
  const to = new Date(toDateExclusive + 'T00:00:00+07:00').toISOString();
  toast('⏳ Memuat order periode...');
  try {
    const { data, error } = await sb
      .from(ORDERS_TABLE)
      .select('*')
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at', { ascending: true });
    if (error) throw error;
    if (!data?.length) {
      toast('ℹ️ Tidak ada order pada periode tersebut');
      return;
    }
    let berhasil = 0,
      gagal = 0;
    for (const row of data) {
      const order = rowToOrder(row);
      const ok = await syncStokKeluarPesanan(order.code, order.items, row.created_at);
      if (ok) berhasil++;
      else gagal++;
    }
    toast(
      '✅ Sinkron periode selesai: ' +
        berhasil +
        ' order berhasil' +
        (gagal ? ' • ' + gagal + ' gagal' : ''),
    );
  } catch (e) {
    console.error('Gagal sinkron periode order:', e);
    toast('❌ Sinkron periode gagal: ' + (e.message || e.code || 'unknown error'));
  }
}
// Dipanggil otomatis setelah inventory load mengisi brand yang kosong di memory —
// sync perubahan itu ke Supabase supaya permanent (silent, tanpa toast).
async function _autoSyncBrandToCloud() {
  if (!sb) return;
  const dirty = orders.filter((o) => o.items.some((it) => it.brand));
  for (const o of dirty) {
    try {
      await sb.from(ORDERS_TABLE).update({ items: o.items }).eq('order_code', o.code);
    } catch (e) {
      console.warn('[Fix] Gagal sync brand order', o.code, e);
    }
  }
}
async function batchMigrateBrandToOrders() {
  if (!sb || !PRODUCTS.length) {
    toast('⚠️ Belum siap: PRODUCTS belum ter-load atau belum connected');
    return;
  }
  const count = orders.reduce((a, o) => {
    o.items.forEach((it) => {
      if (!it.brand && it.pid) {
        const prod = P(it.pid);
        if (prod) ((it.brand = prod.brand || ''), a++);
      }
    });
    return a;
  }, 0);
  if (count === 0) {
    toast('✅ Semua order items sudah punya brand.');
    return;
  }
  toast('⟳ Menyimpan ' + count + ' item...');
  LS.set('rj_orders', orders);
  let synced = 0,
    failed = 0;
  for (const o of orders) {
    if (!o.items.some((it) => it.brand)) continue;
    const { error } = await sb
      .from(ORDERS_TABLE)
      .update({ items: o.items })
      .eq('order_code', o.code)
      .then(
        (r) => r,
        (e) => ({ error: e }),
      );
    if (error) {
      failed++;
      console.error('Gagal sync ' + o.code, error);
    } else synced++;
  }
  renderAdmin();
  toast(
    '✅ Migration selesai: ' +
      synced +
      ' order synced' +
      (failed ? ' • ' + failed + ' failed' : ''),
  );
}
function copySQL() {
  const t = $('sqlBox');
  if (!t.value.includes('Kompatibilitas Inventory: status selesai disiapkan'))
    t.value +=
      '\n\n-- Kompatibilitas Inventory: status selesai disiapkan lintas perangkat.\nALTER TABLE public.produksi_orders ADD COLUMN IF NOT EXISTS disiapkan_selesai boolean NOT NULL DEFAULT false;';
  t.style.left = '0';
  t.select();
  document.execCommand('copy');
  t.style.left = '-9999px';
  toast('📄 SQL schema disalin');
}
async function testConn() {
  if (!settings.url || !settings.key) {
    toast('⚠️ Isi URL & Anon Key dulu');
    return;
  }
  initSupabase();
  if (!sb) {
    toast('❌ Gagal membuat koneksi. Cek URL & Key.');
    return;
  }
  try {
    const { error } = await sb
      .from(ORDERS_TABLE)
      .select('*', { count: 'exact', head: false })
      .limit(1);
    if (error) throw error;
    toast('✅ Terhubung ke tabel ' + ORDERS_TABLE + '!');
  } catch (e) {
    console.error(e);
    toast('❌ Gagal: tabel belum ada / RLS salah. Jalankan SQL Schema dulu.');
  }
}

// Semua persiapan awal (katalog+stok dari Inventory, sinkron pesanan cloud, buka koneksi
// realtime) dijalankan paralel DI BELAKANG boot-overlay, supaya begitu overlay terbuka
// halaman yang tampil sudah lengkap & konsisten — bukan render dulu baru "loncat" isinya
// pas data cloud nyusul datang. Progress bar-nya benaran mengikuti tahap yang sedang
// berjalan (bukan animasi dekoratif), total panjang garis 176 (184 dikurangi margin 4+4).
const BOOT_TRACK_LEN = 176;
const BOOT_MIN_MS = 2000;
const BOOT_STARTED_AT = performance.now();
function _setBootProgress(pct, label) {
  pct = Math.max(0, Math.min(100, pct));
  if (label && window.RadjaAuthTransition?.isActive())
    window.RadjaAuthTransition.update(label.toUpperCase());
  const fillEl = $('boot-fill');
  if (fillEl) fillEl.style.strokeDashoffset = String(BOOT_TRACK_LEN - (BOOT_TRACK_LEN * pct) / 100);
  const needleEl = $('boot-needle');
  if (needleEl) needleEl.style.left = 4 + (pct / 100) * BOOT_TRACK_LEN + 'px';
  const pctEl = $('boot-pct');
  if (pctEl) pctEl.textContent = Math.round(pct) + '%';
  if (label) {
    const txtEl = $('boot-status');
    if (txtEl && txtEl.textContent !== label) {
      txtEl.style.opacity = '0';
      setTimeout(() => {
        txtEl.textContent = label;
        txtEl.style.opacity = '1';
      }, 150);
    }
    const loaderStatus = $('rp-loader-status');
    if (loaderStatus) loaderStatus.textContent = label.toUpperCase();
  }
}
function _hideBootOverlay() {
  const ov = $('boot-overlay');
  document.body.classList.remove('boot-lock');
  if (!ov) return;
  const hide = () => {
    ov.classList.add('hide');
    window.RadjaAuthTransition?.finish();
    setTimeout(() => {
      ov.remove();
    }, 420);
  };
  const remaining = Math.max(0, BOOT_MIN_MS - (performance.now() - BOOT_STARTED_AT));
  setTimeout(hide, remaining);
}
function _withBootTimeout(promise, ms) {
  return Promise.race([promise, new Promise((res) => setTimeout(res, ms))]);
}
async function bootApp() {
  updateBadge();
  _setBootProgress(6, 'Menghubungkan ke server...');
  if (sb) {
    try {
      const invP = loadInventoryData().then(() =>
        _setBootProgress(65, 'Menyusun katalog & stok...'),
      );
      const ordP = syncOrdersFromCloud().then(() =>
        _setBootProgress(85, 'Sinkron data pesanan...'),
      );
      await _withBootTimeout(Promise.all([invP, ordP]), 8000);
    } catch (e) {
      console.error('Gagal menyiapkan data awal:', e);
    }
    _setBootProgress(93, 'Menyalakan live sync...');
    setupRealtimeStok();
  } else {
    _setBootProgress(70, 'Mode offline...');
  }
  renderHome();
  updateBadge();
  _setBootProgress(100, 'Siap!');
  setTimeout(_hideBootOverlay, 260);
}
bootApp();

let swController = null;
let updateNotified = false; // Track jika user sudah diberi notif
const UPDATE_NOTICE_KEY = 'radja-pesanan-last-update-notice';

function _readServiceWorkerVersion(worker) {
  return new Promise((resolve) => {
    if (!worker) {
      resolve(null);
      return;
    }
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 1500);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data?.type === 'SW_VERSION' ? event.data.version : null);
    };
    try {
      worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
    } catch (e) {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

async function _notifyNewServiceWorker(worker) {
  const version = await _readServiceWorkerVersion(worker);
  if (!version || localStorage.getItem(UPDATE_NOTICE_KEY) === version) return;
  localStorage.setItem(UPDATE_NOTICE_KEY, version);
  _notifyAppUpdate('statechange');
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        swController = navigator.serviceWorker.controller;
        reg.update().catch(() => {});
        if (reg.waiting && navigator.serviceWorker.controller) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }

        // Detect update instalasi (SW baru tersedia)
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;

          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              // Ada SW lama yang masih aktif, jadi ada update
              _notifyNewServiceWorker(newWorker);
            }
          });
        });
      })
      .catch((err) => console.warn('[PWA] SW registration failed:', err));
  });
}

// State tracking untuk prevent duplicate notifikasi
let _updateTimeouts = {};

// Tampilkan notifikasi update aplikasi (robust version)
function _notifyAppUpdate(reason) {
  const existing = document.getElementById('update-notification');
  if (existing) {
    return;
  }

  // Debounce: kalau dalam 500ms ada notif yang sama, skip
  const key = 'update-' + reason;
  if (_updateTimeouts[key]) return;
  _updateTimeouts[key] = true;
  setTimeout(() => {
    delete _updateTimeouts[key];
  }, 500);

  updateNotified = true;

  const notif = document.createElement('div');
  notif.id = 'update-notification';
  const icon = document.createElement('div');
  icon.className = 'update-icon';
  icon.textContent = '↻';
  icon.setAttribute('aria-hidden', 'true');

  const copy = document.createElement('div');
  copy.className = 'update-copy';
  const title = document.createElement('div');
  title.className = 'update-title';
  title.textContent = 'Update aplikasi tersedia';
  const sub = document.createElement('div');
  sub.className = 'update-sub';
  sub.textContent = 'Muat ulang untuk memakai versi terbaru.';
  copy.appendChild(title);
  copy.appendChild(sub);

  const closeBtn = document.createElement('button');
  closeBtn.className = 'update-close';
  closeBtn.setAttribute('aria-label', 'Tutup notifikasi update');
  closeBtn.textContent = '✕';
  closeBtn.onclick = () => notif.remove();

  const reloadBtn = document.createElement('button');
  reloadBtn.className = 'update-reload';
  reloadBtn.textContent = '↻ Muat ulang';
  reloadBtn.onclick = () => {
    reloadBtn.textContent = '⟳ Memuat...';
    reloadBtn.disabled = true;
    // Hard reload: skip cache completely & clear service worker cache
    if ('caches' in window) {
      caches.keys().then((names) => {
        names.forEach((name) => caches.delete(name));
      });
    }
    setTimeout(() => {
      window.location.reload();
    }, 100);
  };

  const actions = document.createElement('div');
  actions.className = 'update-actions';
  actions.appendChild(reloadBtn);
  actions.appendChild(closeBtn);
  notif.appendChild(icon);
  notif.appendChild(copy);
  notif.appendChild(actions);
  document.body.appendChild(notif);

  // Auto-remove setelah 15 detik jika user tidak klik
  const autoRemoveTimer = setTimeout(() => {
    if (notif.parentNode) {
      notif.style.opacity = '0';
      notif.style.transform = 'translateY(20px)';
      notif.style.transition = 'all .3s ease';
      setTimeout(() => {
        if (notif.parentNode) notif.remove();
      }, 300);
    }
  }, 15000);

  // Clear timer kalau user close manual
  closeBtn.onclick = () => {
    clearTimeout(autoRemoveTimer);
    notif.remove();
  };
}

let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const btn = $('installBtn');
  if (btn) btn.classList.remove('hidden');
});
async function doInstall() {
  if (!deferredInstallPrompt) return;
  $('installBtn').classList.add('hidden');
  deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  if (outcome !== 'accepted') $('installBtn').classList.remove('hidden');
  deferredInstallPrompt = null;
}
window.addEventListener('appinstalled', () => {
  const btn = $('installBtn');
  if (btn) btn.classList.add('hidden');
  deferredInstallPrompt = null;
  toast('✅ Aplikasi berhasil diinstal');
});
