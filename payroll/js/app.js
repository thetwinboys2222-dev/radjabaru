// ===== SUPABASE INIT =====
const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
const {
  createEmployeeByOwner,
  resetEmployeePin,
  archiveEmployee,
  permanentlyDeleteEmployee,
  listEmployees,
  renamePayrollSection,
  getRadjaClient,
} = await import(new URL('/shared/radja-access.js?v=5', location.origin));

const SUPABASE_URL = 'https://zekapkummftbpgyfcemr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_uhI2424t32ar_rVLkAfZ5w_FnsTU_YL';
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const INVENTORY_URL = 'https://lkguasmeqbucsserqujd.supabase.co';
const INVENTORY_ANON_KEY = 'sb_publishable_3sXr47QVZJgN26MDELyc5A_99WcLLOt';

const COL = {
  master: 'payroll_master',
  harga: 'payroll_harga',
  input: 'payroll_input',
  pinjaman: 'payroll_pinjaman',
  bayar: 'payroll_bayar',
};
const PRODUCTION_FORM_GROUPS = [
  { value: 'cutting', label: 'CUTTING' },
  { value: 'primary', label: 'SEWING' },
  { value: 'secondary', label: 'QC' },
  { value: 'packing', label: 'PACKING' },
  { value: 'admin', label: 'ADMIN' },
];

// ====================================================================
// SUPABASE HELPER FUNCTIONS
// Wrapper sederhana untuk operasi CRUD ke Supabase Postgres.
//
// Setiap tabel Supabase memiliki kolom:
//   id (text, primary key)
//   data (jsonb)  -> seluruh field record
//   created_at (timestamptz)
// ====================================================================

const db = { __isShimDb: true };
const _SESSION_ID = Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 8);

function _genId() {
  // generate random unique id
  return crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '')
    : 'id' + Date.now() + Math.random().toString(36).slice(2);
}

function sbTable(_db, name) {
  return { __table: name };
}

function sbDoc(_db, name, id) {
  // dukung pemanggilan sbDoc(db, name, id) maupun sbDoc(collectionRef, id)
  if (typeof name === 'object' && name && name.__table) {
    return { __table: name.__table, __id: id };
  }
  return { __table: name, __id: id };
}

function sbTimestamp() {
  return new Date().toISOString();
}

// FIX BUG: sebagian data lama menyimpan `waktu` bukan sebagai string ISO
// (mis. objek timestamp gaya Firestore {seconds,nanoseconds} atau angka
// epoch dari era sebelum migrasi ke Supabase). Kode lama pakai
// `.localeCompare()` langsung ke `waktu`, yang CRASH kalau nilainya bukan
// string (TypeError: ...localeCompare is not a function) — ini yang bikin
// proses sort di getRekapPinjamanLocal/getRekapPinjamanPerJenisLocal
// berhenti di tengah jalan sehingga tabel Rekap Pinjaman kelihatan kosong.
// Fungsi ini menormalkan SEMUA kemungkinan format jadi angka milidetik
// yang bisa dibandingkan langsung, dengan fallback ke tanggalISO.
function _waktuSortMs(item) {
  const w = item && item.waktu;
  if (w && typeof w === 'object') {
    if (typeof w.seconds === 'number') return w.seconds * 1000 + (w.nanoseconds || 0) / 1e6;
    if (typeof w.toMillis === 'function') {
      try {
        return w.toMillis();
      } catch (e) {}
    }
  }
  if (typeof w === 'number' && !isNaN(w)) return w;
  if (typeof w === 'string' && w) {
    const t = Date.parse(w);
    if (!isNaN(t)) return t;
  }
  const t2 = Date.parse((item && item.tanggalISO) || '');
  return isNaN(t2) ? 0 : t2;
}

function _mkError(rawErr, fallbackCode) {
  const e = new Error((rawErr && rawErr.message) || 'Terjadi kesalahan pada Supabase');
  e.code = (rawErr && (rawErr.code || rawErr.hint)) || fallbackCode || 'supabase/error';
  return e;
}

// Data master dan label ditampilkan kembali di banyak template HTML.
// Tolak karakter yang dapat membentuk tag/atribut/script agar input baru
// tidak berubah menjadi XSS melalui nama, jenis pekerjaan, atau brand.
function _validateRecordData(value) {
  if (typeof value === 'string' && /[<>&`\\]/.test(value)) {
    throw new Error('Teks tidak boleh mengandung karakter <, >, &, `, atau \\');
  }
  if (value && typeof value === 'object') Object.values(value).forEach(_validateRecordData);
}

async function sbInsert(collRef, data, id) {
  _validateRecordData(data);
  const recordId = id || _genId();
  const { error } = await sb.from(collRef.__table).insert({ id: recordId, data });
  if (error) throw _mkError(error, 'supabase/insert-failed');
  return { id: recordId };
}

async function sbUpsert(docRef, data, options) {
  _validateRecordData(data);
  const merge = options && options.merge;
  if (merge) {
    const { data: existing } = await sb
      .from(docRef.__table)
      .select('data')
      .eq('id', docRef.__id)
      .maybeSingle();
    const merged = Object.assign({}, existing ? existing.data : {}, data);
    const { error } = await sb.from(docRef.__table).upsert({ id: docRef.__id, data: merged });
    if (error) throw _mkError(error, 'supabase/set-failed');
  } else {
    const { error } = await sb.from(docRef.__table).upsert({ id: docRef.__id, data });
    if (error) throw _mkError(error, 'supabase/set-failed');
  }
}

async function sbUpdate(docRef, partialData) {
  _validateRecordData(partialData);
  const { data: existing, error: getErr } = await sb
    .from(docRef.__table)
    .select('data')
    .eq('id', docRef.__id)
    .maybeSingle();
  if (getErr) throw _mkError(getErr, 'supabase/update-failed');
  const merged = Object.assign({}, existing ? existing.data : {}, partialData);
  const { error } = await sb.from(docRef.__table).update({ data: merged }).eq('id', docRef.__id);
  if (error) throw _mkError(error, 'supabase/update-failed');
}

async function sbDelete(docRef) {
  const { error } = await sb.from(docRef.__table).delete().eq('id', docRef.__id);
  if (error) throw _mkError(error, 'supabase/delete-failed');
}

function sbWatch(collRef, onNext, onError, queryModifier) {
  const table = collRef.__table;
  let _seq = 0; // token urutan: cegah fetch lama menimpa fetch baru
  let _realtimeFetchTimer = null;
  let _realtimeFetchPromise = null;
  let _realtimeRefreshQueued = false;

  function pushSnapshot(rows) {
    const docs = (rows || []).map((r) => ({
      id: r.id,
      data: () => r.data || {},
    }));
    const snap = {
      docs,
      forEach: (cb) => docs.forEach(cb),
    };
    try {
      onNext(snap);
    } catch (e) {
      console.error(e);
    }
  }

  // queryModifier (opsional): batasi baris yang diambil dari server
  // (mis. filter tanggal), supaya tabel yang sudah besar tidak perlu
  // di-download utuh tiap kali, lalu disaring lagi di JS.
  // PAGE_SIZE + .range(): Supabase/PostgREST default hanya mengembalikan
  // maksimal 1000 baris per request. Tanpa pagination, tabel yang sudah
  // >1000 baris akan terpotong diam-diam (data seolah "macet"/hilang).
  // FIX: .order('id') WAJIB ada kalau pakai .range() — tanpa ORDER BY,
  // PostgreSQL tidak menjamin urutan baris yang sama antar query/refetch,
  // jadi pagination bisa lompat/dobel DAN urutan baris di cache lokal
  // (_CACHE.pinjaman, _CACHE.bayar, dst) bisa berubah-ubah walau datanya
  // sendiri tidak berubah.
  const PAGE_SIZE = 1000;
  function _buildQuery(from, to) {
    let q = sb.from(table).select('id, data').order('id', { ascending: true });
    if (queryModifier) q = queryModifier(q);
    if (typeof from === 'number') q = q.range(from, to);
    return q;
  }

  // Ambil semua baris dengan mem-paging per PAGE_SIZE sampai halaman
  // terakhir (jumlah baris yang balik < PAGE_SIZE).
  async function _fetchAllRows(mySeq) {
    const allRows = [];
    let from = 0;
    while (true) {
      const { data: rows, error } = await _buildQuery(from, from + PAGE_SIZE - 1);
      if (mySeq !== _seq) return null;
      if (error) throw error;
      allRows.push(...(rows || []));
      if (!rows || rows.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return allRows;
  }

  // fetch + push, dengan token urutan supaya hasil yang telat (stale)
  // tidak menimpa hasil yang lebih baru kalau ada beberapa event
  // realtime datang berdekatan dan resolve tidak berurutan.
  function _fetchAndPush() {
    if (_realtimeFetchPromise) {
      // Event selama fetch aktif cukup menandai satu refresh lanjutan.
      // Ini mencegah request yang sama berjalan bersamaan tanpa melewatkan
      // perubahan yang tiba saat request pertama belum selesai.
      _realtimeRefreshQueued = true;
      return;
    }
    const mySeq = ++_seq;
    _realtimeFetchPromise = _fetchAllRows(mySeq)
      .then((allRows) => {
        if (allRows === null) return; // dibatalkan oleh fetch yang lebih baru
        pushSnapshot(allRows);
      })
      .catch((error) => {
        if (mySeq === _seq && onError) onError(_mkError(error, 'supabase/read-failed'));
      })
      .finally(() => {
        _realtimeFetchPromise = null;
        if (_realtimeRefreshQueued) {
          _realtimeRefreshQueued = false;
          _scheduleFetchAndPush();
        }
      });
  }

  function _scheduleFetchAndPush() {
    clearTimeout(_realtimeFetchTimer);
    _realtimeFetchTimer = setTimeout(_fetchAndPush, 100);
  }

  // load awal
  _fetchAndPush();

  // realtime: setiap ada perubahan di tabel ini, baca ulang (dengan filter yang sama)
  const channel = sb
    .channel('realtime:' + table + ':' + _SESSION_ID)
    .on('postgres_changes', { event: '*', schema: 'public', table }, _scheduleFetchAndPush)
    .subscribe();

  return () => {
    clearTimeout(_realtimeFetchTimer);
    sb.removeChannel(channel);
  };
}

// ===== STATE =====
let MASTER = {
  pegawai: [],
  pegawaiData: {},
  bagian: [],
  brand: [],
  subBagian: {},
  jenisPinjaman: [],
  harga: {},
  hargaList: [],
  brands: [],
  tambahanItemList: [],
  appStatus: { status: 'on', note: '', updatedAt: '' },
  pegawaiInputStatus: { status: 'on', note: '', updatedAt: '' },
};
const _removedPegawaiNames = new Set();
let _inventoryPayrollBrands = [],
  _inventoryPayrollModels = [],
  _inventoryPayrollModelsLoaded = false,
  _inventoryPayrollModelsPromise = null;
const _normHargaPart = (value) =>
  String(value == null ? '' : value)
    .trim()
    .toUpperCase();
const _hargaKey = (brand, pekerjaan) => _normHargaPart(brand) + '|' + _normHargaPart(pekerjaan);
// ID lookup untuk dokumen harga harus membedakan bagian juga. Brand + model
// saja tidak cukup karena satu model dapat memiliki tarif berbeda per bagian.
const _hargaDocKey = (brand, bagian, pekerjaan) =>
  _normHargaPart(brand) + '|' + _normHargaPart(bagian) + '|' + _normHargaPart(pekerjaan);
const _hargaUntukInput = (brand, pekerjaan, bagian) => {
  const b = _normHargaPart(brand),
    p = _normHargaPart(pekerjaan),
    bag = _normHargaPart(bagian);
  const item = MASTER.hargaList.find(
    (h) => h.brand === b && h.pekerjaan === p && (!bag || !h.bagian || h.bagian === bag),
  );
  return Number(item?.harga || MASTER.harga[_hargaKey(b, p)] || 0) || 0;
};
let _inventoryBatches = [],
  _inventoryCuttingTotals = new Map(),
  _inventoryCuttingLoaded = false,
  _inventoryBatchesLoaded = false,
  _inventoryCuttingLoading = null;
async function _loadInventoryCuttingTotals(requireBatches = false) {
  if (_inventoryCuttingLoaded && (!requireBatches || _inventoryBatchesLoaded))
    return _inventoryCuttingTotals;
  if (_inventoryCuttingLoading) return _inventoryCuttingLoading;
  _inventoryCuttingLoading = (async () => {
    try {
      const inventoryClient = await getRadjaClient('inventory');
      const headers = { apikey: INVENTORY_ANON_KEY, Authorization: `Bearer ${INVENTORY_ANON_KEY}` };
      const [batchRes, hRes, iRes] = await Promise.all([
        inventoryClient
          .from('produksi_batch')
          .select(
            'id,batch_code,brand,model,warna,cutting_total,jahit_baik,jahit_retur,packing_total,status,created_at,updated_at',
          )
          .neq('status', 'cancelled'),
        fetch(`${INVENTORY_URL}/rest/v1/riwayat_input?select=id,mode,brand,model&mode=eq.masuk`, {
          headers,
        }),
        fetch(`${INVENTORY_URL}/rest/v1/riwayat_input_item?select=riwayat_input_id,qty`, {
          headers,
        }),
      ]);
      if (!batchRes.error) {
        const batchRows = batchRes.data;
        _inventoryBatchesLoaded = true;
        _inventoryBatches = (batchRows || []).filter(
          (row) => row.batch_code && row.brand && row.model,
        );
        const totals = new Map();
        _inventoryBatches.forEach((row) => {
          const key = _hargaKey(row.brand, row.model);
          totals.set(key, (totals.get(key) || 0) + (Number(row.cutting_total) || 0));
        });
        _inventoryCuttingTotals = totals;
        _inventoryCuttingLoaded = true;
        if ($('inputPage')?.classList.contains('active')) {
          _populateInputBatchSelect();
          window.onInpBatch();
        }
        if ($('inputPage')?.classList.contains('active') && $('inp_qty')?.value)
          window.onInpQty();
        return _inventoryCuttingTotals;
      }
      console.warn('Daftar batch Inventory belum dimuat:', batchRes.error.message);
      if (!hRes.ok || !iRes.ok) throw new Error('Inventory HTTP ' + (hRes.status || iRes.status));
      const [headersRows, itemRows] = await Promise.all([hRes.json(), iRes.json()]);
      const itemsByHeader = new Map();
      (itemRows || []).forEach((row) =>
        itemsByHeader.set(
          row.riwayat_input_id,
          (itemsByHeader.get(row.riwayat_input_id) || 0) + (Number(row.qty) || 0),
        ),
      );
      const totals = new Map();
      (headersRows || []).forEach((row) => {
        const key = _hargaKey(row.brand, row.model);
        totals.set(key, (totals.get(key) || 0) + (itemsByHeader.get(row.id) || 0));
      });
      _inventoryCuttingTotals = totals;
      _inventoryCuttingLoaded = true;
      if ($('inputPage')?.classList.contains('active')) {
        _populateInputBatchSelect();
        window.onInpBatch();
      }
      if ($('inputPage')?.classList.contains('active') && $('inp_qty')?.value) window.onInpQty();
    } catch (e) {
      console.warn('Batas Cutting Inventory belum dimuat:', e.message);
    } finally {
      _inventoryCuttingLoading = null;
    }
    return _inventoryCuttingTotals;
  })();
  return _inventoryCuttingLoading;
}
// Nama bagian tidak selalu tersimpan dengan format yang sama.  Data lama
// memakai `OVERDEK`, sedangkan data baru bisa memakai `TIM OVERDEK` atau
// `OVERDEK + OBRAS`.  Gunakan identitas prosesnya, bukan label mentahnya,
// supaya pemakaian batch tiap bagian tetap terpisah.
const _bagianStages = (bagian) =>
  _normHargaPart(bagian)
    .split('+')
    .map((x) =>
      x
        .replace(/\bTIM\s+/g, '')
        .replace(/\bBAGIAN\s+/g, '')
        .trim(),
    )
    .filter(Boolean);
const _bagianMemuat = (bagian, target) => {
  const stages = _bagianStages(bagian);
  return _bagianStages(target).some((stage) => stages.includes(stage));
};
const _pemakaianBatchBagian = (brand, pekerjaan, bagian, batch, tambahan = [], batchId = '') => {
  const b = _normHargaPart(brand),
    p = _normHargaPart(pekerjaan);
  const targetStages = _bagianStages(bagian);
  // Untuk stok per bagian, hanya baris dengan satu bagian yang sama yang
  // boleh mengurangi batch ini. Baris gabungan seperti OBRAS+OVERDEK
  // sengaja tidak dimasukkan agar pemakaian Overdek tidak pernah bocor ke
  // kuota Obras (dan sebaliknya).
  const isExactStage = (row) => {
    const rowStages = _bagianStages(row.bagian);
    return rowStages.length === 1 && targetStages.length === 1 && rowStages[0] === targetStages[0];
  };
  const rows = [...(_CACHE.input || []), ...(tambahan || [])];
  return rows
    .filter(
      (row) =>
        _normHargaPart(row.brand) === b &&
        // Data linked menyimpan nama model di production_model, sedangkan
        // data input biasa menyimpannya di jenis.
        _normHargaPart(row.production_model || row.jenis) === p &&
        isExactStage(row) &&
        (!batch ||
          String(row.production_batch_code || '') === String(batch) ||
          (!!batchId && String(row.production_batch_id || '') === String(batchId))),
    )
    .reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
};
const _cekBatasOverdek = (brand, pekerjaan, bagian, qty, tambahan = [], batch = '') => {
  if (_bagianMemuat(bagian, 'CUTTING') || _bagianMemuat(bagian, 'PACKING')) return null;
  const b = _normHargaPart(brand),
    p = _normHargaPart(pekerjaan);
  const rows = [...(_CACHE.input || []), ...(tambahan || [])];
  const sama = (row) => _normHargaPart(row.brand) === b && _normHargaPart(row.jenis) === p;
  const payrollCutting = rows
    .filter((row) => sama(row) && _bagianMemuat(row.bagian, 'CUTTING'))
    .reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
  const cutting = _inventoryCuttingTotals.get(_hargaKey(b, p)) ?? payrollCutting;
  // Riwayat lama belum memiliki production_batch_code. Perlakukan sebagai
  // penggunaan legacy agar tidak membuka celah qty setelah flow batch aktif.
  const batchRow = _inventoryBatches.find((row) => String(row.batch_code) === String(batch));
  // Penting: penggunaan dihitung berdasarkan proses/bagian canonical.
  // Jangan memakai stok global batch untuk semua bagian: 300 pcs Overdek
  // tidak boleh mengurangi jatah 300 pcs Obras pada batch yang sama.
  const overdek = _pemakaianBatchBagian(b, p, bagian, batch, tambahan, batchRow?.id || '');
  const batchCutting = batchRow ? Number(batchRow.cutting_total) || 0 : cutting;
  const sisa = Math.max(0, batchCutting - overdek);
  const inputQty = Number(qty) || 0;
  return inputQty > sisa ? { cutting: batchCutting, overdek, sisa, inputQty } : null;
};
// ID dokumen tetap (singleton) di tabel payroll_master untuk status ON/OFF
// aplikasi. Dipakai bareng semua perangkat/admin lewat Supabase realtime.
const APP_STATUS_DOC_ID = 'app_status_singleton';
const PEGAWAI_INPUT_STATUS_DOC_ID = 'pegawai_input_status_singleton';
let _masterDocIds = {},
  _hargaDocIds = {};
let _CACHE = { input: [], pinjaman: [], bayar: [] };
let _initFlags = {
  master: false,
  harga: false,
  input: false,
  pinjaman: false,
  bayar: false,
  tambahan: false,
};
let rekapRows = [],
  rekapPinRows = [],
  _rekapDataIndex = null;
let currentTab = 'pegawai',
  listType = '',
  dpTarget = '';
let _sisaPerNama = {},
  _nilaiPerNama = {};
let _tgl = { rekapMulai: '', rekapAkhir: '', printMulai: '', printAkhir: '' };
// `_rcTambahan` dipakai form input minggu berjalan.  Riwayat lengkap
// disimpan terpisah supaya rekap periode lama tidak kehilangan tambahan.
let _rcTambahan = {};
let _tambahanRecords = [];
let _rcNamaAktif = '';
let _bayarLuarGaji = false;

window.toggleLuarGaji = () => {
  _bayarLuarGaji = !_bayarLuarGaji;
  const lgTrack = $('lgTrack');
  const lgThumb = $('lgThumb');
  if (lgTrack) lgTrack.classList.toggle('lg-active', _bayarLuarGaji);
  if (lgThumb) lgThumb.style.left = _bayarLuarGaji ? '26px' : '2px';
  // Refresh validasi input yang sudah diisi supaya batas "luar gaji" langsung berlaku
  _bayarJenisData.forEach((p, i) => {
    if ($('bayar_input_' + i)) window.onBayarJenisInput(i, p.sisa || 0);
  });
  if (typeof cekSimpanBayar === 'function') cekSimpanBayar();
};

let _bayarPendapatanBersih = 0;
let _bayarJenisData = [];
let _pegMode = 'select';
let _weekToggleOn = true;
let _qsNeedsRefresh = false;
let _qsLastHash = '';
let _confirmCallback = null;
const PAYROLL_LOADING_MIN_MS = 0;
const PAYROLL_LOADING_STARTED_AT = performance.now();

// ===== HELPERS =====
const $ = (id) => document.getElementById(id);
const showLoading = (t) => {
  const message = t || 'Memuat...';
  $('loadingText').textContent = message;
  if (window.RadjaAuthTransition?.isActive())
    window.RadjaAuthTransition.update(String(message).toUpperCase());
  $('loadingOverlay').classList.add('active');
};
let _payrollInitialLoading = true;
const hideLoading = (force = false) => {
  const overlay = $('loadingOverlay');
  if (!overlay) return;
  if (window.RadjaAuthTransition?.isActive()) {
    _payrollInitialLoading = false;
    overlay.classList.remove('active');
    return;
  }
  if (force) {
    _payrollInitialLoading = false;
    overlay.classList.remove('active');
    return;
  }
  if (!_payrollInitialLoading) {
    overlay.classList.remove('active');
    return;
  }
  _payrollInitialLoading = false;
  const remaining = Math.max(
    0,
    PAYROLL_LOADING_MIN_MS - (performance.now() - PAYROLL_LOADING_STARTED_AT),
  );
  setTimeout(() => overlay.classList.remove('active'), remaining);
};
let _toastTimeout = null;
const showToast = (msg, dur = 3000) => {
  const t = $('toast');
  const isError = /^(?:❌\s*)?gagal\s*:/i.test(String(msg || '').trim());
  if (_toastTimeout) clearTimeout(_toastTimeout);
  _toastTimeout = null;
  t.textContent = msg;
  t.classList.toggle('toast-error', isError);
  t.classList.add('show');
  if (dur > 0) {
    _toastTimeout = setTimeout(() => {
      t.classList.remove('show');
      t.classList.remove('toast-error');
      _toastTimeout = null;
    }, dur);
  }
};
window.bukaPopup = (id) => {
  const el = $(id);
  if (!el) return;
  const sheet = el.querySelector('.popup-sheet, .rc-card');
  if (sheet) {
    sheet.style.willChange = 'transform';
    sheet.classList.add('entering');
  }
  el.classList.add('active');
  if (sheet) {
    sheet.offsetHeight; // Force reflow
    requestAnimationFrame(() => {
      sheet.classList.remove('entering');
      setTimeout(() => {
        sheet.style.willChange = 'auto';
      }, 300);
    });
  }
};
const bukaPopup = window.bukaPopup;
window.tutupPopup = (id) => {
  const el = $(id);
  if (!el) return;
  const sheet = el.querySelector('.popup-sheet, .rc-card');
  if (sheet) {
    sheet.style.willChange = 'transform';
    sheet.style.transform = 'translateY(100%)';
    setTimeout(() => {
      el.style.display = 'none';
      el.classList.remove('active');
      sheet.style.transform = '';
      sheet.style.willChange = 'auto';
    }, 250);
  } else {
    setTimeout(() => {
      el.style.display = 'none';
      el.classList.remove('active');
    }, 200);
  }
};
const fmt = (n) => Number(n || 0).toLocaleString('id-ID');
const fmtTgl = (d) =>
  `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
const setDis = (id, v) => {
  const el = $(id);
  if (!el) return;
  el.disabled = v;
};
const _payrollCustomSelects = new Map();
const _closePayrollCustomSelect = (select) => {
  const state = _payrollCustomSelects.get(select);
  if (!state) return;
  state.root.classList.remove('is-open');
  state.menu.hidden = true;
  state.trigger.setAttribute('aria-expanded', 'false');
};
const _syncPayrollCustomSelect = (select) => {
  const state = _payrollCustomSelects.get(select);
  if (!state) return;
  state.menu.replaceChildren();
  [...select.options].forEach((option) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className =
      'rp-payroll-select-option' + (option.value === select.value ? ' is-selected' : '');
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', option.value === select.value ? 'true' : 'false');
    item.textContent = option.textContent;
    item.addEventListener('click', () => {
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      _syncPayrollCustomSelect(select);
      _closePayrollCustomSelect(select);
      state.trigger.focus();
    });
    state.menu.appendChild(item);
  });
  const selected = select.options[select.selectedIndex];
  state.label.textContent = selected?.textContent || 'Pilih opsi';
  state.trigger.classList.toggle('is-placeholder', !select.value);
  state.trigger.disabled = select.disabled;
};
const _initPayrollCustomSelect = (select) => {
  if (!select || _payrollCustomSelects.has(select)) return;
  const wrap = select.closest('.popup-select-wrap');
  if (!wrap) return;
  const root =
    wrap.querySelector(`.rp-payroll-select[data-select-for="${select.id}"]`) ||
    document.createElement('div');
  if (!root.parentElement) {
    root.className = 'rp-payroll-select';
    root.dataset.selectFor = select.id;
    wrap.appendChild(root);
  }
  const trigger = root.querySelector('.rp-payroll-select-trigger');
  const menu = root.querySelector('.rp-payroll-select-menu');
  if (!trigger || !menu) return;
  const label = trigger.querySelector('span') || document.createElement('span');
  if (!label.parentElement) trigger.prepend(label);
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  menu.hidden = true;
  menu.setAttribute('role', 'listbox');
  const state = { root, trigger, label, menu };
  _payrollCustomSelects.set(select, state);
  trigger.addEventListener('click', () => {
    if (select.disabled) return;
    _payrollCustomSelects.forEach((otherState, otherSelect) => {
      if (otherSelect !== select) _closePayrollCustomSelect(otherSelect);
    });
    const opening = !root.classList.contains('is-open');
    root.classList.toggle('is-open', opening);
    menu.hidden = !opening;
    trigger.setAttribute('aria-expanded', String(opening));
  });
  select.addEventListener('change', () => _syncPayrollCustomSelect(select));
  new MutationObserver(() => _syncPayrollCustomSelect(select)).observe(select, {
    childList: true,
    subtree: true,
  });
  _syncPayrollCustomSelect(select);
};
const initPayrollCustomSelects = () => {
  document.querySelectorAll('[data-rp-payroll-custom-select]').forEach(_initPayrollCustomSelect);
};
initPayrollCustomSelects();
document.addEventListener(
  'click',
  (event) => {
    _payrollCustomSelects.forEach((state, select) => {
      if (!state.root.contains(event.target)) _closePayrollCustomSelect(select);
    });
  },
  true,
);
const resetSelect = (id, items, ph, dis = false) => {
  const el = $(id);
  if (!el) return;
  el.innerHTML = `<option value="">${ph}</option>`;
  (items || [])
    .slice()
    .sort((a, b) => String(a).localeCompare(String(b), 'id'))
    .forEach((v) => (el.innerHTML += `<option value="${v}">${v}</option>`));
  el.value = '';
  el.disabled = dis;
  el.style.color = '#7B8DB0';
  el.style.fontWeight = '600';
  _syncPayrollCustomSelect(el);
};
const refreshBagianSelect = () => {
  const el = $('set_peg_bagian');
  if (!el) return;
  const selected = el.value;
  resetSelect('set_peg_bagian', MASTER.bagian, '-- Pilih Bagian --', false);
  if (selected && MASTER.bagian.includes(selected)) {
    el.value = selected;
    el.style.color = 'var(--text)';
    el.style.fontWeight = '700';
  }
};
const _getISO = (key) => {
  const v = _tgl[key] || '';
  if (!v) return '';
  // Format DD/MM/YYYY (format internal _tgl)
  if (v.includes('/')) {
    const p = v.split('/');
    if (p.length === 3) return `${p[2]}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
  }
  // Format YYYY-MM-DD (fallback jika terisi langsung dari ISO)
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  return '';
};
const _setTgl = (key, label) => {
  _tgl[key] = label;
  const map = {
    rekapMulai: 'tglMulaiTxt',
    rekapAkhir: 'tglAkhirTxt',
    printMulai: 'printTglMulaiTxt',
    printAkhir: 'printTglAkhirTxt',
  };
  const el = $(map[key]);
  if (el) el.textContent = label || '--/--/----';
};
// Awal minggu versi Minggu-Sabtu (dipakai supaya periode payroll konsisten dengan Laporan Keuangan).
const _getMinggu = (d) => {
  const r = new Date(d);
  r.setDate(r.getDate() - r.getDay());
  r.setHours(0, 0, 0, 0);
  return r;
};
const _saveTambahanToSession = () => {
  try {
    sessionStorage.setItem('_rcTambahan', JSON.stringify(_rcTambahan));
  } catch (e) {}
};
const _loadTambahanFromSession = () => {
  try {
    const raw = sessionStorage.getItem('_rcTambahan');
    if (raw) _rcTambahan = JSON.parse(raw);
  } catch (e) {
    _rcTambahan = {};
  }
};
// ID periode payroll: Minggu-Sabtu. Gunakan tanggal awal periode
// sebagai ID agar tidak bercampur dengan definisi ISO week (Senin-Minggu).
function _getWeekId(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return 'SUN-' + _localISODate(d);
}
// FIX TIMEZONE: ambil tanggal lokal (WIB) langsung dari getFullYear/getMonth/getDate,
// JANGAN pakai .toISOString().slice(0,10) — itu convert ke UTC dulu (WIB = UTC+7),
// jadi tengah malam WIB selalu jatuh ke hari sebelumnya kalau di-slice.
function _localISODate(date) {
  const d = new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function _getMingguISO(date) {
  const d = new Date(date);
  d.setDate(d.getDate() - d.getDay());
  d.setHours(0, 0, 0, 0);
  return _localISODate(d);
}
function _initWeeklyReset() {
  const today = new Date();
  const currentWeekId = _getWeekId(today);
  const savedWeekId = localStorage.getItem('_tambahanWeekId');
  if (savedWeekId !== currentWeekId) {
    _rcTambahan = {};
    sessionStorage.removeItem('_rcTambahan');
    localStorage.setItem('_tambahanWeekId', currentWeekId);
    localStorage.setItem('_tambahanWeekStart', _getMingguISO(today));
    window.__radjaDebugLog('🔄 Reset tambahan untuk minggu baru:', currentWeekId);
    return true;
  }
  return false;
}
const _tamKey = (t) => (t.bagian || '') + '|' + (t.jenis || '');
const _nilaiItemTambahan = (it) =>
  Number(it && (it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0))) || 0;
function _getTambahanRecordItems(data) {
  let items = {};
  try {
    items = data.itemsJSON ? JSON.parse(data.itemsJSON) : {};
  } catch (e) {
    items = {};
  }
  // Kompatibilitas data tambahan versi lama yang belum memakai itemsJSON.
  if (!Object.keys(items).length) {
    const legacy = [
      ['UANG MAKAN', data.hariMakan, data.jumlahMakan],
      ['UANG MAKAN MINGGU', data.hariMakanMinggu, data.jumlahMakanMinggu],
      ['LEMBUR', data.hariLembur, data.jumlahLembur],
      ['BONUS', data.hariBonus, data.jumlahBonus],
    ];
    legacy.forEach(([jenis, qty, jumlah]) => {
      if (Number(qty || 0) > 0 || Number(jumlah || 0) > 0) {
        const harga = qty ? Number(jumlah || 0) / Number(qty) : 0;
        items['|' + jenis] = { jenis, qty: Number(qty || 0), harga, jumlah: Number(jumlah || 0) };
      }
    });
  }
  return items;
}

function _mergeTambahanRecord(summary, data) {
  const items = _getTambahanRecordItems(data);
  Object.entries(items).forEach(([key, item]) => {
    const jumlah = _nilaiItemTambahan(item);
    if (jumlah <= 0) return;
    if (!summary.items[key]) summary.items[key] = { ...item, qty: 0, jumlah: 0 };
    summary.items[key].qty += Number(item.qty || 0);
    summary.items[key].jumlah += jumlah;
  });
  const calculated = Object.values(items).reduce((sum, item) => sum + _nilaiItemTambahan(item), 0);
  summary.total += Number(data.total) > 0 ? Number(data.total) : calculated;
}

function getTambahanLocal(nama, dari = '', sampai = '') {
  const summary = { items: {}, total: 0 };
  _tambahanRecords.forEach((data) => {
    if (data.nama !== nama) return;
    const tanggalISO = (data.tanggalISO || '').slice(0, 10);
    if (!tanggalISO || (dari && tanggalISO < dari) || (sampai && tanggalISO > sampai)) return;
    _mergeTambahanRecord(summary, data);
  });
  return summary;
}

function _getTambahanByNama(dari, sampai) {
  const byNama = new Map();
  _tambahanRecords.forEach((data) => {
    const tanggalISO = (data.tanggalISO || '').slice(0, 10);
    if (!data.nama || !tanggalISO || (dari && tanggalISO < dari) || (sampai && tanggalISO > sampai))
      return;
    let summary = byNama.get(data.nama);
    if (!summary) {
      summary = { items: {}, total: 0 };
      byNama.set(data.nama, summary);
    }
    _mergeTambahanRecord(summary, data);
  });
  return byNama;
}

// ===== SUPABASE LISTENERS =====
function initMasterListener() {
  sbWatch(
    sbTable(db, COL.master),
    (snap) => {
      const m = {
        pegawai: [],
        pegawaiData: {},
        bagian: [],
        subBagian: {},
        jenisPinjaman: [],
      };
      _masterDocIds = {};
      snap.forEach((d) => {
        const data = d.data();
        const removedFromLocalState =
          data.type === 'pegawai' && _removedPegawaiNames.has(data.nama);
        if (data.type === 'app_status') {
          MASTER.appStatus = {
            status: data.status || 'on',
            note: data.note || '',
            updatedAt: data.updatedAt || '',
          };
        } else if (data.type === 'pegawai_input_status') {
          MASTER.pegawaiInputStatus = {
            status: data.status || 'on',
            note: data.note || '',
            updatedAt: data.updatedAt || '',
          };
        } else if (
          data.type !== 'device_lock' &&
          !(data.type === 'pegawai' && (data.archived === true || removedFromLocalState))
        ) {
          _masterDocIds[data.type + '|' + data.nama] = d.id;
        }
        if (data.type === 'pegawai' && data.archived !== true && !removedFromLocalState) {
          m.pegawai.push(data.nama);
          m.pegawaiData[data.nama] = {
            bagian: data.bagian || '',
            subbagian: data.subbagian || '',
            kelompok_form: data.kelompok_form || '',
          };
        }
        if (data.type === 'bagian') m.bagian.push(data.nama);
        if (data.type === 'jenisPinjaman') m.jenisPinjaman.push(data.nama);
        if (data.type === 'subbagian') {
          if (!m.subBagian[data.bagianInduk]) m.subBagian[data.bagianInduk] = [];
          m.subBagian[data.bagianInduk].push(data.nama);
        }
      });
      MASTER.pegawai = m.pegawai.sort();
      MASTER.pegawaiData = m.pegawaiData;
      MASTER.bagian = m.bagian.sort();
      refreshBagianSelect();
      MASTER.brand = [..._inventoryPayrollBrands];
      MASTER.subBagian = m.subBagian;
      MASTER.jenisPinjaman = m.jenisPinjaman.sort();
      MASTER.brands = MASTER.brand;
      _initFlags.master = true;
      _tryInit();
      _autoRefresh();
      _applyAppLockUI();
      _renderPegawaiInputToggle();
      if ($('listPopup').classList.contains('active')) renderListBody();
      // Listener master dan harga datang secara asynchronous. Jika halaman
      // Harga sudah terbuka saat master selesai dimuat, render ulang brand
      // agar dropdown tidak berhenti pada daftar parsial.
      if ($('hargaPage')?.classList.contains('active')) {
        _populateHrgBrandSelect();
        _refreshHrgModelSelects();
      }
    },
    (err) =>
      _showDbError(
        '⚠ Gagal membaca data master.<br>Cek RLS Policy Supabase:<br><b>' + err.code + '</b>',
      ),
  );

  sbWatch(
    sbTable(db, COL.harga),
    (snap) => {
      _hargaDocIds = {};
      MASTER.harga = {};
      MASTER.hargaList = [];
      MASTER.tambahanItemList = [];
      MASTER.tambahan = { uangMakan: 0, uangMakanMinggu: 0, lembur: 0, bonus: 0 };
      MASTER.tambahanDocId = '';
      snap.forEach((d) => {
        const data = d.data();
        if (data.type === 'tambahan') {
          MASTER.tambahan = {
            uangMakan: data.uangMakan || 0,
            uangMakanMinggu: data.uangMakanMinggu || 0,
            lembur: data.lembur || 0,
            bonus: data.bonus || 0,
          };
          MASTER.tambahanDocId = d.id;
          return;
        }
        if (data.type === 'tambahan_item') {
          const key = 'tambahan_item|' + (data.bagian || '') + '|' + (data.jenis || '');
          if (!MASTER.tambahanItemList) MASTER.tambahanItemList = [];
          if (_hargaDocIds[key]) {
            const oldDocId = _hargaDocIds[key];
            sbDelete(sbDoc(db, COL.harga, oldDocId)).catch(() => {});
            const existIdx = MASTER.tambahanItemList.findIndex((t) => t.id === oldDocId);
            if (existIdx >= 0) MASTER.tambahanItemList.splice(existIdx, 1);
          }
          _hargaDocIds[key] = d.id;
          MASTER.tambahanItemList.push({
            id: d.id,
            bagian: data.bagian || '',
            jenis: data.jenis || '',
            harga: data.harga || 0,
            satuan: data.satuan || 'HARI',
          });
          return;
        }
        if (data.brand) {
          const brand = _normHargaPart(data.brand);
          const model = _normHargaPart(data.model || data.pekerjaan || '');
          const bagian = _normHargaPart(data.bagian || '');
          const key = model ? _hargaDocKey(brand, bagian, model) : brand;
          MASTER.harga[model ? _hargaKey(brand, model) : brand] = data.harga;
          _hargaDocIds[key] = d.id;
          MASTER.hargaList.push({
            id: d.id,
            brand,
            bagian,
            model,
            pekerjaan: model,
            legacyPekerjaan: data.model ? '' : _normHargaPart(data.pekerjaan),
            harga: data.harga,
          });
        }
      });
      _initFlags.harga = true;
      _tryInit();
      if ($('hargaPage').classList.contains('active')) {
        _populateHrgBrandSelect();
      }
    },
    (err) =>
      _showDbError(
        '⚠ Gagal membaca data harga.<br>Cek RLS Policy Supabase:<br><b>' + err.code + '</b>',
      ),
  );
}

function initDataListeners() {
  sbWatch(
    sbTable(db, COL.input),
    (snap) => {
      _CACHE.input = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      _initFlags.input = true;
      _tryInit();
      _autoRefresh();
    },
    (err) =>
      _showDbError(
        '⚠ Gagal membaca payroll_input.<br>Cek RLS Policy Supabase:<br><b>' + err.code + '</b>',
      ),
  );
  sbWatch(
    sbTable(db, COL.pinjaman),
    (snap) => {
      _CACHE.pinjaman = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      _initFlags.pinjaman = true;
      _tryInit();
      _autoRefresh();
    },
    (err) =>
      _showDbError(
        '⚠ Gagal membaca payroll_pinjaman.<br>Cek RLS Policy Supabase:<br><b>' + err.code + '</b>',
      ),
  );
  sbWatch(
    sbTable(db, COL.bayar),
    (snap) => {
      _CACHE.bayar = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      _initFlags.bayar = true;
      _tryInit();
      _autoRefresh();
    },
    (err) =>
      _showDbError(
        '⚠ Gagal membaca payroll_bayar.<br>Cek RLS Policy Supabase:<br><b>' + err.code + '</b>',
      ),
  );
  sbWatch(
    sbTable(db, 'tambahan'),
    (snap) => {
      _tambahanRecords = snap.docs.map((d) => d.data());
      _rcTambahan = {};
      const _today = new Date();
      const _minggu = new Date(_today);
      _minggu.setDate(_today.getDate() - _today.getDay());
      _minggu.setHours(0, 0, 0, 0);
      const _sabtu = new Date(_minggu);
      _sabtu.setDate(_minggu.getDate() + 6);
      _sabtu.setHours(23, 59, 59, 999);
      const _mingguISO = _localISODate(_minggu);
      const _sabtuISO = _localISODate(_sabtu);
      snap.forEach((docSnap) => {
        const data = docSnap.data();
        const nama = data.nama;
        if (!nama || nama.trim() === '' || nama === '-') return;
        const tglISO = (data.tanggalISO || '').slice(0, 10);
        if (tglISO < _mingguISO || tglISO > _sabtuISO) return;
        if (data.itemsJSON) {
          try {
            const itemsRaw = JSON.parse(data.itemsJSON);
            const items = Object.fromEntries(
              Object.entries(itemsRaw).filter(([, it]) => (it.qty || 0) > 0),
            );
            // FIX 9: Simpan dengan weekId untuk tracking
            // Parse sebagai waktu lokal tengah hari supaya tanggal Minggu
            // tidak bergeser ke Sabtu karena parsing ISO UTC di WIB.
            const weekId = data.weekId || _getWeekId(new Date(tglISO + 'T12:00:00'));
            if (!_rcTambahan[nama] || tglISO >= (_rcTambahan[nama]._tanggalISO || '')) {
              const calcTotal = Object.values(items).reduce((s, it) => s + (it.jumlah || 0), 0);
              _rcTambahan[nama] = {
                items,
                total: data.total > 0 ? data.total : calcTotal,
                _tanggalISO: tglISO,
                _weekId: weekId,
              };
            }
            return;
          } catch (e) {}
        }
        if (!_rcTambahan[nama] || tglISO >= (_rcTambahan[nama]._tanggalISO || '')) {
          const _legacyItems = {};
          const _mTam = MASTER.tambahan || {};
          if ((data.hariMakan || 0) > 0 || data.jumlahMakan > 0) {
            const _hMakan =
              data.jumlahMakan && data.hariMakan
                ? Math.round(data.jumlahMakan / data.hariMakan)
                : _mTam.uangMakan || 0;
            const _qMakan = data.hariMakan || 0;
            const _jMakan = data.jumlahMakan || 0;
            _legacyItems['|UANG MAKAN'] = {
              jenis: 'UANG MAKAN',
              harga: _hMakan,
              qty: _qMakan,
              jumlah: _jMakan > 0 ? _jMakan : _qMakan * _hMakan,
            };
          }
          if ((data.hariMakanMinggu || 0) > 0 || data.jumlahMakanMinggu > 0) {
            const _hMakanM =
              data.jumlahMakanMinggu && data.hariMakanMinggu
                ? Math.round(data.jumlahMakanMinggu / data.hariMakanMinggu)
                : _mTam.uangMakanMinggu || 0;
            const _qMakanM = data.hariMakanMinggu || 0;
            const _jMakanM = data.jumlahMakanMinggu || 0;
            _legacyItems['|UANG MAKAN MINGGU'] = {
              jenis: 'UANG MAKAN MINGGU',
              harga: _hMakanM,
              qty: _qMakanM,
              jumlah: _jMakanM > 0 ? _jMakanM : _qMakanM * _hMakanM,
            };
          }
          if ((data.hariLembur || 0) > 0 || data.jumlahLembur > 0) {
            const _hLembur =
              data.jumlahLembur && data.hariLembur
                ? Math.round(data.jumlahLembur / data.hariLembur)
                : _mTam.lembur || 0;
            const _qLembur = data.hariLembur || 0;
            const _jLembur = data.jumlahLembur || 0;
            _legacyItems['|LEMBUR'] = {
              jenis: 'LEMBUR',
              harga: _hLembur,
              qty: _qLembur,
              jumlah: _jLembur > 0 ? _jLembur : _qLembur * _hLembur,
            };
          }
          if ((data.hariBonus || 0) > 0 || data.jumlahBonus > 0) {
            const _hBonus =
              data.jumlahBonus && data.hariBonus
                ? Math.round(data.jumlahBonus / data.hariBonus)
                : _mTam.bonus || 0;
            const _qBonus = data.hariBonus || 0;
            const _jBonus = data.jumlahBonus || 0;
            _legacyItems['|BONUS'] = {
              jenis: 'BONUS',
              harga: _hBonus,
              qty: _qBonus,
              jumlah: _jBonus > 0 ? _jBonus : _qBonus * _hBonus,
            };
          }
          const _legacyCalcTotal = Object.values(_legacyItems).reduce(
            (s, it) => s + (it.jumlah || 0),
            0,
          );
          _rcTambahan[nama] = {
            makan: { hari: data.hariMakan || 0, jumlah: data.jumlahMakan || 0 },
            makanMinggu: { hari: data.hariMakanMinggu || 0, jumlah: data.jumlahMakanMinggu || 0 },
            lembur: { hari: data.hariLembur || 0, jumlah: data.jumlahLembur || 0 },
            bonus: { hari: data.hariBonus || 0, jumlah: data.jumlahBonus || 0 },
            items: _legacyItems,
            total: data.total > 0 ? data.total : _legacyCalcTotal,
            _tanggalISO: tglISO,
          };
        }
      });
      _saveTambahanToSession();
      _initFlags.tambahan = true;
      _tryInit();
      _autoRefresh();
    },
    (err) => {
      console.warn('⚠️ Gagal listener tambahan:', err.message);
      _loadTambahanFromSession();
      _initFlags.tambahan = true;
      _tryInit();
    },
  );
}

let _initTimeout;
let _initialUiReady = false;
function _tryInit() {
  // Master dan harga adalah data inti untuk menampilkan menu dan membuka
  // halaman Payroll. Data transaksi tetap dimuat oleh listener masing-masing
  // di latar belakang agar tabel besar tidak menahan seluruh aplikasi.
  if (!_initialUiReady && _initFlags.master && _initFlags.harga) {
    _initialUiReady = true;
    clearTimeout(_initTimeout);
    hideLoading();
    window.loadDashboardDana();
    window.RadjaAuthTransition?.finish();
  }
}
function _showDbError(msg) {
  clearTimeout(_initTimeout);
  const el = $('loadingText');
  el.innerHTML = msg;
  el.style.color = '#EF4444';
  el.style.textAlign = 'center';
  el.style.fontSize = '11px';
  el.style.letterSpacing = '0';
  el.style.textTransform = 'none';
  el.style.maxWidth = '260px';
  el.style.lineHeight = '1.5';
  const retryBtn = $('loadingRetryBtn');
  if (retryBtn) retryBtn.style.display = 'block';
}

let _refreshDebounceTimer = null;
let _dashboardStale = false;
function _autoRefresh() {
  clearTimeout(_refreshDebounceTimer);
  _refreshDebounceTimer = setTimeout(() => {
    const onHome =
      !$('inputPage').classList.contains('active') &&
      !$('rekapPage').classList.contains('active') &&
      !$('settingPage').classList.contains('active') &&
      !$('hargaPage').classList.contains('active');
    const onRekap = $('rekapPage').classList.contains('active');
    const onSetting = $('settingPage').classList.contains('active');
    const onInput = $('inputPage').classList.contains('active');

    if (onHome) {
      window.loadDashboardDana();
    }
    if (onRekap) {
      if (currentTab === 'pegawai') muatRekapPegawai();
      else muatRekapPinjaman();
    }
    if (onSetting && _pegMode === 'select') {
      const namaTerpilih = $('set_peg_dropdown').value;
      _syncPegawaiDropdown(namaTerpilih);
      if (!$('set_peg_dropdown').value) {
        $('set_peg_bagian_ro').textContent = '—';
        $('pegRowHapusSave').style.display = 'none';
      }
    }
    if (onInput) {
      window.refreshQuickStats();
    }

    if (!onHome) {
      _dashboardStale = true;
    }
  }, 400);
}

function getInputDataLocal(dari, sampai) {
  return _CACHE.input.filter((r) => {
    if (dari && r.tanggalISO < dari) return false;
    if (sampai && r.tanggalISO > sampai) return false;
    return true;
  });
}

function getRekapPinjamanPerJenisLocal(nama, _dari = '', _sampai = '') {
  const docPerJenis = {};
  _CACHE.pinjaman
    .filter((p) => p.nama === nama)
    .forEach((p) => {
      const j = p.jenis || '(lainnya)';
      if (!docPerJenis[j]) docPerJenis[j] = [];
      docPerJenis[j].push({
        id: p.id,
        nominal: p.nominal || 0,
        tanggalISO: p.tanggalISO || '',
        waktu: p.waktu || '',
      });
    });
  // FIX: urutkan pakai `waktu` (timestamp presisi detik) dulu, baru fallback ke
  // tanggalISO+id. tanggalISO doang cuma presisi harian — kalau ada 2 pinjaman
  // jenis sama di HARI YANG SAMA, urutan "siapa duluan" jadi tidak pasti dan
  // ikut urutan mentah dari Supabase (yang TIDAK dijamin konsisten tanpa ORDER BY
  // di query-nya). Itu bikin alokasi FIFO pembayaran bisa "lompat" ke pinjaman
  // lain tiap kali data di-refetch, sehingga pinjaman yang sudah lunas minggu lalu
  // bisa kelihatan belum lunas lagi minggu ini walau tidak ada perubahan nyata.
  Object.keys(docPerJenis).forEach((j) => {
    docPerJenis[j].sort(
      (a, b) => _waktuSortMs(a) - _waktuSortMs(b) || String(a.id).localeCompare(String(b.id)),
    );
  });
  const bayarPerJenis = {};
  _CACHE.bayar
    .filter((b) => b.nama === nama)
    .forEach((b) => {
      const j = b.jenisPinjaman || '(lainnya)';
      bayarPerJenis[j] = (bayarPerJenis[j] || 0) + (b.bayar || 0);
    });
  const result = [];
  Object.keys(docPerJenis).forEach((j) => {
    let sisaBayar = bayarPerJenis[j] || 0;
    docPerJenis[j].forEach((doc) => {
      const terbayar = Math.min(sisaBayar, doc.nominal);
      sisaBayar -= terbayar;
      const sisa = doc.nominal - terbayar;
      if (sisa > 0) {
        result.push({ jenis: j, pinjaman: doc.nominal, bayar: terbayar, sisa });
      }
    });
  });
  return result;
}

function getRekapPinjamanLocal(sampai) {
  // sampai (opsional, format ISO 'YYYY-MM-DD'): kalau diisi, fungsi ini
  // menghitung SNAPSHOT posisi pinjaman per akhir tanggal tsb — hanya
  // dokumen pinjaman & pembayaran yang tanggalnya <= sampai yang dihitung.
  // Kalau kosong (dipanggil tanpa argumen), berarti "posisi saat ini"
  // (semua riwayat, seperti perilaku sebelumnya) — dipakai oleh
  // dashboard & popup edit yang memang butuh saldo terkini, bukan
  // snapshot periode tertentu.
  const _lolos = (v) => !sampai || (v.tanggalISO && v.tanggalISO <= sampai);
  // Dokumen pinjaman milik pegawai yang sudah dihapus dari master tetap boleh
  // tersimpan untuk audit, tetapi tidak boleh muncul lagi di daftar aktif.
  const _pegawaiAktif = new Set(MASTER.pegawai || []);
  const docMap = {};
  const allNama = new Set();
  const jenisPerNama = {};
  _CACHE.pinjaman.filter(_lolos).forEach((v) => {
    if (!_pegawaiAktif.has(v.nama)) return;
    const j = v.jenis || '(lainnya)';
    const key = v.nama + '||' + j;
    if (!docMap[key]) docMap[key] = [];
    docMap[key].push({
      id: v.id,
      nominal: v.nominal || 0,
      tanggalISO: v.tanggalISO || '',
      waktu: v.waktu || '',
    });
    allNama.add(v.nama);
    if (!jenisPerNama[v.nama]) jenisPerNama[v.nama] = new Set();
    jenisPerNama[v.nama].add(j);
  });
  // FIX: sama seperti di getRekapPinjamanPerJenisLocal — urutkan pakai `waktu`
  // presisi detik + id sebagai tie-breaker, supaya urutan FIFO deterministik dan
  // tidak berubah-ubah tiap kali cache di-refetch dari Supabase.
  Object.keys(docMap).forEach((key) => {
    docMap[key].sort(
      (a, b) => _waktuSortMs(a) - _waktuSortMs(b) || String(a.id).localeCompare(String(b.id)),
    );
  });
  const bayarMap = {};
  _CACHE.bayar
    .filter((v) => !sampai || (v.tanggalISO && v.tanggalISO <= sampai))
    .forEach((v) => {
      const j = v.jenisPinjaman || '(lainnya)';
      const key = v.nama + '||' + j;
      bayarMap[key] = (bayarMap[key] || 0) + (v.bayar || 0);
    });
  return [...allNama].map((nama) => {
    const semuaJenis = jenisPerNama[nama];
    let totalPinjamanAktif = 0,
      totalBayarAktif = 0;
    const jenisAktif = new Set();
    semuaJenis.forEach((j) => {
      const key = nama + '||' + j;
      const docs = docMap[key] || [];
      let sisaBayar = bayarMap[key] || 0;
      docs.forEach((doc) => {
        const terbayar = Math.min(sisaBayar, doc.nominal);
        sisaBayar -= terbayar;
        const sisa = doc.nominal - terbayar;
        if (sisa > 0) {
          totalPinjamanAktif += doc.nominal;
          totalBayarAktif += terbayar;
          if (j !== '(lainnya)') jenisAktif.add(j);
        }
      });
    });
    return {
      nama,
      jenis: jenisAktif.size > 0 ? [...jenisAktif].join(', ') : '-',
      pinjaman: totalPinjamanAktif,
      bayar: totalBayarAktif,
      sisa: Math.max(0, totalPinjamanAktif - totalBayarAktif),
    };
  });
}

function getRincianLocal(nama, dari, sampai) {
  const items = getInputDataLocal(dari, sampai).filter((r) => r.nama === nama);
  let subtotal = 0;
  // Input dari alur produksi menyimpan label teknis di `jenis`
  // (contoh: "PRODUKSI LINKED"), sedangkan nama pekerjaan/model yang
  // dipilih user disimpan di `production_model`. Rekap dan slip harus
  // menampilkan nama pekerjaan yang sebenarnya, bukan label tahapnya.
  const rows = items.map((r) => {
    subtotal += r.jumlah || 0;
    return {
      id: r.id,
      jenis: r.production_model || r.jenis,
      brand: r.brand || '',
      bagian: r.bagian || '',
      productionStage: r.production_stage || '',
      qty: r.qty,
      harga: r.harga,
      jumlah: r.jumlah,
      tanggalISO: r.tanggalISO || '',
    };
  });
  const bayarItems = _CACHE.bayar.filter((b) => {
    if (b.nama !== nama) return false;
    if (dari && b.tanggalISO < dari) return false;
    if (sampai && b.tanggalISO > sampai) return false;
    if (b.luarGaji) return false;
    return true;
  });
  const potongan = bayarItems.reduce((s, b) => s + (b.bayar || 0), 0);
  const bagian = items.length > 0 ? items[0].bagian || '-' : '-';
  // FIX 7: Include tambahan dalam return
  const tamTotal = getTambahanLocal(nama, dari, sampai).total;
  return {
    items: rows,
    subtotal,
    potongan,
    tamTotal,
    total: subtotal + tamTotal - potongan,
    bagian,
  };
}

// ===== DETEKSI PINJAMAN YANG SUDAH LUNAS (TANPA HAPUS DATA) =====
// Dipanggil tiap kali ada perubahan pembayaran (simpan/edit nominal). Untuk
// setiap jenis pinjaman milik seorang pegawai, kalau total bayar sudah
// menyamai/melebihi total pokok pinjaman jenis tsb, jenis itu dianggap lunas.
//
// PENTING: dokumen pinjaman & riwayat pembayaran (bayar) TIDAK dihapus lagi.
// Sebelumnya keduanya dihapus otomatis di sini, tapi itu ikut menghapus
// riwayat pembayaran (bayar) yang dipakai untuk menghitung "Potongan" pada
// rekap pegawai periode berjalan (getRincianLocal, muatRekapPegawai, dll).
// Akibatnya begitu pinjaman lunas, potongan minggu itu hilang dari rekap
// (Diterima jadi tidak terpotong) padahal slip yang sudah dicetak
// sebelumnya sudah benar memotongnya. Daftar "Pilih Pinjaman untuk dihapus"
// sudah difilter sisa > 0 di tempat lain, jadi pinjaman yang sudah lunas
// otomatis tidak muncul di sana walau datanya tetap disimpan.
async function _autoHapusPinjamanLunas(nama) {
  if (!nama) return false;
  let adaYangLunas = false;
  try {
    const jenisSet = new Set(
      _CACHE.pinjaman.filter((p) => p.nama === nama).map((p) => p.jenis || '(lainnya)'),
    );
    for (const jenis of jenisSet) {
      const pinjamanDocs = _CACHE.pinjaman.filter(
        (p) => p.nama === nama && (p.jenis || '(lainnya)') === jenis,
      );
      const totalPinjaman = pinjamanDocs.reduce((sum, p) => sum + (p.nominal || 0), 0);
      if (totalPinjaman <= 0) continue;
      const bayarDocs = _CACHE.bayar.filter(
        (b) => b.nama === nama && (b.jenisPinjaman || '(lainnya)') === jenis,
      );
      const totalBayar = bayarDocs.reduce((sum, b) => sum + (b.bayar || 0), 0);
      if (totalBayar >= totalPinjaman) adaYangLunas = true;
    }
  } catch (e) {
    console.error('Cek lunas pinjaman gagal:', e);
  }
  return adaYangLunas;
}

window.bukaRekapBagian = () => {
  if (_isAppLocked()) return;
  const existing = document.getElementById('rekapBagianOverlay');
  if (existing) {
    existing._cleanup?.();
    existing.remove();
  }

  const mulaiAwal = _getMinggu(new Date());
  const sampaiAwal = new Date(mulaiAwal);
  sampaiAwal.setDate(sampaiAwal.getDate() + 6);

  const overlay = document.createElement('div');
  overlay.id = 'rekapBagianOverlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Riwayat Batch Produksi');
  overlay.style.cssText =
    'position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:2147483647;display:flex;align-items:flex-end;justify-content:center;padding:16px 16px calc(16px + var(--safe-bottom));overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y;pointer-events:auto;';
  overlay.innerHTML = `<style>
        #rekapBagianOverlay .rb-heading{display:flex;align-items:flex-start;gap:10px;margin-bottom:12px}
        #rekapBagianOverlay .rb-heading-icon{display:grid;place-items:center;width:38px;height:38px;flex:0 0 38px;border-radius:12px;background:rgba(82,215,255,.14);color:#52d7ff}
        #rekapBagianOverlay .rb-heading-copy{min-width:0;flex:1}
        #rekapBagianOverlay .rb-heading-title{color:#f8fbff;font-size:15px;font-weight:900;letter-spacing:.02em}
        #rekapBagianOverlay .rb-heading-sub{margin-top:3px;color:#c0d2e2;font-size:10px;line-height:1.4}
        #rekapBagianOverlay .rb-close{display:grid;place-items:center;flex:0 0 38px;width:38px;height:38px;padding:0;border:1px solid rgba(151,190,219,.34);border-radius:12px;background:rgba(38,82,116,.55);color:#e4eff8;font-size:15px;cursor:pointer;transition:background .16s ease,transform .16s ease}
        #rekapBagianOverlay .rb-close:hover{background:rgba(82,215,255,.18)}
        #rekapBagianOverlay .rb-close:active{transform:scale(.94)}
        #rekapBagianOverlay .rb-close:focus-visible{outline:2px solid #52d7ff;outline-offset:2px}
        #rekapBagianOverlay .rb-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:12px 0}
        #rekapBagianOverlay .rb-summary-card{min-width:0;padding:9px 8px;border:1px solid rgba(151,190,219,.28);border-radius:11px;background:rgba(38,82,116,.55)}
        #rekapBagianOverlay .rb-summary-label{color:#c0d2e2;font-size:8px;font-weight:800;letter-spacing:.05em;text-transform:uppercase}
        #rekapBagianOverlay .rb-summary-value{margin-top:4px;color:#f8fbff;font-size:15px;font-weight:900;font-variant-numeric:tabular-nums}
        #rekapBagianOverlay .rb-summary-card.is-packed .rb-summary-value{color:#68e6a3}
        #rekapBagianOverlay .rb-batch-card{margin:10px 0;overflow:hidden;border:1px solid rgba(151,190,219,.3);border-left:4px solid #52d7ff;border-radius:14px;background:linear-gradient(145deg,rgba(25,57,83,.98),rgba(16,39,63,.98));box-shadow:0 8px 20px rgba(0,0,0,.16)}
        #rekapBagianOverlay .rb-batch-head{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:12px;border-bottom:1px solid rgba(151,190,219,.2)}
        #rekapBagianOverlay .rb-batch-code{color:#f8fbff;font-size:13px;font-weight:900;overflow-wrap:anywhere}
        #rekapBagianOverlay .rb-batch-product{margin-top:4px;color:#c0d2e2;font-size:10px;font-weight:650;line-height:1.35}
        #rekapBagianOverlay .rb-batch-date{flex:0 0 auto;color:#c0d2e2;font-size:9px;font-weight:700;text-align:right}
        #rekapBagianOverlay .rb-batch-flow{padding:6px 12px 10px}
        #rekapBagianOverlay .rb-stage{position:relative;display:grid;grid-template-columns:18px minmax(0,1fr) auto;align-items:center;gap:8px;min-height:44px}
        #rekapBagianOverlay .rb-stage:not(:last-child):before{position:absolute;top:24px;bottom:-20px;left:7px;width:2px;background:rgba(151,190,219,.28);content:''}
        #rekapBagianOverlay .rb-stage-mark{z-index:1;width:16px;height:16px;border:2px solid #52d7ff;border-radius:50%;background:#10263c}
        #rekapBagianOverlay .rb-stage.is-done .rb-stage-mark{border-color:#68e6a3;background:#68e6a3;box-shadow:0 0 0 3px rgba(104,230,163,.13)}
        #rekapBagianOverlay .rb-stage-name{color:#f8fbff;font-size:10px;font-weight:850;text-transform:uppercase}
        #rekapBagianOverlay .rb-stage-detail{margin-top:2px;color:#c0d2e2;font-size:9px;line-height:1.3}
        #rekapBagianOverlay .rb-stage-qty{color:#8cf0bd;font-size:11px;font-weight:900;white-space:nowrap;font-variant-numeric:tabular-nums}
        #rekapBagianOverlay .rb-stage.is-pending .rb-stage-name,#rekapBagianOverlay .rb-stage.is-pending .rb-stage-qty{color:#91a7bb}
        #rekapBagianOverlay .rb-report-message{padding:24px 12px;color:#c0d2e2;text-align:center;font-size:12px;line-height:1.5}
        #rekapBagianOverlay .rb-report-message.is-loading{display:flex;align-items:center;justify-content:center;gap:12px;min-height:112px;margin:12px 0;padding:18px;border:1px solid rgba(82,215,255,.38);border-radius:14px;background:linear-gradient(145deg,rgba(82,215,255,.12),rgba(38,82,116,.38));color:#f2fbff;text-align:left;font-weight:800}
        #rekapBagianOverlay .rb-loading-spinner{width:26px;height:26px;flex:0 0 26px;border:3px solid rgba(82,215,255,.2);border-top-color:#52d7ff;border-right-color:#52d7ff;border-radius:50%;animation:rbLoadingSpin .8s linear infinite}
        #rekapBagianOverlay .rb-loading-copy{margin-top:3px;color:#c0d2e2;font-size:10px;font-weight:600}
        @keyframes rbLoadingSpin{to{transform:rotate(360deg)}}
        #rekapBagianOverlay .rb-report-error{color:#ffb4be}
        @media(prefers-reduced-motion:reduce){#rekapBagianOverlay .rb-close{transition:none}#rekapBagianOverlay .rb-loading-spinner{animation:none}}
        @media(max-width:380px){#rekapBagianOverlay .rb-summary{gap:5px}#rekapBagianOverlay .rb-summary-card{padding:8px 6px}#rekapBagianOverlay .rb-summary-value{font-size:13px}}
      </style>
      <div style="background:var(--card);border-radius:20px;padding:16px;width:100%;max-width:480px;height:calc(100vh - 32px - var(--safe-top) - var(--safe-bottom));height:calc(100dvh - 32px - var(--safe-top) - var(--safe-bottom));max-height:calc(100vh - 32px - var(--safe-top) - var(--safe-bottom));max-height:calc(100dvh - 32px - var(--safe-top) - var(--safe-bottom));overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y;">
        <div class="rb-heading">
          <div class="rb-heading-icon"><i class="fa-solid fa-boxes-stacked"></i></div>
          <div class="rb-heading-copy"><div class="rb-heading-title">Riwayat Batch Produksi</div><div class="rb-heading-sub">Progres pcs dari Cutting, setiap bagian, sampai Packing</div></div>
          <button id="rekapBagianTutupAtas" class="rb-close" type="button" aria-label="Tutup Rekap Bagian" title="Tutup"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0 8px;">
          <label style="font-size:10px;font-weight:800;color:var(--muted);">DARI
            <input id="rekapBagianMulai" type="date" value="${_localISODate(mulaiAwal)}" style="display:block;width:100%;margin-top:5px;padding:10px 8px;border:1.5px solid var(--border);border-radius:10px;background:var(--card);color:var(--text);font-family:inherit;font-size:12px;font-weight:700;">
          </label>
          <label style="font-size:10px;font-weight:800;color:var(--muted);">SAMPAI
            <input id="rekapBagianSampai" type="date" value="${_localISODate(sampaiAwal)}" style="display:block;width:100%;margin-top:5px;padding:10px 8px;border:1.5px solid var(--border);border-radius:10px;background:var(--card);color:var(--text);font-family:inherit;font-size:12px;font-weight:700;">
          </label>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:10px;">
          <button id="rekapBagianMingguIni" style="flex:1;padding:9px 6px;border:0;border-radius:9px;background:#DBEAFE;color:#2563EB;font-family:inherit;font-size:11px;font-weight:800;">Minggu Ini</button>
          <button id="rekapBagianMingguLalu" style="flex:1;padding:9px 6px;border:0;border-radius:9px;background:var(--bg2);color:var(--muted);font-family:inherit;font-size:11px;font-weight:800;">Minggu Lalu</button>
        </div>
        <div id="rekapBagianPeriode" style="font-size:11px;color:var(--muted);font-weight:600;margin-bottom:10px;"></div>
        <div style="position:relative;margin-bottom:10px;">
          <i class="fa-solid fa-magnifying-glass" style="position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--muted);font-size:12px;"></i>
          <input id="rekapBagianCari" type="search" placeholder="Cari batch, brand, model, atau bagian..." autocomplete="off" style="width:100%;padding:11px 12px 11px 36px;border:1.5px solid var(--border);border-radius:11px;background:var(--card);color:var(--text);font-family:inherit;font-size:12px;outline:none;">
        </div>
        <div id="rekapBagianContent" aria-live="polite" aria-atomic="true"></div>
        <button id="rekapBagianTutup" style="width:100%;background:transparent;color:var(--muted);border:1.5px solid var(--border);border-radius:12px;padding:12px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;margin-top:12px;">Tutup</button>
      </div>`;
  const backgroundElements = Array.from(document.body.children).map((element) => ({
    element,
    wasInert: element.inert,
  }));
  backgroundElements.forEach(({ element }) => {
    element.inert = true;
  });
  document.body.appendChild(overlay);

  const panel = overlay.firstElementChild;
  const searchInput = document.getElementById('rekapBagianCari');
  const visualViewport = window.visualViewport;
  const initialPanelHeight = panel.style.height;
  const initialPanelMaxHeight = panel.style.maxHeight;
  let searchFocused = false;
  const viewportController = new AbortController();
  const syncKeyboardViewport = () => {
    if (searchFocused) {
      const height = visualViewport ? visualViewport.height : window.innerHeight;
      const offsetTop = visualViewport ? visualViewport.offsetTop : 0;
      overlay.style.inset = 'auto 0 auto';
      overlay.style.top = `${offsetTop}px`;
      overlay.style.height = `${height}px`;
      overlay.style.padding = '12px 16px';
      overlay.style.alignItems = 'flex-start';
      panel.style.height = `${Math.max(180, height - 24)}px`;
      panel.style.maxHeight = panel.style.height;
      return;
    }
    overlay.style.inset = '0';
    overlay.style.top = '';
    overlay.style.height = '';
    overlay.style.padding = '';
    overlay.style.alignItems = 'flex-end';
    panel.style.height = initialPanelHeight;
    panel.style.maxHeight = initialPanelMaxHeight;
  };
  overlay._cleanupViewport = () => viewportController.abort();
  overlay._cleanup = () => {
    overlay._cleanupViewport();
    backgroundElements.forEach(({ element, wasInert }) => {
      element.inert = wasInert;
    });
  };
  if (visualViewport)
    visualViewport.addEventListener('resize', syncKeyboardViewport, {
      signal: viewportController.signal,
    });
  window.addEventListener('resize', syncKeyboardViewport, { signal: viewportController.signal });
  searchInput.addEventListener('focus', () => {
    searchFocused = true;
    syncKeyboardViewport();
    requestAnimationFrame(() => {
      const panelTop = panel.getBoundingClientRect().top;
      const inputTop = searchInput.getBoundingClientRect().top;
      panel.scrollTop += inputTop - panelTop - 12;
    });
  });
  searchInput.addEventListener('blur', () => {
    searchFocused = false;
    syncKeyboardViewport();
  });
  const closeRekapBagian = () => {
    overlay._cleanup();
    overlay.remove();
  };
  document.getElementById('rekapBagianTutupAtas').addEventListener('click', closeRekapBagian);
  document.getElementById('rekapBagianTutup').addEventListener('click', closeRekapBagian);

  const renderRekap = () => {
    const dari = document.getElementById('rekapBagianMulai').value;
    const sampai = document.getElementById('rekapBagianSampai').value;
    const periodeEl = document.getElementById('rekapBagianPeriode');
    const contentEl = document.getElementById('rekapBagianContent');
    if (!dari || !sampai) {
      periodeEl.textContent = 'Pilih tanggal mulai dan akhir.';
      contentEl.innerHTML = '';
      return;
    }
    if (dari > sampai) {
      periodeEl.textContent = 'Tanggal mulai tidak boleh melebihi tanggal akhir.';
      contentEl.innerHTML = '';
      return;
    }

    const mulai = new Date(dari + 'T00:00:00');
    const akhir = new Date(sampai + 'T00:00:00');
    periodeEl.textContent = `${fmtTgl(mulai)} - ${fmtTgl(akhir)} • Periode dipilih`;
    const query = document
      .getElementById('rekapBagianCari')
      .value.trim()
      .toLocaleLowerCase('id');
    const escapeHtml = (value) =>
      String(value).replace(
        /[&<>'"]/g,
        (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[ch],
      );
    if (batchProgressLoading) {
      contentEl.innerHTML = `<div class="rb-report-message is-loading" role="status" aria-live="polite" aria-atomic="true">
        <span class="rb-loading-spinner" aria-hidden="true"></span>
        <div class="rb-loading-text">Memuat Rekap Bagian<div class="rb-loading-copy">Sedang mengambil data batch dan progres tiap bagian…</div></div>
      </div>`;
      return;
    }
    if (batchProgressError) {
      contentEl.innerHTML = `<div class="rb-report-message rb-report-error">${escapeHtml(batchProgressError)}</div>`;
      return;
    }

    const matchingBatches = batchProgressData.filter((batch) => {
      const batchDate = String(batch.created_at || '').slice(0, 10);
      if (batchDate && (batchDate < dari || batchDate > sampai)) return false;
      if (!query) return true;
      const haystack = [
        batch.batch_code,
        batch.brand,
        batch.model,
        'cutting packing',
        ...(batch.stages || []).map((stage) => stage.label),
      ]
        .join(' ')
        .toLocaleLowerCase('id');
      return haystack.includes(query);
    });
    if (!matchingBatches.length) {
      contentEl.innerHTML = `<div class="rb-report-message">${query ? 'Tidak ada batch yang cocok dengan pencarian.' : 'Belum ada batch yang dibuat pada periode ini.'}</div>`;
      return;
    }

    const totalCutting = matchingBatches.reduce(
      (sum, batch) => sum + (Number(batch.cutting_total) || 0),
      0,
    );
    const packedBatches = matchingBatches.filter((batch) => batch.packing_total != null);
    const totalPacked = packedBatches.reduce(
      (sum, batch) => sum + (Number(batch.packing_total) || 0),
      0,
    );
    const batchCards = matchingBatches
      .map((batch) => {
        const batchDate = batch.created_at
          ? fmtTgl(new Date(batch.created_at))
          : 'Tanggal tidak tersedia';
        const stages = [
          {
            label: 'CUTTING',
            good_qty: Number(batch.cutting_total) || 0,
            reject_qty: 0,
            complete: true,
          },
          ...batch.stages,
          ...(batch.jahit_baik > 0 &&
          !batch.stages.some((stage) => stage.label.toLocaleUpperCase('id') === 'JAHIT')
            ? [
                {
                  label: 'JAHIT',
                  good_qty: Number(batch.jahit_baik) || 0,
                  reject_qty: Number(batch.jahit_retur) || 0,
                  complete: true,
                },
              ]
            : []),
          {
            label: 'PACKING',
            good_qty: batch.packing_total == null ? null : Number(batch.packing_total) || 0,
            reject_qty: 0,
            complete: batch.packing_total != null,
          },
        ];
        const flow = stages
          .map((stage) => {
            const isPending = !stage.complete;
            const qtyText = isPending ? 'Belum selesai' : `${fmt(stage.good_qty)} pcs`;
            const detail = stage.reject_qty
              ? `Hasil baik ${fmt(stage.good_qty)} pcs · retur ${fmt(stage.reject_qty)} pcs`
              : isPending
                ? 'Belum ada hasil packing'
                : 'Hasil baik';
            return `<div class="rb-stage${stage.complete ? ' is-done' : ' is-pending'}">
                <span class="rb-stage-mark"></span>
                <div><div class="rb-stage-name">${escapeHtml(stage.label)}</div><div class="rb-stage-detail">${detail}</div></div>
                <div class="rb-stage-qty">${qtyText}</div>
              </div>`;
          })
          .join('');
        return `<article class="rb-batch-card">
            <header class="rb-batch-head">
              <div><div class="rb-batch-code">${escapeHtml(batch.batch_code || 'Batch tanpa kode')}</div><div class="rb-batch-product">${escapeHtml(`${batch.brand || '-'} · ${batch.model || '-'} · ${batch.warna || 'UMUM'}`)}</div></div>
              <time class="rb-batch-date">${escapeHtml(batchDate)}</time>
            </header>
            <div class="rb-batch-flow">${flow}</div>
          </article>`;
      })
      .join('');

    contentEl.innerHTML = `<div class="rb-summary">
        <div class="rb-summary-card"><div class="rb-summary-label">Batch</div><div class="rb-summary-value">${fmt(matchingBatches.length)}</div></div>
        <div class="rb-summary-card"><div class="rb-summary-label">Cutting</div><div class="rb-summary-value">${fmt(totalCutting)} pcs</div></div>
        <div class="rb-summary-card is-packed"><div class="rb-summary-label">Sudah Packing</div><div class="rb-summary-value">${fmt(packedBatches.length)} batch</div></div>
      </div>${batchCards}
      <div class="rb-summary-card is-packed" style="margin-top:10px"><div class="rb-summary-label">Total Hasil Packing</div><div class="rb-summary-value">${fmt(totalPacked)} pcs</div></div>`;
  };

  const setPeriodeMingguan = (selisihMinggu) => {
    const mulai = _getMinggu(new Date());
    mulai.setDate(mulai.getDate() + selisihMinggu * 7);
    const sampai = new Date(mulai);
    sampai.setDate(sampai.getDate() + 6);
    document.getElementById('rekapBagianMulai').value = _localISODate(mulai);
    document.getElementById('rekapBagianSampai').value = _localISODate(sampai);
    renderRekap();
  };

  document.getElementById('rekapBagianMulai').addEventListener('change', renderRekap);
  document.getElementById('rekapBagianSampai').addEventListener('change', renderRekap);
  document
    .getElementById('rekapBagianMingguIni')
    .addEventListener('click', () => setPeriodeMingguan(0));
  document
    .getElementById('rekapBagianMingguLalu')
    .addEventListener('click', () => setPeriodeMingguan(-1));
  document.getElementById('rekapBagianCari').addEventListener('input', renderRekap);
  let batchProgressData = [];
  let batchProgressLoading = true;
  let batchProgressError = '';
  renderRekap();
  Promise.all([_loadInventoryCuttingTotals(true), sb.rpc('rp_get_linked_batch_results')])
    .then(([, linkedResult]) => {
      if (!_inventoryBatchesLoaded)
        throw new Error('Daftar batch Inventory tidak berhasil dimuat.');
      if (linkedResult.error) throw linkedResult.error;

      const stagesByBatch = new Map();
      (linkedResult.data || []).forEach((row) => {
        const key = String(row.production_batch_id || row.production_batch_code || '');
        if (!key) return;
        const stages = stagesByBatch.get(key) || [];
        stages.push({
          label: String(row.production_stage || 'BAGIAN').trim().toLocaleUpperCase('id'),
          good_qty: Number(row.good_qty) || 0,
          reject_qty: Number(row.reject_qty) || 0,
          first_completed_at: row.first_completed_at || '',
          complete: (Number(row.good_qty) || 0) + (Number(row.reject_qty) || 0) > 0,
        });
        stagesByBatch.set(key, stages);
      });

      batchProgressData = _inventoryBatches
        .filter((batch) => String(batch.status || '').toLocaleLowerCase('id') !== 'cancelled')
        .map((batch) => {
          const stages =
            stagesByBatch.get(String(batch.id)) ||
            stagesByBatch.get(String(batch.batch_code)) ||
            [];
          stages.sort((a, b) => {
            if (!a.first_completed_at) return b.first_completed_at ? 1 : a.label.localeCompare(b.label, 'id');
            if (!b.first_completed_at) return -1;
            return String(a.first_completed_at).localeCompare(String(b.first_completed_at));
          });
          return {
            ...batch,
            stages,
            jahit_baik: Number(batch.jahit_baik) || 0,
            jahit_retur: Number(batch.jahit_retur) || 0,
            packing_total: batch.packing_total == null ? null : Number(batch.packing_total),
          };
        })
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));

      const createdDates = batchProgressData
        .map((batch) => String(batch.created_at || '').slice(0, 10))
        .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
        .sort();
      if (createdDates.length) {
        document.getElementById('rekapBagianMulai').value = createdDates[0];
        document.getElementById('rekapBagianSampai').value = _localISODate(new Date());
      }
    })
    .catch((error) => {
      console.error('Gagal memuat riwayat batch Rekap Bagian:', error);
      batchProgressError =
        'Riwayat batch tidak dapat dimuat. Periksa koneksi dan izin akses Inventory, lalu buka kembali Rekap Bagian.';
    })
    .finally(() => {
      batchProgressLoading = false;
      renderRekap();
    });
};

// ===== WINDOW FUNCTIONS =====
// Flag: user keluar dari inputPage tanpa save
let _inputExitedWithoutSave = false;

// ===== INPUT DATA DI APP ADMIN INI: SELALU TERBUKA, TIDAK PERNAH DIKUNCI =====
// Dulu di sini ada fitur "kunci nama pegawai per perangkat" khusus untuk
// menu Input Data pada app admin ini sendiri. Sengaja DIHAPUS: dropdown
// Nama Pegawai di app admin ini sekarang selalu bisa dipilih bebas.
// Identitas Input Pegawai kini berasal dari akun pegawai, bukan perangkat.

// ===== STATUS APLIKASI: ON / OFF (berlaku untuk SEMUA perangkat/admin) =====
// Disimpan sebagai satu dokumen singleton (id tetap: APP_STATUS_DOC_ID) di
// tabel Supabase 'payroll_master', type:'app_status'. Karena dibaca lewat
// sbWatch (realtime), begitu satu admin menekan OFF, semua perangkat lain
// yang sedang membuka app ini langsung ikut terkunci tanpa perlu refresh.
// Layar kunci menggantikan SELURUH Menu Utama; satu-satunya jalan masuk
// yang tetap terbuka adalah tombol "Buka Pengaturan" (openSetting()),
// karena halaman Setting (.page, z-index:9999) selalu tampil di ATAS
// layar kunci (#appLockScreen, z-index lebih rendah).
// Guard tambahan: dipanggil di awal setiap fungsi pembuka menu (selain
// Setting) supaya tetap terkunci walau dipanggil lewat jalur lain
// (mis. tombol back/forward browser), bukan cuma lewat kartu di Menu Utama.
function _isAppLocked() {
  const locked = ((MASTER.appStatus && MASTER.appStatus.status) || 'on') === 'off';
  if (locked) showToast('🔒 Aplikasi sedang ditutup. Buka Pengaturan untuk mengaktifkan.');
  return locked;
}

function _applyAppLockUI() {
  const st = (MASTER.appStatus && MASTER.appStatus.status) || 'on';
  const isOff = st === 'off';
  const scr = $('appLockScreen');
  if (scr) scr.style.display = isOff ? 'flex' : 'none';
  const msgEl = $('appLockMsg');
  if (msgEl) {
    msgEl.textContent =
      MASTER.appStatus && MASTER.appStatus.note
        ? MASTER.appStatus.note
        : 'Aplikasi ditutup sementara. Akan dibuka kembali hari Senin.';
  }
  _renderAppStatusToggle();
}

function _renderAppStatusToggle() {
  const track = $('appStatusToggleTrack');
  const thumb = $('appStatusToggleThumb');
  const label = $('appStatusToggleLabel');
  if (!track || !thumb || !label) return;
  const isOn = ((MASTER.appStatus && MASTER.appStatus.status) || 'on') === 'on';
  track.style.background = isOn ? 'var(--primary)' : 'var(--red)';
  thumb.style.left = isOn ? '18px' : '2px';
  label.textContent = isOn ? 'AKTIF (ON)' : 'DITUTUP (OFF)';
  label.style.color = isOn ? 'var(--primary)' : 'var(--red)';
}

window.toggleAppStatus = () => {
  const isOn = ((MASTER.appStatus && MASTER.appStatus.status) || 'on') === 'on';
  if (isOn) {
    // ON -> OFF: minta konfirmasi dulu karena berdampak ke semua orang
    window.bukaConfirm({
      icon: '<i class="fa-solid fa-power-off"></i>',
      iconBg: '#FEE2E2',
      iconColor: '#EF4444',
      title: 'Tutup Aplikasi?',
      msg: 'Aplikasi akan ditutup untuk <b>semua pengguna</b> dan baru dibuka lagi hari Senin. Anda tetap bisa mengaktifkannya kapan saja lewat halaman Setting ini.',
      okLabel: 'Ya, Tutup',
      okBg: 'linear-gradient(135deg,#DC2626,#EF4444)',
      callback: () => _setAppStatus('off'),
    });
  } else {
    _setAppStatus('on');
  }
};

async function _setAppStatus(status) {
  showLoading(status === 'off' ? 'Menutup aplikasi...' : 'Mengaktifkan aplikasi...');
  try {
    await sbUpsert(
      sbDoc(db, COL.master, APP_STATUS_DOC_ID),
      {
        type: 'app_status',
        status,
        note: status === 'off' ? 'Aplikasi ditutup sementara. Akan dibuka kembali hari Senin.' : '',
        updatedAt: sbTimestamp(),
      },
      { merge: true },
    );
    MASTER.appStatus = {
      status,
      note: status === 'off' ? 'Aplikasi ditutup sementara. Akan dibuka kembali hari Senin.' : '',
      updatedAt: sbTimestamp(),
    };
    _applyAppLockUI();
    showToast(status === 'off' ? '🔒 Aplikasi ditutup' : '✅ Aplikasi diaktifkan kembali');
  } catch (e) {
    showToast('❌ Gagal ubah status: ' + e.message);
  } finally {
    hideLoading();
  }
}

// ===== STATUS INPUT DI APP "INPUT PEGAWAI" (input-pegawai.html) =====
// Beda dengan appStatus di atas (yang menutup app Payroll/admin ini
// sendiri): toggle ini menutup kemampuan INPUT DATA di app terpisah
// "Input Pegawai" untuk SEMUA pegawai/perangkat sekaligus. Disimpan
// sebagai dokumen singleton (id tetap: PEGAWAI_INPUT_STATUS_DOC_ID) di
// tabel Supabase 'payroll_master', type:'pegawai_input_status'. Karena
// dibaca via realtime, begitu admin menutup, tombol Simpan di semua HP
// pegawai langsung terkunci tanpa perlu refresh.
function _renderPegawaiInputToggle() {
  const track = $('pegawaiInputToggleTrack');
  const thumb = $('pegawaiInputToggleThumb');
  const label = $('pegawaiInputToggleLabel');
  if (!track || !thumb || !label) return;
  const isOn = ((MASTER.pegawaiInputStatus && MASTER.pegawaiInputStatus.status) || 'on') === 'on';
  track.style.background = isOn ? 'var(--primary)' : 'var(--red)';
  thumb.style.left = isOn ? '18px' : '2px';
  label.textContent = isOn ? 'TERBUKA' : 'DITUTUP';
  label.style.color = isOn ? 'var(--primary)' : 'var(--red)';
}

window.togglePegawaiInputStatus = () => {
  const isOn = ((MASTER.pegawaiInputStatus && MASTER.pegawaiInputStatus.status) || 'on') === 'on';
  if (isOn) {
    // ON -> OFF: minta konfirmasi karena berdampak ke semua pegawai
    window.bukaConfirm({
      icon: '<i class="fa-solid fa-lock"></i>',
      iconBg: '#FEE2E2',
      iconColor: '#EF4444',
      title: 'Tutup Input Pegawai?',
      msg: 'Semua pegawai <b>tidak akan bisa input data</b> di app Input Pegawai sampai Anda membukanya kembali lewat halaman Setting ini.',
      okLabel: 'Ya, Tutup',
      okBg: 'linear-gradient(135deg,#DC2626,#EF4444)',
      callback: () => _setPegawaiInputStatus('off'),
    });
  } else {
    _setPegawaiInputStatus('on');
  }
};

async function _setPegawaiInputStatus(status) {
  showLoading(status === 'off' ? 'Menutup input pegawai...' : 'Membuka input pegawai...');
  try {
    await sbUpsert(
      sbDoc(db, COL.master, PEGAWAI_INPUT_STATUS_DOC_ID),
      {
        type: 'pegawai_input_status',
        status,
        note:
          status === 'off'
            ? 'Admin sedang menutup input data untuk sementara. Silakan coba lagi nanti atau hubungi admin.'
            : '',
        updatedAt: sbTimestamp(),
      },
      { merge: true },
    );
    MASTER.pegawaiInputStatus = {
      status,
      note:
        status === 'off'
          ? 'Admin sedang menutup input data untuk sementara. Silakan coba lagi nanti atau hubungi admin.'
          : '',
      updatedAt: sbTimestamp(),
    };
    _renderPegawaiInputToggle();
    showToast(status === 'off' ? '🔒 Input pegawai ditutup' : '✅ Input pegawai dibuka kembali');
  } catch (e) {
    showToast('❌ Gagal ubah status: ' + e.message);
  } finally {
    hideLoading();
  }
}

function _doResetInputForm() {
  resetSelect('inp_nama', MASTER.pegawai, 'Nama Pegawai....');
  const bagianEl = $('inp_bagian');
  bagianEl.value = '';
  bagianEl.style.color = '#7B8DB0';
  resetSelect('inp_jenis', [], '-- Pilih Pekerjaan --', true);
  resetSelect('inp_batch', [], '-- Pilih Batch Cutting --', true);
  $('inp_batch_hint').textContent = 'Pilih pegawai dan pekerjaan terlebih dahulu.';
  resetSelect('inp_brand', [], '-- Pilih Brand --', true);
  $('inp_qty').value = '';
  $('inp_qty_display').value = '';
  $('inp_qty_trigger').style.opacity = '0.4';
  $('inp_qty_trigger').style.pointerEvents = 'none';
  setDis('btnTambahInput', true);
  _styleBtnTambah(false);
  _stagingList = [];
  _renderStaging();
}

// ===== TAB INPUT / RIWAYAT (halaman Input Data) =====
window.gantiTabInput = (tab) => {
  const panelInput = $('inpPanelInput');
  const panelRiwayat = $('inpPanelRiwayat');
  const btnInput = $('inpTabBtnInput');
  const btnRiwayat = $('inpTabBtnRiwayat');
  if (!panelInput || !panelRiwayat || !btnInput || !btnRiwayat) return;
  if (tab === 'riwayat') {
    panelInput.style.display = 'none';
    panelRiwayat.style.display = 'block';
    btnRiwayat.classList.add('active');
    btnInput.classList.remove('active');
    const pageBodyEl = panelRiwayat.closest('.page-body');
    if (pageBodyEl) {
      pageBodyEl.scrollTop = 0;
      // Kunci layar Riwayat agar tidak bisa digeser atas/bawah,
      // karena kartu STATISTIK sudah didesain pas 1 layar penuh.
      pageBodyEl.style.overflowY = 'hidden';
      pageBodyEl.style.touchAction = 'none';
    }
    window.refreshQuickStats();
    requestAnimationFrame(() => requestAnimationFrame(window._sizeQsCard));
  } else {
    panelInput.style.display = 'block';
    panelRiwayat.style.display = 'none';
    btnInput.classList.add('active');
    btnRiwayat.classList.remove('active');
    // Tab Input tetap perlu bisa di-scroll (form-nya panjang)
    const pageBodyEl = panelInput.closest('.page-body');
    if (pageBodyEl) {
      pageBodyEl.style.overflowY = 'auto';
      pageBodyEl.style.touchAction = '';
    }
  }
};

window.bukaInputData = () => {
  if (_isAppLocked()) return;
  // Selalu mulai dari tab Input saat halaman dibuka
  window.gantiTabInput('input');
  // Jika sebelumnya keluar tanpa save, reset semua
  if (_inputExitedWithoutSave) {
    _inputExitedWithoutSave = false;
    _doResetInputForm();
  } else {
    // Jangan reset staging list saat buka ulang (biarkan jika ada item)
    resetSelect('inp_nama', MASTER.pegawai, 'Nama Pegawai....');
    const bagianEl = $('inp_bagian');
    bagianEl.value = '';
    bagianEl.style.color = '#7B8DB0';
    resetSelect('inp_jenis', [], '-- Pilih Pekerjaan --', true);
    resetSelect('inp_brand', [], '-- Pilih Brand --', true);
    $('inp_qty').value = '';
    $('inp_qty_display').value = '';
    $('inp_qty_trigger').style.opacity = '0.4';
    $('inp_qty_trigger').style.pointerEvents = 'none';
    setDis('btnTambahInput', true);
    _styleBtnTambah(false);
    _renderStaging();
  }
  $('inputPage').classList.add('active');
  _loadInventoryCuttingTotals();
  history.pushState({ page: 'inputPage' }, '');
  window.refreshQuickStats();
};

function _tutupInputDataLangsung() {
  _inputExitedWithoutSave = true;
  $('inputPage').classList.remove('active');
  if (history.state && history.state.page === 'inputPage') history.back();
  if (_dashboardStale) {
    _dashboardStale = false;
    window.loadDashboardDana();
  }
}

window.tutupInputData = () => {
  if (_stagingList.length > 0) {
    window.bukaConfirm({
      icon: '<i class="fa-solid fa-triangle-exclamation"></i>',
      iconBg: '#FEF3C7',
      iconColor: '#D97706',
      title: 'Data Belum Disimpan',
      msg: `Ada ${_stagingList.length} item yang belum disimpan. Yakin mau keluar? Data akan hilang.`,
      okLabel: 'Ya, Keluar',
      okBg: 'linear-gradient(135deg, #EF4444, #F87171)',
      callback: _tutupInputDataLangsung,
    });
  } else {
    $('inputPage').classList.remove('active');
    if (history.state && history.state.page === 'inputPage') history.back();
  }
};

window.onInpNama = () => {
  const nama = $('inp_nama').value;
  $('inp_nama').style.color = nama ? '#1A2340' : '#7B8DB0';
  const peg = MASTER.pegawaiData[nama] || { bagian: '', subbagian: '' };
  const bagianEl = $('inp_bagian');
  bagianEl.value = peg.bagian;
  bagianEl.style.color = peg.bagian ? '#1A2340' : '#7B8DB0';
  const pegawaiBagian = _normHargaPart(peg.bagian);
  if (_bagianMemuat(pegawaiBagian, 'CUTTING')) {
    resetSelect('inp_brand', [], '-- Cutting input melalui Inventory --', true);
    resetSelect('inp_jenis', [], '-- Tidak berlaku --', true);
    resetSelect('inp_batch', [], '-- Tidak berlaku --', true);
    $('inp_batch_hint').textContent =
      'Bagian Cutting wajib memasukkan warna, size, dan qty melalui aplikasi Inventory.';
    $('inp_qty').value = '';
    $('inp_qty_display').value = '';
    $('inp_qty_trigger').style.opacity = '0.4';
    $('inp_qty_trigger').style.pointerEvents = 'none';
    setDis('btnTambahInput', true);
    _styleBtnTambah && _styleBtnTambah(false);
    return;
  }
  const brandsForBagian = [
    ...new Set(
      MASTER.hargaList
        .filter(
          (h) =>
            (_inventoryPayrollBrands.includes(h.brand) ||
              (String(peg.kelompok_form || '').toLowerCase() === 'admin' && h.brand === 'ADMINISTRASI')) &&
            (!pegawaiBagian || !h.bagian || h.bagian === pegawaiBagian),
        )
        .map((h) => h.brand),
    ),
  ]
    .filter(Boolean)
    .sort();
  resetSelect('inp_brand', brandsForBagian, '-- Pilih Brand --', !nama || !brandsForBagian.length);
  resetSelect('inp_jenis', [], '-- Pilih Pekerjaan --', true);
  // Jangan mempertahankan batch dari bagian/pegawai sebelumnya.
  // Contoh: batch Overdek tidak boleh masih terlihat saat pindah ke Obras.
  resetSelect('inp_batch', [], '-- Pilih Batch Cutting --', true);
  $('inp_batch_hint').textContent = 'Pilih brand dan pekerjaan terlebih dahulu.';
  $('inp_qty').value = '';
  $('inp_qty_display').value = '';
  $('inp_qty_trigger').style.opacity = '0.4';
  $('inp_qty_trigger').style.pointerEvents = 'none';
  setDis('btnTambahInput', true);
  _styleBtnTambah && _styleBtnTambah(false);
};

window.onInpBrand = () => {
  const brand = _normHargaPart($('inp_brand').value);
  $('inp_brand').style.color = brand ? '#1A2340' : '#7B8DB0';
  const bagian = _normHargaPart($('inp_bagian').value);
  const pekerjaanList = [
    ...new Set(
      MASTER.hargaList
        .filter(
          (h) => h.brand === brand && (!bagian || !h.bagian || h.bagian === bagian) && h.pekerjaan,
        )
        .map((h) => h.pekerjaan),
    ),
  ].sort();
  resetSelect('inp_jenis', pekerjaanList, '-- Pilih Pekerjaan --', !brand || !pekerjaanList.length);
  resetSelect('inp_batch', [], '-- Pilih Batch Cutting --', true);
  $('inp_qty').value = '';
  $('inp_qty_display').value = '';
  $('inp_qty_trigger').style.opacity = '0.4';
  $('inp_qty_trigger').style.pointerEvents = 'none';
  setDis('btnTambahInput', true);
  _styleBtnTambah && _styleBtnTambah(false);
};

function _populateInputBatchSelect() {
  const sel = $('inp_batch'),
    hint = $('inp_batch_hint');
  if (!sel) return;
  const bagian = _normHargaPart($('inp_bagian').value);
  const brand = _normHargaPart($('inp_brand').value);
  const pekerjaan = _normHargaPart($('inp_jenis').value);
  sel.innerHTML = '<option value="">-- Pilih Batch Cutting --</option>';
  // Batch tidak boleh tampil/terpilih ketika brand atau pekerjaan belum
  // dipilih. Ini mencegah batch dari bagian sebelumnya terbawa saat
  // pengguna berpindah dari Overdek ke Obras.
  if (!brand || !pekerjaan) {
    sel.value = '';
    sel.disabled = true;
    if (hint) hint.textContent = 'Pilih brand dan pekerjaan terlebih dahulu.';
    return;
  }
  if (_bagianMemuat(bagian, 'CUTTING')) {
    sel.disabled = true;
    if (hint)
      hint.textContent = 'Bagian Cutting memasukkan detail warna/size melalui aplikasi Inventory.';
    return;
  }
  const batches = _inventoryBatches.filter(
    (b) =>
      _normHargaPart(b.brand) === brand &&
      _normHargaPart(b.model) === pekerjaan &&
      b.status !== 'cancelled',
  );
  batches.forEach((b) => {
    // Angka sisa harus dihitung per bagian aktif. Pemakaian Overdek tidak
    // boleh mengubah angka yang dilihat oleh Obras, Sablon, dan bagian lain.
    const dipakaiBagian = _pemakaianBatchBagian(
      brand,
      pekerjaan,
      bagian,
      b.batch_code,
      _stagingList,
      b.id || '',
    );
    const sisa = Math.max(0, (Number(b.cutting_total) || 0) - dipakaiBagian);
    const warna = b.warna && String(b.warna).toUpperCase() !== 'SEMUA WARNA' ? `-${b.warna}` : '';
    sel.innerHTML += `<option value="${b.batch_code}">Cutting-${b.brand}-${b.model}${warna} (${fmt(sisa)} pcs)</option>`;
  });
  sel.disabled = !batches.length;
  if (hint)
    hint.textContent = batches.length
      ? 'Pilih batch sumber pekerjaan ini.'
      : 'Belum ada batch Cutting untuk Brand dan Pekerjaan ini.';
  sel.style.color = batches.length ? '#1A2340' : '#7B8DB0';
}

window.onInpBatch = () => {
  const sel = $('inp_batch');
  if (sel) sel.style.color = sel.value ? '#1A2340' : '#7B8DB0';
  const bagian = _normHargaPart($('inp_bagian').value);
  const brand = _normHargaPart($('inp_brand').value);
  const jenis = _normHargaPart($('inp_jenis').value);
  const wajibBatch = !_bagianMemuat(bagian, 'CUTTING') && _inventoryBatches.length > 0;
  const trigger = $('inp_qty_trigger');
  const harga = _hargaUntukInput(brand, jenis, bagian);
  if (trigger) {
    const aktif = harga > 0 && (!wajibBatch || !!sel?.value);
    trigger.style.opacity = aktif ? '1' : '0.4';
    trigger.style.pointerEvents = aktif ? 'auto' : 'none';
  }
  window.onInpQty();
};

window.onInpJenis = () => {
  const brand = _normHargaPart($('inp_brand').value);
  const jenis = _normHargaPart($('inp_jenis').value);
  $('inp_jenis').style.color = jenis ? '#1A2340' : '#7B8DB0';
  const bagian = _normHargaPart($('inp_bagian').value);
  _populateInputBatchSelect();
  $('inp_qty').value = '';
  $('inp_qty_display').value = '';
  $('inp_qty_trigger').style.opacity = '0.4';
  $('inp_qty_trigger').style.pointerEvents = 'none';
  setDis('btnTambahInput', true);
  _styleBtnTambah && _styleBtnTambah(false);
  if (brand && jenis) {
    const hargaVal = _hargaUntukInput(brand, jenis, bagian);
    const wajibBatch = !_bagianMemuat(bagian, 'CUTTING') && _inventoryBatches.length > 0;
    if (hargaVal && (!wajibBatch || $('inp_batch')?.value)) {
      $('inp_qty_trigger').style.opacity = '1';
      $('inp_qty_trigger').style.pointerEvents = 'auto';
    }
  }
};

window.onInpQty = () => {
  const brand = _normHargaPart($('inp_brand').value);
  const jenis = _normHargaPart($('inp_jenis').value);
  const bagian = _normHargaPart($('inp_bagian').value);
  const harga = _hargaUntukInput(brand, jenis, bagian);
  const qty = parseInt($('inp_qty').value) || 0;
  $('inp_qty_display').style.color = qty > 0 ? '#1A2340' : '#7B8DB0';
  const batch = $('inp_batch')?.value || '';
  const wajibBatch = !_bagianMemuat(bagian, 'CUTTING') && _inventoryBatches.length > 0;
  const batasOverdek = _cekBatasOverdek(brand, jenis, bagian, qty, _stagingList, batch);
  if (qty > 0 && harga > 0 && (!wajibBatch || batch) && !batasOverdek) {
    setDis('btnTambahInput', false);
    _styleBtnTambah(true);
  } else {
    setDis('btnTambahInput', true);
    _styleBtnTambah(false);
  }
};

// ===== NUMPAD QTY =====
let _numpadQtyTarget = null; // 'input' | 'edit'
let _numpadQtyValue = '';

window.bukaNumpadQty = (target) => {
  _numpadQtyTarget = target;
  if (target === 'input') {
    _numpadQtyValue = $('inp_qty').value || '';
    $('numpadQtyLabel').textContent = 'Qty';
  } else {
    _numpadQtyValue = $('edit_qty_val').value || '';
    $('numpadQtyLabel').textContent = 'Qty Baru';
  }
  $('numpadQtyDisplay').textContent = _numpadQtyValue || '0';
  $('numpadQtyOverlay').classList.add('active');
};

window.numpadQtyInput = (digit) => {
  if (_numpadQtyValue.length >= 6) return; // Max 6 digit qty
  if (_numpadQtyValue === '0') _numpadQtyValue = '';
  _numpadQtyValue += digit;
  $('numpadQtyDisplay').textContent = _numpadQtyValue || '0';
};

window.numpadQtyBackspace = () => {
  _numpadQtyValue = _numpadQtyValue.slice(0, -1);
  $('numpadQtyDisplay').textContent = _numpadQtyValue || '0';
};

window.numpadQtyConfirm = () => {
  let val = parseInt(_numpadQtyValue) || 0;
  const target = _numpadQtyTarget;
  if (target === 'input') {
    const brand = $('inp_brand').value;
    const jenis = $('inp_jenis').value;
    const bagian = $('inp_bagian').value;
    const batch = $('inp_batch')?.value || '';
    const batas = _cekBatasOverdek(brand, jenis, bagian, val, _stagingList, batch);
    if (batas) {
      val = batas.sisa;
      showToast(`⚠ Qty dibatasi maksimal ${fmt(batas.sisa)} pcs untuk batch ini.`);
    }
    $('inp_qty').value = val || '';
    $('inp_qty_display').value = val > 0 ? val : '';
    $('inp_qty_display').style.color = val > 0 ? '#1A2340' : '#7B8DB0';
    if (val < 1) {
      showToast('⚠ QTY minimal 1!');
    }
    window.onInpQty();
  } else if (target === 'edit') {
    $('edit_qty_val').value = val || '';
    $('edit_qty_display').value = val > 0 ? val : '';
  }
  window.tutupNumpadQty();
  // Popup Koreksi Qty baru ditampilkan setelah OK ditekan
  if (target === 'edit') bukaPopup('editQtyPopup');
};

window.tutupNumpadQty = () => {
  $('numpadQtyOverlay').classList.remove('active');
  _numpadQtyValue = '';
  _numpadQtyTarget = null;
};

// Batal pada numpad qty: jika berasal dari koreksi (edit), tutup juga popup
// Koreksi Qty dan kembalikan ke daftar Rincian Per Tanggal (bukan berhenti di popup Koreksi Qty)
window.batalNumpadQty = () => {
  const target = _numpadQtyTarget;
  const editPopupSudahTampil = target === 'edit' && $('editQtyPopup').classList.contains('active');
  window.tutupNumpadQty();
  // Hanya lompat balik ke Rincian Per Tanggal jika popup Koreksi Qty
  // memang belum pernah ditampilkan (alur buka pertama kali).
  // Jika popup Koreksi Qty sudah terbuka (user mengetuk field lagi),
  // cukup tutup numpad dan tetap di popup Koreksi Qty.
  if (target === 'edit' && !editPopupSudahTampil && window._lastDetailCtx) {
    const { idx, jenis, harga, brand, bagian, productionStage } = window._lastDetailCtx;
    window.bukaDetailPekerjaan(idx, jenis, harga, brand, bagian, productionStage);
  }
};

// Styling helper untuk tombol tambah
function _styleBtnTambah(aktif) {
  const btn = $('btnTambahInput');
  if (!btn) return;
  if (aktif) {
    btn.style.background = 'linear-gradient(135deg, #F59E0B, #FBBF24)';
    btn.style.color = '#1A1A1A';
    btn.style.boxShadow = '0 4px 14px rgba(245, 158, 11, .35)';
    btn.style.cursor = 'pointer';
  } else {
    btn.style.background = '#E8EEF5';
    btn.style.color = '#7B8DB0';
    btn.style.boxShadow = 'none';
    btn.style.cursor = 'not-allowed';
  }
}

// ===== STAGING LIST =====
let _stagingList = [];

function _renderStaging() {
  const tbody = $('stagingTbody');
  const countEl = $('stagingCount');
  const totalEl = $('stagingTotal');
  if (!tbody) return;
  // Section selalu terlihat, tidak di-hide
  if (_stagingList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:var(--muted);padding:20px;text-align:center;font-size:13px">Belum ada item</td></tr>`;
    countEl.textContent = '0';
    totalEl.textContent = 'Rp 0';
    setDis('btnSimpanInput', true);
    const btnSimpan = $('btnSimpanInput');
    if (btnSimpan) {
      btnSimpan.style.background = '#E8EEF5';
      btnSimpan.style.color = '#7B8DB0';
      btnSimpan.style.cursor = 'not-allowed';
      btnSimpan.style.boxShadow = 'none';
    }
    return;
  }
  countEl.textContent = _stagingList.length;
  const grandTotal = _stagingList.reduce((s, i) => s + i.jumlah, 0);
  totalEl.textContent = 'Rp ' + fmt(grandTotal);
  tbody.innerHTML = _stagingList
    .map(
      (item, idx) => `
        <tr style="border-top:1px solid var(--muted);${idx % 2 === 1 ? 'background:var(--bg2);' : ''}">
          <td style="padding:9px 10px;font-size:12px;font-weight:700;color:var(--text2);white-space:nowrap;max-width:80px;overflow:hidden;text-overflow:ellipsis;">${item.brand}</td>
          <td style="padding:9px 6px;font-size:11px;color:var(--text2);max-width:90px;overflow:hidden;text-overflow:ellipsis;">${item.jenis}</td>
          <td style="padding:9px 6px;font-size:13px;font-weight:800;color:var(--primary3);text-align:center;">${item.qty}</td>
          <td style="padding:9px 6px;font-size:11px;color:var(--muted);text-align:right;white-space:nowrap;">Rp ${fmt(item.harga)}</td>
          <td style="padding:9px 6px;font-size:12px;font-weight:800;color:var(--green);text-align:right;white-space:nowrap;">Rp ${fmt(item.jumlah)}</td>
          <td style="padding:9px 8px 9px 4px;text-align:center;">
            <button data-inline-click="hapusStaging(${idx})" style="background:none;border:none;color:#EF4444;font-size:13px;cursor:pointer;padding:2px 6px;border-radius:6px;">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </td>
        </tr>
      `,
    )
    .join('');
  // Enable simpan button
  const btnSimpan = $('btnSimpanInput');
  if (btnSimpan) {
    btnSimpan.disabled = false;
    btnSimpan.style.background = 'linear-gradient(135deg, #F59E0B, #FBBF24)';
    btnSimpan.style.color = '#1A1A1A';
    btnSimpan.style.cursor = 'pointer';
    btnSimpan.style.boxShadow = '0 4px 14px rgba(245, 158, 11, .35)';
  }
}

window.hapusStaging = (idx) => {
  _stagingList.splice(idx, 1);
  _renderStaging();
};

window.tambahKeStaging = () => {
  const nama = $('inp_nama').value;
  const bagian = $('inp_bagian').value;
  const jenis = $('inp_jenis').value;
  const brand = $('inp_brand').value;
  const qty = parseInt($('inp_qty').value) || 0;
  if (!nama || !brand || !jenis || qty < 1) {
    showToast('⚠ Lengkapi semua field!');
    return;
  }
  const harga = _hargaUntukInput(brand, jenis, bagian);
  if (!harga) {
    showToast('⚠ Harga belum diset!');
    return;
  }
  const batch = $('inp_batch')?.value || '';
  if (!_bagianMemuat(bagian, 'CUTTING') && _inventoryBatches.length > 0 && !batch) {
    showToast('⚠ Pilih batch Cutting terlebih dahulu!');
    return;
  }
  const batasOverdek = _cekBatasOverdek(brand, jenis, bagian, qty, _stagingList, batch);
  if (batasOverdek) {
    showToast(
      `⚠ Qty ${bagian} maksimal ${fmt(batasOverdek.sisa)} pcs. CUTTING tersedia ${fmt(batasOverdek.cutting)} pcs, sudah dipakai bagian ini ${fmt(batasOverdek.overdek)} pcs.`,
    );
    return;
  }
  _stagingList.push({
    nama,
    bagian,
    jenis,
    brand,
    production_batch_code: batch,
    qty,
    harga,
    jumlah: harga * qty,
  });
  _renderStaging();
  // Reset brand, pekerjaan, qty — tapi nama & bagian tetap
  const bagianNorm = _normHargaPart(bagian);
  resetSelect(
    'inp_brand',
    [
      ...new Set(
        MASTER.hargaList
          .filter(
            (h) =>
              _inventoryPayrollBrands.includes(h.brand) &&
              (!bagianNorm || !h.bagian || h.bagian === bagianNorm) &&
              h.brand,
          )
          .map((h) => h.brand),
      ),
    ].sort(),
    '-- Pilih Brand --',
    false,
  );
  resetSelect('inp_jenis', [], '-- Pilih Pekerjaan --', true);
  resetSelect('inp_batch', [], '-- Pilih Batch Cutting --', true);
  $('inp_qty').value = '';
  $('inp_qty').value = '';
  $('inp_qty_display').value = '';
  $('inp_qty_trigger').style.opacity = '0.4';
  $('inp_qty_trigger').style.pointerEvents = 'none';
  setDis('btnTambahInput', true);
  _styleBtnTambah(false);
  showToast('✅ Item ditambahkan!');
};

window.simpanInputData = async () => {
  if (_stagingList.length === 0) {
    showToast('⚠ Tidak ada item untuk disimpan!');
    return;
  }
  const btn = $('btnSimpanInput');
  btn.textContent = 'Menyimpan...';
  btn.disabled = true;
  showLoading('Menyimpan data...');
  const totalItemDisimpan = _stagingList.length;
  try {
    const inputFlowCheck = [];
    for (const item of _stagingList) {
      const batasOverdek = _cekBatasOverdek(
        item.brand,
        item.jenis,
        item.bagian,
        item.qty,
        inputFlowCheck,
        item.production_batch_code,
      );
      if (batasOverdek) {
        throw new Error(
          `Qty ${item.bagian} maksimal ${fmt(batasOverdek.sisa)} pcs untuk ${item.brand} - ${item.jenis}.`,
        );
      }
      inputFlowCheck.push(item);
    }
    const tanggal = fmtTgl(new Date());
    const tanggalISO = _localISODate(new Date());
    // Buang item dari _stagingList begitu berhasil disimpan (bukan baru
    // setelah seluruh loop selesai). Kalau item ke-3 dari 5 gagal, item
    // 1-2 yang sudah tersimpan di server tidak akan ikut ke-insert lagi
    // kalau user menekan tombol SIMPAN sekali lagi.
    while (_stagingList.length) {
      const item = _stagingList[0];
      await sbInsert(sbTable(db, COL.input), {
        tanggal,
        tanggalISO,
        nama: item.nama,
        bagian: item.bagian,
        jenis: item.jenis,
        brand: item.brand,
        production_batch_code: item.production_batch_code || '',
        production_stage: _normHargaPart(item.bagian),
        qty: item.qty,
        harga: item.harga,
        jumlah: item.jumlah,
        waktu: sbTimestamp(),
      });
      _stagingList.shift();
      _renderStaging();
    }
    const n = totalItemDisimpan;
    _stagingList = [];
    _inputExitedWithoutSave = false;
    _renderStaging();
    showToast('✅ ' + n + ' data tersimpan!');
    btn.textContent = 'SIMPAN';
    // Reset semua
    resetSelect('inp_nama', MASTER.pegawai, 'Nama Pegawai....');
    const bagianEl = $('inp_bagian');
    bagianEl.value = '';
    bagianEl.style.color = '#7B8DB0';
    resetSelect('inp_jenis', [], '-- Pilih Pekerjaan --', true);
    resetSelect('inp_batch', [], '-- Pilih Batch Cutting --', true);
    resetSelect('inp_brand', [], '-- Pilih Brand --', true);
    $('inp_qty').value = '';
    $('inp_qty').value = '';
    $('inp_qty_display').value = '';
    $('inp_qty_trigger').style.opacity = '0.4';
    $('inp_qty_trigger').style.pointerEvents = 'none';
    setDis('btnTambahInput', true);
    _styleBtnTambah(false);
    _qsNeedsRefresh = true;
  } catch (e) {
    const sisaGagal = _stagingList.length;
    const sudahMasuk = totalItemDisimpan - sisaGagal;
    showToast(
      '❌ Gagal: ' +
        e.message +
        (sudahMasuk > 0
          ? ' (' + sudahMasuk + ' dari ' + totalItemDisimpan + ' sudah tersimpan)'
          : ''),
    );
    btn.textContent = 'SIMPAN';
    btn.disabled = false;
  } finally {
    hideLoading();
  }
};

// ===== STATE NUMPAD =====
let _numpadValue = '';
let _numpadBayarIndex = null;

// ===== STATE DRAFT PINJAMAN (multi-entry sebelum simpan) =====
let _pinDraftList = []; // [{nama, jenis, nominal}]

// Isi dropdown Jenis Pinjaman untuk pegawai tertentu, sambil
// menyembunyikan jenis yang sudah ada di draft list untuk pegawai itu
// (mencegah pilih jenis yang sama dua kali).
function populatePinJenisForNama(nama) {
  const dipakai = _pinDraftList.filter((p) => p.nama === nama).map((p) => p.jenis);
  const tersedia = MASTER.jenisPinjaman.filter((j) => !dipakai.includes(j));
  resetSelect('pin_jenis', tersedia, '-- Pilih Jenis --');
}

// ===== PINJAMAN FUNCTIONS =====

window.bukaPinjaman = () => {
  if (_isAppLocked()) return;
  resetSelect('pin_nama', MASTER.pegawai, '-- Pilih Pegawai --');
  resetSelect('pin_jenis', MASTER.jenisPinjaman, '-- Pilih Jenis --');

  $('pin_nama').disabled = false;
  $('pinNamaGroup').classList.remove('popup-field-locked');
  $('btnGantiPegawaiPin').classList.add('hidden');
  $('pinNamaLockedHint').classList.add('hidden');

  $('pin_jenis').disabled = true;
  $('pin_nominal_display').value = '';
  $('pin_nominal').value = '';
  $('pinNominalHint').textContent = 'Ketuk field di atas untuk membuka numpad';
  $('pinNominalHint').style.color = '#7B8DB0';
  const _bp = $('btnSimpanPin');
  if (_bp) _bp.innerHTML = '<i class="fa-solid fa-floppy-disk"></i><span>Simpan Pinjaman</span>';
  setDis('btnSimpanPin', true);

  $('pinJenisGroup').className = 'popup-form-group hidden';
  $('pinNominalGroup').className = 'popup-form-group hidden';
  $('pinAddMoreRow').className = 'popup-add-more-row hidden';

  _pinDraftList = [];
  window.renderPinDraftList();

  bukaPopup('pinjamanPopup');
};

window.tutupPopupPinjaman = () => {
  const popup = $('pinjamanPopup');
  const sheet = $('pinjamanSheet');
  if (sheet) {
    sheet.style.willChange = 'transform';
    sheet.classList.add('entering');
    setTimeout(() => {
      popup.style.display = 'none';
      popup.classList.remove('active');
      sheet.classList.remove('entering');
      sheet.style.willChange = 'auto';
    }, 250);
  } else {
    window.tutupPopup('bayarPopup');
  }
};

window.onPinNama = () => {
  const nama = $('pin_nama').value;
  $('pin_nama').style.color = nama ? '#1A2340' : '#7B8DB0';

  if (!nama) {
    resetSelect('pin_jenis', MASTER.jenisPinjaman, '-- Pilih Jenis --');
    $('pin_jenis').disabled = true;
    $('pin_nominal_display').value = '';
    $('pin_nominal').value = '';
    $('pin_nominal_display').disabled = true;
    setDis('btnSimpanPin', _pinDraftList.length === 0);

    $('pinJenisGroup').className = 'popup-form-group hidden';
    $('pinNominalGroup').className = 'popup-form-group hidden';
    $('pinAddMoreRow').className = 'popup-add-more-row hidden';
    return;
  }

  $('pin_jenis').disabled = false;
  populatePinJenisForNama(nama);
  $('pinJenisGroup').className = 'popup-form-group visible';
  $('pin_jenis').focus();
};

window.onPinJenis = () => {
  const jenis = $('pin_jenis').value;
  $('pin_jenis').style.color = jenis ? '#1A2340' : '#7B8DB0';

  if (!jenis) {
    $('pin_nominal_display').value = '';
    $('pin_nominal').value = '';
    setDis('btnSimpanPin', _pinDraftList.length === 0);
    $('pinNominalGroup').className = 'popup-form-group hidden';
    $('pinAddMoreRow').className = 'popup-add-more-row hidden';
    return;
  }

  $('pinNominalGroup').className = 'popup-form-group visible';
};

window.cekSimpanPin = () => {
  const nominal = parseInt($('pin_nominal').value) || 0;
  const ok = !!$('pin_jenis').value && nominal > 0;
  setDis('btnSimpanPin', !ok && _pinDraftList.length === 0);

  const hint = $('pinNominalHint');
  if (nominal > 0) {
    hint.innerHTML =
      '<span style="color:var(--primary3);font-weight:800;">Rp ' + fmt(nominal) + '</span>';
  } else {
    hint.textContent = 'Ketuk field di atas untuk membuka numpad';
    hint.style.color = '#7B8DB0';
  }

  $('pinAddMoreRow').className = 'popup-add-more-row' + (ok ? '' : ' hidden');
  window.updateSimpanPinLabel();
};

// Buka kembali kunci Nama Pegawai. Karena draft list yang sudah ada
// melekat pada nama sebelumnya, admin harus konfirmasi karena daftar
// tersebut akan dikosongkan saat ganti pegawai.
window.gantiPegawaiPinjaman = () => {
  window.bukaConfirm({
    icon: '<i class="fa-solid fa-rotate-left"></i>',
    iconBg: 'rgba(75, 142, 248, 0.12)',
    iconColor: '#1A56DB',
    title: 'Ganti Pegawai?',
    msg: `Daftar pinjaman yang sudah ditambahkan (<b>${_pinDraftList.length} entri</b>) untuk pegawai ini akan dihapus. Lanjutkan ganti pegawai?`,
    okLabel: 'Ya, Ganti Pegawai',
    okBg: 'linear-gradient(135deg, #1A56DB, #4B8EF8)',
    callback: () => {
      _pinDraftList = [];
      window.renderPinDraftList();

      resetSelect('pin_nama', MASTER.pegawai, '-- Pilih Pegawai --');
      $('pin_nama').disabled = false;
      $('pinNamaGroup').classList.remove('popup-field-locked');
      $('btnGantiPegawaiPin').classList.add('hidden');
      $('pinNamaLockedHint').classList.add('hidden');

      $('pin_jenis').disabled = true;
      $('pin_nominal_display').value = '';
      $('pin_nominal').value = '';
      $('pinNominalHint').textContent = 'Ketuk field di atas untuk membuka numpad';
      $('pinNominalHint').style.color = '#7B8DB0';

      $('pinJenisGroup').className = 'popup-form-group hidden';
      $('pinNominalGroup').className = 'popup-form-group hidden';
      $('pinAddMoreRow').className = 'popup-add-more-row hidden';

      setDis('btnSimpanPin', true);
      window.updateSimpanPinLabel();
    },
  });
};

// ===== TAMBAH PINJAMAN BARU (multi-entry) =====
window.tambahPinjamanBaru = () => {
  const nama = $('pin_nama').value;
  const jenis = $('pin_jenis').value;
  const nominal = parseInt($('pin_nominal').value) || 0;

  if (!nama || !jenis || nominal < 1) {
    showToast('⚠ Lengkapi semua field dahulu!');
    return;
  }

  _pinDraftList.push({ nama, jenis, nominal });
  window.renderPinDraftList();
  showToast('✅ Ditambahkan ke daftar');

  // Kunci Nama Pegawai (readonly) supaya tidak bisa diganti di tengah
  // sesi input — mencegah entri pinjaman lain "salah nempel" ke pegawai
  // yang berbeda dari yang sudah ada di daftar.
  $('pin_nama').disabled = true;
  $('pinNamaGroup').classList.add('popup-field-locked');
  $('btnGantiPegawaiPin').classList.remove('hidden');
  $('pinNamaLockedHint').classList.remove('hidden');

  // Jenis & nominal dikosongkan untuk entri berikutnya, dropdown jenis
  // difilter supaya jenis yang sudah dipakai pegawai ini tidak muncul lagi.
  populatePinJenisForNama(nama);
  $('pin_jenis').disabled = false;
  $('pin_jenis').style.color = '#7B8DB0';
  $('pin_nominal_display').value = '';
  $('pin_nominal').value = '';
  $('pinNominalHint').textContent = 'Ketuk field di atas untuk membuka numpad';
  $('pinNominalHint').style.color = '#7B8DB0';

  $('pinJenisGroup').className = 'popup-form-group visible';
  $('pinNominalGroup').className = 'popup-form-group hidden';
  $('pinAddMoreRow').className = 'popup-add-more-row hidden';

  setDis('btnSimpanPin', false);
  window.updateSimpanPinLabel();
  $('pin_jenis').focus();
};

window.hapusPinDraft = (idx) => {
  _pinDraftList.splice(idx, 1);
  window.renderPinDraftList();

  // Jika daftar jadi kosong, tidak ada lagi alasan mengunci nama
  // pegawai — buka kembali supaya admin bisa pilih pegawai lain.
  if (_pinDraftList.length === 0) {
    $('pin_nama').disabled = false;
    $('pinNamaGroup').classList.remove('popup-field-locked');
    $('btnGantiPegawaiPin').classList.add('hidden');
    $('pinNamaLockedHint').classList.add('hidden');
  } else {
    // Masih ada entri lain untuk nama yang sama: dropdown jenis perlu
    // disegarkan supaya jenis yang baru terhapus muncul lagi sebagai opsi.
    const namaAktif = $('pin_nama').value;
    if (namaAktif) populatePinJenisForNama(namaAktif);
  }

  const formOk = !!$('pin_jenis').value && (parseInt($('pin_nominal').value) || 0) > 0;
  setDis('btnSimpanPin', !formOk && _pinDraftList.length === 0);
  window.updateSimpanPinLabel();
};

window.updateSimpanPinLabel = () => {
  const btn = $('btnSimpanPin');
  if (!btn) return;
  const n = _pinDraftList.length;
  btn.innerHTML =
    n > 0
      ? '<i class="fa-solid fa-floppy-disk"></i><span>Simpan ' + n + ' Pinjaman</span>'
      : '<i class="fa-solid fa-floppy-disk"></i><span>Simpan Pinjaman</span>';
};

window.renderPinDraftList = () => {
  const wrap = $('pinDraftList');
  const totalWrap = $('pinDraftTotal');
  if (!wrap) return;

  if (_pinDraftList.length === 0) {
    wrap.innerHTML = '';
    if (totalWrap) totalWrap.className = 'pin-draft-total hidden';
    return;
  }

  wrap.innerHTML = _pinDraftList
    .map(
      (p, i) => `
    <div class="pin-draft-item">
      <div class="pin-draft-item-icon"><i class="fa-solid fa-hand-holding-dollar"></i></div>
      <div class="pin-draft-item-info">
        <div class="pin-draft-item-name">${p.nama}</div>
        <div class="pin-draft-item-meta">${p.jenis}</div>
      </div>
      <div class="pin-draft-item-amount">Rp ${fmt(p.nominal)}</div>
      <button type="button" class="pin-draft-item-remove" data-inline-click="hapusPinDraft(${i})">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
  `,
    )
    .join('');

  const total = _pinDraftList.reduce((s, p) => s + p.nominal, 0);
  if (totalWrap) {
    totalWrap.className = 'pin-draft-total';
    $('pinDraftTotalValue').textContent = 'Rp ' + fmt(total);
  }
};

window.simpanPinjaman = async () => {
  const nama = $('pin_nama').value;
  const jenis = $('pin_jenis').value;
  const nominal = parseInt($('pin_nominal').value) || 0;
  const formTerisiLengkap = !!nama && !!jenis && nominal >= 1;

  // Jika sudah ada entri di daftar TAPI form yang sedang diisi belum
  // ditekan "Tambah Pinjaman Baru", jangan diam-diam ikut menyimpannya.
  // Minta admin menyelesaikan entri tersebut dulu.
  if (_pinDraftList.length > 0 && formTerisiLengkap) {
    showToast('⚠ Tekan "Tambah Pinjaman Baru" dulu untuk menyelesaikan entri ini');
    const addBtn = document.getElementById('btnTambahPinjamanBaru');
    if (addBtn) {
      addBtn.classList.add('popup-btn-add-more-pulse');
      setTimeout(() => addBtn.classList.remove('popup-btn-add-more-pulse'), 900);
      addBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return;
  }

  // Gabungkan draft list + form yang sedang diisi (kasus entri tunggal,
  // tanpa draft list sama sekali, boleh langsung simpan tanpa menekan Tambah)
  const items = [..._pinDraftList];
  if (formTerisiLengkap) {
    items.push({ nama, jenis, nominal });
  }

  if (items.length === 0) {
    showToast('⚠ Lengkapi semua field!');
    return;
  }

  const btn = $('btnSimpanPin');
  btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span>Menyimpan...</span>';
  btn.disabled = true;

  showLoading('Menyimpan...');

  try {
    for (const item of items) {
      await sbInsert(sbTable(db, COL.pinjaman), {
        tanggal: fmtTgl(new Date()),
        tanggalISO: _localISODate(new Date()),
        nama: item.nama,
        jenis: item.jenis,
        nominal: item.nominal,
        waktu: sbTimestamp(),
      });
    }

    _pinDraftList = [];
    btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i><span>Simpan Pinjaman</span>';
    showToast(
      items.length > 1 ? `✅ ${items.length} pinjaman tersimpan!` : '✅ Pinjaman tersimpan!',
    );
    window.tutupPopupPinjaman();
  } catch (e) {
    showToast('❌ Gagal: ' + e.message);
    window.updateSimpanPinLabel();
    btn.disabled = false;
  } finally {
    hideLoading();
  }
};

// ===== NUMPAD PINJAMAN =====

window.bukaNumpad = () => {
  _numpadValue = $('pin_nominal').value || '';

  $('numpadLabel').textContent = 'Jumlah Pinjaman';
  $('numpadDisplay').textContent = _numpadValue ? fmt(parseInt(_numpadValue)) : '0';

  bukaPopup('numpadOverlay');
};

window.numpadInput = (digit) => {
  if (_numpadValue.length >= 12) return; // Max 12 digit
  _numpadValue += digit;
  $('numpadDisplay').textContent = fmt(parseInt(_numpadValue));
};

window.numpadBackspace = () => {
  _numpadValue = _numpadValue.slice(0, -1);
  $('numpadDisplay').textContent = _numpadValue ? fmt(parseInt(_numpadValue)) : '0';
};

window.numpadConfirm = () => {
  const val = parseInt(_numpadValue) || 0;
  $('pin_nominal').value = val;
  $('pin_nominal_display').value = val > 0 ? 'Rp ' + fmt(val) : '';
  window.cekSimpanPin();
  window.tutupNumpad();
};

window.tutupNumpad = () => {
  window.tutupPopup('numpadOverlay');
  _numpadValue = '';
};

// ===== NUMPAD GENERAL (editNominalInput, ep_nominal, tamItem) =====

let _numpadGenValue = '';
let _numpadGenOnConfirm = null;

window.bukaNumpadGen = (label, initialVal, onConfirm) => {
  _numpadGenValue = initialVal ? String(initialVal) : '';
  _numpadGenOnConfirm = onConfirm;
  $('numpadGenLabel').textContent = label;
  $('numpadGenDisplay').textContent = _numpadGenValue ? fmt(parseInt(_numpadGenValue)) : '0';
  bukaPopup('numpadGenOverlay');
};

window.numpadGenInput = (digit) => {
  if (_numpadGenValue.length >= 12) return;
  _numpadGenValue += digit;
  $('numpadGenDisplay').textContent = fmt(parseInt(_numpadGenValue));
};

window.numpadGenBackspace = () => {
  _numpadGenValue = _numpadGenValue.slice(0, -1);
  $('numpadGenDisplay').textContent = _numpadGenValue ? fmt(parseInt(_numpadGenValue)) : '0';
};

window.numpadGenConfirm = () => {
  const val = parseInt(_numpadGenValue) || 0;
  if (_numpadGenOnConfirm) _numpadGenOnConfirm(val);
  window.tutupNumpadGen();
};

window.tutupNumpadGen = () => {
  window.tutupPopup('numpadGenOverlay');
  _numpadGenValue = '';
  _numpadGenOnConfirm = null;
};

// Trigger: Edit Nominal Bayar
window.bukaNumpadGenEditNominal = () => {
  const cur = parseInt($('editNominalInput').value) || 0;
  window.bukaNumpadGen('Nominal Bayar Baru', cur > 0 ? String(cur) : '', (val) => {
    $('editNominalInput').value = val;
    $('editNominalDisplay').value = val > 0 ? 'Rp ' + fmt(val) : '';
    $('editNominalHint').innerHTML =
      val > 0
        ? `Nominal baru: <b>Rp ${fmt(val)}</b><br><span style="color:var(--muted);">Input 0 untuk membatalkan pembayaran</span>`
        : `<span style="color:var(--muted);">Input 0 untuk membatalkan pembayaran</span>`;
  });
};

// Trigger: Edit Pinjaman nominal
window.bukaNumpadGenEpNominal = () => {
  const cur = parseInt(document.getElementById('ep_nominal').value) || 0;
  window.bukaNumpadGen('Nominal Pinjaman', cur > 0 ? String(cur) : '', (val) => {
    document.getElementById('ep_nominal').value = val;
    document.getElementById('ep_nominal_display').value = val > 0 ? 'Rp ' + fmt(val) : '';
  });
};

// Trigger: Tambahan item qty
window.bukaNumpadGenTam = (idx) => {
  const items = window._tamCurrentItems || [];
  const t = items[idx];
  const satuan = (t && t.satuan) || 'HARI';
  const label = t ? `${t.jenis} (${satuan.toLowerCase()})` : 'Jumlah';
  const cur = window._tamValues[idx] || 0;
  window.bukaNumpadGen(label, cur > 0 ? String(cur) : '', (val) => {
    if (satuan.toUpperCase() === 'HARI' && val > 31) {
      val = 31;
      showToast('⚠ Maksimal 31 hari!');
    }
    window._tamValues[idx] = val;
    const el = document.getElementById('tamItem_' + idx);
    if (el) el.value = val > 0 ? val + ' ' + satuan.toLowerCase() : '';
    window.hitungTotalTambahan();
  });
};

// ===== BAYAR PINJAMAN FUNCTIONS =====

window.bukaBayar = () => {
  if (_isAppLocked()) return;
  const data = getRekapPinjamanLocal();
  _sisaPerNama = {};
  _nilaiPerNama = {};

  data.forEach((r) => {
    if (r.sisa > 0) {
      _sisaPerNama[r.nama] = r.sisa;
      _nilaiPerNama[r.nama] = r.pinjaman;
    }
  });

  const list = Object.keys(_sisaPerNama);
  if (!list.length) {
    showToast('ℹ Tidak ada sisa pinjaman');
    return;
  }

  resetSelect('bayar_nama', list, '-- Pilih Pegawai --');
  $('bayar_nilai').value = '-';
  $('bayar_jenis_list').innerHTML = '';
  setDis('btnSimpanBayar', true);
  $('btnSimpanBayar').innerHTML = '<i class="fa-solid fa-check"></i><span>Simpan Pembayaran</span>';

  _bayarLuarGaji = false;
  const lgTrack = $('lgTrack');
  const lgThumb = $('lgThumb');
  if (lgTrack) lgTrack.classList.remove('lg-active');
  if (lgThumb) lgThumb.style.left = '2px';

  $('bayarPendapatanCard').style.display = 'none';
  $('bayarTotalGroup').style.display = 'none';

  bukaPopup('bayarPopup');
};

window.tutupPopupBayar = () => {
  const popup = $('bayarPopup');
  const sheet = $('bayarSheet');
  if (popup && sheet) {
    sheet.style.willChange = 'transform';
    sheet.style.transform = 'translateY(100%)';
    setTimeout(() => {
      popup.style.display = 'none';
      popup.classList.remove('active');
      sheet.style.transform = '';
      sheet.style.willChange = 'auto';
    }, 250);
  } else {
    window.tutupPopup('bayarPopup');
  }
};

window.onBayarNama = () => {
  const nama = $('bayar_nama').value;
  $('bayar_nama').style.color = nama ? '#1A2340' : '#7B8DB0';

  if (!nama) {
    $('bayarPendapatanCard').style.display = 'none';
    $('bayarTotalGroup').style.display = 'none';
    $('bayar_jenis_list').innerHTML = '';
    setDis('btnSimpanBayar', true);
    return;
  }

  $('bayarPendapatanCard').style.display = 'flex';
  $('bayarTotalGroup').style.display = 'block';

  const dari = _getISO('rekapMulai');
  const sampai = _getISO('rekapAkhir');
  const res = getRincianLocal(nama, dari, sampai);
  const tamTotal = getTambahanLocal(nama, dari, sampai).total;

  const potMap = {};
  _CACHE.bayar
    .filter((b) => {
      if (dari && b.tanggalISO < dari) return false;
      if (sampai && b.tanggalISO > sampai) return false;
      if (b.luarGaji) return false;
      return b.nama === nama;
    })
    .forEach((b) => {
      potMap[b.jenisPinjaman] = (potMap[b.jenisPinjaman] || 0) + (b.bayar || 0);
    });

  const sudahPotong = Object.values(potMap).reduce((a, b) => a + b, 0);
  _bayarPendapatanBersih = Math.max(0, res.subtotal + tamTotal - sudahPotong);

  $('bayarPendapatanVal').textContent = fmt(_bayarPendapatanBersih);
  $('bayar_nilai').value = 'Rp ' + fmt(_sisaPerNama[nama] || 0);

  _bayarJenisData = getRekapPinjamanPerJenisLocal(nama);
  const container = $('bayar_jenis_list');

  container.innerHTML = _bayarJenisData
    .map(
      (p, i) => `
    <div class="bayar-pinj-item">
      <div class="bayar-pinj-header">${p.jenis}</div>
      <div class="bayar-pinj-row">
        <div>
          <div class="bayar-pinj-label">Sisa Pinjaman</div>
          <input type="text" id="bayar_sisa_${i}" value="Rp ${fmt(p.sisa)}" readonly class="bayar-pinj-sisa">
        </div>
        <div>
          <div class="bayar-pinj-label">Bayar</div>
          <div class="popup-input-trigger" data-inline-click="bukaNumpadBayar(${i}, ${p.sisa})">
            <input type="text" id="bayar_input_display_${i}" readonly placeholder="Ketuk..."
              class="bayar-pinj-input-no-keyboard" inputmode="none">
            <input type="hidden" id="bayar_input_${i}" value="">
          </div>
        </div>
      </div>
      <button data-inline-click="pelunasanPenuhNumpad(${i}, ${p.sisa})" class="bayar-pinj-lunas">
        <i class="fa-solid fa-circle-check"></i> Pelunasan Penuh
      </button>
      <div class="bayar-pinj-info" id="bayar_info_${i}">
        <span class="bayar-pinj-info-text">Sisa setelah bayar</span>
        <span class="bayar-pinj-info-val" id="bayar_sisa_hasil_${i}">-</span>
      </div>
    </div>
  `,
    )
    .join('');

  cekSimpanBayar();
};

window.pelunasanPenuhNumpad = (i, sisaAsli) => {
  let totalLain = 0;
  _bayarJenisData.forEach((p, j) => {
    if (j === i) return;
    totalLain += parseInt($('bayar_input_' + j)?.value) || 0;
  });

  const sisaPendapatan = Math.max(0, _bayarPendapatanBersih - totalLain);
  const maxBayar = _bayarLuarGaji ? sisaAsli : Math.min(sisaAsli, sisaPendapatan);

  $('bayar_input_' + i).value = maxBayar;
  $('bayar_input_display_' + i).value = maxBayar > 0 ? 'Rp ' + fmt(maxBayar) : '';
  window.onBayarJenisInput(i, sisaAsli);

  if (!_bayarLuarGaji && maxBayar < sisaAsli) {
    showToast('⚠ Dibatasi pendapatan: Rp ' + fmt(maxBayar));
  }
};

window.onBayarJenisInput = (i, sisaAsli) => {
  const val = parseInt($('bayar_input_' + i)?.value) || 0;

  const infoEl = $('bayar_info_' + i);
  const hasilEl = $('bayar_sisa_hasil_' + i);
  const sisaEl = $('bayar_sisa_' + i);

  let totalBayar = 0;
  _bayarJenisData.forEach((p, j) => {
    totalBayar += parseInt($('bayar_input_' + j)?.value) || 0;
  });

  const melebihiPendapatan = !_bayarLuarGaji && totalBayar > _bayarPendapatanBersih;
  const melebihiSisa = val > sisaAsli;

  if (val > 0) {
    infoEl.classList.add('show');
    const sisaSetelah = sisaAsli - val;

    if (melebihiSisa) {
      hasilEl.textContent = '⚠ Melebihi sisa!';
      hasilEl.className = 'bayar-pinj-info-val warning';
    } else if (melebihiPendapatan) {
      hasilEl.textContent = '⚠ Melebihi gaji!';
      hasilEl.className = 'bayar-pinj-info-val warning';
    } else if (sisaSetelah === 0) {
      hasilEl.textContent = 'LUNAS ✓';
      hasilEl.className = 'bayar-pinj-info-val lunas';
    } else {
      hasilEl.textContent = fmt(sisaSetelah);
      hasilEl.className = 'bayar-pinj-info-val';
    }

    sisaEl.style.color = melebihiSisa || melebihiPendapatan ? 'var(--red)' : 'var(--text)';
  } else {
    infoEl.classList.remove('show');
    sisaEl.style.color = 'var(--text)';
  }

  cekSimpanBayar();
};

function cekSimpanBayar() {
  let adaIsi = false,
    adaMelebihi = false;
  let totalBayar = 0;

  _bayarJenisData.forEach((p, i) => {
    const val = parseInt($('bayar_input_' + i)?.value) || 0;
    if (val > 0) adaIsi = true;
    if (val > p.sisa) adaMelebihi = true;
    totalBayar += val;
  });

  const melebihiPendapatan = !_bayarLuarGaji && totalBayar > _bayarPendapatanBersih;

  setDis('btnSimpanBayar', !adaIsi || adaMelebihi || melebihiPendapatan);
}

window.simpanBayar = async () => {
  const nama = $('bayar_nama').value;
  if (!nama) {
    showToast('Pilih pegawai!');
    return;
  }

  const toBayar = [];
  _bayarJenisData.forEach((p, i) => {
    const val = parseInt($('bayar_input_' + i)?.value) || 0;
    if (val > 0) toBayar.push({ jenis: p.jenis, sisa: p.sisa, bayar: val });
  });

  if (!toBayar.length) {
    showToast('Isi minimal satu jumlah bayar!');
    return;
  }

  const totalBayar = toBayar.reduce((s, b) => s + b.bayar, 0);
  if (toBayar.some((b) => b.bayar > b.sisa)) {
    showToast('⚠ Pembayaran tidak boleh melebihi sisa pinjaman!');
    return;
  }
  if (!_bayarLuarGaji && totalBayar > _bayarPendapatanBersih) {
    showToast('⚠ Total bayar melebihi pendapatan!');
    return;
  }

  // Jangan percaya `p.sisa` dari _bayarJenisData begitu saja — itu snapshot
  // dari saat popup dibuka. Kalau ada pembayaran lain masuk (device/tab lain)
  // selagi popup ini terbuka, angka itu sudah basi dan validasi di atas bisa
  // meloloskan pembayaran yang sebenarnya melebihi sisa saat ini. Hitung ulang
  // sisa dari data pinjaman/pembayaran TERBARU di cache, sama seperti yang
  // sudah dilakukan di editNominalBayar.
  const sisaTerkiniPerJenis = {};
  getRekapPinjamanPerJenisLocal(nama).forEach((r) => {
    sisaTerkiniPerJenis[r.jenis] = (sisaTerkiniPerJenis[r.jenis] || 0) + r.sisa;
  });
  const kadaluarsa = toBayar.find((b) => b.bayar > (sisaTerkiniPerJenis[b.jenis] || 0));
  if (kadaluarsa) {
    showToast(
      '⚠ Sisa pinjaman "' +
        kadaluarsa.jenis +
        '" sudah berubah (mungkin ada pembayaran lain baru masuk). Silakan buka ulang form pembayaran.',
    );
    return;
  }

  const btn = $('btnSimpanBayar');
  btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span>Menyimpan...</span>';
  btn.disabled = true;
  // Kunci seluruh layar selama proses simpan, sama seperti simpanPinjaman &
  // editNominalBayar — mencegah popup ditutup / halaman dinavigasi di tengah
  // proses insert (yang bisa berjalan beberapa langkah kalau bayar >1 pinjaman).
  showLoading('Menyimpan pembayaran...');

  // Sisa item yang BELUM berhasil disimpan. Item yang sudah sukses di-insert
  // dibuang dari daftar ini segera setelah berhasil, supaya kalau item
  // berikutnya gagal (mis. koneksi putus) dan user menekan tombol simpan lagi,
  // item yang sudah tersimpan tidak ikut ke-insert dua kali.
  const belumTersimpan = toBayar.slice();

  try {
    while (belumTersimpan.length) {
      const b = belumTersimpan[0];
      const payment = {
        tanggal: fmtTgl(new Date()),
        tanggalISO: _localISODate(new Date()),
        nama,
        jenisPinjaman: b.jenis,
        sisaSebelum: b.sisa,
        bayar: b.bayar,
        luarGaji: _bayarLuarGaji,
        waktu: sbTimestamp(),
      };
      const saved = await sbInsert(sbTable(db, COL.bayar), payment);
      // Jangan menunggu Supabase Realtime: cache lokal harus langsung
      // mencerminkan transaksi yang baru saja dikonfirmasi server.
      if (!_CACHE.bayar.some((item) => item.id === saved.id)) {
        _CACHE.bayar.push({ id: saved.id, ...payment });
      }
      belumTersimpan.shift();
    }

    const adaLunas = await _autoHapusPinjamanLunas(nama);
    showToast(
      adaLunas ? '✅ Pembayaran tersimpan! Pinjaman sudah lunas' : '✅ Pembayaran tersimpan!',
    );
    window.tutupPopupBayar();
    btn.innerHTML = '<i class="fa-solid fa-check"></i><span>Simpan Pembayaran</span>';
    btn.disabled = false;

    muatRekapPinjaman();
    muatRekapPegawai();
  } catch (e) {
    const sisaKurang = toBayar.length - belumTersimpan.length;
    showToast(
      '❌ Gagal: ' +
        e.message +
        (sisaKurang > 0 ? ' (' + sisaKurang + ' dari ' + toBayar.length + ' sudah tersimpan)' : ''),
    );
    btn.innerHTML = '<i class="fa-solid fa-check"></i><span>Simpan Pembayaran</span>';
    btn.disabled = false;
  } finally {
    hideLoading();
  }
};

// ===== NUMPAD BAYAR =====

window.bukaNumpadBayar = (index) => {
  _numpadBayarIndex = index;
  _numpadValue = $('bayar_input_' + index).value || '';

  const jenis = _bayarJenisData[index]?.jenis || 'Bayar';
  $('numpadBayarLabel').textContent = jenis;
  $('numpadBayarDisplay').textContent = _numpadValue ? fmt(parseInt(_numpadValue)) : '0';

  bukaPopup('numpadBayarOverlay');
};

window.numpadBayarInput = (digit) => {
  if (_numpadValue.length >= 12) return;
  _numpadValue += digit;
  $('numpadBayarDisplay').textContent = fmt(parseInt(_numpadValue));
};

window.numpadBayarBackspace = () => {
  _numpadValue = _numpadValue.slice(0, -1);
  $('numpadBayarDisplay').textContent = _numpadValue ? fmt(parseInt(_numpadValue)) : '0';
};

window.numpadBayarConfirm = () => {
  const val = parseInt(_numpadValue) || 0;
  const index = _numpadBayarIndex;

  $('bayar_input_' + index).value = val;
  $('bayar_input_display_' + index).value = val > 0 ? 'Rp ' + fmt(val) : '';

  const sisaAsli = _bayarJenisData[index]?.sisa || 0;
  window.onBayarJenisInput(index, sisaAsli);

  window.tutupNumpadBayar();
};

window.tutupNumpadBayar = () => {
  window.tutupPopup('numpadBayarOverlay');
  _numpadValue = '';
  _numpadBayarIndex = null;
};
// ===== SETTING =====
const PEGAWAI_ERROR_FIELDS = {
  name: { group: 'setting-nama-group', input: 'set_peg_nama' },
  bagian: { group: 'setting-bagian-group', input: 'set_peg_bagian' },
  kelompok: { group: 'setting-kelompok-group', input: 'set_peg_kelompok' },
  pin: { group: 'set_peg_pin_group', input: 'set_peg_pin' },
};
const PEGAWAI_PIN_HINT = 'PIN hanya dipakai untuk membuat kredensial dan tidak disimpan sebagai teks biasa.';
const PEGAWAI_PIN_ERROR_HINT =
  'PIN ini sudah digunakan oleh akun Owner, Buyer, atau pegawai. Silakan pilih PIN lain.';

function clearPegawaiFieldErrors() {
  Object.values(PEGAWAI_ERROR_FIELDS).forEach(({ group, input }) => {
    $(group)?.classList.remove('pegawai-field-error');
    const control = $(input);
    control?.style.removeProperty('border-color');
    control?.style.removeProperty('box-shadow');
  });
  const pinHint = $('set_peg_pin_hint');
  if (pinHint) {
    pinHint.textContent = PEGAWAI_PIN_HINT;
    pinHint.style.removeProperty('color');
  }
}

function markPegawaiFieldError(field, hint) {
  const config = PEGAWAI_ERROR_FIELDS[field];
  if (!config) return;
  const wrapper = $(config.group);
  const control = $(config.input);
  wrapper?.classList.add('pegawai-field-error');
  if (control) {
    control.style.setProperty('border-color', '#ff5c6c', 'important');
    control.style.setProperty('box-shadow', '0 0 0 3px rgba(255,92,108,.18)', 'important');
    control.focus();
  }
  if (field === 'pin') {
    const pinHint = $('set_peg_pin_hint');
    if (pinHint) {
      pinHint.textContent = hint || PEGAWAI_PIN_ERROR_HINT;
      pinHint.style.setProperty('color', '#ffb4b4', 'important');
    }
  }
}

function bindPegawaiFieldErrorClear() {
  Object.values(PEGAWAI_ERROR_FIELDS).forEach(({ group, input }) => {
    const wrapper = $(group);
    const control = $(input);
    if (!wrapper || !control || wrapper.dataset.errorEventsReady) return;
    wrapper.dataset.errorEventsReady = 'true';
    const clearError = () => {
      wrapper.classList.remove('pegawai-field-error');
      control.style.removeProperty('border-color');
      control.style.removeProperty('box-shadow');
      if (input === 'set_peg_pin') {
        const pinHint = $('set_peg_pin_hint');
        if (pinHint) {
          pinHint.textContent = PEGAWAI_PIN_HINT;
          pinHint.style.removeProperty('color');
        }
      }
    };
    control.addEventListener('input', clearError);
    control.addEventListener('change', clearError);
  });
}

function markPegawaiErrorFromMessage(message) {
  const lower = String(message || '').toLocaleLowerCase('id');
  if (
    lower.includes('nama') ||
    lower.includes('sudah memiliki akun') ||
    lower.includes('name_already_exists') ||
    lower.includes('duplicate_name')
  )
    return markPegawaiFieldError('name');
  if (
    lower.includes('pin') ||
    lower.includes('pin_already_exists') ||
    lower.includes('duplicate_pin')
  )
    return markPegawaiFieldError('pin');
  if (lower.includes('bagian')) return markPegawaiFieldError('bagian');
  if (lower.includes('kelompok')) return markPegawaiFieldError('kelompok');
}

function getPegawaiFriendlyErrorMessage(message) {
  const raw = String(message || 'Terjadi kesalahan saat menyimpan data pegawai.');
  const lower = raw.toLocaleLowerCase('id');
  if (lower.includes('nama') && lower.includes('sudah memiliki akun')) {
    return 'Nama ini sudah terdaftar. Gunakan nama lain atau pilih akun yang sudah ada.';
  }
  if (lower.includes('pin')) return 'PIN harus terdiri dari 6 digit angka.';
  if (lower.includes('bagian')) return 'Bagian pegawai belum dipilih atau tidak dapat disimpan.';
  if (lower.includes('kelompok'))
    return 'Kelompok form pegawai belum dipilih atau tidak dapat disimpan.';
  return raw;
}

window.openSetting = () => {
  initSettingPegawai();
  $('settingPage').classList.add('active');
  history.pushState({ page: 'settingPage' }, '');
  setTimeout(_loadPrintMarginsToUI, 50);
};
window.tutupSetting = () => {
  $('settingPage').classList.remove('active');
  if (history.state && history.state.page === 'settingPage') history.back();
  if (_dashboardStale) {
    _dashboardStale = false;
    window.loadDashboardDana();
  }
};

function initSettingPegawai() {
  _pegMode = 'select';
  bindPegawaiFieldErrorClear();
  _syncPegawaiDropdown('');
  _initPegawaiDropdownEvents();
  $('set_peg_bagian_ro').textContent = '—';
  _applyPegMode();
}

function _syncPegawaiDropdown(selectedName = $('set_peg_dropdown').value) {
  const dropdown = $('set_peg_dropdown');
  dropdown.replaceChildren(new Option('Pilih pegawai...', ''));
  MASTER.pegawai
    .slice()
    .sort((a, b) => String(a).localeCompare(String(b), 'id'))
    .forEach((name) => dropdown.add(new Option(name, name)));
  dropdown.value = MASTER.pegawai.includes(selectedName) ? selectedName : '';
  _renderPegawaiDropdown();
}

function _renderPegawaiDropdown() {
  const dropdown = $('set_peg_dropdown');
  const button = $('set_peg_dropdown_custom');
  const options = $('set_peg_dropdown_options');
  const selectedName = dropdown.value;
  button.setAttribute(
    'aria-label',
    selectedName ? `Nama Pegawai: ${selectedName}` : 'Pilih Nama Pegawai',
  );
  button.replaceChildren();

  const label = document.createElement('span');
  label.textContent = selectedName || 'Pilih pegawai...';
  if (!selectedName) label.className = 'pegawai-select-placeholder';
  button.append(label);

  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-chevron-down';
  icon.setAttribute('aria-hidden', 'true');
  button.append(icon);

  options.replaceChildren();
  const names = [...dropdown.options].filter((option) => option.value);
  if (!names.length) {
    const empty = document.createElement('div');
    empty.className = 'pegawai-select-empty';
    empty.textContent = 'Belum ada data pegawai';
    options.append(empty);
    return;
  }
  names.forEach((option) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'pegawai-select-option';
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', option.value === selectedName ? 'true' : 'false');
    item.textContent = option.textContent;
    item.addEventListener('click', () => {
      dropdown.value = option.value;
      _renderPegawaiDropdown();
      _closePegawaiDropdown();
      window.onPilihPegawai();
    });
    options.append(item);
  });
  _filterPegawaiDropdown();
}

function _filterPegawaiDropdown() {
  const query = $('set_peg_dropdown_search').value.trim().toLocaleLowerCase('id');
  let visibleCount = 0;
  $('set_peg_dropdown_options')
    .querySelectorAll('.pegawai-select-option')
    .forEach((item) => {
      const matches = item.textContent.toLocaleLowerCase('id').includes(query);
      item.hidden = !matches;
      if (matches) visibleCount++;
    });
  const existingEmpty = $('set_peg_dropdown_options').querySelector('.pegawai-select-empty');
  if (existingEmpty) existingEmpty.remove();
  if (!visibleCount) {
    const empty = document.createElement('div');
    empty.className = 'pegawai-select-empty';
    empty.textContent = 'Nama pegawai tidak ditemukan';
    $('set_peg_dropdown_options').append(empty);
  }
}

function _closePegawaiDropdown() {
  $('set_peg_dropdown_menu').hidden = true;
  $('set_peg_dropdown_custom').setAttribute('aria-expanded', 'false');
}

function _initPegawaiDropdownEvents() {
  const control = $('set_peg_dropdown_control');
  if (control.dataset.eventsReady) return;
  control.dataset.eventsReady = 'true';
  $('set_peg_dropdown_search').addEventListener('input', _filterPegawaiDropdown);
  $('set_peg_dropdown_search').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      _closePegawaiDropdown();
      $('set_peg_dropdown_custom').focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (!control.contains(event.target)) _closePegawaiDropdown();
  });
}

window.togglePegawaiDropdown = () => {
  const menu = $('set_peg_dropdown_menu');
  const opening = menu.hidden;
  menu.hidden = !opening;
  $('set_peg_dropdown_custom').setAttribute('aria-expanded', String(opening));
  if (opening) {
    $('set_peg_dropdown_search').value = '';
    _filterPegawaiDropdown();
    $('set_peg_dropdown_search').focus();
  }
};

function _applyPegMode() {
  const isSelect = _pegMode === 'select',
    isEdit = _pegMode === 'edit',
    isTambah = _pegMode === 'tambah';
  $('set_peg_dropdown_control').style.display = isTambah ? 'none' : '';
  $('set_peg_nama').style.display = isTambah ? '' : 'none';
  $('btnTambahPeg').style.display = isTambah ? 'none' : 'flex';
  $('btnBatalTambahPeg').style.display = isTambah ? 'flex' : 'none';
  $('set_peg_bagian_ro').style.display = isSelect ? 'flex' : 'none';
  $('set_peg_bagian').style.display = isSelect ? 'none' : '';
  $('set_peg_kelompok_ro').style.display = isSelect ? 'flex' : 'none';
  $('set_peg_kelompok').style.display = isSelect ? 'none' : '';
  $('set_peg_pin_group').style.display = isTambah ? '' : 'none';
  $('set_peg_reset_pin_panel').style.display = isSelect && !!$('set_peg_dropdown').value ? '' : 'none';
  $('btnEditPeg').style.display = isSelect ? 'flex' : 'none';
  $('spacerEditPeg').style.display = isEdit || isTambah ? 'block' : 'none';
  $('pegRowHapusSave').style.display = isSelect ? 'none' : isEdit ? 'grid' : 'none';
  $('btnSimpanPegawaiBaru').style.display = isTambah ? '' : 'none';
  if (isSelect) {
    const ada = !!$('set_peg_dropdown').value;
    $('pegRowHapusSave').style.display = ada ? 'grid' : 'none';
    setDis('btnHapusPegawai', !ada);
    setDis('btnSimpanPegawai', true);
  }
}

window.onPilihPegawai = () => {
  const nama = $('set_peg_dropdown').value;
  _renderPegawaiDropdown();
  if (!nama) {
    $('set_peg_bagian_ro').textContent = '—';
    $('set_peg_kelompok_ro').textContent = '—';
    $('pegRowHapusSave').style.display = 'none';
    $('set_peg_reset_pin').value = '';
    $('set_peg_reset_pin_confirm').value = '';
    _setResetPinFieldInvalid('set_peg_reset_pin', false);
    _setResetPinFieldInvalid('set_peg_reset_pin_confirm', false);
    _setResetPinStatus('idle', 'PIN baru akan diperbarui pada Payroll dan Inventory.');
    _applyPegMode();
    return;
  }
  $('set_peg_reset_pin').value = '';
  $('set_peg_reset_pin_confirm').value = '';
  _setResetPinFieldInvalid('set_peg_reset_pin', false);
  _setResetPinFieldInvalid('set_peg_reset_pin_confirm', false);
  _setResetPinStatus('idle', 'PIN baru akan diperbarui pada Payroll dan Inventory.');
  const d = MASTER.pegawaiData[nama] || {};
  $('set_peg_bagian_ro').textContent = d.bagian || '—';
  $('set_peg_kelompok_ro').textContent =
    PRODUCTION_FORM_GROUPS.find((x) => x.value === d.kelompok_form)?.label || '—';
  _pegMode = 'select';
  _applyPegMode();
};

function _setResetPinStatus(state, text) {
  const message = $('set_peg_reset_pin_message');
  if (!message) return;
  message.dataset.state = state;
  message.textContent = text;
}

function _setResetPinFieldInvalid(id, invalid) {
  const field = $(id);
  if (field) field.setAttribute('aria-invalid', invalid ? 'true' : 'false');
}

window.clearResetPinDuplicateState = () => {
  $('set_peg_reset_pin_group')?.classList.remove('pegawai-field-error');
  $('set_peg_reset_pin_confirm_group')?.classList.remove('pegawai-field-error');
  _setResetPinFieldInvalid('set_peg_reset_pin', false);
  _setResetPinFieldInvalid('set_peg_reset_pin_confirm', false);
  const message = $('set_peg_reset_pin_message');
  if (
    message?.dataset.state === 'conflict' ||
    message?.dataset.state === 'validation-error' ||
    message?.dataset.duplicatePin === 'true'
  ) {
    _setResetPinStatus('idle', 'PIN baru akan diperbarui pada Payroll dan Inventory.');
    delete message.dataset.duplicatePin;
  }
};

window.resetPinPegawaiTerpilih = () => {
  const nama = $('set_peg_dropdown').value;
  const pin = $('set_peg_reset_pin').value;
  const konfirmasi = $('set_peg_reset_pin_confirm').value;
  const message = $('set_peg_reset_pin_message');
  const button = $('btnResetPegawaiPin');
  if (!nama) {
    _setResetPinStatus('validation-error', 'Pilih nama pegawai terlebih dahulu.');
    return;
  }
  if (!/^\d{6}$/.test(pin)) {
    _setResetPinFieldInvalid('set_peg_reset_pin', true);
    _setResetPinStatus('validation-error', 'PIN baru harus tepat 6 digit angka.');
    $('set_peg_reset_pin').focus();
    return;
  }
  if (pin !== konfirmasi) {
    _setResetPinFieldInvalid('set_peg_reset_pin', false);
    _setResetPinFieldInvalid('set_peg_reset_pin_confirm', true);
    _setResetPinStatus('validation-error', 'Konfirmasi PIN tidak sama.');
    $('set_peg_reset_pin_confirm').focus();
    return;
  }
  window.bukaConfirm({
    icon: '<i class="fa-solid fa-shield-keyhole" aria-hidden="true"></i>',
    iconBg: 'linear-gradient(135deg,#fff1c2,#ffe08a)',
    iconColor: '#9a6410',
    title: 'Konfirmasi Reset PIN',
    msg: 'PIN login pegawai akan diperbarui pada Payroll dan Inventory. Pastikan PIN baru disampaikan langsung dan secara pribadi kepada pegawai.',
    okLabel: 'Ya, Reset PIN',
    okBg: 'linear-gradient(135deg,#d99a27,#f0c674)',
    callback: async () => {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      $('resetPinButtonLabel').textContent = 'SEDANG MEMPROSES RESET PIN…';
      _setResetPinStatus('loading', 'Menyimpan PIN baru di Payroll dan Inventory…');
      try {
        const employees = await listEmployees();
        const account = employees.find(
          (item) => item.role === 'employee' && item.status === 'active' && item.name === nama,
        );
        if (!account?.id) throw new Error('Akun aktif pegawai tidak ditemukan; PIN tidak diubah.');
        await resetEmployeePin(account.id, pin);
        $('set_peg_reset_pin').value = '';
        $('set_peg_reset_pin_confirm').value = '';
        window.clearResetPinDuplicateState();
        _setResetPinStatus(
          'success',
          'PIN berhasil direset di Payroll dan Inventory. Sampaikan secara pribadi kepada pegawai; jangan bagikan di grup.',
        );
        showToast('PIN pegawai berhasil diperbarui');
      } catch (error) {
        const detail = error.message || 'Gagal mereset PIN.';
        const duplicate =
          /pin_already_exists|pin.*(?:sudah digunakan|sudah dipakai|already|dipakai|digunakan|duplicate)|duplicate.*pin/i.test(
            detail,
          );
        if (duplicate) {
          _setResetPinFieldInvalid('set_peg_reset_pin', true);
          _setResetPinFieldInvalid('set_peg_reset_pin_confirm', true);
          $('set_peg_reset_pin_group').classList.add('pegawai-field-error');
          $('set_peg_reset_pin_confirm_group').classList.add('pegawai-field-error');
          message.dataset.duplicatePin = 'true';
          _setResetPinStatus(
            'conflict',
            'PIN ini sudah digunakan pegawai lain. Pilih PIN baru yang berbeda.',
          );
        } else {
          _setResetPinStatus('server-error', detail);
        }
      } finally {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        $('resetPinButtonLabel').textContent = 'RESET PIN';
      }
    },
  });
};

window.modeTambahPeg = () => {
  _pegMode = 'tambah';
  clearPegawaiFieldErrors();
  $('set_peg_nama').value = '';
  resetSelect('set_peg_bagian', MASTER.bagian, '-- Pilih Bagian --', false);
  $('set_peg_kelompok').value = '';
  $('set_peg_pin').value = '';
  setDis('btnSimpanPegawaiBaru', true);
  _applyPegMode();
  setTimeout(() => $('set_peg_nama').focus(), 80);
};

window.modeSelectPeg = () => {
  _pegMode = 'select';
  $('set_peg_dropdown').value = '';
  _renderPegawaiDropdown();
  $('set_peg_bagian_ro').textContent = '—';
  $('set_peg_kelompok_ro').textContent = '—';
  _applyPegMode();
};

window.modeEditPeg = () => {
  const nama = $('set_peg_dropdown').value;
  if (!nama) return;
  const d = MASTER.pegawaiData[nama] || {};
  _pegMode = 'edit';
  resetSelect('set_peg_bagian', MASTER.bagian, '-- Pilih Bagian --', false);
  $('set_peg_bagian').value = d.bagian || '';
  $('set_peg_kelompok').value = d.kelompok_form || '';
  setDis('btnSimpanPegawai', false);
  _applyPegMode();
};

window.onSetPegBagian = () => {
  window.cekSimpanPegawai();
};
window.cekSimpanPegawai = () => {
  if (_pegMode === 'tambah') {
    const ok =
      $('set_peg_nama').value.trim() &&
      $('set_peg_bagian').value &&
      $('set_peg_kelompok').value &&
      /^\d{6}$/.test($('set_peg_pin').value);
    setDis('btnSimpanPegawaiBaru', !ok);
  } else if (_pegMode === 'edit') {
    setDis('btnSimpanPegawai', !$('set_peg_bagian').value);
  }
};

window.simpanPegawai = async () => {
  if (_pegMode === 'tambah') {
    const nama = $('set_peg_nama').value.trim().toUpperCase();
    const bagian = $('set_peg_bagian').value;
    const kelompok_form = $('set_peg_kelompok').value;
    const pin = $('set_peg_pin').value;
    if (!nama || !bagian || !kelompok_form || !/^\d{6}$/.test(pin)) {
      clearPegawaiFieldErrors();
      if (!nama) markPegawaiFieldError('name');
      if (!bagian) markPegawaiFieldError('bagian');
      if (!kelompok_form) markPegawaiFieldError('kelompok');
      if (!/^\d{6}$/.test(pin)) {
        markPegawaiFieldError('pin', 'PIN wajib diisi dengan tepat 6 digit angka.');
      }
      showToast('⚠ Nama, Bagian, Kelompok Form, dan PIN 6 digit wajib diisi!');
      return;
    }
    clearPegawaiFieldErrors();
    showLoading('Menyimpan...');
    try {
      await createEmployeeByOwner({ name: nama, bagian, kelompok_form, pin });
      _removedPegawaiNames.delete(nama);
      if (!MASTER.pegawai.includes(nama)) MASTER.pegawai.push(nama);
      MASTER.pegawaiData[nama] = { bagian, subbagian: '', kelompok_form };
      _syncPegawaiDropdown('');
      showToast('✅ Akun Payroll dan Inventory aktif. PIN sampaikan secara pribadi.');
      $('set_peg_nama').value = '';
      $('set_peg_pin').value = '';
      window.modeSelectPeg();
    } catch (e) {
      const errorText = [e.code, e.status, e.message].filter(Boolean).join(' ');
      markPegawaiErrorFromMessage(errorText);
      hideLoading(true);
      showToast('❌ Gagal: ' + getPegawaiFriendlyErrorMessage(e.message));
    } finally {
      hideLoading();
    }
  } else if (_pegMode === 'edit') {
    const nama = $('set_peg_dropdown').value;
    const bagian = $('set_peg_bagian').value;
    const kelompok_form = $('set_peg_kelompok').value;
    const subbagian =
      MASTER.pegawaiData[nama] && MASTER.pegawaiData[nama].subbagian
        ? MASTER.pegawaiData[nama].subbagian
        : '';
    if (!nama || !bagian || !kelompok_form) {
      showToast('⚠ Pilih pegawai, bagian, dan kelompok form!');
      return;
    }
    const docId = _masterDocIds['pegawai|' + nama];
    if (!docId) {
      showToast('❌ Data tidak ditemukan!');
      return;
    }
    showLoading('Menyimpan...');
    try {
      await sbUpdate(sbDoc(db, COL.master, docId), { bagian, kelompok_form, subbagian });
      MASTER.pegawaiData[nama] = { bagian, subbagian, kelompok_form };
      showToast('✅ Data pegawai diupdate!');
      window.modeSelectPeg();
    } catch (e) {
      showToast('❌ Gagal: ' + e.message);
    } finally {
      hideLoading();
    }
  }
};

window.clearFormPegawai = () => {
  _pegMode = 'select';
  clearPegawaiFieldErrors();
  _syncPegawaiDropdown('');
  $('set_peg_nama').value = '';
  $('set_peg_pin').value = '';
  $('set_peg_reset_pin').value = '';
  $('set_peg_reset_pin_confirm').value = '';
  _setResetPinFieldInvalid('set_peg_reset_pin', false);
  _setResetPinFieldInvalid('set_peg_reset_pin_confirm', false);
  _setResetPinStatus('idle', 'PIN baru akan diperbarui pada Payroll dan Inventory.');
  $('set_peg_bagian').value = '';
  $('set_peg_kelompok').value = '';
  $('set_peg_bagian_ro').textContent = '—';
  $('set_peg_kelompok_ro').textContent = '—';
  $('set_peg_dropdown').value = '';
  _renderPegawaiDropdown();
  _applyPegMode();
};

function resetPegawaiAfterRemoval(nama) {
  _removedPegawaiNames.add(nama);
  MASTER.pegawai = (MASTER.pegawai || []).filter((item) => item !== nama);
  delete MASTER.pegawaiData[nama];
  delete _masterDocIds['pegawai|' + nama];
  window.clearFormPegawai();
}

function bukaPilihanHapusPegawai({ nama, adaKewajiban, onNonaktifkan, onPermanen }) {
  window.bukaConfirm({
    icon: '<i class="fa-solid fa-user-slash"></i>',
    iconBg: '#FEF3C7',
    iconColor: '#D97706',
    title: 'Hapus ' + nama + '?',
    msg: adaKewajiban
      ? 'Pegawai masih memiliki kewajiban pembayaran pinjaman.<br><br><b>Nonaktifkan</b> akan menutup akses akun dan mengarsipkan master. <b>Permanen</b> dinonaktifkan sampai pinjaman lunas.'
      : 'Pegawai tidak memiliki kewajiban pembayaran pinjaman.<br><br><b>Permanen</b> akan menghapus akun dan master pegawai. <b>Nonaktifkan</b> dinonaktifkan karena tidak diperlukan.',
    hideOk: true,
  });
  const buttons = document.querySelector('.confirm-btns');
  const cancel = document.getElementById('confirmBtnCancel');
  cancel.textContent = 'Batal';
  const addChoice = (label, disabled, background, callback) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'confirm-extra';
    button.textContent = label;
    button.disabled = disabled;
    button.style.cssText = `border:0;border-radius:12px;padding:12px 14px;background:${background};color:#fff;font-family:inherit;font-size:12px;font-weight:900;cursor:${disabled ? 'not-allowed' : 'pointer'};opacity:${disabled ? '.42' : '1'}`;
    button.title = disabled ? 'Pilihan tidak tersedia' : label;
    button.onclick = () => {
      window.tutupConfirm();
      if (!disabled) setTimeout(callback, 200);
    };
    buttons.append(button);
  };
  addChoice('Nonaktifkan', !adaKewajiban, 'linear-gradient(135deg,#D97706,#F59E0B)', onNonaktifkan);
  addChoice('Permanen', adaKewajiban, 'linear-gradient(135deg,#B91C1C,#EF4444)', onPermanen);
}

async function nonaktifkanPegawai(account, nama) {
  showLoading('Menonaktifkan akun ' + nama + '...');
  try {
    await archiveEmployee(account.id);
    showToast('✅ Akun dinonaktifkan dan master diarsipkan. Transaksi tetap aman.');
    resetPegawaiAfterRemoval(nama);
    await window.reloadEmployeeApprovals?.();
  } catch (error) {
    showToast('❌ ' + error.message);
  } finally {
    hideLoading();
  }
}

async function hapusPegawaiPermanen(account, nama) {
  showLoading('Menghapus akun ' + nama + ' secara permanen...');
  try {
    await permanentlyDeleteEmployee(account.id);
    showToast('✅ Akun dan master pegawai dihapus permanen.');
    resetPegawaiAfterRemoval(nama);
    await window.reloadEmployeeApprovals?.();
  } catch (error) {
    showToast('❌ ' + error.message);
  } finally {
    hideLoading();
  }
}

window.hapusPegawai = async () => {
  const nama = $('set_peg_dropdown').value;
  if (!nama) {
    showToast('⚠ Pilih pegawai dulu!');
    return;
  }
  let account;
  try {
    const employees = await listEmployees();
    account = employees.find(
      (item) => item.role === 'employee' && item.status === 'active' && item.name === nama,
    );
  } catch (error) {
    showToast('❌ Gagal membaca akun pegawai: ' + error.message);
    return;
  }
  if (!account?.id) {
    showToast('❌ Akun terpadu pegawai tidak ditemukan. Penghapusan dibatalkan.');
    return;
  }
  const sisaPinjaman = getRekapPinjamanPerJenisLocal(nama).reduce(
    (sum, item) => sum + Math.max(0, Number(item.sisa) || 0),
    0,
  );
  const adaKewajiban = sisaPinjaman > 0;
  bukaPilihanHapusPegawai({
    nama,
    adaKewajiban,
    onNonaktifkan: () => nonaktifkanPegawai(account, nama),
    onPermanen: () => hapusPegawaiPermanen(account, nama),
  });
};

// ===== HARGA =====
window.bukaHarga = () => {
  if (_isAppLocked()) return;
  initHargaPage();
  $('hargaPage').classList.add('active');
  history.pushState({ page: 'hargaPage' }, '');
};
function _resetHargaPageForm() {
  window.tutupDaftarHargaPopup();
  const brand = $('hrg_brand');
  const bagian = $('hrg_bagian');
  if (brand) brand.value = '';
  if (bagian) {
    bagian.innerHTML = '<option value="">--- PILIH ---</option>';
    bagian.value = '';
    bagian.disabled = true;
  }

  const rows = $('hrg_rows_container');
  if (rows) rows.innerHTML = _newHrgRowHtml();
  setDis('btnSimpanSemuaHarga', true);

  const daftarHarga = $('daftarHrgBody');
  if (daftarHarga) {
    daftarHarga.innerHTML = '';
    daftarHarga.style.display = 'none';
  }
  const daftarHargaChevron = $('daftarHrgChevron');
  if (daftarHargaChevron) daftarHargaChevron.style.transform = '';

  const bagianTambahan = $('tam_bagian_sel');
  if (bagianTambahan) bagianTambahan.value = '';
  const namaTambahan = $('tam_new_nama');
  const hargaTambahan = $('tam_new_harga');
  const satuanTambahan = $('tam_new_satuan');
  if (namaTambahan) namaTambahan.value = '';
  if (hargaTambahan) hargaTambahan.value = '';
  if (satuanTambahan) satuanTambahan.value = 'HARI';
  const formTambahan = $('tam_form_baru');
  if (formTambahan) formTambahan.style.display = 'none';
  const btnSimpanTambahan = $('btnTamSimpanBaru');
  if (btnSimpanTambahan) btnSimpanTambahan.disabled = true;
  const daftarTambahan = $('daftarTamBody');
  if (daftarTambahan) {
    daftarTambahan.innerHTML = '';
    daftarTambahan.style.display = 'none';
  }
  const daftarTambahanChevron = $('daftarTamChevron');
  if (daftarTambahanChevron) daftarTambahanChevron.style.transform = '';
}
window.tutupHarga = () => {
  $('hargaPage').classList.remove('active');
  _resetHargaPageForm();
  if (history.state && history.state.page === 'hargaPage') history.back();
  if (_dashboardStale) {
    _dashboardStale = false;
    window.loadDashboardDana();
  }
};

function _isAdminHargaSelection(brand = $('hrg_brand')?.value, bagian = $('hrg_bagian')?.value) {
  return _normHargaPart(brand) === 'ADMINISTRASI' && _normHargaPart(bagian) === 'ADMIN';
}
function _getAdminHargaModels() {
  const names = (MASTER.pegawai || [])
    .filter((nama) => {
      const profile = MASTER.pegawaiData[nama] || {};
      const kelompokForm = String(profile.kelompok_form || '')
        .trim()
        .toLowerCase();
      const bagian = String(profile.bagian || '')
        .trim()
        .toLowerCase();
      return kelompokForm ? kelompokForm === 'admin' : bagian === 'admin';
    })
    .map((nama) => String(nama || '').trim().toUpperCase())
    .filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'id'));
}
function _hasAdminHargaModels() {
  return _getAdminHargaModels().length > 0;
}
function _populateHrgBrandSelect() {
  const sel = $('hrg_brand');
  if (!sel) return;
  const current = String(sel.value || '')
    .trim()
    .toUpperCase();
  sel.innerHTML = '<option value="">--- PILIH ---</option>';
  const brands = [...new Set([
    ..._inventoryPayrollBrands,
    ...(_hasAdminHargaModels() ? ['ADMINISTRASI'] : []),
  ])].sort((a, b) => a.localeCompare(b, 'id'));
  brands.forEach((b) => (sel.innerHTML += `<option value="${b}">${b}</option>`));
  // Jangan menghapus pilihan user ketika listener master/inventory
  // selesai memuat dan dropdown dirender ulang.
  sel.value = brands.includes(current) ? current : '';
}

function _escapeHtmlHarga(value) {
  return String(value == null ? '' : value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

async function _loadInventoryPayrollModels(forceRefresh = false) {
  if (_inventoryPayrollModelsLoaded && !forceRefresh) {
    _applyInventoryPayrollBrands();
    _refreshHrgModelSelects();
    return;
  }
  if (_inventoryPayrollModelsPromise) return _inventoryPayrollModelsPromise;
  _inventoryPayrollModelsPromise = (async () => {
    try {
      const headers = { apikey: INVENTORY_ANON_KEY, Authorization: `Bearer ${INVENTORY_ANON_KEY}` };
      const [brandRes, modelRes] = await Promise.all([
        fetch(`${INVENTORY_URL}/rest/v1/radja_public_brand_catalog?select=id,nama&order=nama.asc`, {
          headers,
        }),
        fetch(
          `${INVENTORY_URL}/rest/v1/radja_public_model_catalog?select=id,nama,brand_id,brand_nama&order=nama.asc`,
          { headers },
        ),
      ]);
      if (!brandRes.ok) throw new Error('Brand HTTP ' + brandRes.status);
      if (!modelRes.ok) throw new Error('Model HTTP ' + modelRes.status);
      const [brandRows, modelRows] = await Promise.all([brandRes.json(), modelRes.json()]);
      // Sebagian model lama memiliki brand_id yang benar tetapi brand_nama
      // kosong. Gunakan katalog brand sebagai sumber nama cadangan agar model
      // lama tetap muncul di Payroll -> Harga.
      const brandNameById = new Map(
        (brandRows || [])
          .filter((x) => x.id != null && x.nama)
          .map((x) => [String(x.id), String(x.nama).trim().toUpperCase()]),
      );
      _inventoryPayrollBrands = [
        ...new Set(
          (brandRows || []).filter((x) => x.nama).map((x) => String(x.nama).trim().toUpperCase()),
        ),
      ].sort((a, b) => a.localeCompare(b, 'id'));
      _inventoryPayrollModels = (modelRows || [])
        .filter((x) => x.nama)
        .map((x) => ({
          id: x.id,
          nama: String(x.nama).toUpperCase(),
          brand: String(x.brand?.nama || x.brand_nama || brandNameById.get(String(x.brand_id)) || '')
            .trim()
            .toUpperCase(),
        }));
      _inventoryPayrollModelsLoaded = true;
      _applyInventoryPayrollBrands();
      _populateHrgBrandSelect();
      _refreshHrgModelSelects();
    } catch (e) {
      console.warn('Model Inventory Payroll gagal dimuat:', e);
      showToast('⚠ Data Brand dan Model Inventory belum dapat dimuat. Coba buka ulang halaman.');
    } finally {
      _inventoryPayrollModelsPromise = null;
    }
  })();
  return _inventoryPayrollModelsPromise;
}

function _applyInventoryPayrollBrands() {
  MASTER.brand = [..._inventoryPayrollBrands];
  MASTER.brands = MASTER.brand;
  if ($('listPopup')?.classList.contains('active') && listType === 'brand') renderListBody();
  if ($('hargaPage')?.classList.contains('active')) _populateHrgBrandSelect();
  const selectedInputBrand = _normHargaPart($('inp_brand')?.value);
  if (
    $('inputPage')?.classList.contains('active') &&
    $('inp_nama')?.value &&
    (!selectedInputBrand || !_inventoryPayrollBrands.includes(selectedInputBrand))
  ) {
    window.onInpNama();
  }
}

function _refreshHrgModelSelects() {
  const brand = ($('hrg_brand')?.value || '').toUpperCase();
  const adminSelection = _isAdminHargaSelection(brand);
  const sourceModels = adminSelection
    ? _getAdminHargaModels().map((nama) => ({ nama, brand: 'ADMINISTRASI' }))
    : _inventoryPayrollModels;
  const seen = new Set();
  const models = sourceModels
    .filter((m) => !brand || m.brand === brand)
    .filter((m) => {
      const key = m.nama.trim().toUpperCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const selects = [...document.querySelectorAll('#hrg_rows_container .hrg-model-select')];
  selects.forEach((sel) => {
    const current = _normHargaPart(sel.value);
    const selectedByOtherRows = new Set(
      adminSelection
        ? selects
            .filter((other) => other !== sel)
            .map((other) => _normHargaPart(other.value))
            .filter(Boolean)
        : [],
    );
    const availableModels = models.filter(
      (m) => !selectedByOtherRows.has(_normHargaPart(m.nama)) || _normHargaPart(m.nama) === current,
    );
    sel.innerHTML =
      `<option value="">${adminSelection ? 'Pilih nama admin...' : 'Pilih model inventory...'}</option>` +
      availableModels
        .map(
          (m) =>
            `<option value="${_escapeHtmlHarga(m.nama)}">${_escapeHtmlHarga(m.nama)}${m.brand && m.brand !== brand ? ' · ' + _escapeHtmlHarga(m.brand) : ''}</option>`,
        )
        .join('');
    const hasCurrentModel = availableModels.some((m) => _normHargaPart(m.nama) === current);
    sel.value = hasCurrentModel ? current : '';
    const priceInput = sel.closest('.hrg-row')?.querySelector('.hrg-harga-inp');
    if (priceInput) {
      priceInput.disabled = !sel.value;
      if (!sel.value) priceInput.value = '';
    }
  });
}

window.onHrgModelSelectChange = () => {
  _refreshHrgModelSelects();
  window.cekSimpanHargaBaru();
};

function _newHrgRowHtml() {
  return `<div class="hrg-row">
        <select class="hrg-model-select" aria-label="Model Inventory" data-inline-change="onHrgModelSelectChange(this)"><option value="">Pilih model inventory...</option></select>
        <input type="text" class="hrg-harga-inp" aria-label="Tarif upah dalam rupiah" placeholder="Tarif upah (Rp)" inputmode="numeric" disabled data-rupiah-input data-inline-input="cekSimpanHargaBaru()">
        <button class="hrg-row-remove" aria-label="Hapus model" data-inline-click="hapusHrgRow(this)"><i class="fa-solid fa-xmark"></i></button>
      </div>`;
}

function _newHrgManualRowHtml() {
  return `<div class="hrg-row">
        <input type="text" class="hrg-manual-pekerjaan" aria-label="Nama pekerjaan manual" placeholder="Nama pekerjaan (contoh: MEMASANG LABEL BAJU)" data-inline-input="this.value=this.value.toUpperCase();cekSimpanHargaBaru()">
        <input type="text" class="hrg-harga-inp" aria-label="Tarif upah dalam rupiah" placeholder="Tarif upah (Rp)" inputmode="numeric" data-rupiah-input data-inline-input="cekSimpanHargaBaru()">
        <button class="hrg-row-remove" aria-label="Hapus pekerjaan" data-inline-click="hapusHrgRow(this)"><i class="fa-solid fa-xmark"></i></button>
      </div>`;
}

function initHargaPage() {
  _loadInventoryPayrollModels(true);
  _populateHrgBrandSelect();
  const selBag = $('hrg_bagian');
  if (selBag) {
    selBag.innerHTML = '<option value="">--- PILIH ---</option>';
    selBag.disabled = true;
    selBag.value = '';
  }
  const cont = $('hrg_rows_container');
  if (cont) cont.innerHTML = _newHrgRowHtml();
  _refreshHrgModelSelects();
  setDis('btnSimpanSemuaHarga', true);
  _populateTamBagianSelect();
  _renderTamDaftarBagian('');
}

window.onHrgBrand = () => {
  const brand = $('hrg_brand').value;
  const selBag = $('hrg_bagian');
  if (selBag) {
    selBag.innerHTML = '<option value="">--- PILIH ---</option>';
    if (!brand) {
      selBag.disabled = true;
    } else {
      selBag.disabled = false;
      (MASTER.bagian || [])
        .sort()
        .forEach((b) => (selBag.innerHTML += `<option value="${b}">${b}</option>`));
    }
    selBag.value = '';
  }
  _refreshHrgModelSelects();
  window.cekSimpanHargaBaru();
  renderDaftarHarga();
};

window.onHrgBagian = () => {
  // Bagian ADMIN menentukan bahwa sumber "model" adalah nama pegawai ADMIN.
  _refreshHrgModelSelects();
  window.cekSimpanHargaBaru();
  renderDaftarHarga();
};

window.hapusHrgRow = (btn) => {
  const rows = document.querySelectorAll('#hrg_rows_container .hrg-row');
  if (rows.length > 1) btn.closest('.hrg-row').remove();
  _refreshHrgModelSelects();
  window.cekSimpanHargaBaru();
};

window.tambahHrgRow = () => {
  const cont = $('hrg_rows_container');
  const div = document.createElement('div');
  div.innerHTML = _newHrgRowHtml();
  cont.appendChild(div.firstElementChild);
  _refreshHrgModelSelects();
};

window.tambahHrgManualRow = () => {
  const cont = $('hrg_rows_container');
  if (!cont) return;
  const div = document.createElement('div');
  div.innerHTML = _newHrgManualRowHtml();
  cont.appendChild(div.firstElementChild);
  cont.lastElementChild?.querySelector('.hrg-manual-pekerjaan')?.focus();
};

window.cekSimpanHargaBaru = () => {
  const brand = $('hrg_brand').value;
  let ada = false;
  document.querySelectorAll('#hrg_rows_container .hrg-row').forEach((row) => {
    const pek = (
      row.querySelector('.hrg-model-select')?.value ||
      row.querySelector('.hrg-manual-pekerjaan')?.value || ''
    ).trim();
    const hrg = window.RupiahInput.parse(row.querySelector('.hrg-harga-inp')?.value);
    if (pek && hrg > 0) ada = true;
  });
  setDis('btnSimpanSemuaHarga', !(brand && $('hrg_bagian').value && ada));
};

window.simpanSemuaHarga = async () => {
  const brand = $('hrg_brand').value;
  const bagian = $('hrg_bagian').value;
  if (!brand) {
    showToast('⚠ Pilih Brand terlebih dahulu!');
    return;
  }
  const adminSelection = _isAdminHargaSelection(brand, bagian);
  if (!adminSelection && !_inventoryPayrollBrands.includes(_normHargaPart(brand))) {
    showToast('⚠ Brand tidak tersedia di Inventory. Pilih Brand dari daftar Inventory.');
    return;
  }
  if (!bagian) {
    showToast('⚠ Pilih Bagian terlebih dahulu!');
    return;
  }
  const rows = [];
  document.querySelectorAll('#hrg_rows_container .hrg-row').forEach((row) => {
    const manual = row.querySelector('.hrg-manual-pekerjaan');
    const pek = (manual?.value || row.querySelector('.hrg-model-select')?.value || '').trim();
    const hrg = window.RupiahInput.parse(row.querySelector('.hrg-harga-inp')?.value);
    if (pek && hrg > 0) rows.push({ pekerjaan: pek.toUpperCase(), harga: hrg, manual: !!manual });
  });
  if (!rows.length) {
    showToast('⚠ Isi minimal satu pekerjaan & harga!');
    return;
  }
  const allowedModels = adminSelection
    ? new Set(_getAdminHargaModels())
    : new Set(
        _inventoryPayrollModels
          .filter((model) => model.brand === _normHargaPart(brand))
          .map((model) => model.nama),
      );
  if (rows.some((row) => !row.manual && !allowedModels.has(_normHargaPart(row.pekerjaan)))) {
    showToast(
      adminSelection
        ? '⚠ Model harus dipilih dari nama pegawai ADMIN yang terdaftar.'
        : '⚠ Model harus terdaftar pada Brand yang dipilih di Inventory.',
    );
    return;
  }
  showLoading('Menyimpan harga...');
  try {
    for (const r of rows) {
      const key = _hargaDocKey(brand, bagian, r.pekerjaan);
      if (_hargaDocIds[key]) {
        await sbUpdate(sbDoc(db, COL.harga, _hargaDocIds[key]), {
          brand,
          bagian,
          model: r.pekerjaan,
          pekerjaan: r.pekerjaan,
          harga: r.harga,
        });
        // Update MASTER.hargaList in-place
        const idx = MASTER.hargaList.findIndex((h) => h.id === _hargaDocIds[key]);
        if (idx >= 0) {
          MASTER.hargaList[idx].harga = r.harga;
          MASTER.hargaList[idx].bagian = bagian;
          MASTER.hargaList[idx].model = r.pekerjaan;
          MASTER.hargaList[idx].pekerjaan = r.pekerjaan;
        }
      } else {
        const res = await sbInsert(sbTable(db, COL.harga), {
          brand,
          bagian,
          model: r.pekerjaan,
          pekerjaan: r.pekerjaan,
          harga: r.harga,
          waktu: sbTimestamp(),
        });
        // Tambah ke MASTER.hargaList dan _hargaDocIds
        _hargaDocIds[key] = res.id;
        MASTER.hargaList.push({
          id: res.id,
          brand,
          bagian,
          model: r.pekerjaan,
          pekerjaan: r.pekerjaan,
          harga: r.harga,
        });
      }
      MASTER.harga[_hargaKey(brand, r.pekerjaan)] = r.harga;
    }
    showToast('✅ Semua harga disimpan!');
    $('hrg_brand').value = '';
    const selBag = $('hrg_bagian');
    if (selBag) {
      selBag.innerHTML = '<option value="">--- PILIH ---</option>';
      selBag.disabled = true;
      selBag.value = '';
    }
    const cont = $('hrg_rows_container');
    if (cont) cont.innerHTML = _newHrgRowHtml();
    _refreshHrgModelSelects();
    setDis('btnSimpanSemuaHarga', true);
    renderDaftarHarga();
  } catch (e) {
    showToast('❌ Gagal: ' + e.message);
  } finally {
    hideLoading();
  }
};

window.tutupDaftarHargaPopup = () => {
  const popup = $('hargaListPopup');
  if (popup) popup.remove();
  const body = $('daftarHrgBody');
  if (body) {
    body.innerHTML = '';
    body.style.display = 'none';
  }
  const chev = $('daftarHrgChevron');
  if (chev) chev.style.transform = '';
};

window.toggleDaftarHarga = () => {
  if ($('hargaListPopup')) {
    window.tutupDaftarHargaPopup();
    return;
  }
  const popup = document.createElement('div');
  popup.id = 'hargaListPopup';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-modal', 'true');
  popup.style.cssText =
    'position:fixed;inset:0;z-index:999999;display:flex;align-items:flex-end;justify-content:center;padding:12px 12px calc(12px + var(--safe-bottom));background:rgba(2,12,26,.68);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);';
  popup.innerHTML = `<div style="width:100%;max-width:620px;max-height:calc(100vh - 24px - var(--safe-top) - var(--safe-bottom));max-height:calc(100dvh - 24px - var(--safe-top) - var(--safe-bottom));display:flex;flex-direction:column;background:var(--card);border:1px solid var(--muted);border-radius:20px;box-shadow:0 18px 50px rgba(0,0,0,.42);overflow:hidden;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;background:linear-gradient(135deg,var(--primary3),var(--primary));color:#fff;flex-shrink:0;">
      <div style="font-size:13px;font-weight:900;letter-spacing:.08em;text-transform:uppercase;"><i class="fa-solid fa-list" style="margin-right:7px;"></i>Daftar Harga</div>
      <button type="button" aria-label="Tutup daftar harga" data-inline-click="window.tutupDaftarHargaPopup()" style="width:34px;height:34px;border:1px solid rgba(255,255,255,.5);border-radius:10px;background:rgba(255,255,255,.15);color:#fff;font-size:16px;cursor:pointer;"><i class="fa-solid fa-xmark"></i></button>
    </div>
    <div id="hargaListPopupBody" style="padding:14px;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y;"></div>
  </div>`;
  popup.addEventListener('click', (event) => {
    if (event.target === popup) window.tutupDaftarHargaPopup();
  });
  document.body.appendChild(popup);
  renderDaftarHarga();
};

function renderDaftarHarga() {
  const body = $('hargaListPopupBody') || $('daftarHrgBody');
  if (!body || (body.id === 'daftarHrgBody' && body.style.display === 'none')) return;
  const brand = $('hrg_brand').value,
    bagian = $('hrg_bagian').value;
  if (!brand && !bagian) {
    body.innerHTML = `<div style="text-align:center;color:var(--muted);font-size:12px;padding:16px;background:var(--card2);border-radius:12px;"><i class="fa-solid fa-filter" style="display:block;font-size:20px;margin-bottom:8px;opacity:.4;"></i>Pilih Brand dan Bagian untuk melihat daftar harga</div>`;
    return;
  }
  const list = MASTER.hargaList.filter((h) => {
    if (brand && h.brand !== brand) return false;
    if (bagian && h.bagian !== bagian) return false;
    return true;
  });
  if (!list.length) {
    body.innerHTML = `<div style="font-size:10px;font-weight:700;color:var(--muted);letter-spacing:.06em;text-transform:uppercase;margin-bottom:8px;padding:0 2px;">${brand}${bagian ? ' — ' + bagian : ''}</div><div style="text-align:center;color:var(--muted);font-size:12px;padding:12px;background:var(--card2);border-radius:12px;">Belum ada data harga untuk filter ini</div>`;
    return;
  }
  const grouped = {};
  list.forEach((h) => {
    const key = h.bagian || '(Tanpa Bagian)';
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(h);
  });
  const bagianKeys = Object.keys(grouped).sort();
  let html = `<div style="font-size:10px;font-weight:700;color:var(--muted);letter-spacing:.06em;text-transform:uppercase;margin-bottom:10px;padding:0 2px;">${brand}${bagian ? ' — ' + bagian : ''} &mdash; ${list.length} data</div>`;
  bagianKeys.forEach((bag) => {
    html += `<div style="margin-bottom:14px;"><div style="font-size:10px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--primary3);padding:6px 10px;background:var(--primaryDim);border-radius:8px;margin-bottom:6px;">${bag}</div>`;
    grouped[bag]
      .sort((a, b) =>
        String(a.pekerjaan || '').localeCompare(String(b.pekerjaan || ''), 'id', {
          sensitivity: 'base',
        }),
      )
      .forEach((h) => {
        const hid = h.id,
          hpek = (h.pekerjaan || '-').replace(/`/g, "'"),
          hhrg = h.harga || 0;
        html += `<div id="hrgItem_${hid}" style="background:var(--card2);border-radius:12px;padding:8px 10px;margin-bottom:6px;border:1px solid var(--muted);">
            <div style="display:flex;align-items:center;gap:6px;">
              <div class="hrgView_${hid}" style="flex:1;display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <div style="font-size:13px;font-weight:700;color:var(--text);flex:1;">${hpek}</div>
                <div style="font-size:13px;font-weight:800;color:var(--text);white-space:nowrap;">Rp ${fmt(hhrg)}</div>
              </div>
              <div class="hrgEditForm_${hid}" style="flex:1;display:none;gap:5px;align-items:center;">
                <input id="hrgEditNama_${hid}" type="text" value="${hpek}" style="flex:1;padding:6px 8px;border:1.5px solid var(--primary);border-radius:9px;background:#fff;font-size:12px;font-family:inherit;color:var(--text);outline:none;min-width:0;">
                <input id="hrgEditHarga_${hid}" type="text" value="${fmt(hhrg)}" inputmode="numeric" data-rupiah-input style="width:75px;padding:6px 7px;border:1.5px solid var(--primary);border-radius:9px;background:#fff;font-size:12px;font-family:inherit;color:var(--text);outline:none;">
              </div>
              <div style="display:flex;gap:4px;flex-shrink:0;">
                <button id="hrgBtnEdit_${hid}" data-inline-click="window.toggleEditHargaItem('${hid}')" style="width:28px;height:28px;border-radius:7px;border:1.5px solid var(--primary);background:var(--primaryDim);color:var(--primary3);font-size:11px;cursor:pointer;display:flex;align-items:center;justify-content:center;"><i class='fa-solid fa-pencil'></i></button>
                <button id="hrgBtnSave_${hid}" data-inline-click="window.simpanEditHargaItem('${hid}')" style="width:28px;height:28px;border-radius:7px;border:none;background:linear-gradient(135deg,var(--primary3),var(--primary));color:#fff;font-size:11px;cursor:pointer;display:none;align-items:center;justify-content:center;"><i class='fa-solid fa-check'></i></button>
                <button data-inline-click="window.hapusHargaItem('${hid}','${hpek}')" style="width:28px;height:28px;border-radius:7px;border:1.5px solid var(--red);background:#FEE2E2;color:var(--red);font-size:11px;cursor:pointer;display:flex;align-items:center;justify-content:center;"><i class='fa-solid fa-trash'></i></button>
              </div>
            </div>
          </div>`;
      });
    html += `</div>`;
  });
  body.innerHTML = html;
}

window.toggleEditHargaItem = (id) => {
  const view = document.querySelector('.hrgView_' + id);
  const form = document.querySelector('.hrgEditForm_' + id);
  const btnEdit = document.getElementById('hrgBtnEdit_' + id);
  const btnSave = document.getElementById('hrgBtnSave_' + id);
  if (!view || !form) return;
  const isEditing = form.style.display !== 'none';
  if (isEditing) {
    form.style.display = 'none';
    view.style.display = 'flex';
    btnEdit.style.display = 'flex';
    btnSave.style.display = 'none';
  } else {
    view.style.display = 'none';
    form.style.display = 'flex';
    btnEdit.style.display = 'none';
    btnSave.style.display = 'flex';
    const inp = document.getElementById('hrgEditNama_' + id);
    if (inp) setTimeout(() => inp.focus(), 50);
  }
};

window.simpanEditHargaItem = async (id) => {
  const namaInp = document.getElementById('hrgEditNama_' + id);
  const hargaInp = document.getElementById('hrgEditHarga_' + id);
  if (!namaInp || !hargaInp) return;
  const newNama = namaInp.value.trim().toUpperCase();
  const newHarga = window.RupiahInput.parse(hargaInp.value);
  if (!newNama || newHarga <= 0) {
    showToast('⚠ Nama & harga tidak boleh kosong!');
    return;
  }
  showLoading('Menyimpan...');
  try {
    const item = MASTER.hargaList.find((h) => h.id === id);
    if (!item) {
      showToast('❌ Data tidak ditemukan!');
      return;
    }
    const updateData = item.model
      ? { model: newNama, pekerjaan: newNama, harga: newHarga }
      : { pekerjaan: newNama, harga: newHarga };
    await sbUpdate(sbDoc(db, COL.harga, id), updateData);
    // Update MASTER in-place
    const oldKey = _hargaDocKey(item.brand, item.bagian, item.pekerjaan);
    const newKey = _hargaDocKey(item.brand, item.bagian, newNama);
    const oldHargaKey = _hargaKey(item.brand, item.pekerjaan);
    const newHargaKey = _hargaKey(item.brand, newNama);
    item.pekerjaan = newNama;
    if (item.model) item.model = newNama;
    item.harga = newHarga;
    delete MASTER.harga[oldHargaKey];
    MASTER.harga[newHargaKey] = newHarga;
    if (_hargaDocIds[oldKey]) {
      delete _hargaDocIds[oldKey];
      _hargaDocIds[newKey] = id;
    }
    showToast('✅ Harga berhasil diupdate!');
    renderDaftarHarga();
  } catch (e) {
    showToast('❌ Gagal: ' + e.message);
  } finally {
    hideLoading();
  }
};

window.hapusHargaItem = async (id, pekerjaan) => {
  window.bukaConfirm({
    icon: '<i class="fa-solid fa-trash"></i>',
    iconBg: '#FEE2E2',
    iconColor: '#EF4444',
    title: 'Hapus Harga?',
    msg: `"${pekerjaan}" akan dihapus permanen dan tidak bisa dikembalikan.`,
    okLabel: 'Ya, Hapus',
    okBg: 'linear-gradient(135deg,#DC2626,#EF4444)',
    callback: () => {
      MASTER.hargaList = MASTER.hargaList.filter((h) => h.id !== id);
      renderDaftarHarga();
      showToast('🗑 Harga berhasil dihapus!');
      sbDelete(sbDoc(db, COL.harga, id)).catch((e) => showToast('❌ Gagal hapus: ' + e.message));
    },
  });
};

// ===== TAMBAHAN =====

function _populateTamBagianSelect() {
  const sel = $('tam_bagian_sel');
  if (!sel) return;
  const uniqueBagian = [
    ...new Set(
      (MASTER.bagian || []).concat(
        MASTER.hargaList.filter((h) => h.bagian).map((h) => h.bagian),
        (MASTER.tambahanItemList || []).filter((t) => t.bagian).map((t) => t.bagian),
      ),
    ),
  ]
    .filter(Boolean)
    .sort();
  sel.innerHTML = '<option value="">--- PILIH BAGIAN ---</option>';
  uniqueBagian.forEach((b) => (sel.innerHTML += `<option value="${b}">${b}</option>`));
  sel.value = '';
}

function _renderTamDaftarBagian(bagian) {
  const cont = $('tam_daftar_bagian');
  const btnTambah = $('btnTamTambahItem');
  const formBaru = $('tam_form_baru');
  if (!cont) return;
  if (!bagian) {
    cont.innerHTML = '';
    if (btnTambah) btnTambah.style.display = 'none';
    if (formBaru) formBaru.style.display = 'none';
    return;
  }
  const items = (MASTER.tambahanItemList || []).filter((t) => t.bagian === bagian);
  const _satOpts = (sel) =>
    ['HARI', 'PCS', 'JAM']
      .map((s) => `<option value="${s}" ${s === sel ? 'selected' : ''}>${s}</option>`)
      .join('');
  let html = '';
  items
    .sort((a, b) => a.jenis.localeCompare(b.jenis))
    .forEach((t) => {
      html += `<div style="display:grid;grid-template-columns:1fr 90px 64px auto;gap:6px;align-items:center;margin-bottom:8px;" data-tam-id="${t.id || ''}" data-tam-jenis="${t.jenis}">
          <div style="padding:11px 12px;border:1.5px solid var(--muted);border-radius:12px;background:var(--bg2);font-size:13px;font-family:inherit;font-weight:700;color:var(--text2);overflow:hidden;text-overflow:ellipsis;">${t.jenis}</div>
          <input type="text" class="tam-edit-harga" value="${t.harga ? fmt(t.harga) : ''}" data-original-harga="${Number(t.harga) || 0}" placeholder="Rp" inputmode="numeric" data-rupiah-input data-inline-input="onTamHargaEdit(this)" style="width:90px;padding:11px 8px;border:1.5px solid var(--muted);border-radius:12px;background:var(--card2);font-size:13px;font-family:inherit;color:var(--text);outline:none;text-align:right;">
          <select class="tam-edit-satuan" data-inline-change="simpanSatuanTambahan(this, '${bagian}', '${t.jenis}')" style="width:64px;padding:11px 4px;border:1.5px solid var(--muted);border-radius:12px;background:var(--card2);font-size:11px;font-family:inherit;font-weight:700;color:var(--text);outline:none;appearance:none;-webkit-appearance:none;text-align:center;">${_satOpts(t.satuan || 'HARI')}</select>
          <button type="button" class="tam-edit-action" data-action="delete" title="Hapus item" data-inline-click="aksiTambahan(this, '${bagian}', '${t.jenis}')" style="width:38px;height:42px;border-radius:12px;border:1.5px solid var(--red);background:transparent;color:var(--red);font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><i class="fa-solid fa-trash"></i></button>
        </div>`;
    });
  cont.innerHTML =
    html ||
    `<div style="text-align:center;color:var(--muted);font-size:12px;padding:12px;background:var(--card2);border-radius:12px;margin-bottom:8px;">Belum ada item tambahan untuk <b>${bagian}</b>. Tekan <b>+ Tambah Item</b> untuk membuat satu.</div>`;
  if (btnTambah) btnTambah.style.display = 'block';
}

window.onTamBagianChange = () => {
  const bagian = $('tam_bagian_sel').value;
  _renderTamDaftarBagian(bagian);
  const fb = $('tam_form_baru');
  if (fb) fb.style.display = 'none';
  renderDaftarTambahan();
};

window.toggleTamFormBaru = () => {
  const fb = $('tam_form_baru');
  if (!fb) return;
  const open = fb.style.display !== 'none';
  fb.style.display = open ? 'none' : 'block';
  const btn = $('btnTamTambahItem');
  if (btn) btn.textContent = open ? '+ Tambah Item' : '✕ Batal';
  if (!open) {
    const ni = $('tam_new_nama');
    const hi = $('tam_new_harga');
    if (ni) ni.value = '';
    if (hi) hi.value = '';
    window.cekSimpanTambahanBaru();
  }
};

window.cekSimpanTambahanBaru = () => {
  const nama = $('tam_new_nama')?.value.trim();
  const hrg = window.RupiahInput.parse($('tam_new_harga')?.value);
  setDis('btnTamSimpanBaru', !(nama && hrg > 0));
};

window.onTamHargaEdit = (input) => {
  const button = input?.closest('[data-tam-id]')?.querySelector('.tam-edit-action');
  if (!button) return;
  const changed =
    window.RupiahInput.parse(input.value) !== Number(input.dataset.originalHarga || 0);
  button.dataset.action = changed ? 'save' : 'delete';
  button.title = changed ? 'Simpan harga' : 'Hapus item';
  button.style.borderColor = changed ? '#16a34a' : 'var(--red)';
  button.style.background = changed ? '#DCFCE7' : 'transparent';
  button.style.color = changed ? '#16a34a' : 'var(--red)';
  button.innerHTML = changed
    ? '<i class="fa-solid fa-check"></i>'
    : '<i class="fa-solid fa-trash"></i>';
};

window.aksiTambahan = (button, bagian, jenis) => {
  if (button?.dataset.action === 'save') {
    const input = button.closest('[data-tam-id]')?.querySelector('.tam-edit-harga');
    return window.simpanEditTambahan(input, bagian, jenis);
  }
  return window.hapusTambahan(bagian, jenis);
};

window.simpanEditTambahan = async (inp, bagian, jenis) => {
  const harga = window.RupiahInput.parse(inp.value);
  if (!harga) {
    showToast('⚠ Masukkan harga lebih dari 0 sebelum menyimpan.');
    return;
  }
  const button = inp.closest('[data-tam-id]')?.querySelector('.tam-edit-action');
  if (button) {
    button.disabled = true;
    button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
  }
  try {
    const key = 'tambahan_item|' + bagian + '|' + jenis;
    if (_hargaDocIds[key]) {
      await sbUpdate(sbDoc(db, COL.harga, _hargaDocIds[key]), { harga });
    } else {
      const ref = await sbInsert(sbTable(db, COL.harga), {
        type: 'tambahan_item',
        bagian,
        jenis,
        harga,
        satuan: 'HARI',
        waktu: sbTimestamp(),
      });
      _hargaDocIds[key] = ref.id;
      if (!MASTER.tambahanItemList) MASTER.tambahanItemList = [];
      MASTER.tambahanItemList.push({ id: ref.id, bagian, jenis, harga, satuan: 'HARI' });
    }
    const idx = (MASTER.tambahanItemList || []).findIndex(
      (t) => t.bagian === bagian && t.jenis === jenis,
    );
    if (idx >= 0) MASTER.tambahanItemList[idx].harga = harga;
    showToast('✅ Harga disimpan!');
    _renderTamDaftarBagian(bagian);
    renderDaftarTambahan();
  } catch (e) {
    if (button) {
      button.disabled = false;
      window.onTamHargaEdit(inp);
    }
    showToast('❌ Gagal: ' + e.message);
  }
};

window.simpanSatuanTambahan = async (sel, bagian, jenis) => {
  const satuan = sel.value || 'HARI';
  try {
    const key = 'tambahan_item|' + bagian + '|' + jenis;
    if (_hargaDocIds[key]) {
      await sbUpdate(sbDoc(db, COL.harga, _hargaDocIds[key]), { satuan });
    }
    const idx = (MASTER.tambahanItemList || []).findIndex(
      (t) => t.bagian === bagian && t.jenis === jenis,
    );
    if (idx >= 0) MASTER.tambahanItemList[idx].satuan = satuan;
    showToast('✅ Satuan disimpan!');
    renderDaftarTambahan();
  } catch (e) {
    showToast('❌ Gagal: ' + e.message);
  }
};

window.hapusTambahan = (bagian, jenis) => {
  window.bukaConfirm({
    icon: '<i class="fa-solid fa-trash"></i>',
    iconBg: '#FEE2E2',
    iconColor: '#EF4444',
    title: 'Hapus Item Tambahan?',
    msg: `"${jenis}" dari ${bagian} akan dihapus permanen.`,
    okLabel: 'Ya, Hapus',
    okBg: 'linear-gradient(135deg,#DC2626,#EF4444)',
    callback: async () => {
      showLoading('Menghapus...');
      try {
        const key = 'tambahan_item|' + bagian + '|' + jenis;
        if (_hargaDocIds[key]) {
          await sbDelete(sbDoc(db, COL.harga, _hargaDocIds[key]));
          delete _hargaDocIds[key];
        }
        if (MASTER.tambahanItemList) {
          MASTER.tambahanItemList = MASTER.tambahanItemList.filter(
            (t) => !(t.bagian === bagian && t.jenis === jenis),
          );
        }
        showToast('🗑 Dihapus!');
        _renderTamDaftarBagian(bagian);
        renderDaftarTambahan();
      } catch (e) {
        showToast('❌ Gagal: ' + e.message);
      } finally {
        hideLoading();
      }
    },
  });
};

window.simpanTambahanBaru = async () => {
  const bagian = $('tam_bagian_sel')?.value;
  const jenis = $('tam_new_nama')?.value.trim().toUpperCase();
  const harga = window.RupiahInput.parse($('tam_new_harga')?.value);
  const satuan = $('tam_new_satuan')?.value || 'HARI';
  if (!bagian) {
    showToast('⚠ Pilih Bagian!');
    return;
  }
  if (!jenis || !harga) {
    showToast('⚠ Isi nama & harga!');
    return;
  }
  showLoading('Menyimpan...');
  try {
    const key = 'tambahan_item|' + bagian + '|' + jenis;
    if (_hargaDocIds[key]) {
      await sbUpdate(sbDoc(db, COL.harga, _hargaDocIds[key]), { harga, satuan });
      const idx = (MASTER.tambahanItemList || []).findIndex(
        (t) => t.bagian === bagian && t.jenis === jenis,
      );
      if (idx >= 0) {
        MASTER.tambahanItemList[idx].harga = harga;
        MASTER.tambahanItemList[idx].satuan = satuan;
      }
    } else {
      const ref = await sbInsert(sbTable(db, COL.harga), {
        type: 'tambahan_item',
        bagian,
        jenis,
        harga,
        satuan,
        waktu: sbTimestamp(),
      });
      _hargaDocIds[key] = ref.id;
      if (!MASTER.tambahanItemList) MASTER.tambahanItemList = [];
      MASTER.tambahanItemList.push({ id: ref.id, bagian, jenis, harga, satuan });
    }
    showToast('✅ Item ditambahkan!');
    $('tam_new_nama').value = '';
    $('tam_new_harga').value = '';
    if ($('tam_new_satuan')) $('tam_new_satuan').value = 'HARI';
    const fb = $('tam_form_baru');
    if (fb) fb.style.display = 'none';
    const btn = $('btnTamTambahItem');
    if (btn) btn.textContent = '+ Tambah Item';
    setDis('btnTamSimpanBaru', true);
    _renderTamDaftarBagian(bagian);
    renderDaftarTambahan();
  } catch (e) {
    showToast('❌ Gagal: ' + e.message);
  } finally {
    hideLoading();
  }
};

window.toggleDaftarTambahan = () => {
  const body = $('daftarTamBody');
  const chev = $('daftarTamChevron');
  if (body.style.display === 'none') {
    body.style.display = 'block';
    chev.style.transform = 'rotate(180deg)';
    renderDaftarTambahan();
  } else {
    body.style.display = 'none';
    chev.style.transform = '';
  }
};

function renderDaftarTambahan() {
  const body = $('daftarTamBody');
  if (!body || body.style.display === 'none') return;
  const list = MASTER.tambahanItemList || [];
  if (!list.length) {
    body.innerHTML = `<div style="text-align:center;color:var(--muted);font-size:12px;padding:12px;background:var(--card2);border-radius:12px;">Belum ada data tambahan</div>`;
    return;
  }
  const grouped = {};
  list.forEach((t) => {
    const k = t.bagian || '-';
    if (!grouped[k]) grouped[k] = [];
    grouped[k].push(t);
  });
  let html = '';
  Object.keys(grouped)
    .sort()
    .forEach((bag) => {
      html += `<div style="margin-bottom:12px;"><div style="font-size:10px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--primary3);padding:6px 10px;background:var(--primaryDim);border-radius:8px;margin-bottom:6px;">${bag}</div>`;
      grouped[bag]
        .sort((a, b) => a.jenis.localeCompare(b.jenis))
        .forEach((t) => {
          html += `<div style="background:var(--card2);border-radius:12px;padding:10px 14px;margin-bottom:6px;border:1px solid var(--muted);display:flex;justify-content:space-between;align-items:center;">
            <div style="font-size:13px;font-weight:700;color:var(--text);">${t.jenis || '-'}</div>
            <div style="font-size:13px;font-weight:800;color:var(--text);">Rp ${fmt(t.harga)} <span style="font-size:10px;font-weight:700;color:var(--muted);">/${(t.satuan || 'HARI').toLowerCase()}</span></div>
          </div>`;
        });
      html += `</div>`;
    });
  body.innerHTML = html;
}

// ===== LIST =====
const listTitles = {
  pegawai: 'Pegawai',
  bagian: 'Bagian',
  subbagian: 'Pekerjaan',
  brand: 'Brand',
  jenisPinjaman: 'Jenis Pinjaman',
};
window.bukaList = (type) => {
  listType = type;
  $('listPopup').classList.toggle('bagian-list-theme', type === 'bagian');
  $('listPopup').classList.toggle(
    'master-list-theme',
    ['bagian', 'brand', 'jenisPinjaman'].includes(type),
  );
  $('listPopupTitle').textContent = listTitles[type] || type;
  $('listAddInput').value = '';
  const addRow = $('listAddInput').closest('.list-add-row');
  if (addRow) addRow.style.display = type === 'brand' ? 'none' : '';
  const indukEl = $('listSubBagianInduk');
  if (type === 'subbagian') {
    indukEl.style.display = 'block';
    indukEl.innerHTML = '<option value="">-- Pilih Bagian Induk --</option>';
    MASTER.bagian.forEach((b) => (indukEl.innerHTML += `<option value="${b}">${b}</option>`));
    indukEl.value = '';
    $('listAddInput').placeholder = 'Nama pekerjaan baru...';
    $('listAddInput').disabled = true;
    $('listPopupBody').innerHTML =
      '<div style="color:var(--muted);text-align:center;padding:20px 16px;font-size:13px;">Pilih Bagian Induk terlebih dahulu</div>';
  } else {
    indukEl.style.display = 'none';
    $('listAddInput').placeholder = 'Tambah baru...';
    $('listAddInput').disabled = false;
    renderListBody();
  }
  $('listPopup').classList.add('active');
  if (type === 'brand') _loadInventoryPayrollModels(true);
};

window.onPilihBagianInduk = () => {
  const bagian = $('listSubBagianInduk').value;
  $('listAddInput').disabled = !bagian;
  $('listAddInput').value = '';
  renderListBody();
};

window.tutupList = () =>
  $('listPopup').classList.remove('active', 'bagian-list-theme', 'master-list-theme');

function getListData() {
  if (listType === 'pegawai') return MASTER.pegawai;
  if (listType === 'bagian') return MASTER.bagian;
  if (listType === 'brand') return MASTER.brands;
  if (listType === 'jenisPinjaman') return MASTER.jenisPinjaman;
  if (listType === 'subbagian') {
    const bagian = $('listSubBagianInduk').value;
    if (!bagian) return [];
    return MASTER.subBagian[bagian] || [];
  }
  return [];
}

function renderListBody() {
  const bodyEl = $('listPopupBody');
  const brandSourceNote =
    listType === 'brand'
      ? '<div style="color:var(--muted);text-align:center;padding:10px;font-size:12px;">Brand dikelola di Inventory → Master → Brand. Daftar ini hanya untuk melihat.</div>'
      : '';
  if (listType === 'subbagian' && !$('listSubBagianInduk').value) {
    bodyEl.innerHTML =
      '<div style="color:var(--muted);text-align:center;padding:20px 16px;font-size:13px;">Pilih Bagian Induk terlebih dahulu</div>';
    return;
  }
  const items = getListData();
  if (!items.length) {
    bodyEl.innerHTML =
      brandSourceNote +
      '<div style="color:var(--muted);text-align:center;padding:16px;font-size:13px">Belum ada data</div>';
    return;
  }
  bodyEl.innerHTML =
    brandSourceNote +
    items
      .map((item, i) => {
        const actions =
          listType === 'brand'
            ? ''
            : listType === 'bagian'
              ? `<button type="button" class="list-item-edit" data-inline-click="ubahNamaBagian(${i})" style="flex:0 0 auto;min-height:34px;padding:0 10px;border:1px solid rgba(104,230,163,.65);border-radius:10px;background:rgba(24,112,76,.28);color:#a7f3d0;font-size:10px;font-weight:900;">Ganti Nama</button><button type="button" class="list-item-del" data-inline-click="hapusListItem(${i})">Hapus</button>`
              : `<button type="button" class="list-item-del" data-inline-click="hapusListItem(${i})">Hapus</button>`;
        return `<div class="list-item"><span class="list-item-name">${item}</span>${actions}</div>`;
      })
      .join('');
}

window.ubahNamaBagian = (idx) => {
  if (listType !== 'bagian') return;
  const oldName = getListData()[idx];
  if (!oldName) return;
  const escapedName = String(oldName).replace(/[&<>"']/g, (character) => {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return entities[character];
  });
  window.bukaConfirm({
    icon: '<i class="fa-solid fa-pen-to-square"></i>',
    iconBg: '#DCFCE7',
    iconColor: '#16a34a',
    title: 'Ganti Nama Bagian',
    msg: `<div style="text-align:left"><div style="margin-bottom:8px;font-size:11px;color:var(--muted);font-weight:700;">Nama saat ini: <b style="color:var(--text);">${escapedName}</b></div><label for="renameBagianInput" style="display:block;margin-bottom:6px;font-size:12px;font-weight:800;color:var(--text);">Nama bagian baru</label><input id="renameBagianInput" type="text" maxlength="120" value="${escapedName}" autocomplete="off" style="width:100%;padding:12px;border:1.5px solid var(--border);border-radius:11px;background:var(--card);color:var(--text);font-family:inherit;font-size:14px;font-weight:700;outline:none;"><div style="margin-top:10px;font-size:11px;line-height:1.5;">Nama baru akan diterapkan ke master pegawai, harga, akun, dan <b>riwayat Payroll</b> yang terkait.</div></div>`,
    okLabel: 'Simpan Nama Baru',
    okBg: 'linear-gradient(135deg,#16a34a,#22c55e)',
    callback: () =>
      window.simpanGantiNamaBagian(oldName, document.getElementById('renameBagianInput')?.value),
  });
  setTimeout(() => document.getElementById('renameBagianInput')?.focus(), 80);
};

window.simpanGantiNamaBagian = async (oldName, rawNewName) => {
  const newName = String(rawNewName || '')
    .trim()
    .toLocaleUpperCase('id');
  if (!newName) {
    showToast('⚠ Nama bagian baru wajib diisi.');
    return;
  }
  if (newName.length > 120 || /[<>&`\\]/.test(newName)) {
    showToast('⚠ Nama terlalu panjang atau mengandung karakter yang tidak diizinkan.');
    return;
  }
  if (newName === String(oldName).trim().toLocaleUpperCase('id')) {
    showToast('ℹ Nama bagian tidak berubah.');
    return;
  }
  if (MASTER.bagian.some((bagian) => String(bagian).trim().toLocaleUpperCase('id') === newName)) {
    showToast('⚠ Nama bagian tersebut sudah digunakan.');
    return;
  }

  showLoading('Memperbarui bagian dan riwayat...');
  try {
    await renamePayrollSection(oldName, newName);
    showToast('✅ Nama bagian dan riwayat Payroll berhasil diperbarui.');
    setTimeout(() => window.location.reload(), 700);
  } catch (error) {
    showToast('❌ ' + (error.message || 'Gagal mengganti nama bagian.'));
  } finally {
    hideLoading();
  }
};

window.hapusListItem = async (idx) => {
  if (listType === 'brand') {
    showToast('Brand hanya dapat dikelola di Inventory → Master → Brand.');
    return;
  }
  const value = getListData()[idx];
  if (!value) return;
  showLoading('Menghapus...');
  try {
    const docId = _masterDocIds[listType + '|' + value];
    if (docId) await sbDelete(sbDoc(db, COL.master, docId));
    showToast('✅ Dihapus');
  } catch (e) {
    showToast('❌ Gagal');
  } finally {
    hideLoading();
  }
};

window.tambahListItem = async () => {
  if (listType === 'brand') {
    showToast('Brand hanya dapat dikelola di Inventory → Master → Brand.');
    return;
  }
  const val = $('listAddInput').value.trim().toUpperCase();
  if (!val) {
    showToast('⚠ Isi nama terlebih dahulu!');
    return;
  }
  const toastLoading = ['bagian', 'jenisPinjaman'].includes(listType);
  if (toastLoading) showToast('⏳ Menyimpan...', 0);
  else showLoading('Menyimpan...');
  try {
    if (listType === 'subbagian') {
      const bi = $('listSubBagianInduk').value;
      if (!bi) {
        showToast('⚠ Pilih bagian induk!');
        return;
      }
      await sbInsert(sbTable(db, COL.master), {
        type: 'subbagian',
        nama: val,
        bagianInduk: bi,
        waktu: sbTimestamp(),
      });
    } else {
      if (getListData().includes(val)) {
        showToast('⚠ Data sudah ada!');
        return;
      }
      const inserted = await sbInsert(sbTable(db, COL.master), {
        type: listType,
        nama: val,
        waktu: sbTimestamp(),
      });
      _masterDocIds[listType + '|' + val] = inserted.id;
      if (listType === 'bagian') {
        if (!MASTER.bagian.includes(val)) MASTER.bagian.push(val);
        MASTER.bagian.sort((a, b) => String(a).localeCompare(String(b), 'id'));
        refreshBagianSelect();
      }
    }
    $('listAddInput').value = '';
    renderListBody();
    showToast('✅ Ditambahkan');
  } catch (e) {
    showToast('❌ Gagal');
  } finally {
    if (!toastLoading) hideLoading();
  }
};

// ===== REKAP =====
window.openRekap = () => {
  if (_isAppLocked()) return;
  $('rekapPage').classList.add('active');
  history.pushState({ page: 'rekapPage' }, '');

  // Sync toggle UI ke state aktual (_weekToggleOn)
  const track = document.getElementById('weekToggleTrack');
  const thumb = document.getElementById('weekToggleThumb');
  const label = document.getElementById('weekToggleLabel');
  const wrap = document.getElementById('weekToggleWrap');
  if (_weekToggleOn) {
    track.style.background = 'var(--primary)';
    thumb.style.left = '18px';
    label.style.color = 'var(--primary)';
    label.textContent = 'MINGGU INI';
    wrap.style.borderColor = 'var(--primary)';
  } else {
    track.style.background = 'var(--muted)';
    thumb.style.left = '2px';
    label.style.color = 'var(--muted)';
    label.textContent = 'MINGGU LALU';
    wrap.style.borderColor = 'var(--muted)';
  }

  window.gantiTab('pegawai');
  muatRekapPinjaman();
};
window.tutupRekap = () => {
  $('rekapPage').classList.remove('active');
  if (history.state && history.state.page === 'rekapPage') history.back();
  _dashboardStale = false;
  window.loadDashboardDana();
};

window.gantiTab = (tab) => {
  currentTab = tab;
  window.batalModePilih(); // reset ke mode normal setiap ganti tab, biar Cetak/Thermal ga nyangkut
  $('tabPegawai').classList.toggle('active', tab === 'pegawai');
  $('tabPinjaman').classList.toggle('active', tab === 'pinjaman');
  $('tabPegawai').style.background =
    tab === 'pegawai' ? 'linear-gradient(135deg, var(--primary3), var(--primary))' : 'transparent';
  $('tabPegawai').style.color = tab === 'pegawai' ? '#fff' : 'var(--muted)';
  $('tabPegawai').style.boxShadow = tab === 'pegawai' ? '0 2px 8px rgba(26,86,219,.25)' : 'none';
  $('tabPegawai').style.fontWeight = tab === 'pegawai' ? '800' : '700';
  $('tabPinjaman').style.background =
    tab === 'pinjaman' ? 'linear-gradient(135deg, var(--primary3), var(--primary))' : 'transparent';
  $('tabPinjaman').style.color = tab === 'pinjaman' ? '#fff' : 'var(--muted)';
  $('tabPinjaman').style.boxShadow = tab === 'pinjaman' ? '0 2px 8px rgba(26,86,219,.25)' : 'none';
  $('tabPinjaman').style.fontWeight = tab === 'pinjaman' ? '800' : '700';
  $('tablePegawai').style.display = 'none';
  $('tablePinjaman').style.display = tab === 'pinjaman' ? '' : 'none';
  $('rekapCardList').style.display = tab === 'pegawai' ? 'flex' : 'none';
  $('rekapTitle').textContent = tab === 'pegawai' ? 'Rekap Pegawai' : 'Rekap Pinjaman';
  $('rekapDateBox').style.display = tab === 'pegawai' ? '' : 'none';
  const legendaEl = $('legendaPinjaman');
  if (legendaEl) legendaEl.style.display = tab === 'pegawai' ? 'flex' : 'none';
  if (tab === 'pegawai') muatRekapPegawai();
  else {
    muatRekapPinjaman();
  }
};

function muatRekapPegawai(filter = '') {
  const dari = _getISO('rekapMulai'),
    sampai = _getISO('rekapAkhir');
  const items = getInputDataLocal(dari, sampai);
  const activeEmployees = new Set(MASTER.pegawai);
  const inputByNama = new Map();
  items.forEach((r) => {
    if (!activeEmployees.has(r.nama)) return;
    let entry = inputByNama.get(r.nama);
    if (!entry) {
      entry = { items: [], total: 0, qty: 0, searchValues: [], breakdown: new Map() };
      inputByNama.set(r.nama, entry);
    }
    const item = {
      id: r.id,
      jenis: r.production_model || r.jenis,
      brand: r.brand || '',
      bagian: r.bagian || '',
      productionStage: r.production_stage || '',
      qty: r.qty,
      harga: r.harga,
      jumlah: r.jumlah,
      tanggalISO: r.tanggalISO || '',
    };
    entry.items.push(item);
    entry.total += r.jumlah || 0;
    entry.qty += Number(r.qty) || 0;
    const breakdownKey =
      (item.bagian || '-') +
      '||' +
      (item.productionStage || '-') +
      '||' +
      (item.brand || '-') +
      '||' +
      (item.jenis || '-') +
      '||' +
      (item.harga || 0);
    let breakdownItem = entry.breakdown.get(breakdownKey);
    if (!breakdownItem) {
      breakdownItem = {
        bagian: item.bagian,
        productionStage: item.productionStage,
        brand: item.brand,
        jenis: item.jenis,
        harga: item.harga,
        qty: 0,
        jumlah: 0,
      };
      entry.breakdown.set(breakdownKey, breakdownItem);
    }
    breakdownItem.qty += item.qty || 0;
    breakdownItem.jumlah += item.jumlah || 0;
    [r.production_model, r.jenis, r.bagian, r.brand].forEach((value) => {
      entry.searchValues.push(String(value || '').toLocaleLowerCase('id'));
    });
  });
  inputByNama.forEach((entry) => {
    entry.breakdown = [...entry.breakdown.values()].sort((a, b) =>
      String(a.jenis || '').localeCompare(String(b.jenis || ''), 'id'),
    );
  });
  const tambahanByNama = _getTambahanByNama(dari, sampai);
  const pinjamanAktifMap = new Map();
  const totalPinjamanByNama = new Map();
  _CACHE.pinjaman.forEach((p) => {
    let pinjaman = pinjamanAktifMap.get(p.nama);
    if (!pinjaman) {
      pinjaman = { total: 0, jenis: new Set() };
      pinjamanAktifMap.set(p.nama, pinjaman);
    }
    pinjaman.total += p.nominal || 0;
    if (p.jenis) pinjaman.jenis.add(p.jenis);
    totalPinjamanByNama.set(p.nama, (totalPinjamanByNama.get(p.nama) || 0) + (p.nominal || 0));
  });
  const totalBayarByNama = new Map();
  const paymentsByNama = new Map();
  _CACHE.bayar.forEach((b) => {
    const nominal = b.bayar || 0;
    const pinjaman = pinjamanAktifMap.get(b.nama);
    if (pinjaman) pinjaman.total -= nominal;
    if (!b.luarGaji) {
      totalBayarByNama.set(b.nama, (totalBayarByNama.get(b.nama) || 0) + nominal);
    }
    if (b.luarGaji || (dari && b.tanggalISO < dari) || (sampai && b.tanggalISO > sampai)) return;
    let paymentBreakdown = paymentsByNama.get(b.nama);
    if (!paymentBreakdown) {
      paymentBreakdown = new Map();
      paymentsByNama.set(b.nama, paymentBreakdown);
    }
    const jenis = b.jenisPinjaman || 'Pinjaman';
    paymentBreakdown.set(jenis, (paymentBreakdown.get(jenis) || 0) + nominal);
  });
  const potMap = new Map();
  paymentsByNama.forEach((paymentBreakdown, nama) => {
    let total = 0;
    paymentBreakdown.forEach((nominal) => {
      total += nominal;
    });
    potMap.set(nama, total);
  });
  const grouped = new Map();
  inputByNama.forEach((entry, nama) => grouped.set(nama, { total: entry.total }));
  // FIX: sebelumnya baris rekap HANYA dibuat dari data payroll_input (kerja).
  // Akibatnya pegawai yang tidak punya input kerja pada periode ini — tapi
  // punya TAMBAHAN pada periode ini — tidak pernah dapat kartu sama sekali,
  // sehingga TAMBAHAN-nya (dan badge PINJAMAN yang menempel di kartu itu)
  // ikut hilang dari tampilan rekap. Di sini kita tambahkan baris kosong
  // (total kerja = 0) untuk pegawai seperti itu supaya kartunya tetap muncul.
  MASTER.pegawai.forEach((nama) => {
    if (grouped.has(nama)) return;
    const tamTotal = tambahanByNama.get(nama)?.total || 0;
    if (tamTotal > 0) {
      grouped.set(nama, { total: 0 });
      return;
    }
  });
  // FIX: sama seperti di atas, tapi untuk PINJAMAN — pegawai dengan sisa
  // pinjaman aktif (belum lunas) juga harus tetap dapat kartu di rekap,
  // supaya badge "Pinjaman" tidak hilang hanya karena tidak ada input
  // kerja/tambahan pada periode yang sedang dilihat.
  MASTER.pegawai.forEach((nama) => {
    if (grouped.has(nama)) return;
    const totalPinjaman = totalPinjamanByNama.get(nama) || 0;
    const totalBayar = totalBayarByNama.get(nama) || 0;
    if (totalPinjaman - totalBayar > 0) grouped.set(nama, { total: 0 });
  });
  rekapRows = [...grouped]
    .map(([nama, v]) => {
      const pot = potMap.get(nama) || 0;
      return { nama, total: v.total, potongan: pot, bersih: v.total - pot };
    })
    .sort((a, b) => a.nama.localeCompare(b.nama));
  _rekapDataIndex = {
    inputByNama,
    tambahanByNama,
    paymentsByNama,
    pinjamanAktifMap,
  };
  renderTabelRekap(filter);
}

function renderTabelRekap(filter = '') {
  if (!_rekapDataIndex) {
    muatRekapPegawai(filter);
    return;
  }
  const container = $('rekapCardList');
  const { inputByNama, tambahanByNama, paymentsByNama, pinjamanAktifMap } = _rekapDataIndex;
  const query = String(filter || '')
    .trim()
    .toLocaleLowerCase('id');
  const rows = (
    query
      ? rekapRows.filter((r) => {
          if (r.nama.toLocaleLowerCase('id').includes(query)) return true;
          return (
            inputByNama.get(r.nama)?.searchValues.some((value) => value.includes(query)) || false
          );
        })
      : rekapRows
  ).sort((a, b) => {
    const qtyA = inputByNama.get(a.nama)?.qty || 0;
    const qtyB = inputByNama.get(b.nama)?.qty || 0;
    if (qtyA === 0 && qtyB !== 0) return 1;
    if (qtyA !== 0 && qtyB === 0) return -1;
    return a.nama.localeCompare(b.nama);
  });

  if (!rows.length) {
    container.innerHTML = `
      <div class="rekap-empty">
        <i class="fa-solid fa-inbox"></i>
        <div class="rekap-empty-text">Belum ada data untuk periode ini</div>
      </div>
    `;
    return;
  }

  // Build pinjaman map
  // Summary bar
  let html = ``;

  // Card list
  rows.forEach((r, idx) => {
    const tam = tambahanByNama.get(r.nama) || { items: {}, total: 0 };
    const tamTotal = tam.total;
    const adaTambahan = tamTotal > 0;
    const pinData = pinjamanAktifMap.get(r.nama);
    const sisaPinjaman = pinData ? pinData.total : 0;
    const adaPinjaman = sisaPinjaman > 0;
    const bersihFinal = r.total + tamTotal - r.potongan;

    const q0 = (s) => String(s).replace(/'/g, "\\'");

    // Rincian item: Pekerjaan
    const inputEntry = inputByNama.get(r.nama);
    const _dataRincian = {
      items: inputEntry?.items || [],
      subtotal: inputEntry?.total || 0,
    };
    const totalQty = inputEntry?.qty || 0;
    window._rekapPekerjaanRaw = window._rekapPekerjaanRaw || {};
    window._rekapPekerjaanRaw[idx] = _dataRincian.items;
    let pekerjaanHTML = '';
    if (_dataRincian.items.length > 0) {
      pekerjaanHTML = inputEntry.breakdown
        .map(
          (it) =>
            `<div class="rekap-breakdown-row rekap-breakdown-clickable" data-inline-click="event.stopPropagation(); bukaDetailPekerjaan(${idx}, '${q0(it.jenis || '-')}', ${it.harga || 0}, '${q0(it.brand || '')}', '${q0(it.bagian || '')}', '${q0(it.productionStage || '')}')">
          <span class="rekap-job-copy"><span class="rekap-job-title">${it.jenis || '-'}</span><span class="rekap-job-meta">${it.brand ? it.brand + ' · ' : ''}${it.bagian ? it.bagian + ' · ' : ''}${it.qty || 0} pcs × Rp ${fmt(it.harga)}</span></span>
          <span class="rekap-breakdown-amount">Rp ${fmt(it.jumlah)} <i class="fa-solid fa-chevron-right" style="font-size:10px;color:var(--muted);margin-left:5px;"></i></span>
        </div>`,
        )
        .join('');
    }

    // Rincian item: Tambahan
    let tambahanHTML = '';
    if (tam && tam.items) {
      tambahanHTML = Object.values(tam.items)
        .filter((it) => it.jumlah > 0 || (it.qty > 0 && it.harga > 0))
        .map((it) => {
          const jumlahTampil = it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0);
          return `<div class="rekap-breakdown-row"><span>${it.jenis} <small>(${it.qty} ${(it.satuan || 'HARI').toLowerCase()})</small></span><span class="positive">+Rp ${fmt(jumlahTampil)}</span></div>`;
        })
        .join('');
    }

    // Rincian item: Potongan
    const _potMapRow = paymentsByNama.get(r.nama) || new Map();
    const potonganHTML = [..._potMapRow]
      .map(
        ([jenis, jumlah]) =>
          `<div class="rekap-breakdown-row"><span>${jenis}</span><span class="negative">-Rp ${fmt(jumlah)}</span></div>`,
      )
      .join('');
    const bagian = MASTER.pegawaiData[r.nama]?.bagian || '-';
    const initials = r.nama
      .split(' ')
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();

    // Format amount
    // Format amount: selalu Rupiah penuh
    const amountDisplay = fmt(bersihFinal);

    const q = (s) => String(s).replace(/'/g, "\\'");

    html += `
      <div class="rekap-card ${adaPinjaman ? 'has-pinjaman' : 'no-pinjaman'}" id="rekapCard_${idx}" data-inline-click="toggleCardExpand(${idx})">

        <div class="rekap-card-header">
          <input type="checkbox" class="rekap-select row-check-rekap" value="${q(r.nama)}" data-inline-click="event.stopPropagation(); onCardSelect(this, '${q(r.nama)}')" style="margin-right:4px;">
          <div class="rekap-avatar ${adaPinjaman ? 'pinjaman' : ''}">${initials}</div>
          <div class="rekap-info">
            <div class="rekap-name-row">
              <span class="rekap-name">${r.nama}</span>
              ${adaTambahan ? `<span class="rekap-badge tambahan"><i class="fa-solid fa-plus" style="font-size:7px;"></i> Tambahan</span>` : ''}
              ${adaPinjaman ? `<span class="rekap-badge pinjaman"><i class="fa-solid fa-triangle-exclamation" style="font-size:7px;"></i> Pinjaman</span>` : `<span class="rekap-badge lunas"><i class="fa-solid fa-check" style="font-size:7px;"></i> Lunas</span>`}
            </div>
            <div class="rekap-bagian">${bagian}</div>
          </div>
            <div class="rekap-total-qty" aria-label="Total kuantitas pekerjaan">
              <span class="rekap-total-qty-label">TOTAL QTY</span>
              <span class="rekap-total-qty-value">${fmt(totalQty)}</span>
            </div>
        </div>
        <div class="rekap-summary-row">
          <div class="rekap-amount-main">
            <div class="rekap-amount-row">
              <div class="rekap-amount-label">Pendapatan Kotor</div>
              <div class="rekap-amount-value">Rp ${fmt(r.total + tamTotal)}</div>
            </div>
            <div class="rekap-amount-row">
              <div class="rekap-amount-label">Potongan</div>
              <div class="rekap-amount-value red">${r.potongan > 0 ? '-Rp ' + fmt(r.potongan) : '-'}</div>
            </div>
            <div class="rekap-amount-row">
              <div class="rekap-amount-label">Diterima</div>
              <div class="rekap-amount-value bersih ${bersihFinal < 0 ? 'warning' : ''}">Rp ${amountDisplay}</div>
            </div>
          </div>
          <div class="rekap-expand-hint" style="justify-content:flex-end; padding:0; margin-left:12px; flex-shrink:0;">
            <span>Detail</span>
            <i class="fa-solid fa-chevron-down"></i>
          </div>
        </div>

        <div class="rekap-card-body" id="rekapCardBody_${idx}">
          <div class="rekap-breakdown">
            ${
              pekerjaanHTML
                ? `
            <div class="rekap-breakdown-section">
              <div class="rekap-breakdown-title">Pekerjaan</div>
              ${pekerjaanHTML}
              <div class="rekap-breakdown-row total"><span>Subtotal</span><span>Rp ${fmt(_dataRincian.subtotal)}</span></div>
            </div>`
                : ''
            }
            ${
              tambahanHTML
                ? `
            <div class="rekap-breakdown-section tambahan">
              <div class="rekap-breakdown-title">Tambahan</div>
              ${tambahanHTML}
              <div class="rekap-breakdown-row total"><span>Total</span><span class="positive">+Rp ${fmt(tamTotal)}</span></div>
            </div>`
                : ''
            }
            ${
              potonganHTML
                ? `
            <div class="rekap-breakdown-section potongan">
              <div class="rekap-breakdown-title">Potongan</div>
              ${potonganHTML}
              <div class="rekap-breakdown-row total"><span>Total</span><span class="negative">-Rp ${fmt(r.potongan)}</span></div>
            </div>`
                : ''
            }
          </div>
          <div class="rekap-detail-grid" style="grid-template-columns:1fr;">
            <div class="rekap-detail-item">
              <div class="rekap-detail-label">Pinjaman Sisa</div>
              <div class="rekap-detail-value ${adaPinjaman ? 'negative' : 'positive'}">${adaPinjaman ? 'Rp ' + fmt(sisaPinjaman) : '✓ Lunas'}</div>
            </div>
          </div>

          <div class="rekap-actions">
            <button class="rekap-action-btn" data-inline-click="event.stopPropagation(); bukaTambahanPopup('${q(r.nama)}')">
              <i class="fa-solid fa-circle-plus"></i> Tambahan
            </button>
            ${
              adaPinjaman
                ? `<button class="rekap-action-btn danger" data-inline-click="event.stopPropagation(); bukaBayarForNama('${q(r.nama)}')">
              <i class="fa-solid fa-money-bill-transfer"></i> Bayar
            </button>`
                : `<button class="rekap-action-btn" data-inline-click="event.stopPropagation(); bukaPinjamanForNama('${q(r.nama)}')">
              <i class="fa-solid fa-hand-holding-dollar"></i> Pinjam
            </button>`
            }
            <button class="rekap-action-btn primary" data-inline-click="event.stopPropagation(); bukaSlipGaji('${q(r.nama)}')">
              <i class="fa-solid fa-print"></i> Cetak
            </button>
          </div>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;

  // Sync checkbox state
  const checkAll = $('checkAllRekap');
  if (checkAll) checkAll.checked = false;
}

// ===== TAMBAHKAN FUNGSI BARU =====

// ===== DETAIL PEKERJAAN (koreksi & hapus per-entri, dengan lock periode) =====
function _isPeriodeLewat(tanggalISO) {
  if (!tanggalISO) return true; // data tanpa tanggal valid, amankan: kunci
  const mingguIni = _getMingguISO(new Date());
  return tanggalISO < mingguIni;
}

window.bukaDetailPekerjaan = (idx, jenis, harga, brand = '', bagian = '', productionStage = '') => {
  window._lastDetailCtx = { idx, jenis, harga, brand, bagian, productionStage };
  const raw = (window._rekapPekerjaanRaw && window._rekapPekerjaanRaw[idx]) || [];
  const list = raw
    .filter(
      (it) =>
        (it.jenis || '-') === jenis &&
        (it.harga || 0) === harga &&
        (it.brand || '') === brand &&
        (it.bagian || '') === bagian &&
        (it.productionStage || '') === productionStage,
    )
    .sort((a, b) => (b.tanggalISO || '').localeCompare(a.tanggalISO || ''));
  if (!list.length) {
    showToast('Data tidak ditemukan');
    return;
  }

  const rowsHtml = list
    .map((it) => {
      const lewat = _isPeriodeLewat(it.tanggalISO);
      const tglLabel = it.tanggalISO ? it.tanggalISO.split('-').reverse().join('/') : '-';
      return `<div style="background:var(--card2);border-radius:12px;padding:10px 12px;margin-bottom:8px;border:1px solid var(--muted);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <div style="font-size:11px;font-weight:700;color:var(--muted);"><i class="fa-solid fa-calendar-day" style="margin-right:4px;"></i>${tglLabel}</div>
        <div style="font-size:13px;font-weight:800;color:var(--text);">${it.qty || 0} x Rp${fmt(harga)} = Rp ${fmt(it.jumlah || 0)}</div>
      </div>
      ${it.brand || it.bagian ? `<div style="font-size:10px;color:var(--muted);margin-bottom:8px;">${it.brand || ''}${it.brand && it.bagian ? ' · ' : ''}${it.bagian || ''}</div>` : ''}
      <div style="display:flex;gap:8px;">
        <button ${lewat ? 'disabled' : ''} data-inline-click="window.tutupDetailPekerjaan(); bukaEditQty('${it.id}', ${it.qty || 0}, ${harga})"
          style="flex:1;padding:9px;border-radius:10px;border:1.5px solid ${lewat ? 'var(--muted)' : 'var(--primary)'};background:${lewat ? 'var(--bg2)' : 'var(--primaryDim)'};color:${lewat ? 'var(--muted)' : 'var(--primary3)'};font-size:12px;font-weight:700;font-family:inherit;cursor:${lewat ? 'not-allowed' : 'pointer'};">
          <i class="fa-solid fa-pencil"></i> Koreksi
        </button>
        <button ${lewat ? 'disabled' : ''} data-inline-click="window.hapusPekerjaanItem('${it.id}')"
          style="flex:1;padding:9px;border-radius:10px;border:1.5px solid ${lewat ? 'var(--muted)' : 'var(--red)'};background:${lewat ? 'var(--bg2)' : '#FEE2E2'};color:${lewat ? 'var(--muted)' : 'var(--red)'};font-size:12px;font-weight:700;font-family:inherit;cursor:${lewat ? 'not-allowed' : 'pointer'};">
          <i class="fa-solid fa-trash"></i> Hapus
        </button>
      </div>
      ${lewat ? '<div style="font-size:10px;color:var(--muted);margin-top:7px;text-align:center;"><i class="fa-solid fa-lock"></i>&nbsp;Periode minggu ini sudah lewat, tidak bisa diubah</div>' : ''}
    </div>`;
    })
    .join('');

  const overlay = document.createElement('div');
  overlay.id = 'detailPekerjaanOverlay';
  overlay.style.cssText =
    'position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:99999999;display:flex;align-items:flex-end;justify-content:center;padding:16px;';
  overlay.innerHTML = `<div style="background:var(--card);border-radius:20px;padding:20px;width:100%;max-width:420px;max-height:75vh;overflow-y:auto;">
    <div style="font-size:14px;font-weight:800;color:var(--text);margin-bottom:2px;">${jenis}</div>
    <div style="font-size:10px;font-weight:700;color:var(--muted);letter-spacing:.06em;text-transform:uppercase;margin-bottom:14px;">Rincian per tanggal</div>
    ${rowsHtml}
    <button data-inline-click="window.tutupDetailPekerjaan()" style="width:100%;background:var(--card2);color:var(--muted);border:1.5px solid var(--muted);border-radius:12px;padding:12px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;margin-top:4px;">Tutup</button>
  </div>`;
  document.body.appendChild(overlay);
};

window.tutupDetailPekerjaan = () => {
  const el = document.getElementById('detailPekerjaanOverlay');
  if (el) el.remove();
};

window.hapusPekerjaanItem = (id) => {
  window.bukaConfirm({
    icon: '<i class="fa-solid fa-trash"></i>',
    iconBg: '#FEE2E2',
    iconColor: '#EF4444',
    title: 'Hapus Entri Pekerjaan?',
    msg: 'Entri ini akan dihapus permanen dan tidak bisa dikembalikan.',
    okLabel: 'Ya, Hapus',
    okBg: 'linear-gradient(135deg,#DC2626,#EF4444)',
    callback: async () => {
      showLoading('Menghapus...');
      try {
        await sbDelete(sbDoc(db, COL.input, id));
        _CACHE.input = _CACHE.input.filter((r) => r.id !== id);
        window.tutupDetailPekerjaan();
        showToast('🗑 Entri berhasil dihapus');
        if (currentTab === 'pegawai') muatRekapPegawai();
      } catch (e) {
        showToast('❌ Gagal hapus: ' + e.message);
      } finally {
        hideLoading();
      }
    },
  });
};

window.toggleCardExpand = function (idx) {
  const card = document.getElementById('rekapCard_' + idx);
  const body = document.getElementById('rekapCardBody_' + idx);
  if (!card || !body) return;

  const isOpen = body.classList.contains('open');

  // Close all other cards (accordion style - optional, remove if want multiple open)
  document.querySelectorAll('.rekap-card-body.open').forEach((el) => {
    if (el.id !== 'rekapCardBody_' + idx) {
      el.classList.remove('open');
      el.closest('.rekap-card').classList.remove('open');
    }
  });

  if (isOpen) {
    body.classList.remove('open');
    card.classList.remove('open');
  } else {
    body.classList.add('open');
    card.classList.add('open');
    // Scroll card ke atas agar terlihat dari awal
    setTimeout(() => {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  }
};

window.onCardSelect = function () {
  updateSelectAllUI();
};

function updateSelectAllUI() {
  const allChecked = document.querySelectorAll('.row-check-rekap:checked').length;
  const total = document.querySelectorAll('.row-check-rekap').length;
  ['checkAllRekap', 'checkAllRekapCard'].forEach((id) => {
    const el = $(id);
    if (el) {
      el.checked = allChecked === total && total > 0;
      el.indeterminate = allChecked > 0 && allChecked < total;
    }
  });
  // Update label cetak
  const label = $('cetakMassalLabel');
  if (label) label.textContent = allChecked > 0 ? `Cetak (${allChecked})` : 'Cetak';
  // Update counter di bar Pilih Semua
  const countEl = $('selectAllCount');
  if (countEl) countEl.textContent = allChecked > 0 ? `${allChecked} dipilih` : '';
}

window.masukModePilih = function () {
  // Uncheck semua dulu
  document.querySelectorAll('.row-check-rekap').forEach((el) => {
    el.checked = false;
  });
  // Aktifkan mode pilih
  $('rekapCardList').classList.add('mode-pilih');
  $('rekapPage').classList.add('mode-pilih');
  // Toggle tombol
  $('btnModePilih').style.display = 'none';
  $('btnBatalPilih').style.display = 'flex';
  $('btnCetakMassal').style.display = 'flex';
  const _btnTM2 = $('btnThermalMassal');
  if (_btnTM2) _btnTM2.style.display = 'flex';
  const label = $('cetakMassalLabel');
  if (label) label.textContent = 'Cetak';
  // Tampilkan bar Pilih Semua
  const bar = $('selectAllBar');
  if (bar) bar.style.display = 'flex';
  const cAll = $('checkAllRekapCard');
  if (cAll) {
    cAll.checked = false;
    cAll.indeterminate = false;
  }
  const countEl = $('selectAllCount');
  if (countEl) countEl.textContent = '';
};

window.batalModePilih = function () {
  document.querySelectorAll('.row-check-rekap').forEach((el) => {
    el.checked = false;
  });
  $('rekapCardList').classList.remove('mode-pilih');
  $('rekapPage').classList.remove('mode-pilih');
  $('btnModePilih').style.display = 'flex';
  $('btnBatalPilih').style.display = 'none';
  $('btnCetakMassal').style.display = 'none';
  const _btnTM3 = $('btnThermalMassal');
  if (_btnTM3) _btnTM3.style.display = 'none';
  // Sembunyikan bar Pilih Semua
  const bar = $('selectAllBar');
  if (bar) bar.style.display = 'none';
};

window.bukaBayarForNama = function (nama) {
  // Buka popup dulu (akan reset form & isi dropdown)
  window.bukaBayar();
  // Setelah popup dibuka & dropdown diisi, baru pre-select nama
  requestAnimationFrame(() => {
    $('bayar_nama').value = nama;
    window.onBayarNama();
  });
};

window.bukaPinjamanForNama = function (nama) {
  window.bukaPinjaman();
  // Pre-select nama di popup pinjaman (dipanggil SETELAH bukaPinjaman
  // supaya tidak ditimpa ulang oleh reset default-nya)
  $('pin_nama').value = nama;
  window.onPinNama();
};

window.toggleCheckAllRekap = function (cb) {
  document.querySelectorAll('.row-check-rekap').forEach((el) => (el.checked = cb.checked));
  // Sinkronkan pasangan checkbox "pilih semua" lainnya (tabel & card pakai id berbeda)
  const other = $(cb.id === 'checkAllRekap' ? 'checkAllRekapCard' : 'checkAllRekap');
  if (other) other.checked = cb.checked;
  updateSelectAllUI();
};

function muatRekapPinjaman() {
  const sampai = _getISO('rekapAkhir');
  rekapPinRows = getRekapPinjamanLocal(sampai).filter((r) => r.sisa > 0);
  renderTabelPinjaman();
}

function renderTabelPinjaman(filter = '') {
  const tbody = $('tbodyPinjaman');
  const rows = filter
    ? rekapPinRows.filter((r) => r.nama.toLowerCase().includes(filter.toLowerCase()))
    : rekapPinRows;

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:var(--muted);padding:20px;font-size:13px">Tidak ada pinjaman aktif</td></tr>`;
    return;
  }

  const q = (s) => String(s).replace(/'/g, "\\'");

  tbody.innerHTML = rows
    .map((r) => {
      return `<tr>
      <td class="nama-cell" style="font-weight:700;font-size:11px;word-break:break-word;">${r.nama}</td>
      <td style="font-size:10px;font-weight:700;color:var(--primary3);word-break:break-word;line-height:1.3;">${
        r.jenis && r.jenis !== '-'
          ? (() => {
              const arr = r.jenis.split(', ');
              return arr.length === 1
                ? arr[0]
                : `<span style="display:inline-block;background:var(--primaryDim);border-radius:6px;padding:2px 6px;">${arr.length} jenis</span>`;
            })()
          : '-'
      }</td>
      <td style="font-weight:600;font-size:11px;">${fmt(r.pinjaman)}</td>
      <td style="color:var(--green);font-weight:600;font-size:11px;">${r.bayar > 0 ? fmt(r.bayar) : '-'}</td>
      <td style="color:var(--red);font-weight:700;font-size:11px;">${fmt(r.sisa)}</td>
      <td style="padding:5px 3px;text-align:center;">
        <button data-inline-click="bukaEditBayar('${q(r.nama)}')" title="Edit"
          style="width:30px;height:30px;background:var(--primaryDim);border:none;border-radius:9px;cursor:pointer;color:var(--primary3);font-size:13px;display:inline-flex;align-items:center;justify-content:center;">
          <i class="fa-solid fa-pen-to-square"></i>
        </button>
      </td>
    </tr>`;
    })
    .join('');
}

// ===== EDIT BAYAR — POPUP LIST =====

let _editBayarCurrentNama = '';
let _editBayarCurrentId = '';

window.bukaEditBayar = (nama) => {
  const bayarList = _CACHE.bayar
    .filter((b) => b.nama === nama && !b.luarGaji)
    .sort((a, b) => b.tanggalISO.localeCompare(a.tanggalISO));

  _editBayarCurrentNama = nama;

  $('editBayarNama').textContent = nama;

  const body = $('editBayarBody');

  // Hitung sisa pinjaman saat ini
  const pinjamanData = getRekapPinjamanPerJenisLocal(nama);
  const totalSisa = pinjamanData.reduce((sum, p) => sum + p.sisa, 0);

  let html = '';

  // Info sisa
  html += `<div class="edit-bayar-sisa-info">
    <span class="edit-bayar-sisa-label">Sisa Pinjaman Saat Ini</span>
    <span class="edit-bayar-sisa-val">Rp ${fmt(totalSisa)}</span>
  </div>`;

  if (!bayarList.length) {
    // Belum ada pembayaran — tampilkan empty state
    html += `<div class="edit-bayar-empty">
      <i class="fa-solid fa-receipt"></i>
      <div class="edit-bayar-empty-text">Belum ada pembayaran untuk diedit</div>
    </div>`;
  } else {
    // List pembayaran — HANYA Edit Nominal
    html += bayarList
      .map(
        (b) => `
      <div class="edit-bayar-item">
        <div class="edit-bayar-header">
          <div>
            <div class="edit-bayar-jenis">${b.jenisPinjaman || 'Pinjaman'}</div>
            <div class="edit-bayar-tanggal">${b.tanggal || '-'} • ${b.tanggalISO || ''}</div>
          </div>
          <div class="edit-bayar-nominal">Rp ${fmt(b.bayar || 0)}</div>
        </div>
        <div class="edit-bayar-actions">
          <button data-inline-click="bukaEditNominalBayar('${b.id}', ${b.bayar || 0}, ${totalSisa + (b.bayar || 0)})"
            class="edit-bayar-btn edit-bayar-btn-edit" style="grid-column: 1 / -1;">
            <i class="fa-solid fa-pen"></i> Edit Nominal
          </button>
        </div>
      </div>
    `,
      )
      .join('');
  }

  // Zona berbahaya — hapus pinjaman
  html += `<div style="margin-top:18px;padding-top:14px;border-top:1.5px dashed var(--muted);">
    <button data-inline-click="tutupPopup('editBayarPopup'); setTimeout(() => hapusPinjamanRekap('${nama.replace(/'/g, "\\'")}'), 200);"
      class="edit-bayar-btn edit-bayar-btn-hapus" style="width:100%;">
      <i class="fa-solid fa-trash"></i> Hapus Pinjaman
    </button>
  </div>`;

  body.innerHTML = html;

  // Show popup
  bukaPopup('editBayarPopup');
};

// ===== EDIT NOMINAL BAYAR — INLINE POPUP =====

window.bukaEditNominalBayar = (id, currentBayar, sisaSebelumBayar) => {
  _editBayarCurrentId = id;

  const sisa = sisaSebelumBayar - currentBayar;

  $('editNominalSubtitle').textContent = 'Ubah jumlah pembayaran';
  $('editNominalSisa').textContent = fmt(sisa + currentBayar); // Sisa sebelum bayar ini
  $('editNominalInput').value = currentBayar;
  $('editNominalDisplay').value = currentBayar > 0 ? 'Rp ' + fmt(currentBayar) : '';
  $('editNominalHint').innerHTML = `
    Nominal saat ini: <b>Rp ${fmt(currentBayar)}</b><br>
    <span style="color: var(--muted);">Input 0 untuk membatalkan pembayaran</span>
  `;

  // Show popup
  bukaPopup('editNominalBayarPopup');
};

window.simpanEditNominalBayar = async () => {
  const newNominal = parseInt($('editNominalInput').value);

  // Bisa 0 untuk hapus pembayaran
  if (isNaN(newNominal) || newNominal < 0) {
    showToast('⚠ Nominal tidak valid');
    return;
  }

  if (!_editBayarCurrentId) {
    showToast('❌ ID tidak valid');
    return;
  }

  // Jangan percaya batas dari UI saja. Hitung ulang sisa dari data terbaru
  // agar nominal edit tidak bisa membuat pembayaran melebihi pokok pinjaman.
  const pembayaranSaatIni = _CACHE.bayar.find((b) => b.id === _editBayarCurrentId);
  if (!pembayaranSaatIni) {
    showToast('❌ Data pembayaran sudah tidak ditemukan');
    return;
  }
  const jenis = pembayaranSaatIni.jenisPinjaman || '(lainnya)';
  const totalPinjamanJenis = _CACHE.pinjaman
    .filter((p) => p.nama === pembayaranSaatIni.nama && (p.jenis || '(lainnya)') === jenis)
    .reduce((sum, p) => sum + Number(p.nominal || 0), 0);
  const pembayaranLain = _CACHE.bayar
    .filter(
      (b) =>
        b.id !== _editBayarCurrentId &&
        b.nama === pembayaranSaatIni.nama &&
        (b.jenisPinjaman || '(lainnya)') === jenis,
    )
    .reduce((sum, b) => sum + Number(b.bayar || 0), 0);
  const maksimum = Math.max(0, totalPinjamanJenis - pembayaranLain);
  if (newNominal > maksimum) {
    showToast('⚠ Nominal melebihi sisa pinjaman (maks. Rp ' + fmt(maksimum) + ')');
    return;
  }

  const btn = $('btnSimpanEditNominal');
  btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span>Menyimpan...</span>';
  btn.disabled = true;

  showLoading('Menyimpan perubahan...');

  try {
    if (newNominal === 0) {
      // Kalau 0, hapus pembayaran
      await sbDelete(sbDoc(db, COL.bayar, _editBayarCurrentId));
      _CACHE.bayar = _CACHE.bayar.filter((b) => b.id !== _editBayarCurrentId);
      showToast('🗑 Pembayaran dibatalkan (nominal di 0 kan)');
    } else {
      // Kalau > 0, update nominal
      await sbUpdate(sbDoc(db, COL.bayar, _editBayarCurrentId), {
        bayar: newNominal,
        updatedAt: sbTimestamp(),
      });
      pembayaranSaatIni.bayar = newNominal;
      pembayaranSaatIni.updatedAt = sbTimestamp();
      showToast('✅ Pembayaran berhasil diupdate');
    }

    const adaLunas = await _autoHapusPinjamanLunas(_editBayarCurrentNama);
    if (adaLunas) showToast('✅ Pinjaman sudah lunas');

    window.tutupPopup('editNominalBayarPopup');

    // Refresh list
    setTimeout(() => {
      // Cek masih ada bayar?
      const sisaBayar = _CACHE.bayar.filter((b) => b.nama === _editBayarCurrentNama && !b.luarGaji);
      if (adaLunas || (sisaBayar.length === 0 && newNominal === 0)) {
        // Kalau pinjaman sudah lunas, atau semua bayar dihapus (nominal di-0-kan), tutup popup edit
        window.tutupPopup('editBayarPopup');
      } else {
        window.bukaEditBayar(_editBayarCurrentNama);
      }
      muatRekapPinjaman();
      muatRekapPegawai();
    }, 300);
  } catch (e) {
    showToast('❌ Gagal: ' + e.message);
  } finally {
    hideLoading();
    btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i><span>Simpan Perubahan</span>';
    btn.disabled = false;
  }
};

window.filterRekap = (q) => {
  if (currentTab === 'pegawai') renderTabelRekap(q);
  else renderTabelPinjaman(q);
};
// (dihapus: definisi window.toggleCheckAllRekap ganda yang menimpa versi lengkap di atas —
//  versi lengkap ada di baris ~8086, sudah termasuk sync pasangan checkbox + updateSelectAllUI())

window.bukaTambahanPopup = (nama) => {
  nama = nama || _rcNamaAktif;
  if (!nama) {
    showToast('Nama pegawai tidak ditemukan!');
    return;
  }
  _rcNamaAktif = nama;

  const peg = MASTER.pegawaiData[nama] || { bagian: '' };
  const bagian = (peg.bagian || '').trim();
  $('tamNama').textContent = nama;
  $('tamBagian').textContent = bagian;
  const allItems = MASTER.tambahanItemList || [];
  const items = allItems.filter((t) => !t.bagian || t.bagian === bagian || bagian === '');
  const container = $('tamItemRows');
  const emptyMsg = $('tamEmptyMsg');
  if (!items.length) {
    container.innerHTML = '';
    emptyMsg.style.display = 'block';
  } else {
    emptyMsg.style.display = 'none';
    window._tamValues = {};
    const saved = _rcTambahan[nama] || {};
    const savedItems = saved.items || {};
    container.innerHTML = items
      .map((t, i) => {
        const key = _tamKey(t);
        const qty = savedItems[key] ? savedItems[key].qty : '';
        window._tamValues[i] = qty !== '' ? qty : 0;
        const harga = t.harga || 0;
        const satuan = (t.satuan || 'HARI').toLowerCase();
        const ph = harga > 0 ? `qty... (@ ${fmt(harga)})` : 'qty... (⚠ harga 0)';
        const fs = t.jenis.length > 14 ? '11px' : '13px';
        return `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;align-items:center;">
            <div style="background:linear-gradient(135deg, var(--primary3), var(--primary));color:#fff;border-radius:12px;padding:12px 10px;text-align:center;">
              <div style="font-size:${fs};font-weight:800;letter-spacing:.03em;line-height:1.2;">${t.jenis}</div>
              <div style="font-size:9px;font-weight:600;opacity:.8;margin-top:3px;">Rp ${fmt(harga)}/${satuan}</div>
            </div>
            <div class="popup-input-trigger" data-inline-click="bukaNumpadGenTam(${i})" style="margin-top:0;">
              <input type="text" id="tamItem_${i}" data-idx="${i}" readonly
                placeholder="${ph}" inputmode="none"
                class="popup-input-no-keyboard"
                style="font-size:13px;padding:13px 14px;border-radius:12px;cursor:pointer;"
                value="${qty !== '' ? qty + ' ' + satuan : ''}">
            </div>
          </div>`;
      })
      .join('');
  }
  window._tamCurrentItems = items;
  window.hitungTotalTambahan();
  $('tambahanPopup').classList.add('active');

  // Keyboard push-up handler untuk tambahanPopup
  const card = document.querySelector('#tambahanPopup .rc-card');
  if (card && window.visualViewport) {
    const _tamVpHandler = () => {
      const kbH = window.innerHeight - window.visualViewport.height;
      if (kbH > 80) {
        card.style.transform = `translateY(-${kbH}px)`;
        const activeEl = document.activeElement;
        if (activeEl && activeEl.tagName === 'INPUT')
          setTimeout(() => activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      } else {
        card.style.transform = '';
      }
    };
    window.visualViewport.addEventListener('resize', _tamVpHandler);
    window.visualViewport.addEventListener('scroll', _tamVpHandler);
    $('tambahanPopup')._removeTamVp = () => {
      window.visualViewport.removeEventListener('resize', _tamVpHandler);
      window.visualViewport.removeEventListener('scroll', _tamVpHandler);
      card.style.transform = '';
    };
  }
};

window._tamValues = {}; // {index: qty}

window.hitungTotalTambahan = () => {
  const items = window._tamCurrentItems || [];
  let total = 0;
  items.forEach((t, i) => {
    let qty = parseInt(window._tamValues[i] ?? 0) || 0;
    // ✅ FIX 6: Validasi qty
    if (qty < 0) {
      qty = 0;
      window._tamValues[i] = 0;
    }
    const _sat = (t.satuan || 'HARI').toUpperCase();
    if (_sat === 'HARI' && qty > 31) {
      qty = 31;
      window._tamValues[i] = 31;
      showToast('⚠ Maksimal 31 hari!');
    }
    if (!Number.isInteger(qty)) {
      qty = Math.floor(qty);
      window._tamValues[i] = qty;
    }
    total += qty * (t.harga || 0);
  });
  const el = $('tamTotalDisplay');
  if (total > 0) {
    el.textContent = 'Rp ' + fmt(total);
    el.style.color = 'var(--primary3)';
    el.style.fontWeight = '800';
  } else {
    el.textContent = 'nominal...';
    el.style.color = 'var(--muted)';
    el.style.fontWeight = '700';
  }
};

// FIX: sebelumnya Tambahan yang ditambahkan lewat tombol "+ Tambahan" di
// kartu Rekap SELALU disimpan dengan tanggal HARI INI (new Date()), bukan
// tanggal dari periode yang sedang dibuka di Rekap. Akibatnya kalau admin
// membuka "Rekap Minggu Lalu" lalu menambahkan Tambahan di sana, datanya
// malah tersimpan dengan tanggalISO minggu INI — jadi waktu rekap minggu
// lalu dibuka lagi, Tambahan itu sudah tidak kelihatan (ke-filter keluar
// dari rentang tanggal minggu lalu oleh getTambahanLocal). Sekarang kita
// pakai tanggal SAMPAI dari periode Rekap yang sedang aktif sebagai
// tanggal Tambahan, supaya datanya tetap berada di periode yang sedang
// dilihat saat disimpan.
function _tambahanTargetDate() {
  const iso = _getISO('rekapAkhir');
  if (iso) {
    const d = new Date(iso + 'T12:00:00');
    if (!isNaN(d.getTime())) return d;
  }
  return new Date();
}

window.simpanTambahanRincian = async () => {
  const nama = _rcNamaAktif;
  if (!nama) {
    showToast('Error: nama pegawai tidak ditemukan');
    return;
  }
  const saveBtn = document.querySelector(
    '#tambahanPopup button[onclick="simpanTambahanRincian()"]',
  );
  if (saveBtn && saveBtn.disabled) return;
  // FIX 8: Konfirmasi jika sudah ada data
  const existingTam = _rcTambahan[nama];
  if (existingTam && existingTam.total > 0) {
    const tamTgl = existingTam._tanggalISO || '';
    const targetISO = _localISODate(_tambahanTargetDate());
    if (tamTgl === targetISO) {
      window.bukaConfirm({
        icon: '<i class="fa-solid fa-triangle-exclamation"></i>',
        iconBg: '#FEF3C7',
        iconColor: '#D97706',
        title: 'Ganti Data Tambahan?',
        msg: `${nama} sudah punya tambahan pada periode ini (Rp ${fmt(existingTam.total)}). Ganti?`,
        okLabel: 'Ya, Ganti',
        okBg: 'linear-gradient(135deg, #1A56DB, #4B8EF8)',
        callback: () => _lanjutSimpanTambahanRincian(nama, saveBtn),
      });
      return;
    }
  }
  _lanjutSimpanTambahanRincian(nama, saveBtn);
};

async function _lanjutSimpanTambahanRincian(nama, saveBtn) {
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.style.opacity = '0.5';
  }
  const items = window._tamCurrentItems || [];
  let total = 0;
  const savedItems = {};
  items.forEach((t, i) => {
    const qty = parseInt(window._tamValues[i] ?? 0) || 0;
    if (qty > 0 && (t.harga || 0) === 0) {
      showToast(`⚠ Harga "${t.jenis}" belum diset!`);
    }
    const jumlah = qty * (t.harga || 0);
    total += jumlah;
    if (qty > 0) {
      const key = _tamKey(t);
      savedItems[key] = {
        jenis: t.jenis,
        harga: t.harga || 0,
        qty,
        jumlah,
        satuan: t.satuan || 'HARI',
      };
    }
  });
  const _targetDate = _tambahanTargetDate();
  const _todayISO = _localISODate(_targetDate);
  const _todayWeekId = _getWeekId(_targetDate);
  showLoading('Menyimpan data...');
  try {
    // ✅ FIX 5: Simpan ke Supabase DULU, baru update local state
    // Set sementara agar _saveTambahanDinamisFB bisa baca items
    _rcTambahan[nama] = { items: savedItems, total, _tanggalISO: _todayISO, _weekId: _todayWeekId };
    const saved = await _saveTambahanDinamisFB(nama);
    if (saved) {
      // ✅ Konfirmasi local state hanya jika Supabase sukses
      _rcTambahan[nama] = {
        items: savedItems,
        total,
        _tanggalISO: _todayISO,
        _weekId: _todayWeekId,
      };
      _saveTambahanToSession();
      hideLoading();
      showToast(total > 0 ? '✅ Data tersimpan!' : '✅ Tersimpan (total Rp 0)');
    } else {
      // Rollback local state jika Supabase gagal
      delete _rcTambahan[nama];
      hideLoading();
    }
  } catch (e) {
    // Rollback local state jika exception
    delete _rcTambahan[nama];
    hideLoading();
    showToast('❌ Error: ' + e.message);
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.style.opacity = '';
    }
    return;
  }
  if (saveBtn) {
    saveBtn.disabled = false;
    saveBtn.style.opacity = '';
  }
  if ($('tambahanPopup')._removeTamVp) $('tambahanPopup')._removeTamVp();
  $('tambahanPopup').classList.remove('active');
  muatRekapPegawai();
  window.loadDashboardDana();
}

async function _saveTambahanDinamisFB(nama) {
  if (!nama || !_rcTambahan[nama]) return false;
  try {
    // FIX: dulu selalu pakai new Date() (hari ini), sekarang pakai tanggal
    // yang sudah disiapkan di _rcTambahan[nama]._tanggalISO (mengikuti
    // periode Rekap yang sedang aktif — lihat _tambahanTargetDate()),
    // supaya Tambahan tidak "pindah" ke minggu berjalan saat disimpan
    // dari layar Rekap periode lama.
    const _tglSimpan = (tam) =>
      tam && tam._tanggalISO ? new Date(tam._tanggalISO + 'T12:00:00') : new Date();
    const targetDate = _tglSimpan(_rcTambahan[nama]);
    const docId = `${nama.replace(/\s+/g, '_')}_${_localISODate(targetDate)}`;
    const tam = _rcTambahan[nama];
    const payload = {
      nama,
      total: tam.total || 0,
      tanggal: targetDate,
      tanggalISO: _localISODate(targetDate),
      weekId: _getWeekId(targetDate),
      updatedAt: sbTimestamp(),
      itemsJSON: JSON.stringify(tam.items || {}),
    };
    const items = tam.items || {};
    const _findQty = (jenis) => {
      const e = Object.entries(items).find(([k]) => k.toUpperCase().endsWith('|' + jenis));
      return e ? e[1].qty || 0 : 0;
    };
    const _findJumlah = (jenis) => {
      const e = Object.entries(items).find(([k]) => k.toUpperCase().endsWith('|' + jenis));
      return e ? e[1].jumlah || 0 : 0;
    };
    payload.hariMakan = _findQty('UANG MAKAN');
    payload.jumlahMakan = _findJumlah('UANG MAKAN');
    payload.hariMakanMinggu = _findQty('UANG MAKAN MINGGU');
    payload.jumlahMakanMinggu = _findJumlah('UANG MAKAN MINGGU');
    payload.hariLembur = _findQty('LEMBUR');
    payload.jumlahLembur = _findJumlah('LEMBUR');
    payload.hariBonus = _findQty('BONUS');
    payload.jumlahBonus = _findJumlah('BONUS');
    await sbUpsert(sbDoc(db, 'tambahan', docId), payload, { merge: true });
    // Realtime biasanya langsung memperbarui cache, tetapi sinkronkan juga
    // cache lokal agar rekap/slip tidak terlambat berubah setelah tombol Simpan.
    const idx = _tambahanRecords.findIndex(
      (r) => r.nama === nama && r.tanggalISO === payload.tanggalISO,
    );
    if (idx >= 0) _tambahanRecords[idx] = payload;
    else _tambahanRecords.push(payload);
    return true;
  } catch (e) {
    console.error('❌ Gagal simpan tambahan:', e);
    showToast('⚠️ Gagal simpan ke database: ' + e.message);
    return false;
  }
}

window.bukaSlipGaji = (nama) => {
  const dari = _getISO('rekapMulai');
  const sampai = _getISO('rekapAkhir');
  const data = getRincianLocal(nama, dari, sampai);

  if (!data.items.length && data.potongan === 0) {
    showToast('Tidak ada data untuk dicetak!');
    return;
  }

  // Header
  $('slipNama').textContent = nama;
  $('slipBagian').textContent = data.bagian || '-';
  $('slipPeriode').textContent =
    'Periode: ' + (_tgl.rekapMulai || '--') + ' — ' + (_tgl.rekapAkhir || '--');

  let totalPekerjaan = 0;
  let totalTambahan = 0;
  let totalPotongan = 0;

  // === PEKERJAAN ===
  const pekerjaanContainer = $('slipPekerjaanList');
  pekerjaanContainer.innerHTML = '';

  if (data.items.length > 0) {
    // Merge same jenis+harga
    const merged = {};
    data.items.forEach((r) => {
      const key =
        (r.bagian || '-') +
        '||' +
        (r.productionStage || '-') +
        '||' +
        (r.brand || '-') +
        '||' +
        (r.jenis || '-') +
        '||' +
        (r.harga || 0);
      if (!merged[key])
        merged[key] = {
          bagian: r.bagian,
          productionStage: r.productionStage,
          brand: r.brand,
          jenis: r.jenis,
          harga: r.harga,
          qty: 0,
          jumlah: 0,
          tanggals: [],
        };
      merged[key].qty += r.qty || 0;
      merged[key].jumlah += r.jumlah || 0;
      if (r.tanggalISO) merged[key].tanggals.push(r.tanggalISO);
    });

    Object.values(merged).forEach((p) => {
      totalPekerjaan += p.jumlah;
      const tgl = p.tanggals.length > 0 ? p.tanggals[0].split('-').reverse().join('/') : '';
      const row = document.createElement('div');
      row.className = 'slip-item';
      row.innerHTML = `
        <div class="slip-item-left">
          <div class="slip-item-name">${p.jenis || '-'}</div>
          <div class="slip-item-meta">${p.brand ? 'Brand: ' + p.brand + ' • ' : ''}${p.bagian ? 'Bagian: ' + p.bagian + ' • ' : ''}${p.qty} pcs × Rp ${fmt(p.harga)}${tgl ? ' • ' + tgl : ''}</div>
        </div>
        <div class="slip-item-right">
          <div class="slip-item-amt">Rp ${fmt(p.jumlah)}</div>
        </div>
      `;
      pekerjaanContainer.appendChild(row);
    });
  }

  $('slipSubPekerjaan').textContent = 'Rp ' + fmt(totalPekerjaan);

  // === TAMBAHAN ===
  const tam = getTambahanLocal(nama, dari, sampai);
  const secTambahan = $('slipSecTambahan');

  if (tam.total > 0) {
    const _tamFromItemsSlip = tam.items
      ? Object.values(tam.items).reduce(
          (s, it) => s + (it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0)),
          0,
        )
      : 0;
    const _tamTotalSlip = tam.total > 0 ? tam.total : _tamFromItemsSlip;
    if (_tamTotalSlip > 0) {
      secTambahan.style.display = '';
      const tambahanContainer = $('slipTambahanList');
      tambahanContainer.innerHTML = '';

      if (tam.items) {
        Object.values(tam.items).forEach((it) => {
          const jumlahIt = it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0);
          if (jumlahIt > 0) {
            totalTambahan += jumlahIt;
            const row = document.createElement('div');
            row.className = 'slip-item';
            row.innerHTML = `
            <div class="slip-item-left">
              <div class="slip-item-name">${it.jenis}</div>
              <div class="slip-item-meta">${it.qty} ${(it.satuan || 'HARI').toLowerCase()} × Rp ${fmt(it.harga)}</div>
            </div>
            <div class="slip-item-right">
              <div class="slip-item-amt g">+ Rp ${fmt(jumlahIt)}</div>
            </div>
          `;
            tambahanContainer.appendChild(row);
          }
        });
      }
      if (totalTambahan === 0 && _tamTotalSlip > 0) totalTambahan = _tamTotalSlip;
      $('slipSubTambahan').textContent = '+ Rp ' + fmt(totalTambahan);
    } else {
      secTambahan.style.display = 'none';
    }
  } else {
    secTambahan.style.display = 'none';
  }

  // === SUBTOTAL KOTOR (Pekerjaan + Tambahan, sebelum Potongan) ===
  const totalKotorSementara = totalPekerjaan + totalTambahan;
  const subKotorWrap = $('slipSubKotorWrap');

  // === POTONGAN ===
  const allBayar = _CACHE.bayar.filter((b) => {
    if (b.nama !== nama) return false;
    if (b.luarGaji) return false;
    if (dari && b.tanggalISO < dari) return false;
    if (sampai && b.tanggalISO > sampai) return false;
    return true;
  });

  const secPotongan = $('slipSecPotongan');
  if (allBayar.length > 0) {
    secPotongan.style.display = '';
    subKotorWrap.style.display = '';
    $('slipSubKotor').textContent = 'Rp ' + fmt(totalKotorSementara);
    const potonganContainer = $('slipPotonganList');
    potonganContainer.innerHTML = '';

    const pinjamanMap = {};
    allBayar.forEach((b) => {
      const jenis = b.jenisPinjaman || 'Pinjaman';
      if (!pinjamanMap[jenis]) pinjamanMap[jenis] = 0;
      pinjamanMap[jenis] += b.bayar || 0;
    });

    Object.entries(pinjamanMap).forEach(([jenis, jumlah]) => {
      totalPotongan += jumlah;
      const row = document.createElement('div');
      row.className = 'slip-item';
      row.innerHTML = `
        <div class="slip-item-left">
          <div class="slip-item-name">${jenis}</div>
        </div>
        <div class="slip-item-right">
          <div class="slip-item-amt r">- Rp ${fmt(jumlah)}</div>
        </div>
      `;
      potonganContainer.appendChild(row);
    });
    $('slipSubPotongan').textContent = '- Rp ' + fmt(totalPotongan);
  } else {
    secPotongan.style.display = 'none';
    subKotorWrap.style.display = 'none';
  }

  // === TOTAL BERSIH ===
  // SISTEM AKUMULASI: Total Pekerjaan + Tambahan - Potongan
  const totalKotor = totalPekerjaan + totalTambahan;
  const totalBersih = totalKotor - totalPotongan;

  $('slipTotalBersih').textContent = 'Rp ' + fmt(totalBersih);

  let detailParts = [];
  if (totalPekerjaan > 0) detailParts.push('Pekerjaan Rp ' + fmt(totalPekerjaan));
  if (totalTambahan > 0) detailParts.push('+ Tambahan Rp ' + fmt(totalTambahan));
  if (totalPotongan > 0) detailParts.push('- Potongan Rp ' + fmt(totalPotongan));
  $('slipTotalDetail').textContent = detailParts.join(' • ');

  // Footer date
  const now = new Date();
  $('slipFooterDate').textContent =
    'Dicetak: ' +
    fmtTgl(now) +
    ' ' +
    String(now.getHours()).padStart(2, '0') +
    ':' +
    String(now.getMinutes()).padStart(2, '0');

  bukaPopup('slipPopup');
};

window.tutupSlip = () => window.tutupPopup('slipPopup');

function _buatBarisPekerjaanSlip(items) {
  const merged = new Map();
  items.forEach((item) => {
    const key = JSON.stringify([
      item.bagian || '-',
      item.productionStage || '-',
      item.brand || '-',
      item.jenis || '-',
      item.harga || 0,
    ]);
    if (!merged.has(key)) {
      merged.set(key, {
        bagian: item.bagian,
        brand: item.brand,
        jenis: item.jenis,
        harga: item.harga,
        qty: 0,
        jumlah: 0,
      });
    }
    const row = merged.get(key);
    row.qty += item.qty || 0;
    row.jumlah += item.jumlah || 0;
  });

  return [...merged.values()]
    .map((item) => {
      const meta = [item.brand, item.bagian].filter(Boolean).join('- ');
      return `<tr><td style="text-align:left;padding-left:4px;">${meta ? `<span class="print-job-meta">${meta}</span>` : ''}<span class="print-job-name">${item.jenis || '-'}</span></td><td>${item.qty || 0}</td><td>${fmt(item.harga)}</td><td>${fmt(item.jumlah)}</td></tr>`;
    })
    .join('');
}

window.cetakSlip = () => {
  const nama = $('slipNama').textContent;
  const bagian = $('slipBagian').textContent;
  const periode = $('slipPeriode').textContent;

  // Ambil data dari elemen slip popup yang baru
  const dari = _getISO('rekapMulai');
  const sampai = _getISO('rekapAkhir');
  const data = getRincianLocal(nama, dari, sampai);

  const rows = _buatBarisPekerjaanSlip(data.items);

  const subtot = $('slipSubPekerjaan').textContent;

  // Ambil tambahan
  const tam = getTambahanLocal(nama, dari, sampai);
  let tamHTMLCetak = '';
  let tamTotal = 0;
  if (tam) {
    const _tamFromItems = tam.items
      ? Object.values(tam.items).reduce(
          (s, it) => s + (it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0)),
          0,
        )
      : 0;
    tamTotal = tam.total > 0 ? tam.total : _tamFromItems;
    if (tamTotal > 0 && tam.items) {
      Object.values(tam.items).forEach((it) => {
        const jumlahIt = it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0);
        if (jumlahIt > 0) {
          tamHTMLCetak += `<div class="ln grn"><span>↳ ${it.jenis} (${it.qty} ${(it.satuan || 'HARI').toLowerCase()})</span><span>+ ${fmt(jumlahIt)}</span></div>`;
        }
      });
    }
    if (tamTotal > 0 && !tamHTMLCetak)
      tamHTMLCetak = `<div class="ln grn"><span>+ Tambahan</span><span>+ ${fmt(tamTotal)}</span></div>`;
  }

  // Ambil potongan
  const allBayar = _CACHE.bayar.filter((b) => {
    if (b.nama !== nama) return false;
    if (b.luarGaji) return false;
    if (dari && b.tanggalISO < dari) return false;
    if (sampai && b.tanggalISO > sampai) return false;
    return true;
  });

  let pinjHTMLCetak = '';
  const pinjamanMap = {};
  allBayar.forEach((b) => {
    const jenis = b.jenisPinjaman || 'Pinjaman';
    if (!pinjamanMap[jenis]) pinjamanMap[jenis] = 0;
    pinjamanMap[jenis] += b.bayar || 0;
  });
  Object.entries(pinjamanMap).forEach(([jenis, jumlah]) => {
    pinjHTMLCetak += `<div class="pt-detail"><span>${jenis}</span><span>- ${fmt(jumlah)}</span></div>`;
  });

  const totalPotongan = allBayar.reduce((s, b) => s + (b.bayar || 0), 0);
  const totalKotor = data.subtotal + tamTotal;
  const totalBersihVal = totalKotor - totalPotongan;
  const subKotorHTML =
    totalPotongan > 0
      ? `<div class="ln sub" style="background:#EEF2FF;border-top:none;margin-top:2px;padding:5px 4px;border-radius:4px;"><span>Subtotal (Sebelum Potongan)</span><span>${fmt(totalKotor)}</span></div>`
      : '';

  const html = _buatHtmlSlip(
    nama,
    bagian,
    periode,
    rows,
    subtot,
    pinjHTMLCetak,
    'Rp ' + fmt(totalBersihVal),
    tamHTMLCetak,
    tamTotal,
    pinjHTMLCetak,
    subKotorHTML,
  );
  _cetakSlipInPage(html);
};

// Stub awal agar _printMassalViaWindow tersedia sebelum cetakMassal dipanggil
window._printMassalViaWindow = function () {
  showToast('Buka Rekap dan pilih pegawai dulu');
};

window.cetakMassal = () => {
  const _oldSlipStyle = document.getElementById('_printSlipStyle');
  if (_oldSlipStyle) _oldSlipStyle.remove();
  const _oldSlipOverlay = document.getElementById('_printSlipOverlay');
  if (_oldSlipOverlay) _oldSlipOverlay.remove();

  const checkboxes = document.querySelectorAll('.row-check-rekap:checked');
  if (!checkboxes.length) {
    showToast('Pilih minimal satu pegawai!');
    return;
  }

  const dari = _getISO('rekapMulai'),
    sampai = _getISO('rekapAkhir');
  let htmlGabungan = '';

  for (const cb of checkboxes) {
    const nama = cb.value;
    if (!nama || nama === '-' || nama.trim() === '') continue;

    const data = getRincianLocal(nama, dari, sampai);
    const _cekBayar = _CACHE.bayar.some(
      (b) =>
        b.nama === nama &&
        !b.luarGaji &&
        (!dari || b.tanggalISO >= dari) &&
        (!sampai || b.tanggalISO <= sampai),
    );
    const _cekTam = getTambahanLocal(nama, dari, sampai).total > 0;

    if (!data.items.length && !_cekBayar && !_cekTam) continue;

    const rowsHTML = _buatBarisPekerjaanSlip(data.items);

    const tam = getTambahanLocal(nama, dari, sampai);
    let tamTotal = 0;
    let tamHTMLMassal = '';
    if (tam) {
      const _tamFromItemsMassal = tam.items
        ? Object.values(tam.items).reduce(
            (s, it) => s + (it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0)),
            0,
          )
        : 0;
      tamTotal = tam.total > 0 ? tam.total : _tamFromItemsMassal;
      if (tamTotal > 0 && tam.items) {
        Object.values(tam.items).forEach((it) => {
          const jumlahIt = it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0);
          if (jumlahIt > 0) {
            tamHTMLMassal += `<div class="ln grn"><span>↳ ${it.jenis} (${it.qty} ${(it.satuan || 'HARI').toLowerCase()})</span><span>+ ${fmt(jumlahIt)}</span></div>`;
          }
        });
      }
      if (tamTotal > 0 && !tamHTMLMassal)
        tamHTMLMassal = `<div class="ln grn"><span>+ Tambahan</span><span>+ ${fmt(tamTotal)}</span></div>`;
    }

    const bayarItems = _CACHE.bayar.filter((b) => {
      if (b.nama !== nama) return false;
      if (b.luarGaji) return false;
      if (dari && b.tanggalISO < dari) return false;
      if (sampai && b.tanggalISO > sampai) return false;
      return true;
    });

    const pinjamanMap = {};
    bayarItems.forEach((b) => {
      const jenis = b.jenisPinjaman || 'Pinjaman';
      if (!pinjamanMap[jenis]) pinjamanMap[jenis] = 0;
      pinjamanMap[jenis] += b.bayar || 0;
    });

    let pinjDetailHTML = '';
    Object.entries(pinjamanMap).forEach(([jenis, jumlah]) => {
      pinjDetailHTML += `<div class="ln pt-detail"><span>↳ ${jenis}</span><span>- ${fmt(jumlah)}</span></div>`;
    });

    const _totalPotonganMassal = bayarItems.reduce((s, b) => s + (b.bayar || 0), 0);
    const totalKotorMassal = data.subtotal + tamTotal;
    const totalBersih = totalKotorMassal - _totalPotonganMassal;
    const subKotorHTMLMassal =
      _totalPotonganMassal > 0
        ? `<div class="ln sub" style="background:#EEF2FF;border-top:none;margin-top:2px;padding:5px 4px;border-radius:4px;"><span>Subtotal (Sebelum Potongan)</span><span>${fmt(totalKotorMassal)}</span></div>`
        : '';

    htmlGabungan += `<div class="slip-page"><div id="root-${nama.replace(/[^a-zA-Z0-9]/g, '_')}" class="slip-inner">
      <div class="hd"><div class="hd-left"><div class="co">Slip Gaji</div><div class="nm">${nama}</div></div><div class="hd-right"><img src="LOGORD.png" class="hd-logo" alt="Radja Production" data-inline-error="this.style.display='none'"><div class="bg">${data.bagian || '-'}</div></div></div>
      <hr class="divider"><div class="pr">Periode: ${_tgl.rekapMulai || '--'} — ${_tgl.rekapAkhir || '--'}</div>
      <table><thead><tr><th>PEKERJAAN</th><th>QTY</th><th>HARGA</th><th>JUMLAH</th></tr></thead><tbody>${rowsHTML}</tbody></table>
      <div class="ln sub"><span>Pendapatan Kotor</span><span>${fmt(data.subtotal)}</span></div>
      ${tamHTMLMassal}${subKotorHTMLMassal}${pinjDetailHTML}
      <div class="ln tot"><span>Total Bersih</span><span>${fmt(totalBersih)}</span></div>
    </div></div>`;
  }

  if (!htmlGabungan) {
    showToast('Tidak ada data untuk dicetak!');
    return;
  }

  // CSS untuk cetak massal
  const _massalCSS = [
    '* { margin:0; padding:0; box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }',
    "body { font-family:'Plus Jakarta Sans',sans-serif; background:#f0f0f0; color:#1A1A1A; }",
    '.slip-page { width:396px; height:558px; margin:8px auto; background:#ffffff; box-shadow:0 2px 8px rgba(0,0,0,.15); overflow:hidden; position:relative; break-inside:avoid; page-break-inside:avoid; flex-shrink:0; }',
    '.slip-inner { width:396px; padding:5mm 4mm 4mm; box-sizing:border-box; background:#ffffff; position:static; }',
    '.hd { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px; gap:6px; }',
    '.hd-left { flex:1; min-width:0; }',
    '.hd-right { display:flex; flex-direction:column; align-items:flex-end; gap:3px; flex-shrink:0; max-width:90px; }',
    '.hd-logo { height:22px; width:auto; object-fit:contain; display:block; }',
    '.co { font-size:7.5px; color:#4B5563; font-weight:800; text-transform:uppercase; letter-spacing:.08em; margin-bottom:2px; }',
    '.nm { font-size:19px; font-weight:900; line-height:1; letter-spacing:-.02em; color:#111; }',
    '.bg { text-align:right; font-size:7.5px; font-weight:800; color:#1A2A8C; text-transform:uppercase; letter-spacing:.05em; line-height:1.4; }',
    '.divider { border:none; border-top:1.5px solid #1A2A8C; margin:5px 0; opacity:.6; }',
    '.pr { font-size:7.5px; color:#4B5563; margin-bottom:7px; text-transform:uppercase; font-weight:700; letter-spacing:.05em; }',
    'table { width:100%; border-collapse:collapse; margin-bottom:6px; }',
    'thead tr { background:#1A2A8C !important; }',
    'th { padding:4px 3px; font-size:6px; font-weight:800; text-align:center; color:#fff !important; background:#1A2A8C !important; letter-spacing:.06em; text-transform:uppercase; }',
    'td { padding:4px 3px; border-bottom:1px solid #d1d5db; text-align:center; font-size:7.5px; color:#111827; }',
    'td:first-child { text-align:left; padding-left:4px; }',
    '.print-job-meta { display:block; color:#374151; font-size:7.5px; font-weight:700; line-height:1.2; }',
    '.print-job-name { display:block; color:#111827; font-weight:700; line-height:1.2; }',
    '.ln { display:flex; justify-content:space-between; padding:3px 0; font-size:7.5px; font-weight:600; color:#555; }',
    '.pt-detail { color:#B91C1C; font-weight:700; font-size:7.5px; display:flex; justify-content:space-between; padding:2px 0 2px 8px; }',
    '.grn { color:#047857; font-size:7.5px; font-weight:700; padding:2px 0 2px 8px; }',
    '.sub { color:#1A1A1A; font-weight:800; border-top:1px solid #ddd; padding-top:5px; margin-top:3px; font-size:8px; }',
    '.tot { color:#1A2A8C !important; font-size:11px; font-weight:900; border-top:2px solid #1A2A8C !important; margin-top:5px; padding-top:7px; }',
    '.print-btn-bar { text-align:center; padding:14px 20px; background:#1A1A1A; position:sticky; bottom:0; z-index:999; box-shadow:0 -2px 12px rgba(0,0,0,.5); width:100%; display:flex; justify-content:center; gap:10px; }',
    '.print-btn-bar button { background:#1A2A8C; color:#fff; border:none; border-radius:12px; padding:12px 32px; font-size:14px; font-weight:800; cursor:pointer; font-family:inherit; }',
  ].join('\n');

  const overlayId = '_printMassalOverlay';
  let overlay = document.getElementById(overlayId);
  if (overlay) overlay.remove();

  const printStyleId = '_printMassalStyle';
  let existingPrintStyle = document.getElementById(printStyleId);
  if (existingPrintStyle) existingPrintStyle.remove();

  const printStyleEl = document.createElement('style');
  printStyleEl.id = printStyleId;
  const _printMediaCSS = `
#_printMassalOverlay { font-family:'Plus Jakarta Sans',sans-serif; }
@media print {
  html, body { background:white!important; overflow:visible!important; height:auto!important; margin:0!important; padding:0!important; }
  body > * { display:none!important; }
  body > #_printMassalOverlay { display:block!important; position:static!important; overflow:visible!important; height:auto!important; width:100%!important; background:white!important; z-index:auto!important; margin:0!important; padding:0!important; }
  .print-btn-bar, ._pm-bar { display:none!important; }
  .slip-page {
    box-shadow:none!important; margin:0!important; padding:0!important;
    page-break-after:always!important; break-after:page!important;
    page-break-inside:avoid!important; break-inside:avoid!important;
    width:105mm!important; height:140mm!important;
    overflow:hidden!important; position:relative!important;
  }
  .slip-inner {
    position:static!important;
    width:105mm!important;
    max-height:140mm!important;
    overflow:hidden!important;
  }
  .slip-page[data-last-slip], #_lastSlipPage { page-break-after:avoid!important; break-after:avoid!important; }
  #_printMassalOverlay > div { display:block!important; margin:0!important; padding:0!important; }
  @page { size:A6 portrait; margin:0; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
}`;
  printStyleEl.textContent = _massalCSS + '\n' + _printMediaCSS;
  document.head.appendChild(printStyleEl);

  overlay = document.createElement('div');
  overlay.id = overlayId;
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:9999999;background:#F0F8FF;display:flex;flex-direction:column;';

  const bar = document.createElement('div');
  bar.className = '_pm-bar print-btn-bar';

  const btnCetak = document.createElement('button');
  btnCetak.textContent = '🖨 Cetak Semua';
  btnCetak.addEventListener('click', function () {
    window.print();
  });

  const btnTutup = document.createElement('button');
  btnTutup.textContent = '✕ Tutup';
  btnTutup.style.cssText = 'margin-left:12px;background:#333333;';
  btnTutup.addEventListener('click', function () {
    overlay.remove();
    const ps = document.getElementById('_printMassalStyle');
    if (ps) ps.remove();
    window.removeEventListener('beforeprint', _bpM);
    window.removeEventListener('afterprint', _apM);
    window.removeEventListener('beforeprint', _scaleSlips);
  });

  bar.appendChild(btnCetak);
  bar.appendChild(btnTutup);

  const slipContainer = document.createElement('div');
  slipContainer.style.cssText =
    'flex:1;overflow-y:auto;padding:16px;width:100%;display:flex;flex-direction:column;align-items:center;';
  slipContainer.innerHTML = htmlGabungan;

  overlay.appendChild(slipContainer);
  overlay.appendChild(bar);

  const _allSlips = overlay.querySelectorAll('.slip-page');
  if (_allSlips.length > 0) {
    _allSlips[_allSlips.length - 1].id = '_lastSlipPage';
  }

  document.body.appendChild(overlay);

  const _bpM = () => {
    if (bar.parentNode) bar.parentNode.removeChild(bar);
  };
  const _apM = () => {
    if (!overlay.contains(bar)) overlay.appendChild(bar);
  };
  window.addEventListener('beforeprint', _bpM);
  window.addEventListener('afterprint', _apM);

  // A6 @ 96dpi = 396x558px
  const _A6W = 396,
    _A6H = 518; // buffer lebih lega dari tinggi A6 asli (558px) biar gak ada yang kepotong
  function _scaleSlips() {
    overlay.querySelectorAll('.slip-page').forEach((page) => {
      const inner = page.querySelector('.slip-inner');
      if (!inner) return;
      // Reset dulu biar bisa ukur natural
      inner.style.zoom = 1;
      inner.style.width = _A6W + 'px';
      const natH = inner.offsetHeight;
      const natW = inner.offsetWidth;
      const sH = natH > _A6H ? _A6H / natH : 1;
      const sW = natW > _A6W ? _A6W / natW : 1;
      const s = Math.min(sH, sW);
      if (s < 1) {
        inner.style.zoom = s;
      }
    });
  }
  // Jalankan setelah font & layout render. Tunggu font benar-benar siap
  // (kalau diukur sebelum font custom selesai load, tinggi konten bisa
  // keukur lebih kecil dari aslinya -> zoom kurang agresif -> kepotong).
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => setTimeout(_scaleSlips, 100));
  } else {
    setTimeout(_scaleSlips, 300);
  }
  // Ukur ulang tepat sebelum cetak, sebagai jaring pengaman terakhir
  window.addEventListener('beforeprint', _scaleSlips);
  // Keluar mode pilih setelah cetak
  window.batalModePilih();

  window._printMassalViaWindow = function () {
    const pages = overlay.querySelectorAll('.slip-page');
    if (!pages.length) return;

    // Ambil innerHTML slip-inner tanpa inline transform (reset dulu)
    let slipHTMLs = [];
    pages.forEach((page) => {
      const inner = page.querySelector('.slip-inner');
      if (!inner) return;
      // Clone dan hapus inline style transform agar di print window bisa diukur ulang
      const clone = inner.cloneNode(true);
      clone.style.transform = '';
      clone.style.width = '';
      clone.style.position = '';
      clone.style.top = '';
      clone.style.left = '';
      slipHTMLs.push(clone.outerHTML);
    });

    const pw = window.open('', '_blank');
    if (!pw) {
      showToast('Popup diblokir browser, izinkan popup!');
      return;
    }

    // mm ke px @96dpi
    const mm = (v) => Math.round((v * 96) / 25.4);
    const PW = mm(99),
      PH = mm(142); // usable area

    const _css = `
      * { margin:0; padding:0; box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
      html, body { width:105mm; background:#fff; font-family:'Plus Jakarta Sans',sans-serif; }
      @page { size:105mm 148mm; margin:0mm 3mm; }
      .slip-wrap {
        width:105mm; height:148mm;
        overflow:hidden;
        display:block;
      }
      .slip-inner { display:block; transform-origin:top left; }
      .hd { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px; gap:6px; }
      .hd-left { flex:1; min-width:0; }
      .hd-right { display:flex; flex-direction:column; align-items:flex-end; gap:3px; flex-shrink:0; max-width:90px; }
      .co { font-size:7.5px; color:#4B5563; font-weight:800; text-transform:uppercase; letter-spacing:.08em; margin-bottom:2px; }
      .nm { font-size:19px; font-weight:900; line-height:1; letter-spacing:-.02em; color:#111; }
      .bg { text-align:right; font-size:7.5px; font-weight:800; color:#1A2A8C; text-transform:uppercase; letter-spacing:.05em; line-height:1.4; }
      .divider { border:none; border-top:1.5px solid #1A2A8C; margin:5px 0; opacity:.6; }
      .pr { font-size:7.5px; color:#4B5563; margin-bottom:7px; text-transform:uppercase; font-weight:700; letter-spacing:.05em; }
      table { width:100%; border-collapse:collapse; margin-bottom:6px; }
      thead tr { background:#1A2A8C !important; }
      th { padding:4px 3px; font-size:6px; font-weight:800; text-align:center; color:#fff !important; letter-spacing:.06em; text-transform:uppercase; }
      td { padding:4px 3px; border-bottom:1px solid #d1d5db; text-align:center; font-size:7.5px; color:#111827; }
      td:first-child { text-align:left; padding-left:4px; }
      .print-job-meta { display:block; color:#374151; font-size:7.5px; font-weight:700; line-height:1.2; }
      .print-job-name { display:block; color:#111827; font-weight:700; line-height:1.2; }
      .ln { display:flex; justify-content:space-between; padding:3px 0; font-size:7.5px; font-weight:600; color:#555; }
      .pt-detail { color:#B91C1C; font-weight:700; font-size:7.5px; display:flex; justify-content:space-between; padding:2px 0 2px 8px; }
      .grn { color:#047857; font-size:7.5px; font-weight:700; padding:2px 0 2px 8px; display:flex; justify-content:space-between; }
      .sub { color:#1A1A1A; font-weight:800; border-top:1px solid #ddd; padding-top:5px; margin-top:3px; font-size:8px; }
      .tot { color:#1A2A8C !important; font-size:11px; font-weight:900; border-top:2px solid #1A2A8C !important; margin-top:5px; padding-top:7px; display:flex; justify-content:space-between; }
    `;

    const bodyHTML = slipHTMLs
      .map(
        (html, i) =>
          `<div class="slip-wrap" ${i === slipHTMLs.length - 1 ? 'style="page-break-after:avoid"' : ''}>${html}</div>`,
      )
      .join('');

    pw.document.write(`<!DOCTYPE html><html><head>
      <meta charset="UTF-8">
      <link rel="stylesheet" href="${new URL('../assets/fonts/fonts.css', window.location.href).href}">
      <style>${_css}</style>
    </head><body>${bodyHTML}</body></html>`);
    pw.document.close();

    pw.addEventListener('load', function () {
      // Scale tiap inner agar muat dalam PW x PH
      pw.document.querySelectorAll('.slip-inner').forEach((inner) => {
        inner.style.width = PW + 'px';
        const h = inner.scrollHeight;
        if (h > PH) {
          const s = PH / h;
          inner.style.transform = 'scale(' + s + ')';
          inner.style.transformOrigin = 'top left';
        }
      });
      setTimeout(() => pw.print(), 600);
    });
  };
};

const _slipAutoShrinkScript = `<script>(function(){
      var maxH=137,root=document.getElementById('slip-root');
      if(!root)return;
      function fit(){
        root.style.zoom=1;
        var hMM=root.offsetHeight*25.4/96;
        if(hMM>maxH){
          var s=maxH/hMM;
          root.style.zoom=s;
        }
      }
      window.addEventListener('load',function(){
        if(document.fonts&&document.fonts.ready){ document.fonts.ready.then(function(){ setTimeout(fit,100); }); }
        else { setTimeout(fit,300); }
      });
      window.addEventListener('beforeprint',fit);
    })();<\/script>`;

function _buatHtmlSlip(
  nama,
  bagian,
  periode,
  rows,
  subtot,
  pinjHTML,
  total,
  tambahanHTML,
  tamTotal,
  pinjDetail,
  subKotorHTML,
) {
  let pinjDetailHTML = pinjDetail || '';
  let subKotorLn = subKotorHTML || '';
  let tamHTML = tambahanHTML || '';
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Slip - ${nama}</title>
<link rel="stylesheet" href="${new URL('../assets/fonts/fonts.css', window.location.href).href}">
<style>
  :root { --primary: #1A2A8C; }
  * { margin:0; padding:0; box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  html, body { width:100%; background:#ffffff; color:#1A1A1A; font-family:'Plus Jakarta Sans',sans-serif; }
  #slip-root { width:97mm; max-width:100%; padding:5mm 4mm 4mm; box-sizing:border-box; transform-origin:top left; margin:0 auto; background:#ffffff; overflow:hidden; }
  .hd { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px; gap:6px; }
  .hd-left { flex:1; min-width:0; }
  .hd-right { display:flex; flex-direction:column; align-items:flex-end; gap:3px; flex-shrink:0; max-width:90px; }
  .hd-logo { height:22px; width:auto; object-fit:contain; display:block; }
  .co { font-size:7.5px; color:#4B5563; font-weight:800; text-transform:uppercase; letter-spacing:.08em; margin-bottom:2px; }
  .nm { font-size:19px; font-weight:900; line-height:1; letter-spacing:-.02em; color:#111; }
  .bg { text-align:right; font-size:7.5px; font-weight:800; color:var(--primary); text-transform:uppercase; letter-spacing:.05em; line-height:1.4; }
  .divider { border:none; border-top:1.5px solid var(--primary); margin:5px 0; opacity:.6; }
  .pr { font-size:7.5px; color:#4B5563; margin-bottom:7px; text-transform:uppercase; font-weight:700; letter-spacing:.05em; }
  table { width:100%; border-collapse:collapse; margin-bottom:6px; }
  thead tr { background:var(--primary) !important; }
  th { padding:4px 3px; font-size:6px; font-weight:800; text-align:center; color:#fff !important; background:var(--primary) !important; letter-spacing:.06em; text-transform:uppercase; }
  td { padding:4px 3px; border-bottom:1px solid #d1d5db; text-align:center; font-size:7.5px; color:#111827; }
  td:first-child { text-align:left; padding-left:4px; }
  .print-job-meta { display:block; color:#374151; font-size:7.5px; font-weight:700; line-height:1.2; }
  .print-job-name { display:block; color:#111827; font-weight:700; line-height:1.2; }
  tr:last-child td { border-bottom:none; }
  .ln { display:flex; justify-content:space-between; padding:3px 0; font-size:7.5px; font-weight:600; color:#555; }
  .pt { color:#DC2626; }
  .pt-detail { color:#B91C1C; font-weight:700; font-size:7.5px; display:flex; justify-content:space-between; padding:2px 0 2px 8px; }
  .grn { color:#047857; font-size:7.5px; font-weight:700; padding:2px 0 2px 8px; }
  .sub { color:#1A1A1A; font-weight:800; border-top:1px solid #ddd; padding-top:5px; margin-top:3px; font-size:8px; }
  .tot { color:var(--primary) !important; font-size:11px; font-weight:900; border-top:2px solid var(--primary) !important; margin-top:5px; padding-top:7px; }
  @media print { html, body { width:100%; background:#fff !important; -webkit-print-color-adjust:exact; print-color-adjust:exact; } #slip-root { width:100%!important; max-width:100%!important; margin:0 auto; display:block; overflow:visible!important; } thead tr { background:var(--primary) !important; } th { color:#fff !important; background:var(--primary) !important; } .tot { color:var(--primary) !important; border-top-color:var(--primary) !important; } }
</style></head>
<body><div id="slip-root"><div class="hd"><div class="hd-left"><div class="co">Slip Gaji</div><div class="nm">${nama}</div></div><div class="hd-right"><img src="LOGORD.png" class="hd-logo" alt="Radja Production" data-inline-error="this.style.display='none'"><div class="bg">${bagian}</div></div></div><hr class="divider"><div class="pr">${periode}</div><table><thead><tr><th>PEKERJAAN</th><th>QTY</th><th>HARGA</th><th>JUMLAH</th></tr></thead><tbody>${rows}</tbody></table><div class="ln sub"><span>Pendapatan Kotor</span><span>${subtot}</span></div>${tamHTML}${subKotorLn}${pinjDetailHTML}<div class="ln tot"><span>Total Bersih</span><span>${total}</span></div></div>${_slipAutoShrinkScript}</body></html>`;
}

function _cetakSlipInPage(html) {
  const overlayId = '_printSlipOverlay';
  const existing = document.getElementById(overlayId);
  if (existing) existing.remove();
  const existingPS = document.getElementById('_printSlipStyle');
  if (existingPS) existingPS.remove();
  const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<\/body>/);
  const styleCSS = styleMatch ? styleMatch[1] : '';
  const bodyHTML = bodyMatch ? bodyMatch[1] : html;
  const printMargins = _getPrintMargins();
  const printStyleEl = document.createElement('style');
  printStyleEl.id = '_printSlipStyle';
  printStyleEl.textContent =
    styleCSS +
    '\n@media print {\n ._sp-bar { display:none!important; height:0!important; overflow:hidden!important; }\n #slipPopup { display:none!important; }\n html, body { background:transparent!important; overflow:visible!important; height:auto!important; margin:0!important; padding:0!important; -webkit-print-color-adjust:exact!important; print-color-adjust:exact!important; }\n body > * { display:none!important; }\n body > #_printSlipOverlay { display:block!important; position:static!important; padding:0!important; margin:0!important; overflow:visible!important; height:auto!important; width:100%!important; background:transparent!important; z-index:auto!important; }\n #_printSlipOverlay > div { display:block!important; width:100%!important; padding:0!important; overflow:visible!important; }\n #slip-root { width:100%!important; max-width:100%!important; margin:0 auto!important; display:block!important; overflow:visible!important; }\n @page { size:85mm 210mm; margin:' +
    printMargins.top +
    'mm ' +
    printMargins.right +
    'mm 2mm ' +
    printMargins.left +
    'mm; -webkit-print-color-adjust:exact; print-color-adjust:exact; }\n}';
  document.head.appendChild(printStyleEl);
  const overlay = document.createElement('div');
  overlay.id = overlayId;
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:9999999;background:#F0F8FF;display:flex;flex-direction:column;';
  const bar = document.createElement('div');
  bar.className = '_sp-bar';
  bar.style.cssText =
    'display:flex;gap:10px;flex-shrink:0;background:#1A2A3A;padding:14px 20px;width:100%;box-shadow:0 -2px 12px rgba(0,0,0,.3);order:2;justify-content:center;';
  const btnCetakSlip = document.createElement('button');
  btnCetakSlip.textContent = '🖨 Cetak';
  btnCetakSlip.style.cssText =
    'background:var(--primary);color:#fff;border:none;border-radius:12px;padding:12px 28px;font-size:14px;font-weight:800;cursor:pointer;font-family:inherit;';
  btnCetakSlip.addEventListener('click', function () {
    window.print();
  });
  const btnTutupSlip = document.createElement('button');
  btnTutupSlip.textContent = '✕ Tutup';
  btnTutupSlip.style.cssText =
    'background:#333333;color:#F5F0E8;border:none;border-radius:12px;padding:12px 20px;font-size:14px;font-weight:800;cursor:pointer;font-family:inherit;';
  btnTutupSlip.addEventListener('click', function () {
    overlay.remove();
    const ps = document.getElementById('_printSlipStyle');
    if (ps) ps.remove();
    window.removeEventListener('beforeprint', _bpS);
    window.removeEventListener('afterprint', _apS);
    window._slipBpS = null;
    window._slipApS = null;
  });
  bar.appendChild(btnCetakSlip);
  bar.appendChild(btnTutupSlip);
  const contentWrap = document.createElement('div');
  contentWrap.style.cssText =
    'flex:1;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;align-items:center;padding:16px;order:1;width:100%;';
  contentWrap.insertAdjacentHTML('beforeend', bodyHTML);
  overlay.appendChild(contentWrap);
  overlay.appendChild(bar);
  document.body.appendChild(overlay);
  // Cleanup listener lama jika ada (cegah memory leak)
  if (window._slipBpS) window.removeEventListener('beforeprint', window._slipBpS);
  if (window._slipApS) window.removeEventListener('afterprint', window._slipApS);
  const _bpS = () => {
    if (bar.parentNode) bar.parentNode.removeChild(bar);
  };
  const _apS = () => {
    if (!overlay.contains(bar)) overlay.appendChild(bar);
  };
  window._slipBpS = _bpS;
  window._slipApS = _apS;
  window.addEventListener('beforeprint', _bpS);
  window.addEventListener('afterprint', _apS);
}

// ===== DATE PICKER =====
window.bukaDatePicker = (target) => {
  dpTarget = target;
  const titles = {
    mulai: 'Tanggal Mulai',
    akhir: 'Tanggal Akhir',
    printMulai: 'Tanggal Mulai',
    printAkhir: 'Tanggal Akhir',
  };
  $('dpTitle').textContent = titles[target] || 'Pilih Tanggal';
  const stateMap = {
    mulai: 'rekapMulai',
    akhir: 'rekapAkhir',
    printMulai: 'printMulai',
    printAkhir: 'printAkhir',
  };
  const label = _tgl[stateMap[target]] || '';
  if (label && label.includes('/')) {
    const p = label.split('/');
    $('dpInput').value = `${p[2]}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
  } else $('dpInput').value = '';
  $('datePickerPopup').classList.add('active');
};
window.tutupDatePicker = () => $('datePickerPopup').classList.remove('active');
window.konfirmasiDatePicker = () => {
  const val = $('dpInput').value;
  if (!val) {
    window.tutupDatePicker();
    return;
  }
  const [y, m, d] = val.split('-');
  const stateMap = {
    mulai: 'rekapMulai',
    akhir: 'rekapAkhir',
    printMulai: 'printMulai',
    printAkhir: 'printAkhir',
  };
  _setTgl(stateMap[dpTarget], `${d}/${m}/${y}`);
  window.tutupDatePicker();
  if (dpTarget === 'mulai' || dpTarget === 'akhir') {
    if (currentTab === 'pegawai') muatRekapPegawai();
    else muatRekapPinjaman();
  }
};

// ===== TOGGLE MINGGU =====
window.toggleMinggu = () => {
  _weekToggleOn = !_weekToggleOn;
  const track = document.getElementById('weekToggleTrack');
  const thumb = document.getElementById('weekToggleThumb');
  const label = document.getElementById('weekToggleLabel');
  const wrap = document.getElementById('weekToggleWrap');
  if (_weekToggleOn) {
    track.style.background = 'var(--primary)';
    thumb.style.left = '18px';
    label.style.color = 'var(--primary)';
    label.textContent = 'MINGGU INI';
    wrap.style.borderColor = 'var(--primary)';
    window.setPeriodeMingguIni();
  } else {
    track.style.background = 'var(--muted)';
    thumb.style.left = '2px';
    label.style.color = 'var(--muted)';
    label.textContent = 'MINGGU LALU';
    wrap.style.borderColor = 'var(--muted)';
    window.setPeriodeMingguLalu();
  }
};

window.setPeriodeMingguIni = () => {
  const hariIni = new Date();
  const minggu = _getMinggu(hariIni); // Minggu (Sunday) awal periode berjalan
  const sabtu = new Date(minggu);
  sabtu.setDate(sabtu.getDate() + 6); // Sabtu akhir periode berjalan
  _setTgl('rekapMulai', fmtTgl(minggu));
  _setTgl('rekapAkhir', fmtTgl(sabtu));
  if (currentTab === 'pegawai') muatRekapPegawai();
  else muatRekapPinjaman();
};
window.setPeriodeMingguLalu = () => {
  const hariIni = new Date();
  const mingguIni = _getMinggu(hariIni);
  const mingguLalu = new Date(mingguIni);
  mingguLalu.setDate(mingguLalu.getDate() - 7); // Minggu awal periode lalu
  const sabtuLalu = new Date(mingguLalu);
  sabtuLalu.setDate(sabtuLalu.getDate() + 6); // Sabtu akhir periode lalu
  _setTgl('rekapMulai', fmtTgl(mingguLalu));
  _setTgl('rekapAkhir', fmtTgl(sabtuLalu));
  if (currentTab === 'pegawai') muatRekapPegawai();
  else muatRekapPinjaman();
};

// ===== DASHBOARD =====
window.loadDashboardDana = () => {
  const dari = _getISO('rekapMulai'),
    sampai = _getISO('rekapAkhir');
  const items = getInputDataLocal(dari, sampai);
  let totalKotor = 0;
  items.forEach((r) => (totalKotor += r.jumlah || 0));
  const namaAktif = [...new Set(items.map((r) => r.nama))];
  let totalTambahan = 0;
  namaAktif.forEach((nama) => {
    totalTambahan += getTambahanLocal(nama, dari, sampai).total;
  });
  let totalPotongan = 0;
  _CACHE.bayar.forEach((b) => {
    if (!namaAktif.includes(b.nama)) return;
    if (dari && b.tanggalISO < dari) return;
    if (sampai && b.tanggalISO > sampai) return;
    // FIX: pembayaran "Luar Gaji" (dibayar tunai di luar potongan payroll,
    // lihat toggle _bayarLuarGaji) TIDAK mengurangi uang yang dicairkan
    // periode ini — sama seperti sudah diterapkan di muatRekapPegawai
    // (potMap) & getRincianLocal (potongan). Sebelum perbaikan ini,
    // pembayaran luar-gaji ikut mengurangi "Dana Bersih" di sini padahal
    // TIDAK dipotong di kartu Rekap Pegawai manapun — bikin kedua angka
    // beda kalau ada pembayaran luar-gaji di periode yang sama.
    if (b.luarGaji) return;
    totalPotongan += b.bayar || 0;
  });
  // Card biru: Total Dana Disiapkan (gaji + tambahan, sebelum potongan hutang)
  $('dashTotalDana').textContent = 'Rp ' + fmt(totalKotor + totalTambahan);
  // Card hijau: Dana Bersih = (gaji + tambahan) - bayar hutang periode ini
  const danaBersih = Math.max(0, totalKotor + totalTambahan - totalPotongan);
  const dashDanaBersih = $('dashDanaBersih');
  if (dashDanaBersih) dashDanaBersih.textContent = 'Rp ' + fmt(danaBersih);

  // Update home stats, pass totalPotongan untuk kolom merah
  _updateHomeStats(totalPotongan, totalTambahan, namaAktif.length);
};

function _updateHomeStats(totalPotonganPeriode, totalTambahanPeriode, pegawaiAktifCount) {
  // Kolom merah: Bayar hutang periode ini (totalPotongan dari loadDashboardDana)
  const homeTotalPinj = $('homeStatTotalPinjaman');
  if (homeTotalPinj) homeTotalPinj.textContent = 'Rp ' + fmt(totalPotonganPeriode || 0);

  // Kolom oranye: Total Tambahan periode ini (dari loadDashboardDana)
  const homeTambahan = $('homeStatTotalTambahan');
  if (homeTambahan) homeTambahan.textContent = 'Rp ' + fmt(totalTambahanPeriode || 0);

  // Kolom biru: Pegawai aktif periode ini (dari loadDashboardDana)
  const homePegawai = $('homeStatPegawaiAktif');
  if (homePegawai) homePegawai.textContent = pegawaiAktifCount || 0;

  // Pinjaman aktif count (untuk badge warning & lunas)
  const pinjamanAktif = getRekapPinjamanLocal().filter((r) => r.sisa > 0);

  // Warning & Lunas (pinjaman aktif count)
  const homeWarn = $('homeStatWarning');
  const homeLunas = $('homeStatLunas');
  if (homeWarn) homeWarn.textContent = pinjamanAktif.length;
  if (homeLunas) {
    const bebasPinjaman = MASTER.pegawai.length - pinjamanAktif.length;
    homeLunas.textContent = Math.max(0, bebasPinjaman);
  }

  // Update recent activity dengan data real
  const todayISO2 = _localISODate(new Date());
  const todayItems2 = _CACHE.input.filter((r) => r.tanggalISO === todayISO2);
  _renderHomeRecentActivity(todayItems2);
}

function _renderHomeRecentActivity(todayItems) {
  const container = $('homeRecentActivity');
  if (!container) return;
  if (!todayItems || !todayItems.length) {
    container.innerHTML =
      '<div style="text-align:center;color:var(--muted);font-size:12px;padding:16px;font-weight:600;"><i class="fa-solid fa-inbox" style="display:block;font-size:24px;margin-bottom:8px;opacity:.3;"></i>Belum ada aktivitas hari ini</div>';
    return;
  }
  const sorted = [...todayItems]
    .sort((a, b) => {
      const ta = a.waktu?.seconds || 0;
      const tb = b.waktu?.seconds || 0;
      return tb - ta;
    })
    .slice(0, 5);

  container.innerHTML = sorted
    .map((r, i) => {
      const jml = Number(r.jumlah || 0);
      const jmlStr = fmt(jml);
      const colors = [
        ['var(--primary3)', 'var(--primary)'],
        ['#059669', '#10B981'],
        ['#D97706', '#F59E0B'],
        ['#7C3AED', '#8B5CF6'],
        ['#DC2626', '#EF4444'],
      ];
      const [c1, c2] = colors[i % colors.length];
      return `<div style="display:flex;align-items:center;gap:10px;padding:8px 10px;background:var(--bg2);border-radius:12px;">
          <div style="width:32px;height:32px;border-radius:10px;background:linear-gradient(135deg,${c1},${c2});display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;flex-shrink:0;"><i class="fa-solid fa-briefcase"></i></div>
          <div style="flex:1;min-width:0;">
            <div style="font-size:12px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${r.nama || '-'}</div>
            <div style="font-size:9px;color:var(--muted);font-weight:600;">${r.jenis || '-'} · ${r.qty || 0} pcs · ${r.brand || '-'}</div>
          </div>
          <div style="font-size:11px;font-weight:800;color:var(--green);flex-shrink:0;">Rp ${jmlStr}</div>
        </div>`;
    })
    .join('');
}

// ===== QUICK STATS =====
window.refreshQuickStats = function () {
  const today = _localISODate(new Date());
  const todayLabel = new Date().toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const el = (id) => document.getElementById(id);
  if (!el('qs_tanggal')) return;
  const todayData = (_CACHE.input || []).filter((r) => r.tanggalISO === today);
  const totalNominal = todayData.reduce((s, r) => s + (r.jumlah || 0), 0);
  const uniquePegawai = new Set(todayData.map((r) => r.nama)).size;
  const newHash = todayData.length + '|' + totalNominal + '|' + (todayData[0]?.id || '');
  if (newHash === _qsLastHash && !_qsNeedsRefresh) return;
  _qsLastHash = newHash;
  _qsNeedsRefresh = false;
  el('qs_tanggal').textContent = todayLabel;
  el('qs_entri').textContent = todayData.length || '0';
  el('qs_pegawai').textContent = uniquePegawai || '0';
  const badgeEl = el('inpRiwayatBadge');
  if (badgeEl) {
    if (todayData.length > 0) {
      badgeEl.textContent = todayData.length;
      badgeEl.style.display = 'inline-block';
    } else {
      badgeEl.style.display = 'none';
    }
  }
  const totalStr = fmt(totalNominal);
  const totalEl = el('qs_total');
  if (totalEl) {
    totalEl.innerHTML = 'Rp ' + totalStr;
  }
  const recentEl = el('qs_recent');
  if (!recentEl) return;
  const sorted = [...todayData].sort((a, b) => {
    const ta = a.waktu?.seconds || 0;
    const tb = b.waktu?.seconds || 0;
    return tb - ta;
  });
  if (!sorted.length) {
    recentEl.innerHTML =
      '<div style="color:rgba(255,255,255,.6);font-size:11px;font-weight:600;text-align:center;padding:6px 0;">Belum ada data hari ini</div>';
    return;
  }
  recentEl.innerHTML = sorted
    .map((r) => {
      const jml = Number(r.jumlah || 0);
      const jmlStr = 'Rp ' + fmt(jml);
      return (
        '<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.1);pointer-events:none;flex-shrink:0;">' +
        '<div style="flex:1;min-width:0;">' +
        '<div style="font-size:11px;font-weight:800;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' +
        (r.nama || '-') +
        '</div>' +
        '<div style="font-size:9px;color:rgba(255,255,255,.7);font-weight:600;">' +
        (r.jenis || '-') +
        ' &middot; ' +
        (r.qty || 0) +
        ' pcs</div>' +
        '</div>' +
        '<div style="font-size:12px;font-weight:900;color:#fff;flex-shrink:0;margin-left:8px;">' +
        jmlStr +
        '</div>' +
        '</div>'
      );
    })
    .join('');
  window._fitQsRecent();
};

// Sembunyikan (bukan scroll) baris "Entri Terbaru" yang tidak muat
// di dalam kotak, supaya tetap terlihat rapi tanpa scroll internal.
window._fitQsRecent = function () {
  const box = document.getElementById('qs_recent');
  if (!box) return;
  const rows = Array.from(box.children);
  if (!rows.length) return;
  // Tampilkan dulu semua baris untuk diukur ulang dari awal
  rows.forEach((r) => {
    r.style.display = '';
  });
  const limitBottom = box.getBoundingClientRect().bottom;
  rows.forEach((r) => {
    const rect = r.getBoundingClientRect();
    r.style.display = rect.bottom <= limitBottom + 0.5 ? '' : 'none';
  });
};

// Perbesar kartu STATISTIK sampai mendekati bar "Kembali ke Menu Utama",
// agar memanfaatkan ruang kosong di bawahnya tanpa perlu scroll.
window._sizeQsCard = function () {
  const card = document.getElementById('qsCard');
  const panel = document.getElementById('inpPanelRiwayat');
  if (!card || !panel || panel.style.display === 'none') return;
  const backBar = document.querySelector('#inputPage .back-bar');
  const cardTop = card.getBoundingClientRect().top;
  const margin = 14; // jarak aman ke bar bawah
  const bottomLimit = backBar ? backBar.getBoundingClientRect().top : window.innerHeight;
  const h = bottomLimit - cardTop - margin;
  // FIX: floor lama (220px) bisa memaksa kartu lebih tinggi dari ruang yang
  // benar-benar tersedia di layar pendek (device dengan navigation bar besar) —
  // karena scroll di panel ini sengaja dimatikan, itu bikin bagian bawah kartu
  // (Entri Terbaru) kepotong tanpa bisa digeser, sama seperti bug header Home.
  // Floor diturunkan jadi sekadar jaga-jaga dari h negatif/0 (belum sempat
  // ter-layout), bukan memaksa ukuran minimum yang mengabaikan ruang asli.
  card.style.height = Math.max(h, 120) + 'px';
  window._fitQsRecent();
};
window.addEventListener('resize', () => {
  if (document.getElementById('inputPage')?.classList.contains('active')) window._sizeQsCard();
});

// ===== EDIT QTY =====
window.bukaEditQty = (id, currentQty, harga) => {
  $('edit_qty_id').value = id;
  $('edit_qty_harga').value = harga;
  $('edit_qty_val').value = currentQty;
  $('edit_qty_display').value = currentQty > 0 ? currentQty : '';
  // Buka numpad langsung (popup Koreksi Qty belum ditampilkan) agar
  // tidak ada flash tampilan popup sebelum numpad muncul.
  window.bukaNumpadQty('edit');
};

window.simpanEditQty = async () => {
  const id = $('edit_qty_id').value;
  const harga = parseInt($('edit_qty_harga').value) || 0;
  const newQty = parseInt($('edit_qty_val').value) || 0;
  if (!id || newQty < 1) {
    showToast('Qty tidak valid!');
    return;
  }
  showLoading('Memperbarui Qty...');
  try {
    await sbUpdate(sbDoc(db, COL.input, id), { qty: newQty, jumlah: newQty * harga });
    const _it = _CACHE.input.find((r) => r.id === id);
    if (_it) {
      _it.qty = newQty;
      _it.jumlah = newQty * harga;
    }
    showToast('Qty berhasil diperbarui!');
    window.tutupPopup('editQtyPopup');
    if (typeof tutupDetailPekerjaan === 'function') window.tutupDetailPekerjaan();
    if (currentTab === 'pegawai') muatRekapPegawai();
  } catch (e) {
    showToast('Gagal: ' + e.message);
  } finally {
    hideLoading();
  }
};

window.simpanEditPinjaman = async () => {
  const id = document.getElementById('ep_id').value;
  const nominal = parseInt(document.getElementById('ep_nominal').value) || 0;
  if (!id || id.trim() === '') {
    showToast('ID tidak valid');
    return;
  }
  if (nominal < 0) {
    showToast('⚠ Nominal tidak boleh negatif');
    return;
  }

  // Jangan biarkan nominal diturunkan sampai di bawah total pembayaran yang
  // sudah tercatat untuk nama+jenis ini. Pembayaran dilacak secara agregat
  // per nama+jenis (bukan per dokumen), jadi kalau totalPinjaman < totalBayar,
  // "sisa" jenis ini langsung terlihat lunas di rekap dan _autoHapusPinjamanLunas
  // akan menghapus dokumen ini + seluruh riwayat bayarnya secara diam-diam
  // pada trigger berikutnya (pembayaran baru / reload aplikasi).
  const pinDoc = _CACHE.pinjaman.find((p) => p.id === id);
  if (pinDoc) {
    const jenis = pinDoc.jenis || '(lainnya)';
    const totalBayarJenis = _CACHE.bayar
      .filter((b) => b.nama === pinDoc.nama && (b.jenisPinjaman || '(lainnya)') === jenis)
      .reduce((s, b) => s + (b.bayar || 0), 0);
    const totalPinjamanLain = _CACHE.pinjaman
      .filter((p) => p.id !== id && p.nama === pinDoc.nama && (p.jenis || '(lainnya)') === jenis)
      .reduce((s, p) => s + (p.nominal || 0), 0);
    const batasMin = Math.max(0, totalBayarJenis - totalPinjamanLain);
    if (nominal < batasMin) {
      showToast(
        '⚠ Nominal tidak boleh lebih kecil dari total pembayaran yang sudah tercatat (min. Rp ' +
          fmt(batasMin) +
          ')',
      );
      return;
    }
  }

  showLoading('Menyimpan perubahan...');
  try {
    await sbUpdate(sbDoc(db, COL.pinjaman, id), { nominal });
    window.tutupPopup('editPinjamanPopup');
    showToast('✅ Pinjaman berhasil diperbarui');
    setTimeout(() => {
      muatRekapPinjaman();
    }, 300);
  } catch (e) {
    showToast('❌ Gagal: ' + e.message);
  } finally {
    hideLoading();
  }
};

window.konfirmasiHapusPinjaman = () => {
  const id = document.getElementById('ep_id').value;
  const nama = document.getElementById('ep_nama').value;
  const jenis = document.getElementById('ep_jenis').value;
  if (!id) return;
  // Cek dulu apakah ada pembayaran terkait nama+jenis ini SEBELUM menampilkan
  // dialog, supaya pesannya akurat (dan tidak menjanjikan penghapusan riwayat
  // bayar yang sebenarnya tidak akan terjadi / tidak boleh terjadi).
  const jenisKey = jenis || '(lainnya)';
  const adaPembayaran = _CACHE.bayar.some(
    (b) => b.nama === nama && (b.jenisPinjaman || '(lainnya)') === jenisKey,
  );
  if (adaPembayaran) {
    window.bukaConfirm({
      icon: '<i class="fa-solid fa-triangle-exclamation"></i>',
      iconBg: '#FEF3C7',
      iconColor: '#D97706',
      title: 'Tidak Bisa Dihapus Langsung',
      msg: `Pinjaman "${jenis}" milik ${nama} masih punya riwayat pembayaran.<br>Hapus atau batalkan pembayaran pinjaman jenis ini terlebih dahulu sebelum menghapus pinjamannya.`,
      okLabel: 'Mengerti',
      okBg: 'linear-gradient(135deg,#D97706,#F59E0B)',
      callback: () => {},
    });
    return;
  }
  window.bukaConfirm({
    icon: '<i class="fa-solid fa-triangle-exclamation"></i>',
    iconBg: '#FEE2E2',
    iconColor: '#EF4444',
    title: 'Hapus Pinjaman?',
    msg: `Pinjaman "${jenis}" milik ${nama} akan dihapus.<br>Tindakan ini tidak bisa dibatalkan.`,
    okLabel: 'Ya, Hapus',
    okBg: 'linear-gradient(135deg,#DC2626,#EF4444)',
    callback: () => window.hapusPinjamanById(id),
  });
};

window.hapusPinjamanById = async (id) => {
  if (!id || id.trim() === '') {
    showToast('❌ ID pinjaman tidak valid');
    return;
  }
  showLoading('Menghapus pinjaman...');
  try {
    const pinDoc = _CACHE.pinjaman.find((p) => p.id === id);
    // Jaga-jaga (mis. dipanggil dari jalur lain tanpa lewat konfirmasiHapusPinjaman
    // di atas): tetap blokir kalau masih ada riwayat pembayaran terkait, supaya
    // tidak pernah menghapus/menyisakan data pembayaran yang salah alokasi, dan
    // supaya tidak memicu auto-hapus "lunas" yang keliru di kemudian hari.
    if (pinDoc) {
      const jenis = pinDoc.jenis || '(lainnya)';
      const adaPembayaran = _CACHE.bayar.some(
        (b) => b.nama === pinDoc.nama && (b.jenisPinjaman || '(lainnya)') === jenis,
      );
      if (adaPembayaran) {
        hideLoading();
        showToast('⚠ Hapus atau batalkan pembayaran pinjaman ini terlebih dahulu');
        return;
      }
    }
    await sbDelete(sbDoc(db, COL.pinjaman, id));
    window.tutupPopup('editPinjamanPopup');
    showToast('🗑 Pinjaman berhasil dihapus');
    setTimeout(() => {
      muatRekapPinjaman();
      muatRekapPegawai();
    }, 300);
  } catch (e) {
    showToast('❌ Gagal hapus: ' + e.message);
  } finally {
    hideLoading();
  }
};

// ===== HAPUS PINJAMAN DARI REKAP =====
window.hapusPinjamanRekap = (nama) => {
  if (!nama) {
    showToast('❌ Nama pegawai tidak valid');
    return;
  }

  // Ambil semua dokumen pinjaman milik pegawai ini, lalu hitung sisa per
  // dokumen secara FIFO per jenis (sama seperti kalkulasi rekap), supaya
  // pinjaman yang sudah lunas (Sisa: Rp 0) tidak lagi muncul di daftar ini.
  const semuaPinjaman = _CACHE.pinjaman.filter((p) => p.nama === nama);
  if (!semuaPinjaman.length) {
    showToast('ℹ Tidak ada pinjaman untuk ' + nama);
    return;
  }

  const jenisGroups = {};
  semuaPinjaman.forEach((p) => {
    const j = p.jenis || '(lainnya)';
    if (!jenisGroups[j]) jenisGroups[j] = [];
    jenisGroups[j].push(p);
  });
  const pinjamanList = [];
  Object.keys(jenisGroups).forEach((j) => {
    const docs = jenisGroups[j]
      .slice()
      .sort(
        (a, b) => _waktuSortMs(a) - _waktuSortMs(b) || String(a.id).localeCompare(String(b.id)),
      );
    let sisaBayar = _CACHE.bayar
      .filter((b) => b.nama === nama && (b.jenisPinjaman || '(lainnya)') === j && !b.luarGaji)
      .reduce((s, b) => s + (b.bayar || 0), 0);
    docs.forEach((doc) => {
      const terbayar = Math.min(sisaBayar, doc.nominal || 0);
      sisaBayar -= terbayar;
      const sisa = (doc.nominal || 0) - terbayar;
      if (sisa > 0) pinjamanList.push({ ...doc, _sisa: sisa });
    });
  });
  if (!pinjamanList.length) {
    showToast('ℹ Tidak ada pinjaman aktif untuk ' + nama);
    return;
  }

  // Sort by date (newest first)
  pinjamanList.sort((a, b) => (b.tanggalISO || '').localeCompare(a.tanggalISO || ''));

  // If only one pinjaman, show confirmation directly
  if (pinjamanList.length === 1) {
    const p = pinjamanList[0];
    window.bukaConfirm({
      icon: '<i class="fa-solid fa-triangle-exclamation"></i>',
      iconBg: '#FEE2E2',
      iconColor: '#EF4444',
      title: 'Hapus Pinjaman?',
      msg: `<div style="text-align:left;line-height:1.6;">
            <b>${nama}</b><br><br>
            Jenis: <b>${p.jenis || 'Pinjaman'}</b><br>
            Nominal: <b style="color:#DC2626;">Rp ${fmt(p.nominal || 0)}</b><br>
            Tanggal: ${p.tanggal || '-'}<br><br>
            <span style="color:#DC2626;font-size:12px;">⚠ Data akan dihapus permanen dan tidak bisa dikembalikan!</span>
          </div>`,
      okLabel: 'Ya, Hapus Pinjaman',
      okBg: 'linear-gradient(135deg,#DC2626,#EF4444)',
      callback: () => {
        showLoading('Menghapus pinjaman...');
        const adaPembayaran = _CACHE.bayar.some(
          (b) => b.nama === nama && (b.jenisPinjaman || '(lainnya)') === (p.jenis || '(lainnya)'),
        );
        if (adaPembayaran) {
          hideLoading();
          showToast('⚠ Hapus atau batalkan pembayaran pinjaman ini terlebih dahulu');
          return;
        }
        sbDelete(sbDoc(db, COL.pinjaman, p.id))
          .then(() => {
            showToast('🗑 Pinjaman berhasil dihapus');
            setTimeout(() => {
              muatRekapPinjaman();
              muatRekapPegawai();
              window.loadDashboardDana();
            }, 300);
          })
          .catch((e) => showToast('❌ Gagal: ' + e.message))
          .finally(() => hideLoading());
      },
    });
    return;
  }

  // Multiple pinjaman: show selection dialog
  const q = (s) => String(s).replace(/'/g, "'");
  const listHtml = pinjamanList
    .map((p) => {
      const sisa = p._sisa;
      return `<button data-inline-click="window._hapusPinjamanTerpilih('${q(p.id)}', '${q(nama)}', '${q(p.jenis || 'Pinjaman')}', ${p.nominal || 0})"
          style="width:100%;text-align:left;background:var(--card2);border:1.5px solid var(--muted);border-radius:12px;padding:13px 16px;margin-bottom:8px;cursor:pointer;font-family:inherit;display:flex;justify-content:space-between;align-items:center;transition:all .15s;"
          data-inline-mouseover="this.style.borderColor='var(--red)';this.style.background='#FEE2E2';"
          data-inline-mouseout="this.style.borderColor='var(--muted)';this.style.background='var(--card2)';">
          <div>
            <div style="font-size:13px;font-weight:800;color:var(--text);">${p.jenis || 'Pinjaman'}</div>
            <div style="font-size:10px;color:var(--muted);margin-top:2px;">${p.tanggal || '-'} • Sisa: Rp ${fmt(Math.max(0, sisa))}</div>
          </div>
          <div style="font-size:14px;font-weight:900;color:#DC2626;">Rp ${fmt(p.nominal || 0)}</div>
        </button>`;
    })
    .join('');

  window.bukaConfirm({
    icon: '<i class="fa-solid fa-list-check"></i>',
    iconBg: '#E0EAFF',
    iconColor: '#1A56DB',
    title: 'Pilih Pinjaman',
    msg: `<div style="text-align:left;"><b>${nama}</b> memiliki ${pinjamanList.length} pinjaman aktif. Pilih yang akan dihapus:<br><br>${listHtml}</div>`,
    hideOk: true,
    callback: () => {}, // Just close
  });
};

window._hapusPinjamanTerpilih = (id, nama, jenis, nominal) => {
  window.tutupConfirm();
  setTimeout(() => {
    window.bukaConfirm({
      icon: '<i class="fa-solid fa-triangle-exclamation"></i>',
      iconBg: '#FEE2E2',
      iconColor: '#EF4444',
      title: 'Hapus Pinjaman Ini?',
      msg: `<div style="text-align:left;line-height:1.6;">
            <b>${nama}</b><br><br>
            Jenis: <b>${jenis}</b><br>
            Nominal: <b style="color:#DC2626;">Rp ${fmt(nominal)}</b><br><br>
            <span style="color:#DC2626;font-size:12px;">⚠ Data akan dihapus permanen dan tidak bisa dikembalikan!</span>
          </div>`,
      okLabel: 'Ya, Hapus',
      okBg: 'linear-gradient(135deg,#DC2626,#EF4444)',
      callback: () => {
        showLoading('Menghapus pinjaman...');
        const adaPembayaran = _CACHE.bayar.some(
          (b) => b.nama === nama && (b.jenisPinjaman || '(lainnya)') === (jenis || '(lainnya)'),
        );
        if (adaPembayaran) {
          hideLoading();
          showToast('⚠ Hapus atau batalkan pembayaran pinjaman ini terlebih dahulu');
          return;
        }
        sbDelete(sbDoc(db, COL.pinjaman, id))
          .then(() => {
            showToast('🗑 Pinjaman berhasil dihapus');
            setTimeout(() => {
              muatRekapPinjaman();
              muatRekapPegawai();
              window.loadDashboardDana();
            }, 300);
          })
          .catch((e) => showToast('❌ Gagal: ' + e.message))
          .finally(() => hideLoading());
      },
    });
  }, 300);
};

window.downloadSlipGaji = async (nama) => {
  const slipBox = $('slipBox');
  if (!slipBox) {
    showToast('Gagal: elemen slip tidak ditemukan');
    return;
  }

  showLoading('Generating JPEG...');

  try {
    const html2canvasLib = await window.ensureHtml2Canvas();

    // Clone offscreen dengan ukuran A6 fixed agar hasil konsisten
    const W = 397; // 105mm @ 96dpi
    const H = 559; // 148mm @ 96dpi
    const clone = slipBox.cloneNode(true);
    clone.style.cssText = `
      position:absolute; left:-10000px; top:0;
      width:${W}px; height:${H}px; max-height:${H}px;
      border-radius:0; overflow:hidden;
      background:#fff; z-index:-1;
      display:flex; flex-direction:column;
    `;
    document.body.appendChild(clone);
    await new Promise((r) => setTimeout(r, 80));

    try {
      const canvas = await html2canvasLib(clone, {
        scale: 3,
        useCORS: true,
        backgroundColor: '#FFFFFF',
        logging: false,
        width: W,
        height: H,
      });

      const link = document.createElement('a');
      const tglLabel = (_tgl.rekapMulai || 'slip').replace(/\//g, '-');
      link.download = `Slip_${nama}_${tglLabel}.jpg`;
      link.href = canvas.toDataURL('image/jpeg', 0.92);
      link.click();
      showToast('✅ Download Berhasil!');
    } finally {
      document.body.removeChild(clone);
    }
  } catch (e) {
    showToast('Gagal Download: ' + e.message);
  } finally {
    hideLoading();
  }
};

// ===== RAWBT THERMAL PRINTER INTEGRATION =====
/**
 * Cetak slip gaji ke printer thermal via RawBT
 * @param {string} nama - Nama pegawai
 * @param {Object} data - Data slip gaji
 * @param {string} periode - String periode
 */
function cetakRawBT(nama, data, periode) {
  const escpos = generateESCPOS(nama, data, periode);
  const base64Data = btoa(unescape(encodeURIComponent(escpos)));
  window.location.href = 'rawbt:base64,' + base64Data;
}

/**
 * Lebar kertas thermal 58mm = 32 karakter per baris (font normal).
 */
const PAPER_WIDTH = 32;

/**
 * Bersihkan karakter yang tidak ada di charset printer thermal
 * (em dash, en dash, smart quotes, dll) agar tidak tercetak sebagai
 * karakter aneh/kotak.
 */
function _cleanText(str) {
  return (
    String(str ?? '')
      .replace(/[\u2012-\u2015\u2212]/g, '-') // semua jenis dash -> "-"
      .replace(/[\u2018\u2019]/g, "'") // smart single quote
      .replace(/[\u201C\u201D]/g, '"') // smart double quote
      .replace(/\u2026/g, '...') // ellipsis
      // eslint-disable-next-line no-control-regex
      .replace(/[^\x00-\x7E]/g, '?')
  ); // sisanya yg non-ASCII jadi "?"
}

/**
 * Baris dua kolom: teks kiri rata kiri, teks kanan rata kanan,
 * dengan padding spasi manual (bukan command alignment ESC/POS).
 */
function _row2(left, right, width = PAPER_WIDTH) {
  left = _cleanText(left);
  right = _cleanText(right);
  const space = width - left.length - right.length;
  if (space <= 1) {
    // Kalau kepanjangan, taruh kanan di baris baru, rata kanan
    const pad = Math.max(0, width - right.length);
    return left + '\x0A' + ' '.repeat(pad) + right;
  }
  return left + ' '.repeat(space) + right;
}

/** Garis pembatas penuh lebar kertas */
function _line(ch = '-', width = PAPER_WIDTH) {
  return ch.repeat(width);
}

/** Teks rata tengah secara manual (presisi, tidak bergantung command ESC a) */
function _center(text, width = PAPER_WIDTH) {
  text = _cleanText(text);
  if (text.length >= width) return text;
  const pad = Math.floor((width - text.length) / 2);
  return ' '.repeat(pad) + text;
}

/**
 * Generate ESC/POS commands untuk slip gaji (58mm / 32 kolom)
 */
function generateESCPOS(nama, data, periode) {
  const ESC = '\x1B',
    GS = '\x1D',
    LF = '\x0A';
  const BOLD_ON = ESC + 'E\x01',
    BOLD_OFF = ESC + 'E\x00';
  const DOUBLE_ON = ESC + '!\x30',
    DOUBLE_OFF = ESC + '!\x00';
  const CUT = GS + 'V\x01',
    INIT = ESC + '@';

  nama = _cleanText(nama);
  periode = _cleanText(periode);

  let out = INIT;

  // ===== HEADER =====
  out += BOLD_ON + DOUBLE_ON;
  out += _center('RADJA PRODUCTION', 16) + LF;
  out += DOUBLE_OFF + BOLD_OFF;
  out += _center('* SLIP GAJI KARYAWAN *') + LF;
  out += _line('=') + LF;

  // ===== INFO PEGAWAI =====
  out += BOLD_ON + 'Nama   ' + BOLD_OFF + ': ' + nama + LF;
  out += BOLD_ON + 'Bagian ' + BOLD_OFF + ': ' + (_cleanText(data.bagian) || '-') + LF;
  out += BOLD_ON + 'Periode' + BOLD_OFF + ': ' + LF;
  out += '  ' + periode + LF;
  out += _line('-') + LF;

  // ===== PEKERJAAN =====
  if (data.items?.length > 0) {
    out += BOLD_ON + '>> PEKERJAAN' + BOLD_OFF + LF;
    data.items.forEach((item) => {
      const brand = _cleanText(item.brand || '').substring(0, PAPER_WIDTH);
      const bagian = _cleanText(item.bagian || '').substring(0, PAPER_WIDTH);
      const jenis = _cleanText(item.jenis || '-').substring(0, PAPER_WIDTH);
      const rincian = (item.qty || 0) + ' x Rp ' + fmt(item.harga || 0);
      if (brand) out += ' [' + brand + ']' + LF;
      if (bagian) out += ' (' + bagian + ')' + LF;
      out += ' ' + jenis + LF;
      out += _row2('   ' + rincian, 'Rp ' + fmt(item.jumlah || 0)) + LF;
    });
  }

  // ===== TAMBAHAN (rincian per item, sama seperti format laser) =====
  if (data.tamTotal > 0) {
    out += _line('-') + LF;
    out += BOLD_ON + '>> TAMBAHAN' + BOLD_OFF + LF;
    if (data.tamItems?.length > 0) {
      data.tamItems.forEach((it) => {
        const satuan = (it.satuan || 'HARI').toLowerCase();
        const jenis = _cleanText(it.jenis || '-').substring(0, PAPER_WIDTH);
        out += ' ' + jenis + LF;
        out +=
          _row2(
            '   ' + (it.qty || 0) + ' ' + satuan + ' x Rp ' + fmt(it.harga || 0),
            '+Rp ' + fmt(it.jumlah || 0),
          ) + LF;
      });
      out += _line('-') + LF;
      out += BOLD_ON + _row2('Subtotal Tambahan', '+Rp ' + fmt(data.tamTotal)) + BOLD_OFF + LF;
    } else {
      out += _row2('Total Tambahan', '+Rp ' + fmt(data.tamTotal)) + LF;
    }
  }

  // ===== SUBTOTAL SEBELUM POTONGAN (Pekerjaan + Tambahan) =====
  if (data.potongan > 0) {
    const subKotor = (data.subtotal || 0) + (data.tamTotal || 0);
    out += _line('-') + LF;
    out += BOLD_ON + _row2('Subtotal (Sblm Potongan)', 'Rp ' + fmt(subKotor)) + BOLD_OFF + LF;
  }

  // ===== POTONGAN / PINJAMAN (rincian per jenis, sama seperti format laser) =====
  if (data.potongan > 0) {
    out += _line('-') + LF;
    out += BOLD_ON + '>> POTONGAN / PINJAMAN' + BOLD_OFF + LF;
    if (data.pinjamanBreakdown && Object.keys(data.pinjamanBreakdown).length > 0) {
      Object.entries(data.pinjamanBreakdown).forEach(([jenis, jumlah]) => {
        out +=
          _row2(' ' + _cleanText(jenis).substring(0, PAPER_WIDTH - 1), '-Rp ' + fmt(jumlah)) + LF;
      });
      out += _line('-') + LF;
      out += BOLD_ON + _row2('Subtotal Potongan', '-Rp ' + fmt(data.potongan)) + BOLD_OFF + LF;
    } else {
      out += _row2('Total Potongan', '-Rp ' + fmt(data.potongan)) + LF;
    }
  }

  // ===== TOTAL BERSIH =====
  out += _line('=') + LF;
  out += BOLD_ON + DOUBLE_ON;
  out += _center('TOTAL BERSIH', 16) + LF;
  out += _center('Rp ' + fmt(data.total), 16) + LF;
  out += DOUBLE_OFF + BOLD_OFF;
  out += _line('=') + LF;

  // ===== FOOTER =====
  out += _center('Dicetak: ' + _cleanText(new Date().toLocaleString('id-ID'))) + LF;
  out += _center('~ Terima kasih ~') + LF;
  out += LF + LF + LF + CUT;

  return out;
}

// ===== WRAPPER UNTUK SLIP POPUP =====
/**
 * Ambil rincian tambahan (per item) & breakdown pinjaman (per jenis)
 * untuk satu pegawai — dipakai bersama oleh cetakSlipRawBT & cetakMassalRawBT
 * supaya rinciannya identik dengan format slip printer laser.
 */
function _lengkapiDataSlipThermal(nama, dari, sampai, data) {
  // Gabung item pekerjaan yang jenis+harga-nya sama (samakan dengan slip laser)
  if (data.items?.length > 0) {
    const mergedPekerjaan = {};
    data.items.forEach((r) => {
      const key =
        (r.bagian || '-') +
        '||' +
        (r.productionStage || '-') +
        '||' +
        (r.brand || '-') +
        '||' +
        (r.jenis || '-') +
        '||' +
        (r.harga || 0);
      if (!mergedPekerjaan[key])
        mergedPekerjaan[key] = {
          bagian: r.bagian,
          productionStage: r.productionStage,
          brand: r.brand,
          jenis: r.jenis,
          harga: r.harga,
          qty: 0,
          jumlah: 0,
        };
      mergedPekerjaan[key].qty += r.qty || 0;
      mergedPekerjaan[key].jumlah += r.jumlah || 0;
    });
    data.items = Object.values(mergedPekerjaan);
  }

  const tam = getTambahanLocal(nama, dari, sampai);
  data.tamTotal = tam.total;
  data.tamItems = Object.values(tam.items || {})
    .map((it) => ({
      jenis: it.jenis,
      qty: it.qty,
      satuan: it.satuan,
      harga: it.harga,
      jumlah: it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0),
    }))
    .filter((it) => it.jumlah > 0);

  const allBayar = _CACHE.bayar.filter((b) => {
    if (b.nama !== nama) return false;
    if (b.luarGaji) return false;
    if (dari && b.tanggalISO < dari) return false;
    if (sampai && b.tanggalISO > sampai) return false;
    return true;
  });
  const pinjamanMap = {};
  allBayar.forEach((b) => {
    const jenis = b.jenisPinjaman || 'Pinjaman';
    pinjamanMap[jenis] = (pinjamanMap[jenis] || 0) + (b.bayar || 0);
  });
  data.pinjamanBreakdown = pinjamanMap;

  return data;
}

window.cetakSlipRawBT = function () {
  const nama = document.getElementById('slipNama').textContent;
  const periode = document.getElementById('slipPeriode').textContent.replace('Periode: ', '');
  const dari = _getISO('rekapMulai');
  const sampai = _getISO('rekapAkhir');
  const data = _lengkapiDataSlipThermal(nama, dari, sampai, getRincianLocal(nama, dari, sampai));

  cetakRawBT(nama, data, periode);
};

// ===== CETAK MASSAL RAWBT =====
window.cetakMassalRawBT = function () {
  const checkboxes = document.querySelectorAll('.row-check-rekap:checked');
  if (!checkboxes.length) {
    showToast('Pilih minimal satu pegawai!');
    return;
  }

  const dari = _getISO('rekapMulai'),
    sampai = _getISO('rekapAkhir');
  const periode = (_tgl.rekapMulai || '--') + ' - ' + (_tgl.rekapAkhir || '--');
  let combined = '';
  let count = 0;

  checkboxes.forEach((cb) => {
    const nama = cb.value;
    if (!nama?.trim() || nama === '-') return;

    const data = _lengkapiDataSlipThermal(nama, dari, sampai, getRincianLocal(nama, dari, sampai));

    if (!data.items.length && !data.tamTotal && !(data.potongan > 0)) return;

    if (count > 0) {
      // Separator antar slip
      combined += '\x1B' + 'a\x01' + '---\x0A\x0A';
    }
    combined += generateESCPOS(nama, data, periode);
    count++;
  });

  if (!count) {
    showToast('Tidak ada data untuk dicetak!');
    return;
  }

  showToast('🖨 Mengirim ' + count + ' slip ke printer thermal…');
  window.location.href = 'rawbt:base64,' + btoa(unescape(encodeURIComponent(combined)));
};

// ===== PRINT MARGIN =====
const _PM_KEY = 'radja_print_margins';
const _PM_DEFAULT = { top: 4, left: 8, right: 8 };
function _getPrintMargins() {
  const saved = JSON.parse(localStorage.getItem(_PM_KEY) || '{}');
  const readMargin = (value, fallback) => {
    const margin = Number(value);
    return Number.isFinite(margin) && margin >= 0 && margin <= 30 ? margin : fallback;
  };
  return {
    top: readMargin(saved.top, _PM_DEFAULT.top),
    left: readMargin(saved.left, _PM_DEFAULT.left),
    right: readMargin(saved.right, _PM_DEFAULT.right),
  };
}
function _loadPrintMarginsToUI() {
  try {
    const saved = JSON.parse(localStorage.getItem(_PM_KEY) || '{}');
    const top = saved.top !== undefined ? saved.top : _PM_DEFAULT.top;
    const left = saved.left !== undefined ? saved.left : _PM_DEFAULT.left;
    const right = saved.right !== undefined ? saved.right : _PM_DEFAULT.right;
    const topEl = document.getElementById('pm_top');
    const leftEl = document.getElementById('pm_left');
    const rightEl = document.getElementById('pm_right');
    if (topEl) {
      topEl.value = top;
      document.getElementById('pm_top_val').textContent = top;
    }
    if (leftEl) {
      leftEl.value = left;
      document.getElementById('pm_left_val').textContent = left;
    }
    if (rightEl) {
      rightEl.value = right;
      document.getElementById('pm_right_val').textContent = right;
    }
    _updatePrintPreview();
  } catch (e) {}
}
function _updatePrintPreview() {
  const top = parseInt(document.getElementById('pm_top')?.value ?? _PM_DEFAULT.top);
  const left = parseInt(document.getElementById('pm_left')?.value ?? _PM_DEFAULT.left);
  const right = parseInt(document.getElementById('pm_right')?.value ?? _PM_DEFAULT.right);
  const el = document.getElementById('pm_preview_code');
  if (el) el.innerHTML = `size: 85mm 210mm;<br>margin: ${top}mm ${right}mm 2mm ${left}mm;`;
}
window.updatePrintMarginLabel = function (side, val) {
  const el = document.getElementById('pm_' + side + '_val');
  if (el) el.textContent = val;
  _updatePrintPreview();
};
window.simpanPrintMargins = function () {
  const top = parseInt(document.getElementById('pm_top')?.value ?? _PM_DEFAULT.top);
  const left = parseInt(document.getElementById('pm_left')?.value ?? _PM_DEFAULT.left);
  const right = parseInt(document.getElementById('pm_right')?.value ?? _PM_DEFAULT.right);
  localStorage.setItem(_PM_KEY, JSON.stringify({ top, left, right }));
  showToast('✅ Pengaturan cetak disimpan!');
};
window.resetPrintMargins = function () {
  localStorage.removeItem(_PM_KEY);
  const pm = _PM_DEFAULT;
  const topEl = document.getElementById('pm_top');
  const leftEl = document.getElementById('pm_left');
  const rightEl = document.getElementById('pm_right');
  if (topEl) {
    topEl.value = pm.top;
    document.getElementById('pm_top_val').textContent = pm.top;
  }
  if (leftEl) {
    leftEl.value = pm.left;
    document.getElementById('pm_left_val').textContent = pm.left;
  }
  if (rightEl) {
    rightEl.value = pm.right;
    document.getElementById('pm_right_val').textContent = pm.right;
  }
  _updatePrintPreview();
  showToast('↺ Margin direset ke default');
};

// ===== CONFIRM =====
window.bukaConfirm = ({ icon, iconBg, iconColor, title, msg, okLabel, okBg, callback, hideOk }) => {
  const el = (id) => document.getElementById(id);
  el('confirmIcon').innerHTML = icon;
  el('confirmIcon').style.background = iconBg || 'var(--primaryDim)';
  el('confirmIcon').style.color = iconColor || 'var(--primary3)';
  el('confirmTitle').textContent = title;
  el('confirmMsg').innerHTML = msg;
  // hideOk: dipakai utk modal yang isinya cuma daftar pilihan (mis. "Pilih
  // Pinjaman") sehingga tidak perlu tombol OK terpisah — mencegah 2 tombol
  // "Batal" tampil bersamaan (tombol Batal bawaan + okLabel:'Batal').
  el('confirmBtnOk').style.display = hideOk ? 'none' : '';
  el('confirmBtnOk').textContent = okLabel || 'Ya, Lanjutkan';
  el('confirmBtnOk').style.background =
    okBg || 'linear-gradient(135deg, var(--primary3), var(--primary))';
  el('confirmBtnOk').style.boxShadow = '0 4px 16px rgba(0,180,216,.28)';
  _confirmCallback = callback;
  el('confirmBtnOk').onclick = () => {
    const cb = _confirmCallback;
    window.tutupConfirm();
    if (cb) setTimeout(cb, 200);
  };
  el('confirmOverlay').classList.add('active');
};
window.tutupConfirm = () => {
  document.getElementById('confirmOverlay').classList.remove('active');
  document.querySelectorAll('.confirm-extra').forEach((button) => button.remove());
  const cancel = document.getElementById('confirmBtnCancel');
  if (cancel) cancel.textContent = 'Batal';
  _confirmCallback = null;
};

// ===== ANDROID BACK =====
window.addEventListener('popstate', () => {
  const pages = ['inputPage', 'settingPage', 'hargaPage', 'rekapPage'];
  const activePage = pages.find((id) => {
    const el = document.getElementById(id);
    return el && el.classList.contains('active');
  });
  if (activePage) {
    if (activePage === 'inputPage' && _stagingList && _stagingList.length > 0) {
      // Push state kembali dulu agar posisi history tidak berubah
      history.pushState({ page: 'inputPage' }, '');
      window.bukaConfirm({
        icon: '<i class="fa-solid fa-triangle-exclamation"></i>',
        iconBg: '#FEF3C7',
        iconColor: '#D97706',
        title: 'Data Belum Disimpan',
        msg: `Ada ${_stagingList.length} item yang belum disimpan. Yakin mau keluar? Data akan hilang.`,
        okLabel: 'Ya, Keluar',
        okBg: 'linear-gradient(135deg, #EF4444, #F87171)',
        callback: _tutupInputDataLangsung,
      });
      return;
    }
    document.getElementById(activePage).classList.remove('active');
    if (activePage === 'hargaPage') _resetHargaPageForm();
    if (activePage === 'rekapPage')
      try {
        window.loadDashboardDana();
      } catch (e2) {}
    history.replaceState({ page: 'home' }, '');
    return;
  }
  history.pushState({ page: 'home' }, '');
});

// ===== PWA INSTALL =====
let _pwaInstallPrompt = null;
const _PWA_SKIP_KEY = 'pwa_install_skipped';

function _showInstallModal() {
  const modal = document.getElementById('pwaInstallModal');
  if (modal) {
    modal.style.display = 'flex';
    requestAnimationFrame(() => modal.classList.add('active'));
  }
}
function _hideInstallModal() {
  const modal = document.getElementById('pwaInstallModal');
  if (modal) {
    modal.classList.remove('active');
    setTimeout(() => {
      modal.style.display = 'none';
    }, 300);
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  _pwaInstallPrompt = e;

  // Tampilkan tombol kecil di header
  const btn = $('btnInstallApp');
  if (btn) btn.style.display = 'flex';

  // Tampilkan modal otomatis setelah 2 detik, kecuali user pernah skip
  const skipped = localStorage.getItem(_PWA_SKIP_KEY);
  if (!skipped) {
    setTimeout(_showInstallModal, 2000);
  }
});

window.addEventListener('appinstalled', () => {
  _pwaInstallPrompt = null;
  const btn = $('btnInstallApp');
  if (btn) btn.style.display = 'none';
  _hideInstallModal();
  localStorage.removeItem(_PWA_SKIP_KEY);
});

// Tombol install kecil di header
document.getElementById('btnInstallApp')?.addEventListener('click', async () => {
  if (!_pwaInstallPrompt) return;
  _pwaInstallPrompt.prompt();
  const { outcome } = await _pwaInstallPrompt.userChoice;
  if (outcome === 'accepted') _pwaInstallPrompt = null;
});

// Tombol install di modal
document.getElementById('pwaInstallBtn')?.addEventListener('click', async () => {
  _hideInstallModal();
  if (!_pwaInstallPrompt) return;
  _pwaInstallPrompt.prompt();
  const { outcome } = await _pwaInstallPrompt.userChoice;
  if (outcome === 'accepted') _pwaInstallPrompt = null;
});

// Tombol skip di modal — simpan ke localStorage agar tidak muncul lagi
document.getElementById('pwaSkipBtn')?.addEventListener('click', () => {
  localStorage.setItem(_PWA_SKIP_KEY, '1');
  _hideInstallModal();
});

// ===== INIT =====
(function init() {
  window.__payrollBooted = true;
  const hariIni = new Date();
  const dMinggu = _getMinggu(hariIni);
  const dSabtu = new Date(dMinggu);
  dSabtu.setDate(dSabtu.getDate() + 6);
  _setTgl('rekapMulai', fmtTgl(dMinggu));
  _setTgl('rekapAkhir', fmtTgl(dSabtu));
  _setTgl('printMulai', fmtTgl(dMinggu));
  _setTgl('printAkhir', fmtTgl(dSabtu));
  _initTimeout = setTimeout(() => {
    const flags = Object.entries(_initFlags)
      .filter(([, v]) => !v)
      .map(([k]) => k);
    _showDbError(
      '⚠ Koneksi timeout.<br>Tabel belum merespons: <b>' +
        flags.join(', ') +
        '</b><br><br>Kemungkinan penyebab:<br>• RLS Policy Supabase belum mengizinkan akses<br>• Tidak ada koneksi internet<br><br>Coba refresh halaman.',
    );
  }, 12000);
  _initWeeklyReset();
  _loadTambahanFromSession();
  _loadInventoryPayrollModels();
  initMasterListener();
  initDataListeners();
  history.replaceState({ page: 'home' }, '');
})();

// ===== REGISTER SERVICE WORKER (PWA) =====
