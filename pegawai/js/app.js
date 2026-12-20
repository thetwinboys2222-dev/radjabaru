import {
  calculateForwardQuantity,
  calculatePriorStageResults,
  sortPriorStageResultsByCompletion,
} from './js/batch-calculator.mjs';

const { getRadjaClient, getRadjaIdentity, logoutRadja } = await import(
  '../shared/radja-access.js?v=202612181203',
);
// Gunakan client yang sama dengan sesi login Radja sehingga query produksi
// membawa access token authenticated, bukan berjalan sebagai anon.
const sb = await getRadjaClient('payroll');
const invSb = await getRadjaClient('inventory');
await Promise.all([sb.auth.getSession(), invSb.auth.getSession()]);
const RADJA_IDENTITY = await getRadjaIdentity().catch(() => null);
if (!RADJA_IDENTITY || RADJA_IDENTITY.role === 'buyer') {
  location.replace(RADJA_IDENTITY?.role === 'buyer' ? '../Pesanan/' : '../login.html');
} else {
window.logoutPegawai = async () => {
  await logoutRadja();
  location.replace('../login.html');
};

const COL = {
  master: 'payroll_master',
  harga: 'payroll_harga',
  input: 'payroll_input',
  pinjaman: 'payroll_pinjaman',
  bayar: 'payroll_bayar',
  tambahan: 'tambahan',
};
const LS_KEY = `radja_input_last_nama:${RADJA_IDENTITY.id}`;
const INPUT_PENDING_KEY = `radja_input_pending_queue:${RADJA_IDENTITY.id}`;
const INPUT_DB_NAME = `radja_input_offline_db_${RADJA_IDENTITY.id}`;
let _prodColorCodes = new Map();

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString('id-ID');
const PEGAWAI_LOADING_MIN_MS = 0;
const PEGAWAI_LOADING_STARTED_AT = performance.now();
let _saveInFlight = false;
let _pegawaiInitialLoading = true;
const hideLoading = () => {
  const overlay = $('loadingOverlay');
  if (!overlay) return;
  if (window.RadjaAuthTransition?.isActive()) {
    _pegawaiInitialLoading = false;
    overlay.classList.remove('active');
    return;
  }
  if (!_pegawaiInitialLoading) {
    overlay.classList.remove('active');
    return;
  }
  _pegawaiInitialLoading = false;
  const remaining = Math.max(
    0,
    PEGAWAI_LOADING_MIN_MS - (performance.now() - PEGAWAI_LOADING_STARTED_AT),
  );
  setTimeout(() => overlay.classList.remove('active'), remaining);
};
const showToast = (msg, dur = 3000) => {
  const t = $('toast');
  if (!t) return;
  const raw = String(msg || '');
  const isError = /^(?:❌|error|gagal)/i.test(raw.trim());
  const isWarning = /^(?:⚠|warning)/i.test(raw.trim());
  const isInfo = /^(?:🔒|ℹ)/i.test(raw.trim());
  const type = isError ? 'error' : isWarning ? 'warning' : isInfo ? 'info' : 'success';
  let copy = raw.replace(/^[✅⚠❌🔒ℹ]\s*/u, '').trim();
  // Notifikasi batch cukup menampilkan informasi yang dibutuhkan pegawai;
  // kode teknis batch tidak perlu memenuhi layar.
  copy = copy.replace(
    /^(.+?)\s+tersimpan pada batch\s+[^:]+:\s*(.+?)\s*\(sisa\s+(.+?)\)$/i,
    '$1 tersimpan · $2 · sisa $3',
  );
  const icons = {
    success: 'fa-check',
    warning: 'fa-triangle-exclamation',
    error: 'fa-xmark',
    info: 'fa-lock',
  };
  t.className = `toast ${type}`;
  t.innerHTML = `<span class="toast-icon"><i class="fa-solid ${icons[type]}"></i></span><span class="toast-copy">${_escProd(copy)}</span>`;
  t.classList.add('show');
  clearTimeout(t._hideTimer);
  t._hideTimer = setTimeout(() => t.classList.remove('show'), dur);
};
const showSavingToast = (message) => {
  showToast(`ℹ ${message}`, 30000);
  const toast = $('toast');
  if (!toast) return;
  clearTimeout(toast._hideTimer);
  toast.classList.add('saving');
  const icon = toast.querySelector('.toast-icon i');
  if (icon) icon.className = 'fa-solid fa-spinner';
};
const hideSavingToast = () => {
  const toast = $('toast');
  if (!toast?.classList.contains('saving')) return;
  clearTimeout(toast._hideTimer);
  toast.classList.remove('show', 'saving');
};

function todayISO() {
  const d = new Date();
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}

const PROD_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
let _prodModels = [];
let _prodCuttingSizes = [];
let _prodBatches = [];
let _prodBatchUsage = new Map();
let _prodBatchGood = new Map();
let _prodBatchRetur = new Map();
let _prodBatchFirstCompleted = new Map();
let _prodBatchQcInput = new Set();
const LINKED_PRODUCTION_SECTIONS = [
  'overdek',
  'obras',
  'sablon',
  'bordir',
  'finishing',
  'bb',
  'buang benang',
  'steam',
  'aksesoris',
  'aksesori',
  'qc',
];
const PRIMARY_PRODUCTION_STAGES = ['jahit', 'overdek', 'obras'];
// QC memakai form Packing, tetapi tidak memiliki hak koreksi stok.
const PACKING_FORM_SECTIONS = ['packing', 'qc'];
const PACKING_STOCK_SECTIONS = ['packing'];
const SECONDARY_PRODUCTION_STAGES = [
  'bb',
  'buang benang',
  'steam',
  'aksesoris',
  'aksesori',
  'sablon',
  'bordir',
  'finishing',
  'qc',
];
// Satu input dari salah satu bagian QC sudah cukup untuk membuka batch di Packing.
const QC_RELEASE_STAGES = ['bb', 'buang benang', 'steam', 'aksesoris', 'aksesori', 'qc'];
function _normalizeProductionStage(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\bover\s*deck\b/g, 'overdek')
    .replace(/\bover\s*dek\b/g, 'overdek')
    .replace(/\btim\s+/g, '')
    .replace(/\bbagian\s+/g, '')
    .trim();
}
function _prodStageKey(value) {
  const parts = String(value || '')
    .toLowerCase()
    .split(/[+,/&]/)
    .map((x) => _normalizeProductionStage(x));
  return [...PRIMARY_PRODUCTION_STAGES, ...LINKED_PRODUCTION_SECTIONS].find((stage) =>
    parts.includes(stage),
  ) || '';
}
function _currentLinkedStage() {
  const section = _currentEmployeeSection();
  return (
    _prodStageKey(section) ||
    (['primary', 'secondary'].includes(_currentFormGroup()) ? section : '')
  );
}
function _stageIsSecondary(stage) {
  return (
    _currentFormGroup() === 'secondary' ||
    SECONDARY_PRODUCTION_STAGES.includes(String(stage || '').toLowerCase())
  );
}
function _isQcProductionStage(stage = _currentLinkedStage()) {
  return (
    _currentFormGroup() === 'secondary' &&
    SECONDARY_PRODUCTION_STAGES.includes(_normalizeProductionStage(stage))
  );
}
function _isManualQcStage(stage = _currentLinkedStage()) {
  return _isQcProductionStage(stage) && _normalizeProductionStage(stage) === 'qc';
}
function _linkedStageAllowsRetur(stage = _currentLinkedStage()) {
  return !_stageIsSecondary(stage) || _isQcProductionStage(stage);
}
function _stageIsPrimary(stage = _currentLinkedStage()) {
  return (
    _currentFormGroup() === 'primary' ||
    PRIMARY_PRODUCTION_STAGES.includes(String(stage || '').toLowerCase())
  );
}
function _isMaklunSource(role = _prodRole()) {
  if (role === 'jahit') return $('prod_source')?.value === 'maklun';
  if (role === 'linked') return $('prod_linked_source')?.value === 'maklun';
  if (role === 'packing') return $('prod_packing_source')?.value === 'maklun';
  return false;
}
function _isMaklunMode() {
  return _isMaklunSource(_prodRole());
}
function _currentEmployeeSection() {
  return String((MASTER.pegawaiData[$('p_nama')?.value] || {}).bagian || '')
    .toLowerCase()
    .trim();
}
function _currentFormGroup() {
  const selected = String(
    (MASTER.pegawaiData[$('p_nama')?.value] || {}).kelompok_form || '',
  ).toLowerCase();
  return ['cutting', 'primary', 'secondary', 'packing', 'admin'].includes(selected) ? selected : '';
}
function _isPackingStockSection() {
  const section = _currentEmployeeSection();
  if (_currentFormGroup()) return _currentFormGroup() === 'packing' && section === 'packing';
  return PACKING_STOCK_SECTIONS.some((name) => section === name || section.includes(name));
}
function _maklunQty(role = _prodRole()) {
  return Math.max(
    0,
    Number(
      $(
        role === 'linked'
          ? 'prod_linked_maklun_qty'
          : role === 'packing'
            ? 'prod_packing_maklun_qty'
            : 'prod_maklun_qty',
      )?.value || 0,
    ),
  );
}
function _maklunColor(role = _prodRole()) {
  return (
    $(
      role === 'linked'
        ? 'prod_linked_maklun_warna'
        : role === 'packing'
          ? 'prod_packing_maklun_warna'
          : 'prod_maklun_warna',
    )?.value || ''
  );
}
function _linkedBatchUsed(batchId, stage) {
  return Number(_prodBatchUsage.get(`${String(batchId)}|${stage}`) || 0);
}
function _linkedBatchGood(batchId, stage) {
  return Number(_prodBatchGood.get(`${String(batchId)}|${stage}`) || 0);
}
function _linkedBatchRetur(batchId, stage) {
  return Number(_prodBatchRetur.get(`${String(batchId)}|${stage}`) || 0);
}
function _batchPriorStageResults(batch, targetStage) {
  const stages = [...new Set([...PRIMARY_PRODUCTION_STAGES, ...SECONDARY_PRODUCTION_STAGES])];
  const stageResults = Object.fromEntries(
    stages.map((stage) => {
      let good = _linkedBatchGood(batch?.id, stage);
      let reject = _linkedBatchRetur(batch?.id, stage);
      const firstCompletedAt = _prodBatchFirstCompleted.get(`${String(batch?.id)}|${stage}`) || '';
      if (stage === 'jahit') {
        good = Math.max(good, Number(batch?.jahit_baik || 0));
        reject = Math.max(reject, Number(batch?.jahit_retur || 0));
      }
      return [stage, { good, reject, firstCompletedAt }];
    }),
  );
  const priorResults = calculatePriorStageResults({
    targetStage,
    primaryStages: PRIMARY_PRODUCTION_STAGES,
    secondaryStages: SECONDARY_PRODUCTION_STAGES,
    stageResults,
  });
  const completionTimes = Object.fromEntries(
    stages.map((stage) => [stage, stageResults[stage].firstCompletedAt]),
  );
  return sortPriorStageResultsByCompletion(priorResults, completionTimes);
}
function _sortBatchesByPriorHistory(batches, targetStage) {
  return batches
    .map((batch, index) => ({
      batch,
      index,
      historyCount: _batchPriorStageResults(batch, targetStage).length,
    }))
    .sort((a, b) => b.historyCount - a.historyCount || a.index - b.index)
    .map(({ batch }) => batch);
}
function _syncLinkedPriorGoodHint() {
  if (_prodRole() !== 'linked') return;
  const hint = $('p_hargaHint');
  if (!hint) return;
  if (_isMaklunMode()) {
    const price = hargaProduksiFor(
      $('p_brand')?.value || '',
      (MASTER.pegawaiData[$('p_nama')?.value] || {}).bagian,
      $('p_jenis')?.value || '',
    );
    hint.className = price > 0 ? 'harga-hint show' : 'harga-hint show warn';
    hint.innerHTML = price > 0
      ? `Harga satuan: <b>Rp ${fmt(price)}</b>`
      : '<i class="fa-solid fa-triangle-exclamation"></i> Harga belum diset admin untuk pekerjaan ini';
    return;
  }

  const batchId = Number($('prod_batch_linked')?.value || 0);
  const batch = _prodBatches.find((item) => Number(item.id) === batchId);
  const previous = batch
    ? _batchPriorStageResults(batch, _currentLinkedStage()).reduce(
        (lowest, result) => (!lowest || result.good < lowest.good ? result : lowest),
        null,
      )
    : null;
  hint.className = 'harga-hint show';
  hint.innerHTML = previous
    ? `QTY hasil baik sebelumnya (${_escProd(_productionStageLabel(previous.stage))}): <b>${fmt(previous.good)} PCS</b>`
    : batch
      ? 'QTY hasil baik sebelumnya: <b>0 PCS</b>'
      : 'Pilih batch untuk melihat QTY hasil baik sebelumnya.';
}
function _clearLinkedReturReasonError() {
  const reason = ['prod_linked_retur_reason', 'prod_jahit_ket']
    .map((id) => $(id))
    .find((input) => input?.value.trim() && input.classList.contains('field-error'));
  if (!reason?.value.trim()) return;
  reason.classList.remove('field-error');
  reason.removeAttribute('aria-invalid');
  reason.style.removeProperty('border-color');
  reason.style.removeProperty('box-shadow');
  const hint = $('p_hargaHint');
  if (hint?.classList.contains('error')) {
    if (_prodRole() === 'linked') _syncLinkedPriorGoodHint();
    else {
      hint.className = 'harga-hint show';
      hint.style.display = 'none';
    }
  }
}
window._clearLinkedReturReasonError = _clearLinkedReturReasonError;
['prod_linked_retur_reason', 'prod_jahit_ket'].forEach((id) =>
  $(id)?.addEventListener('input', _clearLinkedReturReasonError),
);
function _batchForwardQty(batch, targetStage = '') {
  const jahitKey = `${String(batch?.id)}|jahit`;
  const effectiveBatch = batch
    ? {
        ...batch,
        jahit_baik: Math.max(
          0,
          Number(batch.jahit_baik || 0),
          Number(_prodBatchGood.get(jahitKey) || 0),
        ),
        jahit_retur: Math.max(
          0,
          Number(batch.jahit_retur || 0),
          Number(_prodBatchRetur.get(jahitKey) || 0),
        ),
      }
    : batch;
  return calculateForwardQuantity({
    batch: effectiveBatch,
    targetStage,
    primaryStages: PRIMARY_PRODUCTION_STAGES,
    secondaryStages: SECONDARY_PRODUCTION_STAGES,
    linkedGood: (id, stage) => _linkedBatchGood(id, stage),
    linkedTotal: (id, stage) =>
      _linkedBatchGood(id, stage) + _linkedBatchRetur(id, stage),
  });
}
function _packingQcAvailable(batch) {
  return batch ? Math.max(0, _batchForwardQty(batch, 'packing')) : 0;
}
function _linkedBatchAvailable(batch, stage) {
  if (!batch) return 0;
  return _batchForwardQty(batch, stage);
}
function _linkedBatchRemaining(batch) {
  if (!batch) return 0;
  const stage = _currentLinkedStage();
  const available = _linkedBatchAvailable(batch, stage);
  return Math.max(0, available - _linkedBatchUsed(batch.id, stage));
}
function _prodRole() {
  const bagian = String((MASTER.pegawaiData[$('p_nama')?.value] || {}).bagian || '').toLowerCase();
  const group = _currentFormGroup();
  if (group === 'cutting') return 'cutting';
  if (group === 'packing') return 'packing';
  if (group === 'primary' || group === 'secondary') return 'linked';
  // ADMIN memakai form payroll standar, bukan alur produksi. Return lebih awal
  // sebelum fallback nama bagian agar tidak mendapat akses produksi secara tidak sengaja.
  if (group === 'admin') return '';
  if (bagian.includes('cut')) return 'cutting';
  if (bagian.includes('jahit') || bagian.includes('sew')) return 'jahit';
  if (PACKING_FORM_SECTIONS.some((x) => bagian.includes(x))) return 'packing';
  if (LINKED_PRODUCTION_SECTIONS.some((x) => bagian.includes(x))) return 'linked';
  return '';
}
function _isBatchLinkedSection() {
  const bagian = String((MASTER.pegawaiData[$('p_nama')?.value] || {}).bagian || '').toLowerCase();
  return LINKED_PRODUCTION_SECTIONS.some((x) => bagian.includes(x));
}
function _prodSetVisible(id, visible) {
  const el = $(id);
  if (el) el.style.display = visible ? '' : 'none';
}
function _prodBatchLabel(b, qty = b.cutting_total) {
  const warna = b.warna && String(b.warna).toUpperCase() !== 'SEMUA WARNA' ? `-${b.warna}` : '';
  return `Cutting-${b.brand}-${b.model}${warna} (${fmt(qty)} pcs)`;
}
function _prodColorHex(value) {
  const key = String(value || '')
    .trim()
    .toUpperCase();
  const masterCode = _prodColorCodes.get(key);
  if (masterCode && masterCode.toLowerCase() !== '#cccccc') return masterCode;
  const colors = {
    ARMY: '#66734F',
    ALMON: '#D6B48A',
    'ABU TUA': '#59636B',
    'ABU-ABU': '#8B9298',
    ABU: '#9299A0',
    HITAM: '#171B20',
    PUTIH: '#F8FAFC',
    MERAH: '#C94444',
    BIRU: '#3E78B5',
    'BIRU MUDA': '#84B7D8',
    NAVY: '#1D3557',
    HIJAU: '#4D8A63',
    KUNING: '#E2B93B',
    COKLAT: '#8A5A3B',
    PINK: '#D8849C',
    ORANYE: '#D97A32',
    UNGU: '#8267A8',
    CREAM: '#E7D7B6',
    BEIGE: '#C9B18A',
  };
  if (colors[key]) return colors[key];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return `hsl(${hash % 360} 34% 56%)`;
}
function _renderLinkedBatchTrigger() {
  const trigger = $('prod_batch_linked_trigger'),
    select = $('prod_batch_linked');
  if (!trigger || !select) return;
  const selected = _prodBatches.find((b) => String(b.id) === String(select.value || ''));
  const title = trigger.querySelector('.batch-picker-trigger-title');
  const sub = trigger.querySelector('.batch-picker-trigger-sub');
  trigger.disabled = !_prodBatches.length;
  if (selected) {
    const warna =
      selected.warna && String(selected.warna).toUpperCase() !== 'SEMUA WARNA'
        ? ` • ${selected.warna}`
        : '';
    if (title)
      title.innerHTML = `<span class="batch-picker-trigger-color" style="background:${_prodColorHex(selected.warna)}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_escProd(selected.brand)} - ${_escProd(selected.model)}${_escProd(warna)}</span>`;
    if (sub)
      sub.textContent = `Sisa ${fmt(_linkedBatchRemaining(selected))} pcs · batch siap dipilih`;
  } else {
    if (title) title.textContent = 'Pilih pekerjaan nya disini';
    if (sub)
      sub.textContent = _prodBatches.length
        ? 'Pilih sumber pekerjaan terlebih dahulu'
        : 'Batch Cutting belum tersedia';
  }
}
function _renderPackingBatchTrigger() {
  const trigger = $('prod_batch_packing_trigger'),
    select = $('prod_batch_packing');
  if (!trigger || !select) return;
  const selected = _prodBatches.find((b) => String(b.id) === String(select.value || ''));
  trigger.disabled = !_prodBatches.length;
  const title = trigger.querySelector('.batch-picker-trigger-title'),
    sub = trigger.querySelector('.batch-picker-trigger-sub');
  if (selected) {
    const warna =
      selected.warna && String(selected.warna).toUpperCase() !== 'SEMUA WARNA'
        ? ` · ${selected.warna}`
        : '';
    if (title)
      title.innerHTML = `<span class="batch-picker-trigger-color" style="background:${_prodColorHex(selected.warna)}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_escProd(selected.brand)} - ${_escProd(selected.model)}${_escProd(warna)}</span>`;
    if (sub)
      sub.textContent = `${fmt(_packingQcAvailable(selected))} pcs hasil baik QC · siap dipacking`;
  } else {
    if (title) title.textContent = 'Pilih pekerjaan nya disini';
    if (sub)
      sub.textContent = _prodBatches.length
        ? 'Pilih batch untuk proses Packing'
        : 'Batch belum tersedia';
  }
}
function _renderJahitBatchTrigger() {
  const trigger = $('prod_batch_jahit_trigger'),
    select = $('prod_batch_jahit');
  if (!trigger || !select) return;
  const selected = _prodBatches.find((b) => String(b.id) === String(select.value || ''));
  trigger.disabled = !_prodBatches.some(
    (b) =>
      Number(b.cutting_total || 0) -
        Math.max(0, Number(b.jahit_baik || 0)) -
        Math.max(0, Number(b.jahit_retur || 0)) >
      0,
  );
  const title = trigger.querySelector('.batch-picker-trigger-title'),
    sub = trigger.querySelector('.batch-picker-trigger-sub');
  if (selected) {
    const warna =
      selected.warna && String(selected.warna).toUpperCase() !== 'SEMUA WARNA'
        ? ` · ${selected.warna}`
        : '';
    if (title)
      title.innerHTML = `<span class="batch-picker-trigger-color" style="background:${_prodColorHex(selected.warna)}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_escProd(selected.brand)} - ${_escProd(selected.model)}${_escProd(warna)}</span>`;
    if (sub)
      sub.textContent = `${fmt(Math.max(0, Number(selected.cutting_total || 0) - Number(selected.jahit_baik || 0) - Number(selected.jahit_retur || 0)))} pcs · batch siap dijahit`;
  } else {
    if (title) title.textContent = 'Pilih pekerjaan nya disini';
    if (sub) sub.textContent = 'Tentukan batch untuk proses Jahit';
  }
}
function _productionStageLabel(stage) {
  if (stage === 'bb') return 'BB';
  return String(stage || '')
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
function _renderBatchPriorHistory(batch, targetStage) {
  const results = _batchPriorStageResults(batch, targetStage);
  if (!results.length) return '';
  return `<div class="batch-option-history"><div class="batch-option-history-title">RIWAYAT HASIL BAGIAN SEBELUMNYA</div><table class="batch-option-history-table"><thead><tr><th>BAGIAN</th><th>QTY</th><th>RETUR</th><th>BAIK</th></tr></thead><tbody>${results
    .map(
      (result) =>
        `<tr><td>${_productionStageLabel(result.stage)}</td><td>${fmt(result.qty)}</td><td>${fmt(result.reject)}</td><td>${fmt(result.good)}</td></tr>`,
    )
    .join('')}</tbody></table></div>`;
}
function _renderProductionBatchPicker() {
  const list = $('batchPickerList'),
    subtitle = $('batchPickerSubtitle');
  if (!list) return;
  const mode = window._batchPickerMode || 'linked';
  const availableBatches =
    mode === 'packing'
      ? _prodBatches
      : mode === 'jahit'
        ? _prodBatches.filter(
            (b) =>
              Number(b.cutting_total || 0) -
                Math.max(0, Number(b.jahit_baik || 0)) -
                Math.max(0, Number(b.jahit_retur || 0)) >
              0,
          )
        : _prodBatches.filter((b) => _linkedBatchRemaining(b) > 0);
  const targetStage =
    mode === 'packing' ? 'packing' : mode === 'jahit' ? 'jahit' : _currentLinkedStage();
  const available = _sortBatchesByPriorHistory(availableBatches, targetStage);
  if (subtitle)
    subtitle.textContent = available.length
      ? `${available.length} batch tersedia untuk bagian ini`
      : 'Tidak ada batch dengan sisa pekerjaan';
  if (!available.length) {
    list.innerHTML =
      '<div class="batch-picker-empty"><i class="fa-solid fa-box-open" style="font-size:22px;display:block;margin-bottom:8px;"></i>Belum ada batch Cutting yang tersedia.</div>';
    return;
  }
  const selected = String(
    $(mode === 'packing' ? 'prod_batch_packing' : 'prod_batch_linked')?.value || '',
  );
  list.innerHTML = available
    .map((b) => {
      const warna =
        b.warna && String(b.warna).toUpperCase() !== 'SEMUA WARNA' ? b.warna : 'Semua warna';
      const sisa =
        mode === 'packing'
          ? _packingQcAvailable(b)
          : mode === 'jahit'
            ? Math.max(
                0,
                Number(b.cutting_total || 0) -
                  Number(b.jahit_baik || 0) -
                  Number(b.jahit_retur || 0),
              )
            : _linkedBatchRemaining(b);
      const priorDetails =
        mode === 'linked'
          ? _renderBatchPriorHistory(b, _currentLinkedStage())
          : mode === 'packing'
            ? _renderBatchPriorHistory(b, 'packing')
            : '';
      return `<button type="button" class="batch-option${String(b.id) === selected ? ' selected' : ''}" data-inline-click="chooseProductionBatch(${Number(b.id)})">
      <span class="batch-option-mark"></span>
      <span class="batch-option-copy"><span class="batch-option-title"><span class="batch-option-name">${_escProd(b.brand)} - ${_escProd(b.model)}</span><span class="batch-option-color-name"><span class="batch-option-color" style="background:${_prodColorHex(warna)}"></span><span class="batch-option-color-label">${_escProd(warna)}</span></span></span><span class="batch-option-meta">${mode === 'packing' ? 'Batch · siap dipacking' : mode === 'jahit' ? 'Batch Cutting · siap dijahit' : 'Sumber Cutting · siap dikerjakan'}</span>${priorDetails}</span>
      <span class="batch-option-qty"><span class="batch-option-qty-num">${fmt(sisa)}</span><span class="batch-option-qty-label">pcs tersedia</span></span>
    </button>`;
    })
    .join('');
}
window.openProductionBatchPicker = (mode = 'linked') => {
  window._batchPickerMode = mode;
  const trigger = $(
    mode === 'packing'
      ? 'prod_batch_packing_trigger'
      : mode === 'jahit'
        ? 'prod_batch_jahit_trigger'
        : 'prod_batch_linked_trigger',
  );
  if (trigger?.disabled) return;
  _renderProductionBatchPicker();
  $('batchPickerOverlay')?.classList.add('active');
};
window.closeProductionBatchPicker = () => $('batchPickerOverlay')?.classList.remove('active');
window.chooseProductionBatch = (id) => {
  const mode = window._batchPickerMode || 'linked';
  const select = $(
    mode === 'packing'
      ? 'prod_batch_packing'
      : mode === 'jahit'
        ? 'prod_batch_jahit'
        : 'prod_batch_linked',
  );
  if (!select) return;
  select.value = String(id);
  window.closeProductionBatchPicker();
  mode === 'packing'
    ? window.onProductionBatchChange()
    : mode === 'jahit'
      ? window.onProductionJahitBatchChange()
      : window.onProductionBatchLinkedChange();
};
const _choicePickerConfig = {
  nama: {
    selectId: 'p_nama',
    triggerId: 'p_namaPickerTrigger',
    valueId: 'p_namaPickerValue',
    placeholder: '-- pilih nama kamu --',
    title: 'Pilih nama pegawai',
    searchPlaceholder: 'Cari nama pegawai',
    onSelect: () => window.onGantiNama(),
  },
  brand: {
    selectId: 'p_brand',
    triggerId: 'p_brandPickerTrigger',
    valueId: 'p_brandPickerValue',
    placeholder: '-- pilih brand --',
    title: 'Pilih brand',
    searchPlaceholder: 'Cari brand',
    onSelect: () => window.onGantiBrand(),
  },
  jenis: {
    selectId: 'p_jenis',
    triggerId: 'p_jenisPickerTrigger',
    valueId: 'p_jenisPickerValue',
    placeholder: '-- pekerjaan --',
    title: 'Pilih pekerjaan',
    searchPlaceholder: 'Cari pekerjaan',
    onSelect: () => window.onGantiJenis(),
  },
};
let _activeChoicePicker = 'nama';
function _renderChoicePickerTrigger(type) {
  const config = _choicePickerConfig[type];
  if (!config) return;
  const select = $(config.selectId);
  const trigger = $(config.triggerId);
  const value = $(config.valueId);
  if (!select) return;

  const selected = select.value !== '';
  if (value) {
    value.textContent = selected
      ? select.options[select.selectedIndex]?.textContent || select.value
      : config.placeholder;
    value.classList.toggle('placeholder', !selected);
  }
  if (trigger) trigger.disabled = select.disabled;
}
function _renderEmployeeNamePicker() {
  _renderChoicePickerTrigger('nama');
}
function _renderEmployeePickerOptions(type = _activeChoicePicker) {
  const config = _choicePickerConfig[type];
  const select = config && $(config.selectId);
  const list = $('employeePickerList');
  if (!config || !select || !list) return;

  const query = ($('employeePickerSearch')?.value || '').trim().toLocaleLowerCase('id');
  const options = Array.from(select.options).filter((option) => {
    if (!option.value) return !query;
    return option.textContent.toLocaleLowerCase('id').includes(query);
  });
  const subtitle = $('employeePickerSubtitle');
  const choiceCount = Math.max(0, select.options.length - 1);
  if (subtitle) {
    subtitle.textContent = query
      ? `${options.length} pilihan ditemukan`
      : `${choiceCount} pilihan tersedia`;
  }
  const title = $('employeePickerTitle');
  if (title) title.textContent = config.title;
  const search = $('employeePickerSearch');
  if (search) search.placeholder = config.searchPlaceholder;

  const fragment = document.createDocumentFragment();
  options.forEach((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'employee-picker-option';
    const selected = option.value === select.value;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));

    const name = document.createElement('span');
    name.className = 'employee-picker-option-name';
    name.textContent = option.textContent;

    const mark = document.createElement('span');
    mark.className = 'employee-picker-option-mark';
    const check = document.createElement('i');
    check.className = 'fa-solid fa-check';
    check.setAttribute('aria-hidden', 'true');
    mark.append(check);

    button.append(name, mark);
    button.addEventListener('click', () => window.chooseEmployeeName(option.value, type));
    fragment.append(button);
  });

  if (!options.length) {
    const empty = document.createElement('div');
    empty.className = 'employee-picker-empty';
    empty.textContent = 'Nama tidak ditemukan. Coba kata kunci lain.';
    fragment.append(empty);
  }
  list.replaceChildren(fragment);
}
window.openEmployeePicker = (type = 'nama') => {
  if (type === 'nama' && RADJA_IDENTITY.role === 'employee') return;
  const config = _choicePickerConfig[type];
  const trigger = config && $(config.triggerId);
  const overlay = $('employeePickerOverlay');
  if (!config || !trigger || trigger.disabled || !overlay) return;

  _activeChoicePicker = type;
  const search = $('employeePickerSearch');
  if (search) search.value = '';
  _renderEmployeePickerOptions(type);
  overlay.classList.add('active');
  ($('employeePickerList')?.querySelector('button') || $('employeePickerClose'))?.focus({
    preventScroll: true,
  });
};
window.closeEmployeePicker = () => {
  $('employeePickerOverlay')?.classList.remove('active');
  const config = _choicePickerConfig[_activeChoicePicker];
  $(config?.triggerId)?.focus({ preventScroll: true });
};
window.chooseEmployeeName = (value, type = _activeChoicePicker) => {
  const config = _choicePickerConfig[type];
  const select = config && $(config.selectId);
  if (!select || select.disabled) return;
  const selectedValue = String(value);
  if (select.value === selectedValue) {
    window.closeEmployeePicker();
    return;
  }
  select.value = selectedValue;
  if (select.value !== selectedValue) return;
  window.closeEmployeePicker();
  config.onSelect();
};
$('employeePickerSearch')?.addEventListener('input', _renderEmployeePickerOptions);
$('employeePickerOverlay')?.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.closeEmployeePicker();
});
function _updateFilledFieldStates(target) {
  const field = target?.target || target;
  if (field instanceof Element) {
    if (field.matches('.f-input'))
      field.classList.toggle('field-filled', String(field.value ?? '').trim() !== '');
    return;
  }
  document.querySelectorAll('.f-input').forEach((el) => {
    const filled = String(el.value ?? '').trim() !== '';
    el.classList.toggle('field-filled', filled);
  });
}
window._updateFilledFieldStates = _updateFilledFieldStates;
document.addEventListener('input', (event) => _updateFilledFieldStates(event.target), true);
document.addEventListener('change', (event) => _updateFilledFieldStates(event.target), true);
document.addEventListener('focusin', (event) => {
  if (event.target.matches('.auto-return-input') && !_isManualQcStage()) event.target.blur();
});
// Retur linked non-QC mengisi sisa kapasitas; retur QC dicatat secara manual.
function _autoProductionReturnFromGood(good, available) {
  const limit = Math.max(0, Number(available || 0));
  const baik = Math.min(limit, Math.max(0, Number(good || 0)));
  return Math.max(0, limit - baik);
}
function _limitProductionBatchResult(good, reject, available) {
  const limit = Math.max(0, Number(available || 0));
  const baik = Math.min(limit, Math.max(0, Number(good || 0)));
  const retur = Math.min(Math.max(0, Number(reject || 0)), Math.max(0, limit - baik));
  return { baik, retur };
}
function _applyProductionBatchResultLimit(goodId, rejectId, available) {
  const goodInput = $(goodId);
  const rejectInput = $(rejectId);
  const result = _limitProductionBatchResult(goodInput?.value, rejectInput?.value, available);
  if (goodInput && String(goodInput.value ?? '').trim() && Number(goodInput.value) !== result.baik) {
    goodInput.value = String(result.baik);
    _updateFilledFieldStates(goodInput);
  }
  if (
    rejectInput &&
    String(rejectInput.value ?? '').trim() &&
    Number(rejectInput.value) !== result.retur
  ) {
    rejectInput.value = String(result.retur);
    _updateFilledFieldStates(rejectInput);
  }
}
function _enforceProductionBatchResultLimit(role = _prodRole()) {
  if (_isMaklunMode()) return;
  if (role === 'linked') {
    const batchId = Number($('prod_batch_linked')?.value || 0);
    const batch = _prodBatches.find((item) => Number(item.id) === batchId);
    if (batch)
      _applyProductionBatchResultLimit(
        'prod_linked_baik',
        'prod_linked_retur',
        _linkedBatchRemaining(batch),
      );
  } else if (role === 'jahit') {
    const batchId = Number($('prod_batch_jahit')?.value || 0);
    const batch = _prodBatches.find((item) => Number(item.id) === batchId);
    if (batch) {
      const used =
        Math.max(0, Number(batch.jahit_baik || 0)) + Math.max(0, Number(batch.jahit_retur || 0));
      const available = Math.max(0, Number(batch.cutting_total || 0) - used);
      _applyProductionBatchResultLimit('prod_jahit_baik', 'prod_jahit_retur', available);
    }
  }
}
function _updateProductionTotal() {
  const role = _prodRole();
  _enforceProductionBatchResultLimit(role);
  if (role === 'linked') _syncLinkedStageFields();
  let total = 0;
  const linkedBatchSelected = !!Number($('prod_batch_linked')?.value || 0);
  ['prod_linked_baik', 'prod_linked_retur', 'prod_linked_retur_reason'].forEach((id) => {
    const input = $(id);
    if (input) input.disabled = role === 'linked' && !linkedBatchSelected;
  });
  if (role === 'cutting')
    total = [...document.querySelectorAll('.prod-size-qty')].reduce(
      (s, x) => s + Math.max(0, Number(x.value || 0)),
      0,
    );
  else if (_isMaklunMode()) total = _maklunQty(role);
  else if (role === 'jahit') total = Math.max(0, Number($('prod_jahit_baik')?.value || 0));
  else if (role === 'packing')
    total = [...document.querySelectorAll('.prod-final-qty')].reduce(
      (s, x) => s + Math.max(0, Number(x.value || 0)),
      0,
    );
  else if (role === 'linked')
    total =
      Math.max(0, Number($('prod_linked_baik')?.value || 0)) +
      (_linkedStageAllowsRetur()
        ? Math.max(0, Number($('prod_linked_retur')?.value || 0))
        : 0);
  const el = $('prod_total_qty'),
    maklunTotal = $('prod_total_qty_maklun');
  if (el) el.textContent = 'QTY: ' + fmt(total) + ' PCS';
  if (maklunTotal) maklunTotal.textContent = 'QTY: ' + fmt(total) + ' PCS';
  if (role) {
    // Ringkasan utama tetap memakai field qty lama agar modul lama kompatibel,
    // tetapi nilainya sekarang berasal dari total rincian produksi.
    const paidQty = _isMaklunMode()
      ? total
      : role === 'linked'
        ? Math.max(0, Number($('prod_linked_baik')?.value || 0))
        : total;
    $('p_qty').value = paidQty > 0 ? String(paidQty) : '';
    const brand = $('p_brand')?.value || '',
      jenis = $('p_jenis')?.value || '';
    const bagian = (MASTER.pegawaiData[$('p_nama')?.value] || {}).bagian || '';
    const harga = hargaProduksiFor(brand, bagian, jenis);
    _updateRingkasan(!!(brand && jenis && paidQty > 0), brand, jenis, paidQty, harga);
    const warna = $('prod_warna')?.value || '';
    const batch = Number(
      $(
        role === 'jahit'
          ? 'prod_batch_jahit'
          : role === 'packing'
            ? 'prod_batch_packing'
            : 'prod_batch_linked',
      )?.value || 0,
    );
    const maklun = _isMaklunMode();
    const warnaMaklun = _maklunColor(role);
    const linkedBatch = _prodBatches.find((b) => Number(b.id) === batch);
    const linkedAvailable = _linkedBatchRemaining(linkedBatch);
    const jahitBatch = _prodBatches.find((b) => Number(b.id) === batch);
    const jahitUsed = jahitBatch
      ? Math.max(0, Number(jahitBatch.jahit_baik || 0)) +
        Math.max(0, Number(jahitBatch.jahit_retur || 0))
      : 0;
    const jahitAvailable = jahitBatch
      ? Math.max(0, Number(jahitBatch.cutting_total || 0) - jahitUsed)
      : 0;
    const resultTotal =
      role === 'jahit' ? total + Math.max(0, Number($('prod_jahit_retur')?.value || 0)) : total;
    const linkedTotalHint = $('prod_linked_total_hint');
    if (linkedTotalHint) {
      const limit = role === 'linked' ? linkedAvailable : role === 'jahit' ? jahitAvailable : 0;
      const over =
        (role === 'linked' || role === 'jahit') &&
        !!(role === 'linked' ? linkedBatch : jahitBatch) &&
        resultTotal > limit;
      linkedTotalHint.textContent = over
        ? `Hasil ${fmt(resultTotal)} pcs melebihi sisa pekerjaan ${fmt(limit)} pcs.`
        : '';
      linkedTotalHint.classList.toggle('show', over);
      linkedTotalHint.classList.toggle('error', over);
    }
    const ready =
      role === 'cutting'
        ? !!(brand && jenis && warna && total > 0)
        : maklun
          ? !!(brand && jenis && warnaMaklun && total > 0)
          : role === 'linked'
            ? !!(batch && total > 0 && total <= linkedAvailable)
            : role === 'jahit'
              ? !!(batch && resultTotal > 0 && resultTotal <= jahitAvailable)
              : role === 'packing'
                ? !!(batch && total > 0 && total <= _packingQcAvailable(linkedBatch))
                : !!(batch && total > 0);
    const btn = $('btnSimpan');
    if (btn) {
      btn.disabled = !ready;
      btn.classList.toggle('active', ready);
    }
    // Semua perubahan rincian harus langsung
    // memperbarui validasi tombol dan kartu ringkasan.
    _updateBtnSimpan();
  }
}
// Dipanggil oleh handler oninput/onchange pada markup form.
// Karena kode utama memakai script module, fungsi harus diekspos ke window
// agar browser dapat menjalankannya dari atribut HTML tersebut.
window._updateProductionTotal = _updateProductionTotal;
function _updateProductionColorRows() {
  const warna = $('prod_warna')?.value || '';
  document.querySelectorAll('[data-prod-color-name]').forEach((el) => {
    el.textContent = warna || 'Pilih warna';
  });
  document.querySelectorAll('[data-prod-color-swatch]').forEach((el) => {
    el.style.background = warna ? _prodColorHex(warna) : 'rgba(255,255,255,.16)';
  });
  const addButton = $('prod_add_size');
  const prerequisitesReady = !!$('p_brand')?.value && !!$('p_jenis')?.value;
  if (addButton) addButton.disabled = !prerequisitesReady || !warna || !_prodCuttingSizes.length;
  const trigger = $('prod_warna_trigger');
  if (trigger) {
    trigger.disabled = !prerequisitesReady;
    const label = trigger.querySelector('[data-prod-color-label]');
    const swatch = trigger.querySelector('[data-prod-color-trigger-swatch]');
    if (label) label.textContent = warna || 'Pilih warna';
    if (swatch) swatch.style.background = warna ? _prodColorHex(warna) : 'rgba(255,255,255,.16)';
  }
}
window._updateProductionColorRows = _updateProductionColorRows;
function _updateProductionPrerequisiteState() {
  const ready = !!$('p_brand')?.value && !!$('p_jenis')?.value;
  ['produksiCuttingFields', 'produksiJahitFields', 'produksiPackingFields'].forEach((id) => {
    const section = $(id);
    if (!section) return;
    // Packing batch selection fills Brand/Model automatically. Locking this
    // whole section until Brand/Model exist creates a deadlock: the user cannot
    // pick the batch that supplies those values.
    const locked = !ready && id !== 'produksiPackingFields';
    section.inert = locked;
    section.classList.toggle('production-prereq-locked', locked);
  });
  const hint = $('prod_prereq_hint');
  if (hint) hint.hidden = ready;
  _updateProductionColorRows();
}
window._updateProductionPrerequisiteState = _updateProductionPrerequisiteState;
function _toggleProductionColorPicker(force) {
  const menu = $('prod_warna_menu');
  if (!menu) return;
  const open = typeof force === 'boolean' ? force : menu.hidden;
  menu.hidden = !open;
}
window.toggleProductionColorPicker = _toggleProductionColorPicker;
function _renderProductionColorPicker(colors) {
  const menu = $('prod_warna_menu');
  if (!menu) return;
  menu.innerHTML = [''].concat(colors).map((color) => {
    const label = color || 'Pilih warna';
    return `<button type="button" class="prod-color-option" data-color-value="${_escProd(color)}"><span class="prod-color-option-swatch" style="background:${color ? _prodColorHex(color) : 'rgba(255,255,255,.16)'}"></span><span>${_escProd(label)}</span></button>`;
  }).join('');
  menu.querySelectorAll('[data-color-value]').forEach((button) => {
    button.addEventListener('click', () => {
      const select = $('prod_warna');
      if (select) select.value = button.dataset.colorValue || '';
      _toggleProductionColorPicker(false);
      if (select?.value && !$('prod_size_grid')?.querySelector('.prod-size-row')) {
        _addProductionSizeRow();
      }
      _updateProductionColorRows();
      _updateProductionTotal();
    });
  });
  _updateProductionColorRows();
}
function _renderProductionSizeRows() {
  const grid = $('prod_size_grid');
  if (!grid) return;
  grid.innerHTML = '<div class="prod-size-empty">Tekan <b>+ TAMBAH SIZE</b> untuk mengisi hasil cutting.</div>';
  _updateProductionColorRows();
}
function _syncProductionSizeOptions() {
  const selects = [...document.querySelectorAll('.prod-size-select')];
  const selected = new Set(selects.map((select) => select.value).filter(Boolean));
  selects.forEach((select) => {
    [...select.options].forEach((option) => {
      option.hidden = !!option.value && selected.has(option.value) && option.value !== select.value;
    });
  });
}
function _addProductionSizeRow() {
  if (!$('prod_warna')?.value) {
    showToast('⚠ Pilih warna terlebih dahulu.');
    return;
  }
  const grid = $('prod_size_grid');
  if (!grid || !_prodCuttingSizes.length) return;
  grid.querySelector('.prod-size-empty')?.remove();
  const row = document.createElement('div');
  row.className = 'prod-size-row';
  row.innerHTML =
    '<div class="prod-size-color"><span class="prod-size-swatch" data-prod-color-swatch></span><span data-prod-color-name></span></div>' +
    '<select class="f-input prod-size-select" aria-label="Pilih size"><option value="">-- size --</option>' +
    _prodCuttingSizes.map((size) => `<option value="${_escProd(size)}">${_escProd(size)}</option>`).join('') +
    '</select>' +
    '<input class="f-input prod-size-qty" data-size="" type="number" min="0" placeholder="Qty" aria-label="Qty size" />' +
    '<button type="button" class="prod-size-remove" aria-label="Hapus baris size">×</button>';
  const select = row.querySelector('.prod-size-select');
  const qty = row.querySelector('.prod-size-qty');
  select.addEventListener('change', () => {
    qty.dataset.size = select.value;
    _syncProductionSizeOptions();
    _updateProductionTotal();
  });
  _bindProductionNumber(qty);
  row.querySelector('.prod-size-remove').addEventListener('click', () => {
    row.remove();
    if (!grid.querySelector('.prod-size-row')) _renderProductionSizeRows();
    _syncProductionSizeOptions();
    _updateProductionTotal();
  });
  grid.appendChild(row);
  _syncProductionSizeOptions();
  _updateProductionColorRows();
}
window.addProductionSizeRow = _addProductionSizeRow;
async function _loadProductionMasters() {
  if (!$('produksiFormCard')) return;
  try {
    // Jangan biarkan satu master yang gagal dibaca menghentikan batch produksi.
    // Batch Packing tetap harus dimuat walaupun katalog warna/ukuran/model
    // mengalami error RLS atau belum tersedia.
    const masterResults = await Promise.allSettled([
      invSb.from('radja_model_catalog').select('id,nama,brand_nama,brand_id').order('nama'),
      invSb.from('warna').select('id,nama,kode').order('id'),
      invSb.from('ukuran').select('nama').order('id'),
      invSb.from('brand').select('id,nama').order('nama'),
    ]);
    const [models, colors, sizes, brands] = masterResults.map((result, index) => {
      if (result.status === 'fulfilled') {
        if (result.value?.error) console.warn('Master produksi gagal dibaca:', index, result.value.error);
        return result.value || { data: [] };
      }
      console.warn('Master produksi gagal dimuat:', index, result.reason);
      return { data: [] };
    });
    const brandNameById = new Map(
      (brands.data || [])
        .filter((brand) => brand.id != null && brand.nama)
        .map((brand) => [String(brand.id), String(brand.nama).trim()]),
    );
    _prodModels = (models.data || []).map((x) => ({
      ...x,
      brand_nama: String(
        x.brand?.nama || x.brand_nama || brandNameById.get(String(x.brand_id)) || '',
      ).trim(),
    }));
    const invBrands = (brands.data || []).map((x) => x.nama).filter(Boolean);
    if (invBrands.length) {
      const current = $('p_brand')?.value;
      resetSelect('p_brand', invBrands, '-- pilih brand --', false);
      if (current && invBrands.includes(current)) {
        $('p_brand').value = current;
        window.onGantiBrand();
      } else {
        resetSelect('p_jenis', [], '-- pekerjaan --', true);
      }
    }
    const colorRows = (colors.data || []).filter((color) => color.nama);
    _prodColorCodes = new Map(
      colorRows.map((color) => [
        String(color.nama).trim().toUpperCase(),
        String(color.kode || '').trim(),
      ]),
    );
    const warna = colorRows.map((color) => color.nama);
    const sizeNames = [
      ...new Set((sizes.data || []).map((x) => String(x.nama || '').toUpperCase()).filter(Boolean)),
    ];
    const usedSizes = sizeNames.length ? sizeNames : PROD_SIZES;
    const cuttingSizes = usedSizes.filter(
      (s) => !['ROLL', 'KG', 'PC', 'PCS'].includes(String(s).toUpperCase()),
    );
    const cuttingSizeOrder = ['S', 'M', 'L', 'XL', '2XL', 'XXL', '3XL', 'ALLSIZE'];
    cuttingSizes.sort((a, b) => {
      const rank = (size) => {
        const normalized = String(size).toUpperCase();
        const index = cuttingSizeOrder.indexOf(normalized);
        return index === -1 ? cuttingSizeOrder.length : index;
      };
      return rank(a) - rank(b);
    });
    _prodCuttingSizes = cuttingSizes;
    const warnaOptions = ['', 'UMUM', ...warna.filter((x) => x !== 'UMUM')]
      .map(
        (x) =>
          `<option value="${_escProd(x)}">${x ? 'Pilih warna: ' + _escProd(x) : '-- pilih warna --'}</option>`,
      )
      .join('');
    const ws = $('prod_warna'),
      mw = $('prod_maklun_warna');
    if (ws) ws.innerHTML = warnaOptions;
    if (mw) mw.innerHTML = warnaOptions;
    _renderProductionColorPicker(warna);
    const grid = $('prod_size_grid');
    if (grid) {
      _renderProductionSizeRows();
    }
    // Non-Cutting/Maklun hanya memakai Qty total, tanpa rincian size.
    _renderProductionModels();
    await _loadProductionBatches();
  } catch (e) {
    console.warn('Master produksi belum tersedia:', e);
  }
}
function _escProd(v) {
  return String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}
function _renderProductionModels() {
  const brand = String($('p_brand')?.value || '')
    .trim()
    .toLowerCase();
  let rows = _prodModels.filter(
    (m) => !brand || String(m.brand_nama || '').trim().toLowerCase() === brand,
  );
  const role = _prodRole();
  const needsCuttingBatch =
    (role === 'jahit' && $('prod_source')?.value !== 'maklun') ||
    (role === 'linked' && _stageIsPrimary() && $('prod_linked_source')?.value !== 'maklun');
  const needsJahitBatch = role === 'packing' && !_isMaklunMode();
  const needsLinkedBatch = _isBatchLinkedSection() && !_isMaklunMode();
  if (needsCuttingBatch || needsJahitBatch || needsLinkedBatch) {
    const batchModels = new Set(
      (_prodBatches || []).map((b) =>
        String(b.model || '')
          .trim()
          .toLowerCase(),
      ),
    );
    rows = rows.filter((m) =>
      batchModels.has(
        String(m.nama || '')
          .trim()
          .toLowerCase(),
      ),
    );
  }
  const el = $('prod_model');
  const current = el?.value || $('p_jenis')?.value || '';
  if (el) {
    el.innerHTML =
      '<option value="">-- pilih model --</option>' +
      rows.map((m) => `<option value="${_escProd(m.nama)}">${_escProd(m.nama)}</option>`).join('');
    if (current && rows.some((m) => m.nama === current)) el.value = current;
  }
  _syncProductionJobList(rows);
  if (['linked', 'jahit', 'packing'].includes(role) && !_isMaklunMode())
    _syncProductionBatchJob(null, false);
}
function _syncProductionJobList(rows) {
  const names = [
    ...new Set((rows || []).map((m) => String(m.nama || '').trim()).filter(Boolean)),
  ].sort();
  const job = $('p_jenis'),
    model = $('prod_model');
  if (!job || !model) return;
  const current = model.value || job.value;
  resetSelect('p_jenis', names, '-- pilih model --', !$('p_brand')?.value || !names.length);
  if (current && names.includes(current)) {
    job.value = current;
    model.value = current;
  }
}
window.onProductionModelChange = () => {
  const model = $('prod_model')?.value || '';
  if (model && $('p_jenis')) {
    $('p_jenis').value = model;
    window.onGantiJenis();
  }
};
async function _loadProductionBatches() {
  const role = _prodRole();
  if ((!role || role === 'cutting') && !_isBatchLinkedSection()) return;
  // Packing tetap perlu melihat batch yang masih berstatus cutting (data lama
  // dan proses bertahap), selain batch yang sudah selesai di Jahit. Batch yang
  // sudah berstatus packing tetap otomatis tidak ikut karena sudah final.
  const statuses =
    role === 'packing'
      ? ['cutting', 'jahit']
      : _isBatchLinkedSection()
        ? ['cutting', 'jahit']
        : role === 'jahit'
          ? ['cutting', 'jahit']
          : ['cutting'];
  const { data, error } = await invSb
    .from('produksi_batch')
    .select(
      'id,batch_code,brand,model,warna,status,cutting_total,jahit_baik,jahit_retur,linked_used',
    )
    .in('status', statuses)
    .order('created_at', { ascending: false });
  if (error) throw error;
  _prodBatches = data || [];
  try {
    const linkedResultsResponse = await sb.rpc('rp_get_linked_batch_results');
    let linkedResults = linkedResultsResponse.data;
    let payrollRows = [];
    if (linkedResultsResponse.error) {
      console.warn('Hasil linked lintas pegawai belum tersedia:', linkedResultsResponse.error);
      // payroll_input hanya dapat dibaca pegawai untuk akun miliknya sendiri.
      // Gunakan data lokal sebagai fallback agar batch milik akun aktif tetap
      // dapat dipakai ketika RPC lintas pegawai belum tersedia atau gagal.
      payrollRows = await sbGetAllRows(COL.input);
      linkedResults = null;
    }
  _prodBatchUsage = new Map();
  _prodBatchGood = new Map();
  _prodBatchRetur = new Map();
  _prodBatchFirstCompleted = new Map();
  _prodBatchQcInput = new Set();
  const batchIdByCode = new Map(
      (_prodBatches || [])
        .filter((batch) => batch?.id && batch?.batch_code)
        .map((batch) => [String(batch.batch_code).trim().toLowerCase(), String(batch.id)]),
    );
    const sourceRows = Array.isArray(linkedResults)
      ? linkedResults.map((result) => ({
          data: {
            production_batch_id: result.production_batch_id,
            production_batch_code: result.production_batch_code,
            production_stage: result.production_stage,
            bagian: result.production_stage,
            production_good_qty: result.good_qty,
            production_reject_qty: result.reject_qty,
            production_first_completed_at: result.first_completed_at,
          },
        }))
      : payrollRows || [];
    sourceRows.forEach((row) => {
      const d = row.data || {};
      const rawStage = _normalizeProductionStage(d.production_stage);
      const stageFromSection = _prodStageKey(d.bagian || '');
      const stageFromField = LINKED_PRODUCTION_SECTIONS.includes(rawStage) ? rawStage : '';
      const stage = stageFromSection || stageFromField || (rawStage === 'jahit' ? 'jahit' : '');
      const isLinkedRow = rawStage === 'linked' || !!stageFromSection || !!stageFromField;
      if (!isLinkedRow) return;
      const rawBatchId = String(d.production_batch_id || '').trim();
      const rawBatchCode = String(d.production_batch_code || '').trim().toLowerCase();
      const id = rawBatchId || batchIdByCode.get(rawBatchCode) || '';
      const hasProductionQty =
        (d.production_good_qty !== undefined && d.production_good_qty !== null && d.production_good_qty !== '') ||
        (d.production_reject_qty !== undefined && d.production_reject_qty !== null && d.production_reject_qty !== '');
      const goodQty = hasProductionQty
        ? Math.max(0, Number(d.production_good_qty || 0))
        : Math.max(0, Number(d.qty || 0));
      const returQty = hasProductionQty ? Math.max(0, Number(d.production_reject_qty || 0)) : 0;
      const usedQty = goodQty + returQty;
      if (id && stage) {
        if (QC_RELEASE_STAGES.includes(stage)) _prodBatchQcInput.add(String(id));
        const key = `${id}|${stage}`;
        _prodBatchUsage.set(key, (_prodBatchUsage.get(key) || 0) + usedQty);
        _prodBatchGood.set(key, (_prodBatchGood.get(key) || 0) + goodQty);
        _prodBatchRetur.set(key, (_prodBatchRetur.get(key) || 0) + returQty);
        const completedAt = String(d.production_first_completed_at || d.waktu || d.tanggalISO || '');
        const currentCompletedAt = _prodBatchFirstCompleted.get(key);
        if (completedAt && (!currentCompletedAt || completedAt < currentCompletedAt))
          _prodBatchFirstCompleted.set(key, completedAt);
      }
    });
    if (role === 'packing') {
      _prodBatches = _prodBatches.filter((batch) => _prodBatchQcInput.has(String(batch.id)));
    }
  } catch (e) {
    console.warn('Pemakaian batch belum termuat:', e);
    _prodBatchUsage = new Map();
    _prodBatchGood = new Map();
    _prodBatchRetur = new Map();
    _prodBatchFirstCompleted = new Map();
    _prodBatchQcInput = new Set();
    if (role === 'packing') {
      _prodBatches = [];
      showToast(`⚠ ${e.message || 'Hasil QC belum tersedia untuk Packing.'}`, 6000);
    }
  }
  ['prod_batch_jahit', 'prod_batch_packing', 'prod_batch_linked'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    const previous = el.value;
    const availableBatches =
      id === 'prod_batch_linked'
        ? _prodBatches.filter((b) => _linkedBatchRemaining(b) > 0)
        : id === 'prod_batch_jahit'
          ? _prodBatches.filter(
              (b) =>
                Number(b.cutting_total || 0) -
                  Math.max(0, Number(b.jahit_baik || 0)) -
                  Math.max(0, Number(b.jahit_retur || 0)) >
                0,
            )
          : _prodBatches;
    const targetStage =
      id === 'prod_batch_packing'
        ? 'packing'
        : id === 'prod_batch_jahit'
            ? 'jahit'
            : _currentLinkedStage();
    const orderedBatches = _sortBatchesByPriorHistory(availableBatches, targetStage);
    const optionsHtml =
      '<option value="">-- pilih batch --</option>' +
      orderedBatches
        .map((b) => {
          const remaining =
            id === 'prod_batch_linked'
              ? _linkedBatchRemaining(b)
              : id === 'prod_batch_jahit'
                ? Math.max(
                    0,
                    Number(b.cutting_total || 0) -
                      Math.max(0, Number(b.jahit_baik || 0)) -
                      Math.max(0, Number(b.jahit_retur || 0)),
                  )
                : Number(b.cutting_total || 0);
          return `<option value="${b.id}">${_escProd(_prodBatchLabel(b, remaining))}</option>`;
        })
        .join('');
    // Hindari mengganti option DOM jika isinya sama: beberapa refresh master
    // dapat selesai berdekatan dan membuat dropdown native tampak berkedip.
    if (el.innerHTML !== optionsHtml) el.innerHTML = optionsHtml;
    if (previous && orderedBatches.some((b) => String(b.id) === String(previous)))
      el.value = previous;
    else if (id === 'prod_batch_linked' && previous) {
      el.value = '';
      if ($('prod_linked_baik')) $('prod_linked_baik').value = '';
      if ($('prod_linked_retur')) $('prod_linked_retur').value = '';
    }
  });
  _renderLinkedBatchTrigger();
  _renderPackingBatchTrigger();
  _renderJahitBatchTrigger();
  _renderProductionModels();
  _renderPackingRows();
  window._syncJahitRemainingFromGood();
  _updateProductionTotal();
  _syncProductionBatchBrandLock();
}
function _setQtyLimitHint(message = '') {
  const el = $('qtyLimitHint');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('show', !!message);
}
function _setQtyInvalid(invalid) {
  const el = $('p_qtyTrigger');
  if (el) el.classList.toggle('qty-invalid', !!invalid);
}
function _selectedProductionBatchId(role = _prodRole()) {
  const id =
    role === 'linked'
      ? 'prod_batch_linked'
      : role === 'jahit'
        ? 'prod_batch_jahit'
        : role === 'packing'
          ? 'prod_batch_packing'
          : '';
  return id ? String($(id)?.value || '') : '';
}
function _syncProductionBatchBrandLock() {
  const brand = $('p_brand');
  if (!brand) return;
  const role = _prodRole();
  const locked = ['linked', 'jahit', 'packing'].includes(role) && !_isMaklunMode();
  const trigger = $('p_brandPickerTrigger');
  brand.disabled = locked;
  brand.style.pointerEvents = locked ? 'none' : '';
  brand.style.opacity = locked ? '0.78' : '';
  brand.setAttribute('aria-readonly', locked ? 'true' : 'false');
  _renderChoicePickerTrigger('brand');
  if (locked) {
    trigger?.style.setProperty('background', '#10243d', 'important');
    trigger?.style.setProperty('color', '#aebed2', 'important');
    trigger?.style.setProperty('-webkit-text-fill-color', '#aebed2', 'important');
    trigger?.style.setProperty('border-color', 'rgba(214,231,255,.14)', 'important');
    trigger?.style.setProperty('opacity', '1', 'important');
    trigger?.style.setProperty('filter', 'none', 'important');
    trigger?.style.setProperty('box-shadow', 'inset 0 1px 2px rgba(0,0,0,.16)', 'important');
    trigger?.style.setProperty('cursor', 'not-allowed', 'important');
    trigger?.querySelector('.employee-picker-trigger-value')?.style.setProperty('color', '#aebed2', 'important');
    trigger?.querySelector('.employee-picker-trigger-chevron')?.style.setProperty('color', '#8b9eb3', 'important');
  } else {
    [
      'background',
      'color',
      '-webkit-text-fill-color',
      'border-color',
      'opacity',
      'filter',
      'box-shadow',
      'cursor',
    ].forEach((property) => trigger?.style.removeProperty(property));
    trigger?.querySelector('.employee-picker-trigger-value')?.style.removeProperty('color');
    trigger?.querySelector('.employee-picker-trigger-chevron')?.style.removeProperty('color');
  }
}
function _syncProductionBatchBrand(batch, clearWhenMissing = false) {
  const brand = $('p_brand');
  if (!brand) return;
  let nextBrand = brand.value;
  if (batch?.brand) {
    nextBrand = String(batch.brand);
    if (![...brand.options].some((option) => option.value === nextBrand))
      brand.add(new Option(nextBrand, nextBrand));
  } else if (clearWhenMissing && !_isMaklunMode()) {
    nextBrand = '';
  }
  if (brand.value !== nextBrand) {
    brand.value = nextBrand;
    window.onGantiBrand();
  } else {
    _renderChoicePickerTrigger('brand');
    _updateBtnSimpan();
  }
  _syncProductionBatchBrandLock();
}
function _syncProductionBatchJob(batch = null, clearWhenMissing = false) {
  const job = $('p_jenis');
  if (!job) return;
  const trigger = $('p_jenisPickerTrigger');
  const role = _prodRole();
  const batchDriven = ['linked', 'jahit', 'packing'].includes(role) && !_isMaklunMode();
  if (!batchDriven) {
    job.disabled = job.options.length <= 1;
    [
      'background',
      'color',
      '-webkit-text-fill-color',
      'border-color',
      'opacity',
      'filter',
      'box-shadow',
      'cursor',
    ].forEach((property) => trigger?.style.removeProperty(property));
    trigger?.querySelector('.employee-picker-trigger-value')?.style.removeProperty('color');
    trigger?.querySelector('.employee-picker-trigger-chevron')?.style.removeProperty('color');
    _renderChoicePickerTrigger('jenis');
    if (role === 'linked') _syncLinkedPriorGoodHint();
    return;
  }

  const batchId = Number(_selectedProductionBatchId(role) || 0);
  const selectedBatch =
    batch || _prodBatches.find((item) => Number(item.id) === batchId) || null;
  const model = String(selectedBatch?.model || '').trim();
  let modelOption = [...job.options].find(
    (option) => option.value && option.value.trim().toLowerCase() === model.toLowerCase(),
  );
  if (model && !modelOption) {
    modelOption = new Option(model, model);
    job.add(modelOption);
  }
  const previous = job.value;
  if (modelOption) {
    job.value = modelOption.value;
    const productionModel = $('prod_model');
    if (productionModel && [...productionModel.options].some((option) => option.value === modelOption.value))
      productionModel.value = modelOption.value;
  } else if (clearWhenMissing || !selectedBatch) {
    job.value = '';
  }
  job.disabled = true;
  _renderChoicePickerTrigger('jenis');
  trigger?.style.setProperty('background', '#10243d', 'important');
  trigger?.style.setProperty('color', '#aebed2', 'important');
  trigger?.style.setProperty('-webkit-text-fill-color', '#aebed2', 'important');
  trigger?.style.setProperty('border-color', 'rgba(214,231,255,.14)', 'important');
  trigger?.style.setProperty('opacity', '1', 'important');
  trigger?.style.setProperty('filter', 'none', 'important');
  trigger?.style.setProperty('box-shadow', 'inset 0 1px 2px rgba(0,0,0,.16)', 'important');
  trigger?.style.setProperty('cursor', 'not-allowed', 'important');
  trigger?.querySelector('.employee-picker-trigger-value')?.style.setProperty('color', '#aebed2', 'important');
  trigger?.querySelector('.employee-picker-trigger-chevron')?.style.setProperty('color', '#8b9eb3', 'important');
  if (job.value && (job.value !== previous || modelOption)) window.onGantiJenis();
  else if (!job.value) {
    _resetQty();
    _updateProductionPrerequisiteState();
    _updateBtnSimpan();
  }
  if (role === 'linked') _syncLinkedPriorGoodHint();
}
function _syncLinkedStageFields() {
  const secondary = _stageIsSecondary(_currentLinkedStage());
  const qcStage = _isQcProductionStage();
  const manualQcStage = _isManualQcStage();
  const allowRetur = !secondary || qcStage;
  const retur = $('prod_linked_retur');
  const reason = $('prod_linked_retur_reason');
  const returWrap = retur?.parentElement;
  const reasonWrap = reason?.closest('.field-group');
  const maklun = _isMaklunMode();
  const showRetur = allowRetur && !maklun;
  const showReason = showRetur && Number(retur?.value || 0) > 0;
  if (returWrap) returWrap.style.display = showRetur ? '' : 'none';
  if (reasonWrap) reasonWrap.style.display = showReason ? '' : 'none';
  if (retur) {
    retur.readOnly = !manualQcStage;
    retur.tabIndex = manualQcStage ? 0 : -1;
    retur.setAttribute('aria-readonly', String(!manualQcStage));
  }
  const returLabel = returWrap?.querySelector('label');
  if (returLabel) returLabel.textContent = manualQcStage ? 'Retur' : 'Retur / cacat';
  const reasonLabel = reasonWrap?.querySelector('label');
  if (reasonLabel) reasonLabel.textContent = manualQcStage ? 'Alasan retur QC' : 'Alasan retur / cacat';
  if (!allowRetur || maklun) {
    if (retur) retur.value = '';
  }
  if (reason) {
    reason.required = showReason;
    if (!showReason) reason.value = '';
  }
}
window._toggleLinkedReturReason = () => {
  _syncLinkedStageFields();
};
window._syncLinkedReturnFromGood = () => {
  if (_prodRole() !== 'linked') return;
  _enforceProductionBatchResultLimit('linked');
  const batchId = Number($('prod_batch_linked')?.value || 0);
  const batch = _prodBatches.find((b) => Number(b.id) === batchId);
  const goodInput = $('prod_linked_baik');
  const goodValue = String(goodInput?.value || '').trim();
  const good = Math.max(0, Number(goodValue || 0));
  const allowRetur = _linkedStageAllowsRetur();
  const manualQcStage = _isManualQcStage();
  const returInput = $('prod_linked_retur');
  const reason = $('prod_linked_retur_reason');
  const available = batch ? _linkedBatchRemaining(batch) : 0;
  if (batch && allowRetur && !manualQcStage && !_isMaklunMode() && returInput) {
    const nextRetur = goodValue === '' ? '' : String(_autoProductionReturnFromGood(good, available));
    if (returInput.value !== nextRetur) {
      returInput.value = nextRetur;
      _updateFilledFieldStates(returInput);
    }
  }
  const retur = allowRetur ? Math.max(0, Number(returInput?.value || 0)) : 0;
  const total = good + retur;
  const hint = $('prod_linked_total_hint');
  if (hint)
    hint.textContent = batch
      ? `Batas bagian ini ${fmt(available)} pcs · terpakai ${fmt(total)} pcs · diteruskan ${fmt(good)} pcs`
      : '';
  if (reason) reason.required = retur > 0;
};
window._syncJahitRemainingFromGood = () => {
  if (_prodRole() !== 'jahit') return;
  const batchId = Number($('prod_batch_jahit')?.value || 0);
  const batch = _prodBatches.find((item) => Number(item.id) === batchId);
  const good = Math.max(0, Number($('prod_jahit_baik')?.value || 0));
  if (batch && good > 0) {
    const used =
      Math.max(0, Number(batch.jahit_baik || 0)) + Math.max(0, Number(batch.jahit_retur || 0));
    const available = Math.max(0, Number(batch.cutting_total || 0) - used);
    const retur = $('prod_jahit_retur');
    const nextRetur = String(_autoProductionReturnFromGood(good, available));
    if (retur && retur.value !== nextRetur) {
      retur.value = nextRetur;
      _updateFilledFieldStates(retur);
    }
  }
};
window.onProductionBatchLinkedChange = () => {
  const id = Number($('prod_batch_linked')?.value || 0),
    batch = _prodBatches.find((b) => Number(b.id) === id);
  _renderLinkedBatchTrigger();
  window._syncLinkedReturnFromGood();
  _syncProductionBatchBrand(batch, true);
  _syncProductionBatchJob(batch, true);
  _setQtyLimitHint('');
  _updateProductionTotal();
};
function _renderPackingRows() {
  const id = Number($('prod_batch_packing')?.value || 0),
    b = _prodBatches.find((x) => Number(x.id) === id),
    el = $('prod_packing_grid');
  if (!el) return;
  if (!b) {
    el.innerHTML = '';
    return;
  }
  const qcAvailable = _packingQcAvailable(b);
  invSb
    .from('produksi_batch_item')
    .select(
      'ukuran,qty_cutting,retur_jahit,qty_final,retur_packing,packing_actor_id,packing_locked_at',
    )
    .eq('batch_id', id)
    .order('id')
    .then(({ data, error }) => {
      if (error) {
        el.innerHTML =
          '<div style="font-size:10px;color:#ff9b9b;">Gagal memuat ukuran batch.</div>';
        return;
      }
      el.innerHTML =
        `<div class="production-stage-note" id="prod_packing_qc_hint">Hasil baik QC (Secondary): ${fmt(qcAvailable)} pcs tersedia. Isi QTY Packing per ukuran; warna otomatis dari batch.</div>` +
        '<div class="packing-grid-head"><span>Size / Warna</span><span>QTY Packing</span><span>Retur</span></div>' +
        (data || [])
          .map(
            (x) =>
              `<div class="packing-size-row${x.packing_locked_at ? ' packing-size-locked' : ''}"><div class="packing-cut-cell"><div class="packing-auto-color"><span class="prod-size-swatch" style="background:${_prodColorHex(b.warna)}"></span><span>${_escProd(b.warna || 'Warna batch')}</span></div><strong class="packing-size-name">${_escProd(x.ukuran)}</strong></div><label>QTY<input class="f-input prod-final-qty" data-size="${_escProd(x.ukuran)}" data-cut="${x.qty_cutting}" data-jahit-retur="${x.retur_jahit || 0}" type="number" min="0" max="${Math.max(0, Number(x.qty_cutting || 0) - Number(x.retur_jahit || 0))}" placeholder="Qty" value="${Number(x.qty_final || 0) > 0 ? x.qty_final : ''}"${x.packing_locked_at ? ' disabled' : ''}></label><label>Retur<input class="f-input prod-pack-retur" data-size="${_escProd(x.ukuran)}" type="number" min="0" placeholder="0" readonly value="${x.retur_packing || ''}"${x.packing_locked_at ? ' disabled' : ''}></label></div>`,
          )
          .join('');
      el.querySelectorAll('.prod-final-qty').forEach((input) => {
        _bindProductionNumber(input);
        const syncRetur = () => {
          const cut = Math.max(0, Number(input.dataset.cut || 0)),
            jahitRetur = Math.max(0, Number(input.dataset.jahitRetur || 0)),
            otherGood = [...el.querySelectorAll('.prod-final-qty')]
              .filter((other) => other !== input)
              .reduce((sum, other) => sum + Math.max(0, Number(other.value || 0)), 0),
            maxBaik = Math.min(
              Math.max(0, cut - jahitRetur),
              Math.max(0, qcAvailable - otherGood),
            );
          input.max = String(maxBaik);
          const retur = input.closest('.packing-size-row')?.querySelector('.prod-pack-retur');
          if (String(input.value || '').trim() === '') {
            if (retur && !input.disabled) retur.value = '';
            _updatePackingQcHint(b);
            _updateProductionTotal();
            return;
          }
          let baik = Math.max(0, Number(input.value || 0));
          if (baik > maxBaik) {
            baik = maxBaik;
            input.value = String(maxBaik);
          }
          if (retur) retur.value = String(Math.max(0, cut - jahitRetur - baik));
          _updatePackingQcHint(b);
          _updateProductionTotal();
        };
        input.addEventListener('input', syncRetur);
        if (!input.disabled) syncRetur();
      });
      _updateProductionTotal();
    });
}
function _updatePackingQcHint(batch) {
  const hint = $('prod_packing_qc_hint');
  if (!hint || !batch) return;
  const allocated = [...document.querySelectorAll('.prod-final-qty')].reduce(
    (sum, input) => sum + Math.max(0, Number(input.value || 0)),
    0,
  );
  const available = _packingQcAvailable(batch);
  hint.textContent = `Hasil baik QC (Secondary): ${fmt(available)} pcs · sisa untuk Packing ${fmt(Math.max(0, available - allocated))} pcs.`;
}
window.onProductionBatchChange = () => {
  const batchId = Number($('prod_batch_packing')?.value || 0);
  const batch = _prodBatches.find((x) => Number(x.id) === batchId);
  if (!batch) {
    const note = $('prod_packing_ket');
    if (note) note.value = '';
    const grid = $('prod_packing_grid');
    if (grid) grid.innerHTML = '';
    _syncProductionBatchBrand(null, true);
    _syncProductionBatchJob(null, true);
    _renderPackingBatchTrigger();
    _updateProductionTotal();
    return;
  }
  _syncProductionBatchBrand(batch);
  _syncProductionBatchJob(batch, true);
  _updateProductionPrerequisiteState();
  _renderPackingRows();
  _updateProductionTotal();
  _renderPackingBatchTrigger();
};
window.onProductionJahitBatchChange = () => {
  const batchId = Number($('prod_batch_jahit')?.value || 0);
  const batch = _prodBatches.find((x) => Number(x.id) === batchId);
  _syncProductionBatchBrand(batch, true);
  _syncProductionBatchJob(batch, true);
  window._syncJahitRemainingFromGood();
  _updateProductionTotal();
  _renderJahitBatchTrigger();
};
window._syncProductionSourceOptions = () => {
  document.querySelectorAll('.production-source-option').forEach((button) => {
    const select = $(button.dataset.sourceSelect);
    button.classList.toggle('active', Boolean(select && select.value === button.dataset.sourceValue));
  });
};
window._chooseProductionSource = (selectId, value) => {
  const select = $(selectId);
  if (!select) return;
  select.value = value;
  window.onProductionSourceChange();
};
window.onProductionSourceChange = () => {
  window._syncProductionSourceOptions();
  const maklun = _isMaklunMode();
  _prodSetVisible('prodJahitCuttingFields', !maklun);
  _prodSetVisible('prodMaklunFields', maklun);
  const linkedAny = _prodRole() === 'linked';
  _prodSetVisible('produksiLinkedFields', linkedAny && !maklun);
  _prodSetVisible('prod_linked_source_field', linkedAny);
  _prodSetVisible('prodLinkedMaklunFields', linkedAny && maklun);
  _prodSetVisible('prod_linked_qty_fields', !(linkedAny && maklun));
  _prodSetVisible('prod_packing_maklun_fields', _prodRole() === 'packing' && maklun);
  const linkedBatchField = $('prod_batch_linked')?.closest('.field-group');
  if (linkedBatchField && linkedAny) linkedBatchField.style.display = maklun ? 'none' : '';
  const packingBatchField = $('prod_batch_packing')?.closest('.field-group');
  if (packingBatchField && _prodRole() === 'packing')
    packingBatchField.style.display = maklun ? 'none' : '';
  const hint = $('produksiFlowHint');
  if (hint)
    hint.textContent = maklun
      ? 'Maklun tanpa batch: pilih master Brand, Model, Warna, dan Qty. Stok diinput admin melalui Inventory.'
      : 'Pekerjaan dari Cutting; hasil baik dan retur dicatat, stok belum berkurang.';
  _renderProductionModels();
  _syncProductionBatchBrandLock();
  _syncProductionBatchJob(null, true);
  _updateProductionTotal();
};
function _bindProductionNumber(input) {
  input.addEventListener('keydown', (e) => {
    if (['e', 'E', '+', '-', '. ', '.', ','].includes(e.key)) e.preventDefault();
  });
  input.addEventListener('input', () => {
    input.value = String(input.value || '').replace(/\D/g, '');
    _updateProductionTotal();
  });
}
async function _saveProductionData(nama, bagian) {
  const role = _prodRole();
  if (role === 'cutting') {
    const brand = $('p_brand').value,
      model = $('prod_model').value,
      warna = $('prod_warna').value || '';
    const items = [...document.querySelectorAll('.prod-size-qty')]
      .map((el) => ({ ukuran: el.dataset.size, qty: Number(el.value || 0) }))
      .filter((x) => x.qty > 0);
    const total = items.reduce((s, x) => s + x.qty, 0);
    if (!brand || !model || !warna || !items.length)
      throw new Error('Lengkapi model, warna, dan minimal satu hasil ukuran Cutting.');
    const code =
      'CUT-' +
      new Date().toISOString().replace(/\D/g, '').slice(0, 14) +
      '-' +
      Math.random().toString(36).slice(2, 6).toUpperCase();
    const now = new Date(),
      historyDate = now.toLocaleDateString('id-ID'),
      historyTime = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const { data: result, error } = await invSb.rpc('rp_create_cutting_production', {
      p_batch_code: code,
      p_brand: brand,
      p_model: model,
      p_warna: warna,
      p_cutting_total: total,
      p_catatan: `Input Cutting oleh ${nama}`,
      p_history_date: historyDate,
      p_history_time: historyTime,
      p_items: items,
    });
    if (error) throw error;
    const savedCode = result?.[0]?.batch_code || code;
    return `✅ Cutting ${savedCode} masuk stok: ${total} pcs`;
  }
  if (_isMaklunMode()) {
    const brand = $('p_brand').value;
    const model = $('p_jenis').value;
    const warna = _maklunColor(role);
    const total = _maklunQty(role);
    if (!brand || !model || !warna || total < 1)
      throw new Error('Lengkapi master Brand, Model, Warna, dan Qty Maklun.');
    return `✅ Maklun ${brand} - ${model} - ${warna}: ${total} pcs tercatat; stok diinput admin.`;
  }
  if (role === 'linked') {
    const batchId = Number($('prod_batch_linked')?.value || 0);
    const baik = Math.max(0, Number($('prod_linked_baik')?.value || 0));
    const retur = _linkedStageAllowsRetur()
      ? Math.max(0, Number($('prod_linked_retur')?.value || 0))
      : 0;
    const qty = baik + retur;
    const returReason = String($('prod_linked_retur_reason')?.value || '').trim();
    if (!batchId) throw new Error('Pilih batch Cutting terlebih dahulu.');
    if (baik < 1 && retur < 1) throw new Error('Isi hasil baik atau retur terlebih dahulu.');
    if (retur > 0 && !returReason) {
      const error = new Error('Alasan retur/cacat wajib diisi.');
      error.code = 'RETUR_REASON_REQUIRED';
      error.fieldId = 'prod_linked_retur_reason';
      throw error;
    }
    const { data: batch, error: be } = await invSb
      .from('produksi_batch')
      .select('id,batch_code,brand,model,cutting_total')
      .eq('id', batchId)
      .single();
    if (be) throw be;
    const available = _linkedBatchRemaining(batch);
    if (qty < 1) throw new Error('Isi hasil pekerjaan terlebih dahulu.');
    if (qty > available) throw new Error(`Qty melebihi sisa batch. Maksimal ${available} pcs.`);
    if (String(_currentLinkedStage()).toLowerCase() === 'jahit') {
      const { error: jahitError } = await invSb.rpc('rp_record_jahit_production', {
        p_batch_id: batchId,
        p_qty_baik: baik,
        p_qty_retur: retur,
        p_keterangan: returReason,
      });
      if (jahitError) throw jahitError;
    }

    return `✅ ${bagian} tersimpan pada batch ${batch.batch_code}: ${baik} baik + ${retur} retur (diteruskan ${baik} pcs)`;
  }
  const batchId = Number(
    $(role === 'jahit' ? 'prod_batch_jahit' : 'prod_batch_packing')?.value || 0,
  );
  if (!batchId) throw new Error('Pilih batch produksi.');
  const { data: batch, error: be } = await invSb
    .from('produksi_batch')
    .select('*,produksi_batch_item(*)')
    .eq('id', batchId)
    .single();
  if (be) throw be;
  if (role === 'jahit') {
    const baik = Math.max(0, Number($('prod_jahit_baik').value || 0));
    const sudahDikerjakan =
      Math.max(0, Number(batch.jahit_baik || 0)) + Math.max(0, Number(batch.jahit_retur || 0));
    const retur = Math.max(0, Number($('prod_jahit_retur').value || 0));
    const sisaBatch = Math.max(0, Number(batch.cutting_total || 0) - sudahDikerjakan);
    if (baik + retur < 1) throw new Error('Isi hasil baik atau retur Jahit terlebih dahulu.');
    if (baik + retur > sisaBatch)
      throw new Error(`Hasil baik + retur melebihi sisa pekerjaan. Maksimal ${sisaBatch} pcs.`);
    if (retur > 0 && !$('prod_jahit_ket').value.trim()) {
      const error = new Error('Alasan retur/cacat wajib diisi.');
      error.code = 'RETUR_REASON_REQUIRED';
      error.fieldId = 'prod_jahit_ket';
      throw error;
    }
    const { error } = await invSb.rpc('rp_record_jahit_production', {
      p_batch_id: batchId,
      p_qty_baik: baik,
      p_qty_retur: retur,
      p_keterangan: $('prod_jahit_ket').value.trim(),
    });
    if (error) throw error;
    return `✅ Hasil Jahit tersimpan: ${baik} baik + ${retur} retur.`;
  }
  const finals = [...document.querySelectorAll('.prod-final-qty')],
    packs = [...document.querySelectorAll('.prod-pack-retur')];
  if (!finals.length) throw new Error('Rincian ukuran belum tersedia.');
  const selectedFinals = finals.filter((f) => !f.disabled && String(f.value || '').trim() !== '');
  if (!selectedFinals.length) throw new Error('Pilih minimal satu ukuran yang belum diklaim.');
  let totalFinal = 0,
    totalRetur = 0,
    totalKoreksiStok = 0;
  let selectedUpstreamTotal = 0;
  for (const f of selectedFinals) {
    const p = packs.find((x) => x.dataset.size === f.dataset.size),
      baik = Number(f.value || 0),
      rp = Number(p?.value || 0);
    totalFinal += baik;
    totalRetur += rp;
    selectedUpstreamTotal += Math.max(
      0,
      Number(f.dataset.cut || 0) - Number(f.dataset.jahitRetur || 0),
    );
    totalKoreksiStok += Math.max(0, Number(f.dataset.cut || 0) - baik);
  }
  const qcBatch = _prodBatches.find((item) => Number(item.id) === batchId);
  const qcAvailable = _packingQcAvailable(qcBatch);
  if (totalFinal > qcAvailable)
    throw new Error(`Total hasil Packing ${totalFinal} pcs melebihi hasil baik QC ${qcAvailable} pcs.`);
  if (totalFinal + totalRetur !== selectedUpstreamTotal)
    throw new Error(`Total ukuran yang dipilih harus ${selectedUpstreamTotal} pcs (baik + retur).`);
  if (!_isPackingStockSection())
    return `✅ QC selesai dicatat: ${totalFinal} baik + ${totalRetur} retur. Stok tetap dikelola Packing.`;
  const now = new Date();
  const { error } = await invSb.rpc('rp_record_packing_production', {
    p_batch_id: batchId,
    p_total_final: totalFinal,
    p_items: selectedFinals.map((f) => ({
      ukuran: f.dataset.size,
      qty_final: Number(f.value || 0),
      retur_packing: Number(packs.find((x) => x.dataset.size === f.dataset.size)?.value || 0),
      qty: Math.max(0, Number(f.dataset.cut || 0) - Number(f.value || 0)),
    })),
    p_add_stock_history: true,
    p_history_date: now.toLocaleDateString('id-ID'),
    p_history_time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    p_history_note: `PACKING batch ${batch.batch_code} | koreksi stok ${totalKoreksiStok} pcs | retur packing ${totalRetur} pcs | ${$('prod_packing_ket').value.trim()}`,
    p_warna: batch.warna,
  });
  if (error) throw error;
  return `✅ Packing selesai. Stok final: ${totalFinal} pcs.`;
}
function _refreshProductionForm() {
  const role = _prodRole(),
    active = !!role;
  _updateProductionPrerequisiteState();
  // Bagian lanjutan (Overdek, Obras, Sablon, Bordir, Finishing) sudah memilih
  // batch pada kartu pekerjaan di atas. Jangan tampilkan kartu Alur Produksi
  // kosong/duplikat untuk bagian tersebut; detail tetap dipakai untuk Cutting,
  // Jahit, dan Packing.
  _prodSetVisible('produksiFormCard', active && role !== 'linked');
  const brandCard = document.querySelector('.card-brand');
  if (brandCard) {
    brandCard.classList.toggle('batch-linked', role === 'linked');
    brandCard.classList.toggle(
      'batch-driven',
      ['linked', 'jahit', 'packing'].includes(role) && !_isMaklunMode(),
    );
    brandCard.classList.toggle('packing-section', role === 'packing');
  }
  const brandJobRow = $('p_brand_job_row'),
    payrollQty = $('p_payroll_qty_field'),
    priceHint = $('p_hargaHint');
  if (brandJobRow) brandJobRow.style.gridTemplateColumns = 'repeat(2,minmax(0,1fr))';
  if (payrollQty) payrollQty.style.display = role ? 'none' : '';
  if (priceHint) priceHint.style.display = role === 'linked' ? '' : 'none';
  _syncProductionBatchBrandLock();
  _renderChoicePickerTrigger('brand');
  _renderChoicePickerTrigger('jenis');
  document
    .querySelectorAll('#produksiFormCard .field-row2')
    .forEach((row) => (row.style.gridTemplateColumns = active ? '1fr' : ''));
  if (!active) {
    _updateBtnSimpan();
    return;
  }
  const flowHint = $('produksiFlowHint');
  if (flowHint)
    flowHint.textContent =
      role === 'cutting'
        ? 'Cutting menambah stok awal berdasarkan rincian ukuran.'
        : role === 'jahit'
          ? 'Jahit mengisi hasil sesuai sisa pekerjaan; retur dicatat hanya di Packing.'
          : role === 'linked'
            ? 'Pekerjaan ini memakai batch Cutting dan mengurangi sisa pekerjaan.'
            : _isPackingStockSection()
              ? 'Packing melakukan verifikasi final, mencatat retur, dan memperbarui stok.'
              : 'QC memakai form Packing untuk verifikasi final; hasil dicatat tanpa mengubah stok.';
  _prodSetVisible('produksiCuttingFields', role === 'cutting');
  _prodSetVisible('produksiLinkedFields', role === 'linked');
  _prodSetVisible('produksiLinkedDetails', role === 'linked');
  _prodSetVisible('produksiJahitFields', role === 'jahit');
  _prodSetVisible('produksiPackingFields', role === 'packing');
  if (role === 'jahit' || role === 'packing' || role === 'linked')
    window.onProductionSourceChange();
  else {
    _prodSetVisible('prod_linked_source_field', false);
    _prodSetVisible('prodLinkedMaklunFields', false);
    _prodSetVisible('prod_packing_maklun_fields', false);
    _prodSetVisible('prod_linked_qty_fields', true);
  }
  _updateProductionTotal();
  if (role === 'cutting') _renderProductionModels();
  else _loadProductionBatches();
}

// Sama seperti aplikasi utama: tolak karakter yang bisa membentuk tag/atribut
// agar input tidak bisa dipakai untuk XSS di halaman admin.
function _validateRecordData(value) {
  if (typeof value === 'string' && /[<>&`\\]/.test(value)) {
    throw new Error('Teks tidak boleh mengandung karakter <, >, &, `, atau \\');
  }
  if (value && typeof value === 'object') Object.values(value).forEach(_validateRecordData);
}
function _genId() {
  return crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '')
    : 'id' + Date.now() + Math.random().toString(36).slice(2);
}
// Insert idempoten untuk transaksi input pekerjaan. Jika request pertama
// sebenarnya sudah diterima server tetapi response timeout, percobaan ulang
// dengan ID yang sama tidak membuat baris kedua.
async function sbInsertRowIdempotent(table, id, data) {
  _validateRecordData(data);
  const { error } = await sb.from(table).insert({ id, data });
  if (!error) return { id };

  // Konflik ID berarti transaksi kemungkinan sudah tersimpan. Verifikasi
  // dengan read agar error jaringan/RLS tidak salah dianggap sukses.
  const { data: existing, error: readError } = await sb
    .from(table)
    .select('id')
    .eq('id', id)
    .maybeSingle();
  if (!readError && existing && existing.id === id) return { id, alreadyExists: true };
  throw error;
}
async function sbGetAllRows(table) {
  const PAGE_SIZE = 1000;
  let rows = [],
    from = 0;
  while (true) {
    const { data: page, error } = await sb
      .from(table)
      .select('id, data')
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    // Jangan berhenti hanya karena page < PAGE_SIZE: batas max-rows di server
    // bisa lebih kecil dari PAGE_SIZE sehingga data terpotong. Lanjut sampai kosong.
    if (!page || page.length === 0) break;
    rows = rows.concat(page);
    from += page.length;
  }
  return rows;
}
async function sbDeleteRow(table, id) {
  const { error } = await sb.from(table).delete().eq('id', id);
  if (error) throw error;
}
async function _reserveLinkedBatchAtomic(requestId, batchId, qty, knownUsed, productionStage) {
  const { data, error } = await invSb.rpc('rp_reserve_linked_batch', {
    p_request_id: String(requestId),
    p_batch_id: Number(batchId),
    p_qty: Number(qty),
    p_known_used: Number(knownUsed || 0),
    p_production_stage: String(productionStage || '').toUpperCase(),
  });
  if (error) {
    const message = String(error.message || '');
    if (message.includes('BATCH_QTY_EXCEEDED')) {
      const parts = message.split(':');
      throw new Error(
        `Batch sudah dipakai pegawai lain. Sisa terbaru ${fmt(Number(parts[1]) || 0)} pcs. Muat ulang batch lalu coba lagi.`,
      );
    }
    if (message.includes('BATCH_NOT_FOUND'))
      throw new Error('Batch Cutting tidak ditemukan atau sudah ditutup.');
    throw error;
  }
  return data?.[0] || data;
}
async function _releaseLinkedBatchAtomic(requestId, batchId) {
  if (!requestId || !batchId) return;
  const { error } = await invSb.rpc('rp_release_linked_batch', {
    p_request_id: String(requestId),
    p_batch_id: Number(batchId),
  });
  if (error) throw error;
}

// ===== STATE =====
let MASTER = {
  pegawai: [],
  pegawaiData: {},
  hargaList: [],
  harga: {},
  inputLocked: false,
  inputLockNote: '',
};
let _initFlags = { master: false, harga: false };
let _appInitialized = false;
let _initTimeout;
const INPUT_DB_VERSION = 1;
let _pendingInputQueue = [];
let _pendingInputReady = false;
let _inputDbPromise = null;

function _openInputDb() {
  if (_inputDbPromise) return _inputDbPromise;
  _inputDbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB tidak tersedia'));
      return;
    }
    const req = indexedDB.open(INPUT_DB_NAME, INPUT_DB_VERSION);
    req.onupgradeneeded = () => req.result.createObjectStore('pending', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka penyimpanan offline'));
  });
  return _inputDbPromise;
}
function _idbGetAll(db) {
  return new Promise((resolve, reject) => {
    const req = db.transaction('pending', 'readonly').objectStore('pending').getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
function _idbPut(db, tx) {
  return new Promise((resolve, reject) => {
    const req = db.transaction('pending', 'readwrite').objectStore('pending').put(tx);
    req.onsuccess = resolve;
    req.onerror = () => reject(req.error);
  });
}
function _idbDelete(db, id) {
  return new Promise((resolve, reject) => {
    const req = db.transaction('pending', 'readwrite').objectStore('pending').delete(id);
    req.onsuccess = resolve;
    req.onerror = () => reject(req.error);
  });
}
async function _loadPendingInputQueue() {
  try {
    const db = await _openInputDb();
    _pendingInputQueue = await _idbGetAll(db);
    if (!_pendingInputQueue.length) {
      const scoped = JSON.parse(localStorage.getItem(INPUT_PENDING_KEY) || '[]');
      if (Array.isArray(scoped)) {
        _pendingInputQueue = scoped.filter((tx) => tx && tx.id && tx.data);
        for (const tx of _pendingInputQueue) await _idbPut(db, tx);
        if (_pendingInputQueue.length) localStorage.removeItem(INPUT_PENDING_KEY);
      }
    }
    // Antrean global versi lama tetap tersimpan, tetapi tidak diunggah karena
    // kepemilikan akun pembuatnya tidak dapat dipastikan.
    _pendingInputReady = true;
  } catch (e) {
    console.error('Penyimpanan offline tidak tersedia:', e);
    try {
      const scoped = JSON.parse(localStorage.getItem(INPUT_PENDING_KEY) || '[]');
      _pendingInputQueue = Array.isArray(scoped)
        ? scoped.filter((tx) => tx && tx.id && tx.data)
        : [];
    } catch {
      _pendingInputQueue = [];
    }
    _pendingInputReady = true;
  }
  _updatePendingInputUI();
  _retryPendingInputs();
}
function _updatePendingInputUI() {
  const btn = $('btnSinkronkan');
  const count = $('pendingInputCount');
  const n = _pendingInputQueue.length;
  if (btn) btn.style.display = n ? 'block' : 'none';
  if (count) count.textContent = n ? `(${n})` : '';
}
async function _savePendingInput(tx) {
  try {
    const db = await _openInputDb();
    await _idbPut(db, tx);
  } catch {
    localStorage.setItem(INPUT_PENDING_KEY, JSON.stringify(_pendingInputQueue));
    _pendingInputReady = true;
  }
  _updatePendingInputUI();
}
function _inputFingerprint(data) {
  return [
    data.nama,
    data.bagian,
    data.brand,
    data.jenis,
    data.qty,
    data.harga,
    data.jumlah,
    data.tanggalISO,
  ].join('|');
}
async function _getOrCreatePendingInput(data) {
  const fingerprint = _inputFingerprint(data);
  let tx = _pendingInputQueue.find((x) => x.fingerprint === fingerprint);
  if (!tx) {
    tx = { id: _genId(), fingerprint, data };
    _pendingInputQueue.push(tx);
    await _savePendingInput(tx);
  }
  return tx;
}
async function _removePendingInput(id) {
  _pendingInputQueue = _pendingInputQueue.filter((x) => x.id !== id);
  try {
    const db = await _openInputDb();
    await _idbDelete(db, id);
  } catch {
    localStorage.setItem(INPUT_PENDING_KEY, JSON.stringify(_pendingInputQueue));
  }
  _updatePendingInputUI();
}
async function _retryPendingInputs() {
  // Transaksi di antrean adalah input yang sudah lebih dulu dikonfirmasi
  // pegawai dengan tombol Simpan. Status input OFF hanya memblokir transaksi
  // baru, bukan menghalangi penyelesaian transaksi lama yang tertunda.
  if (!_pendingInputReady || !_pendingInputQueue.length) return;
  for (const tx of [..._pendingInputQueue]) {
    try {
      await sbInsertRowIdempotent(COL.input, tx.id, tx.data);
      if (tx.reservation) {
        await _reserveLinkedBatchAtomic(
          tx.id,
          tx.reservation.batchId,
          tx.reservation.qty,
          tx.reservation.knownUsed,
          tx.reservation.productionStage,
        );
      }
      await _removePendingInput(tx.id);
    } catch (e) {
      // Tetap simpan untuk dicoba lagi pada submit berikutnya / refresh.
      console.warn('Input tertunda belum tersinkron:', e.message);
    }
  }
  _updatePendingInputUI();
}
window.sinkronkanDataTertunda = async () => {
  const btn = $('btnSinkronkan');
  if (btn) {
    btn.disabled = true;
    btn.style.opacity = '.6';
  }
  await _retryPendingInputs();
  if (btn) {
    btn.disabled = false;
    btn.style.opacity = '';
  }
  if (_pendingInputQueue.length) showToast('⚠ Masih ada data yang belum tersinkron.');
  else showToast('✅ Semua data sudah tersinkron.');
};

// Aplikasi pegawai tetap menjadi pihak yang menyelesaikan sinkronisasi;
// admin tidak perlu membuka aplikasi payroll setiap hari.
window.addEventListener('online', _retryPendingInputs);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') _retryPendingInputs();
});

// Tampilkan kartu "Input Ditutup" & sembunyikan form kalau admin menutup
// input dari app Payroll (payroll_master, type:'pegawai_input_status').
function _applyInputLockUI() {
  const lockedCard = $('inputLockedCard');
  const formWrap = $('inputFormWrap');
  if (!lockedCard || !formWrap) return;
  if (MASTER.inputLocked) {
    lockedCard.style.display = 'block';
    formWrap.style.display = 'none';
  } else {
    lockedCard.style.display = 'none';
    formWrap.style.display = '';
  }
  const msgEl = $('inputLockedMsg');
  if (msgEl) {
    msgEl.textContent =
      MASTER.inputLockNote ||
      'Admin sedang menutup input data untuk sementara. Silakan coba lagi nanti atau hubungi admin.';
  }
}

// Normalisasi bagian: abaikan spasi ujung & huruf besar/kecil supaya filter tidak salah buang pekerjaan
const _nb = (v) =>
  String(v == null ? '' : v)
    .trim()
    .toLowerCase();
const _nk = (v) => _nb(v).replace(/[^a-z0-9]/g, '');
// Cari harga berdasarkan brand + bagian pegawai + pekerjaan.
function hargaFor(brand, bagian, jenis) {
  const b = _nb(bagian);
  if (b && MASTER.harga[brand + '|' + b + '|' + jenis])
    return MASTER.harga[brand + '|' + b + '|' + jenis];
  if (MASTER.harga[brand + '||' + jenis]) return MASTER.harga[brand + '||' + jenis]; // baris harga tanpa bagian
  if (!b) return MASTER.harga[brand + '|' + jenis] || 0; // pegawai tanpa bagian: perilaku lama
  const normalized = (MASTER.hargaList || []).find(
    (h) =>
      _nk(h.brand) === _nk(brand) &&
      (!_nk(h.bagian) || _nk(h.bagian) === _nk(bagian)) &&
      _nk(h.pekerjaan) === _nk(jenis),
  );
  if (normalized) return Number(normalized.harga || 0);
  return 0;
}
function hargaProduksiFor(brand, bagian, jenis) {
  const direct = hargaFor(brand, bagian, jenis);
  if (direct > 0) return direct;
  const isCurrentAdmin = RADJA_IDENTITY?.role === 'employee' && _nk(bagian) === 'admin' &&
    (_nk(RADJA_IDENTITY.bagian) === 'admin' || _nk(RADJA_IDENTITY.kelompok_form) === 'admin');
  if (_nk(brand) === 'administrasi' && _nk(jenis) === 'admin' && isCurrentAdmin) {
    const personalAdminRate = hargaFor('ADMINISTRASI', bagian, RADJA_IDENTITY.name);
    if (personalAdminRate > 0) return Number(personalAdminRate);
  }
  const rows = (MASTER.hargaList || []).filter(
    (h) =>
      _nk(h.brand) === _nk(brand) &&
      (!_nk(bagian) || !_nk(h.bagian) || _nk(h.bagian) === _nk(bagian)) &&
      _nk(h.pekerjaan) === _nk(jenis),
  );
  if (rows.length) return Number(rows[0].harga || 0);
  return 0;
}
function resetSelect(id, items, placeholder, disabled = false) {
  const el = $(id);
  el.innerHTML =
    `<option value="" class="f-placeholder">${placeholder}</option>` +
    items.map((x) => `<option value="${x}">${x}</option>`).join('');
  el.value = '';
  el.disabled = disabled;
  const pickerType = Object.keys(_choicePickerConfig).find(
    (type) => _choicePickerConfig[type].selectId === id,
  );
  if (pickerType) _renderChoicePickerTrigger(pickerType);
}

function _tryInit() {
  if (!Object.values(_initFlags).every(Boolean)) return;
  clearTimeout(_initTimeout);
  hideLoading();
  if (_appInitialized) {
    _refreshFormAfterMasterUpdate();
    return;
  }
  _appInitialized = true;

  const isEmployee = RADJA_IDENTITY.role === 'employee';
  const namaOptions = isEmployee ? [RADJA_IDENTITY.name] : MASTER.pegawai;
  resetSelect('p_nama', namaOptions, '-- pilih nama kamu --', isEmployee);
  const employeePickerCard = $('employeePickerCard');
  if (employeePickerCard) employeePickerCard.style.display = isEmployee ? 'none' : '';
  const identityBar = $('employeeIdentityBar');
  if (identityBar) identityBar.style.display = 'flex';
  const identityName = $('employeeIdentityName');
  if (identityName) identityName.textContent = isEmployee ? RADJA_IDENTITY.name : 'Owner';
  const identitySection = $('employeeIdentitySection');
  if (identitySection)
    identitySection.textContent = isEmployee
      ? `Bagian: ${RADJA_IDENTITY.bagian || 'Belum diatur'}`
      : 'Akun Owner';
  if (isEmployee) {
    $('p_nama').value = RADJA_IDENTITY.name;
    _renderEmployeeNamePicker();
    window.onGantiNama();
  } else {
    const lastNama = localStorage.getItem(LS_KEY);
    if (lastNama && namaOptions.includes(lastNama)) {
      $('p_nama').value = lastNama;
      window.onGantiNama(false);
    }
  }
  _retryPendingInputs();
  _showUpdateNotifIfNeeded();
  window.RadjaAuthTransition?.finish();
}

// ID unik untuk update tampilan ini. Kalau nanti ada update tampilan baru,
// tinggal ganti ID-nya (mis. 'ui_2026_09_01') supaya notif muncul lagi.
// Ini TIDAK menyentuh p_nama sama sekali -- nama yang sudah dipilih/terkunci
// tetap seperti apa adanya, notif ini cuma info tampilan.
const UPDATE_NOTIF_ID = 'ui_2026_08_08';
const UPDATE_NOTIF_KEY = 'radja_update_seen';
function _showUpdateNotifIfNeeded() {
  // Notifikasi update tampilan dinonaktifkan agar tidak mengganggu alur input.
  // Popup tetap dipertahankan di markup untuk kompatibilitas, tetapi tidak lagi dibuka otomatis.
  return;
}
window.tutupUpdateNotif = () => {
  try {
    localStorage.setItem(UPDATE_NOTIF_KEY, UPDATE_NOTIF_ID);
  } catch {}
  const el = $('updateNotifOverlay');
  if (el) el.classList.remove('active');
};

function _showDbError(msg) {
  clearTimeout(_initTimeout);
  window.RadjaAuthTransition?.finish();
  const el = $('loadingText');
  el.innerHTML = msg;
  el.style.color = '#EF4444';
  el.style.fontSize = '11.5px';
  el.style.letterSpacing = '0';
  el.style.textTransform = 'none';
  $('loadingRetryBtn').style.display = 'inline-block';
}

function watchTable(table, onNext, onError) {
  let seq = 0;
  function fetchAndPush() {
    const mySeq = ++seq;
    sbGetAllRows(table)
      .then((rows) => {
        if (mySeq === seq) onNext(rows);
      })
      .catch((err) => onError && onError(err));
  }
  fetchAndPush();
  const channel = sb
    .channel('realtime:' + table + ':' + Math.random().toString(36).slice(2))
    .on('postgres_changes', { event: '*', schema: 'public', table }, () => fetchAndPush())
    .subscribe();
  return () => sb.removeChannel(channel);
}

function initMaster() {
  watchTable(
    COL.master,
    (rows) => {
      const m = { pegawai: [], pegawaiData: {} };
      let ownEmployeeData = null;
      rows.forEach((r) => {
        const data = r.data || {};
        if (
          data.type === 'pegawai' &&
          (RADJA_IDENTITY.role !== 'employee' || data.employee_id === RADJA_IDENTITY.id)
        ) {
          m.pegawai.push(data.nama);
          m.pegawaiData[data.nama] = {
            bagian: data.bagian || '',
            subbagian: data.subbagian || '',
            kelompok_form: data.kelompok_form || '',
          };
          if (data.employee_id === RADJA_IDENTITY.id) ownEmployeeData = m.pegawaiData[data.nama];
        }
        if (data.type === 'pegawai_input_status') {
          MASTER.inputLocked = (data.status || 'on') === 'off';
          MASTER.inputLockNote = data.note || '';
        }
      });
      MASTER.pegawai =
        RADJA_IDENTITY.role === 'employee'
          ? [RADJA_IDENTITY.name]
          : m.pegawai.sort((a, b) => String(a).localeCompare(String(b), 'id'));
      MASTER.pegawaiData =
        RADJA_IDENTITY.role === 'employee'
          ? {
              [RADJA_IDENTITY.name]: {
                ...(ownEmployeeData || {}),
                bagian: RADJA_IDENTITY.bagian,
                kelompok_form: RADJA_IDENTITY.kelompok_form,
              },
            }
          : m.pegawaiData;
      _initFlags.master = true;
      _tryInit();
      _applyInputLockUI();
    },
    (err) =>
      _showDbError(
        '⚠ Gagal membaca data pegawai.<br>Cek koneksi internet, lalu coba lagi.<br><span style="opacity:.6">' +
          (err.message || '') +
          '</span>',
      ),
  );

  watchTable(
    COL.harga,
    (rows) => {
      MASTER.harga = {};
      MASTER.hargaList = [];
      rows.forEach((r) => {
        const data = r.data || {};
        if (data.brand) {
          const pekerjaan = data.model || data.pekerjaan || '';
          const key = pekerjaan ? data.brand + '|' + pekerjaan : data.brand;
          MASTER.harga[key] = data.harga; // key lama (tanpa bagian) -- hanya fallback untuk pegawai tanpa bagian
          // Key utama: brand|bagian|pekerjaan, supaya pekerjaan bernama sama di bagian berbeda tidak saling menimpa
          if (pekerjaan)
            MASTER.harga[data.brand + '|' + _nb(data.bagian) + '|' + pekerjaan] = data.harga;
          MASTER.hargaList.push({
            brand: data.brand,
            bagian: data.bagian || '',
            model: data.model || '',
            pekerjaan,
            harga: data.harga,
          });
        }
      });
      _initFlags.harga = true;
      _tryInit();
    },
    (err) =>
      _showDbError(
        '⚠ Gagal membaca data harga.<br>Cek koneksi internet, lalu coba lagi.<br><span style="opacity:.6">' +
          (err.message || '') +
          '</span>',
      ),
  );
}

// ===== FORM PEGAWAI =====
window.onGantiNama = () => {
  const nama = RADJA_IDENTITY.role === 'employee' ? RADJA_IDENTITY.name : $('p_nama').value;
  if (RADJA_IDENTITY.role === 'employee') $('p_nama').value = nama;
  _renderEmployeeNamePicker();
  const peg = MASTER.pegawaiData[nama] || { bagian: '' };
  const chip = $('p_bagianChip');
  if (peg.bagian) {
    chip.classList.remove('empty');
    chip.innerHTML = `<i class="fa-solid fa-layer-group"></i> <span>Bagian: ${peg.bagian}</span>`;
  } else {
    chip.classList.add('empty');
    chip.innerHTML = `<i class="fa-solid fa-layer-group"></i> <span>Bagian belum diset — hubungi admin</span>`;
  }
  if (nama) localStorage.setItem(LS_KEY, nama);
  else localStorage.removeItem(LS_KEY);

  const brandsForBagian = [
    ...new Set(
      MASTER.hargaList
        .filter((h) => !_nb(peg.bagian) || !_nb(h.bagian) || _nb(h.bagian) === _nb(peg.bagian))
        .map((h) => h.brand),
    ),
  ]
    .filter(Boolean)
    .sort();
  resetSelect('p_brand', brandsForBagian, '-- pilih brand --', !nama || !brandsForBagian.length);
  resetSelect('p_jenis', [], '-- pekerjaan --', true);
  _resetQty();
  _updateBtnSimpan();
  _refreshProductionForm();
  _loadProductionMasters();
  window.muatRiwayat();
};

window.onGantiBrand = () => {
  const brand = $('p_brand').value;
  _renderChoicePickerTrigger('brand');
  const bagian = (MASTER.pegawaiData[$('p_nama').value] || {}).bagian || '';
  const pekerjaanList = [
    ...new Set(
      MASTER.hargaList
        .filter(
          (h) =>
            h.brand === brand &&
            (!_nb(bagian) || !_nb(h.bagian) || _nb(h.bagian) === _nb(bagian)) &&
            h.pekerjaan,
        )
        .map((h) => h.pekerjaan),
    ),
  ].sort();
  const isCurrentAdmin = RADJA_IDENTITY?.role === 'employee' && _nb(bagian) === 'admin' &&
    (_nk(RADJA_IDENTITY.bagian) === 'admin' || _nk(RADJA_IDENTITY.kelompok_form) === 'admin');
  if (_nk(brand) === 'administrasi' && isCurrentAdmin &&
      hargaFor('ADMINISTRASI', bagian, RADJA_IDENTITY.name) > 0 &&
      !pekerjaanList.some((pekerjaan) => _nk(pekerjaan) === 'admin')) {
    pekerjaanList.push('ADMIN');
    pekerjaanList.sort((a, b) => a.localeCompare(b, 'id'));
  }
  resetSelect('p_jenis', pekerjaanList, '-- pekerjaan --', !brand || !pekerjaanList.length);
  _resetQty();
  $('p_hargaHint').className = 'harga-hint show';
  $('p_hargaHint').innerHTML = 'Harga satuan: <b>Rp 0</b>';
  _renderProductionModels();
  _refreshProductionForm();
  _updateBtnSimpan();
};

function _refreshFormAfterMasterUpdate() {
  const previous = {
    nama: $('p_nama').value,
    brand: $('p_brand').value,
    jenis: $('p_jenis').value,
    qty: $('p_qty').value,
  };
  const isEmployee = RADJA_IDENTITY.role === 'employee';
  const nama = isEmployee
    ? RADJA_IDENTITY.name
    : MASTER.pegawai.includes(previous.nama)
      ? previous.nama
      : '';
  const sameEmployee = nama === previous.nama;

  resetSelect(
    'p_nama',
    isEmployee ? [RADJA_IDENTITY.name] : MASTER.pegawai,
    '-- pilih nama kamu --',
    isEmployee,
  );
  $('p_nama').value = nama;
  window.onGantiNama();

  if (!sameEmployee) {
    if (previous.jenis)
      showToast('⚠ Data pegawai berubah. Pilih kembali pekerjaan yang belum disimpan.');
    return;
  }

  const brandOptions = [...$('p_brand').options].map((option) => option.value);
  if (!previous.brand || !brandOptions.includes(previous.brand)) {
    if (previous.jenis)
      showToast('⚠ Daftar brand berubah. Pilih kembali pekerjaan yang belum disimpan.');
    return;
  }

  $('p_brand').value = previous.brand;
  window.onGantiBrand();
  const jenisOptions = [...$('p_jenis').options].map((option) => option.value);
  if (!previous.jenis || !jenisOptions.includes(previous.jenis)) {
    if (previous.jenis)
      showToast('⚠ Daftar pekerjaan berubah. Pilih kembali pekerjaan yang belum disimpan.');
    return;
  }

  $('p_jenis').value = previous.jenis;
  const qty = parseInt(previous.qty, 10) || 0;
  $('p_qty').value = qty > 0 ? String(qty) : '';
  $('p_qtyDisplay').value = qty > 0 ? String(qty) : '';
  $('p_qtyDisplay').classList.toggle('f-placeholder', !(qty > 0));

  const harga = hargaProduksiFor(previous.brand, (MASTER.pegawaiData[nama] || {}).bagian, previous.jenis);
  const hint = $('p_hargaHint');
  if (harga > 0) {
    $('p_qtyTrigger').style.opacity = '1';
    $('p_qtyTrigger').style.pointerEvents = 'auto';
    hint.className = 'harga-hint show';
    hint.innerHTML = `Harga satuan: <b>Rp ${fmt(harga)}</b>`;
  } else {
    $('p_qtyTrigger').style.opacity = '0.4';
    $('p_qtyTrigger').style.pointerEvents = 'none';
    hint.className = 'harga-hint show warn';
    hint.innerHTML =
      '<i class="fa-solid fa-triangle-exclamation"></i> Harga belum diset admin untuk pekerjaan ini';
  }
  _updateBtnSimpan();
}

window.onGantiJenis = () => {
  const brand = $('p_brand').value;
  const jenis = $('p_jenis').value;
  _renderChoicePickerTrigger('jenis');
  if (_prodRole() && $('prod_model') && jenis) $('prod_model').value = jenis;
  _resetQty();
  const hint = $('p_hargaHint');
  if (brand && jenis) {
    const harga = hargaProduksiFor(
      brand,
      (MASTER.pegawaiData[$('p_nama').value] || {}).bagian,
      jenis,
    );
    if (harga) {
      $('p_qtyTrigger').style.opacity = '1';
      $('p_qtyTrigger').style.pointerEvents = 'auto';
      hint.className = 'harga-hint show';
      hint.innerHTML = `Harga satuan: <b>Rp ${fmt(harga)}</b>`;
    } else {
      hint.className = 'harga-hint show warn';
      hint.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> Harga belum diset admin untuk pekerjaan ini`;
    }
  } else {
    hint.className = 'harga-hint show';
    hint.innerHTML = 'Harga satuan: <b>Rp 0</b>';
  }
  _updateProductionPrerequisiteState();
  _updateBtnSimpan();
};

function _resetQty() {
  $('p_qty').value = '';
  $('p_qtyDisplay').value = '';
  $('p_qtyDisplay').classList.add('f-placeholder');
  $('p_qtyTrigger').style.opacity = '0.4';
  $('p_qtyTrigger').style.pointerEvents = 'none';
  _setQtyInvalid(false);
  _setQtyLimitHint('');
}
function _resetProductionFields() {
  if ($('p_jenis')) $('p_jenis').value = '';
  [
    'prod_model',
    'prod_warna',
    'prod_maklun_warna',
    'prod_maklun_qty',
    'prod_linked_maklun_warna',
    'prod_linked_maklun_qty',
    'prod_packing_maklun_warna',
    'prod_packing_maklun_qty',
    'prod_packing_source',
    'prod_linked_source',
    'prod_batch_jahit',
    'prod_batch_packing',
    'prod_batch_linked',
  ].forEach((id) => {
    const el = $(id);
    if (el) el.value = '';
  });
  if ($('prod_source')) $('prod_source').value = 'cutting';
  [
    'prod_jahit_baik',
    'prod_jahit_retur',
    'prod_jahit_ket',
    'prod_packing_ket',
    'prod_linked_baik',
    'prod_linked_retur',
    'prod_linked_retur_reason',
  ].forEach((id) => {
    const el = $(id);
    if (el) el.value = '';
  });
  document
    .querySelectorAll('.prod-size-qty,.prod-maklun-size-qty,.prod-final-qty,.prod-pack-retur')
    .forEach((el) => (el.value = ''));
  const sizeGrid = $('prod_size_grid');
  if (sizeGrid) _renderProductionSizeRows();
  const total = $('prod_total_qty');
  if (total) total.textContent = 'QTY: 0 PCS';
  const grid = $('prod_packing_grid');
  if (grid) grid.innerHTML = '';
  _syncProductionBatchBrandLock();
  _updateFilledFieldStates();
  _updateProductionTotal();
}
function _resetWorkEntryFormAfterSave() {
  if (RADJA_IDENTITY.role !== 'employee') $('p_nama').value = '';
  _riwayatWeekOffset = 0;
  _riwayatLoadedKey = '';
  _riwayatRequestKey = '';
  _riwayatRequest = null;
  _riwayatRequestVersion++;
  _renderHistoryPeriod();
  window.onGantiNama();
  _resetProductionFields();
  _updateBtnSimpan();
}
window.cancelTransaksi = () => {
  window.onGantiBrand();
  _resetProductionFields();
  showToast('Transaksi dibatalkan');
};
function _updateBtnSimpan() {
  const nama = $('p_nama').value,
    brand = $('p_brand').value,
    jenis = $('p_jenis').value;
  const role = _prodRole();
  // Pada alur batch, Qty bukan input manual. Gunakan total rincian produksi
  // agar kartu ringkasan tidak kembali kosong saat validasi tombol berjalan.
  const qty = _isMaklunMode()
    ? _maklunQty(role)
    : role === 'linked'
      ? Math.max(0, Number($('prod_linked_baik')?.value || 0))
      : parseInt($('p_qty').value) || 0;
  if (role && $('p_qty')) $('p_qty').value = qty > 0 ? String(qty) : '';
  const harga = hargaProduksiFor(brand, (MASTER.pegawaiData[nama] || {}).bagian, jenis);
  let linkedOk = true;
  if (role === 'linked' && !_isMaklunMode()) {
    const batchId = Number($('prod_batch_linked')?.value || 0),
      batch = _prodBatches.find((b) => Number(b.id) === batchId);
    const available = _linkedBatchRemaining(batch);
    linkedOk = !!batch && qty > 0 && qty <= available;
  }
  const ok = nama && brand && jenis && qty > 0 && harga > 0 && linkedOk && !MASTER.inputLocked;
  const saveButton = $('btnSimpan');
  saveButton.disabled = !ok;
  saveButton.classList.toggle('active', !!ok);
  _updateRingkasan(ok, brand, jenis, qty, harga);
}

// Ringkasan konfirmasi di atas tombol Simpan -- supaya pegawai bisa cek dulu
// brand/pekerjaan/qty/total sebelum data benar-benar masuk ke database
// Jika sudah tersimpan, koreksi dilakukan dari tab Riwayat Minggu Ini.
function _updateRingkasan(ok, brand, jenis, qty, harga) {
  const card = $('ringkasanCard');
  const main = $('ringkasanMain');
  const detail = $('ringkasanDetail');
  card.classList.toggle('ready', !!ok);

  main.textContent = brand && jenis ? brand + ' — ' + jenis : brand || jenis || '';

  const qtyVal = qty > 0 ? qty : '';
  const hargaVal = harga > 0 ? 'Rp ' + fmt(harga) : '';
  const totalVal = qty > 0 && harga > 0 ? 'Rp ' + fmt(harga * qty) : '';

  detail.innerHTML =
    '<div class="ringkasan-rows">' +
    '<div class="ringkasan-row"><span><i class="fa-solid fa-cubes"></i> Qty</span><span>' +
    qtyVal +
    '</span></div>' +
    '<div class="ringkasan-row"><span><i class="fa-solid fa-tag"></i> Harga satuan</span><span>' +
    hargaVal +
    '</span></div>' +
    '<div class="ringkasan-row total"><span><i class="fa-solid fa-receipt"></i> Total</span><span>' +
    totalVal +
    '</span></div>' +
    '</div>';
}

// ===== NUMPAD QTY =====
let _numpadValue = '';
window.bukaNumpad = () => {
  _numpadValue = $('p_qty').value || '';
  $('numpadDisplay').textContent = _numpadValue || '0';
  $('numpadOverlay').classList.add('active');
};
window.tutupNumpad = () => {
  $('numpadOverlay').classList.remove('active');
  _numpadValue = '';
};
window.numpadInput = (d) => {
  _setQtyInvalid(false);
  _setQtyLimitHint('');
  if (_numpadValue.length >= 6) return;
  if (_numpadValue === '0') _numpadValue = '';
  _numpadValue += d;
  $('numpadDisplay').textContent = _numpadValue || '0';
};
window.numpadBackspace = () => {
  _setQtyInvalid(false);
  _setQtyLimitHint('');
  _numpadValue = _numpadValue.slice(0, -1);
  $('numpadDisplay').textContent = _numpadValue || '0';
};
window.numpadConfirm = () => {
  let val = parseInt(_numpadValue) || 0;
  if (_prodRole() === 'linked') {
    const batchId = Number($('prod_batch_linked')?.value || 0),
      batch = _prodBatches.find((b) => Number(b.id) === batchId);
    const available = _linkedBatchRemaining(batch);
    if (!batch) {
      showToast('⚠ Pilih batch Cutting terlebih dahulu!');
      return;
    }
    if (val > available) {
      $('p_qty').value = '';
      $('p_qtyDisplay').value = '';
      $('p_qtyDisplay').classList.add('f-placeholder');
      _setQtyInvalid(true);
      _setQtyLimitHint(`Maksimal ${fmt(available)} pcs dari sisa batch.`);
      window.tutupNumpad();
      _updateBtnSimpan();
      return;
    } else {
      _setQtyInvalid(false);
      _setQtyLimitHint('');
    }
  }
  $('p_qty').value = val || '';
  $('p_qtyDisplay').value = val > 0 ? val : '';
  $('p_qtyDisplay').classList.toggle('f-placeholder', !(val > 0));
  if (val < 1) showToast('⚠ Qty minimal 1!');
  window.tutupNumpad();
  _updateBtnSimpan();
};

// Tangani tombol numpad langsung pada overlay agar setiap ketukan tidak
// membuat fungsi baru lewat runtime handler inline generik.
$('numpadOverlay')?.addEventListener('click', (event) => {
  const button = event.target?.closest?.('[data-numpad-key]');
  if (!button) return;
  const key = button.dataset.numpadKey;
  if (key === 'backspace') return window.numpadBackspace();
  if (key === 'cancel') return window.tutupNumpad();
  if (key === 'confirm') return window.numpadConfirm();
  if (/^\d$/.test(key || '')) window.numpadInput(key);
});

// ===== TAB SWITCH =====
let _historySheetCloseTimer = null;
window.tutupRiwayatSheet = (immediate = false) => {
  const dialog = $('tabPanel2');
  if (!dialog?.open) return;
  if (immediate) {
    window.clearTimeout(_historySheetCloseTimer);
    dialog.classList.remove('is-closing', 'is-dragging');
    dialog.style.removeProperty('--history-drag-offset');
    dialog.close();
    if (_historyStats && _historyStatsHome && _historyStats.parentElement !== _historyStatsHome)
      _historyStatsHome.append(_historyStats);
    if (_historyIncomeStat)
      _historyIncomeStat.setAttribute('data-inline-click', _historyIncomeHandler);
    $('tabPanel1').classList.add('active');
    $('tabBtn1').classList.add('active');
    $('tabBtn2').classList.remove('active');
    document.querySelector('.app-header')?.classList.remove('history-visible');
    return;
  }
  if (dialog.classList.contains('is-closing')) return;
  $('tabBtn1').classList.add('active');
  $('tabBtn2').classList.remove('active');
  dialog.classList.add('is-closing');
  window.clearTimeout(_historySheetCloseTimer);
  _historySheetCloseTimer = window.setTimeout(() => {
    if (!dialog.open) return;
    dialog.classList.remove('is-closing');
    dialog.classList.remove('is-dragging');
    dialog.style.removeProperty('--history-drag-offset');
    dialog.close();
    if (_historyStats && _historyStatsHome && _historyStats.parentElement !== _historyStatsHome)
      _historyStatsHome.append(_historyStats);
    if (_historyIncomeStat)
      _historyIncomeStat.setAttribute('data-inline-click', _historyIncomeHandler);
    $('tabPanel1').classList.add('active');
    document.querySelector('.app-header')?.classList.remove('history-visible');
    $('tabBtn2')?.focus({ preventScroll: true });
  }, 420);
};

const _historyDialog = $('tabPanel2');
const _historyGrabber = document.querySelector('.history-sheet-grabber');
const _historyStats = document.querySelector('.app-header .hdr-stats');
const _historyStatsHome = _historyStats?.parentElement;
const _historyIncomeStat = $('hdrStatKotor');
const _historyIncomeHandler = _historyIncomeStat?.getAttribute('data-inline-click') || '';
let _historyDragStartY = null;
if (_historyDialog) {
  _historyDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    window.tutupRiwayatSheet();
  });
  _historyDialog.addEventListener('click', (event) => {
    if (event.target === _historyDialog) window.tutupRiwayatSheet();
  });
}
if (_historyGrabber && _historyDialog) {
  _historyGrabber.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !_historyDialog.open) return;
    _historyDragStartY = event.clientY;
    _historyDialog.classList.add('is-dragging');
    _historyGrabber.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  _historyGrabber.addEventListener('pointermove', (event) => {
    if (_historyDragStartY === null) return;
    const distance = Math.max(0, event.clientY - _historyDragStartY);
    _historyDialog.style.setProperty('--history-drag-offset', `${distance}px`);
  });
  const finishHistorySwipe = (event) => {
    if (_historyDragStartY === null) return;
    const distance = Math.max(0, event.clientY - _historyDragStartY);
    _historyDragStartY = null;
    _historyDialog.classList.remove('is-dragging');
    _historyDialog.style.removeProperty('--history-drag-offset');
    if (distance > 72) window.tutupRiwayatSheet();
  };
  _historyGrabber.addEventListener('pointerup', finishHistorySwipe);
  _historyGrabber.addEventListener('pointercancel', finishHistorySwipe);
}

window.switchTab = (n) => {
  const dialog = $('tabPanel2');
  const showHistory = n === 2;
  $('tabBtn1').classList.toggle('active', n === 1);
  $('tabBtn2').classList.toggle('active', showHistory);
  if (showHistory) {
    $('tabPanel1').classList.remove('active');
    document.querySelector('.app-header')?.classList.add('history-visible');
    window.clearTimeout(_historySheetCloseTimer);
    dialog.classList.remove('is-closing');
    dialog.classList.remove('is-dragging');
    dialog.style.removeProperty('--history-drag-offset');
    if (_historyStats && _historyStats.parentElement !== dialog)
      dialog.querySelector('.history-sheet-top')?.after(_historyStats);
    if (_historyIncomeStat)
      _historyIncomeStat.setAttribute(
        'data-inline-click',
        'window.tutupRiwayatSheet(); window.setTimeout(() => window.bukaDetailPendapatan(), 450)',
      );
    if (!dialog.open) dialog.showModal();
    window.muatRiwayat();
  } else {
    window.tutupRiwayatSheet();
  }
};

// ===== SIMPAN LANGSUNG (tanpa staging) =====
window.simpanData = async () => {
  if (_saveInFlight) return;
  _saveInFlight = true;
  if (MASTER.inputLocked) {
    showToast('🔒 Input sedang ditutup oleh admin');
    _saveInFlight = false;
    return;
  }
  const nama = $('p_nama').value;
  const bagian = (MASTER.pegawaiData[nama] || {}).bagian || '';
  if (_prodRole()) {
    const brandTerpilih = $('p_brand').value;
    const jenisTerpilih = $('p_jenis').value;
    if (!nama || !brandTerpilih || !jenisTerpilih) {
      showToast('⚠ Lengkapi nama, brand, dan pekerjaan terlebih dahulu.');
      _saveInFlight = false;
      return;
    }
    const hargaTerpilih = hargaProduksiFor(brandTerpilih, bagian, jenisTerpilih);
    if (!(hargaTerpilih > 0)) {
      showToast('⚠ Harga belum diset Owner untuk pekerjaan ini.');
      _saveInFlight = false;
      _updateBtnSimpan();
      return;
    }
    const btnProd = $('btnSimpan');
    if (btnProd) {
      btnProd.disabled = true;
      btnProd.textContent = 'Menyimpan...';
    }
    showSavingToast('Menyimpan produksi...');
    try {
      const message = await _saveProductionData(nama, bagian);
      // Tetap simpan jejak kerja di Payroll, tanpa menjadikan Payroll sebagai
      // sumber stok. Detail stok tetap hanya berada di database Inventory.
      try {
        const role = _prodRole();
        const qty = _isMaklunMode()
          ? _maklunQty(role)
          : role === 'cutting'
            ? [...document.querySelectorAll('.prod-size-qty')].reduce(
                (s, x) => s + Number(x.value || 0),
                0,
              )
            : role === 'jahit'
              ? Number($('prod_jahit_baik')?.value || 0)
              : role === 'packing'
                ? [...document.querySelectorAll('.prod-final-qty:not(:disabled)')]
                    .filter((x) => String(x.value || '').trim() !== '')
                    .reduce((s, x) => s + Number(x.value || 0), 0)
                : role === 'linked'
                  ? Number($('prod_linked_baik')?.value || 0) +
                    (_linkedStageAllowsRetur()
                      ? Number($('prod_linked_retur')?.value || 0)
                      : 0)
                  : Number($('p_qty')?.value || 0);
        // Retur tetap termasuk alokasi kerja batch, tetapi upah hanya untuk hasil baik.
        const payrollQty =
          role === 'linked' ? Number($('prod_linked_baik')?.value || 0) : qty;
        const tanggalISO = todayISO(),
          tanggal =
            String(new Date().getDate()).padStart(2, '0') +
            '/' +
            String(new Date().getMonth() + 1).padStart(2, '0') +
            '/' +
            new Date().getFullYear();
        const brandProduksi = $('p_brand').value,
          jenisProduksi = $('p_jenis').value;
        const hargaMaster = hargaProduksiFor(brandProduksi, bagian, jenisProduksi);
        const hargaHintText = $('p_hargaHint')?.textContent || '';
        const hargaDariTampilan =
          Number((hargaHintText.match(/[0-9][0-9.]*/) || ['0'])[0].replace(/\./g, '')) || 0;
        const hargaProduksi =
          hargaMaster || (role === 'linked' && !_isMaklunMode() ? 0 : hargaDariTampilan);
        const productionStage = _isMaklunMode() ? _currentLinkedStage() || role : role;
        const productionItems =
          role === 'cutting'
            ? [...document.querySelectorAll('.prod-size-qty')]
                .map((x) => ({ ukuran: x.dataset.size, qty: Number(x.value || 0) }))
                .filter((x) => x.qty > 0)
            : _isMaklunMode()
              ? [{ ukuran: 'ALL', qty: _maklunQty(role) }]
              : role === 'packing'
                ? [...document.querySelectorAll('.prod-final-qty:not(:disabled)')]
                    .filter((x) => String(x.value || '').trim() !== '')
                    .map((x) => ({
                      ukuran: x.dataset.size,
                      qty_final: Number(x.value || 0),
                      retur_jahit: Number(x.dataset.jahitRetur || 0),
                      retur_packing: Number(
                        document.querySelector(`.prod-pack-retur[data-size="${x.dataset.size}"]`)
                          ?.value || 0,
                      ),
                    }))
                : [];
        const productionBatchCode =
          productionStage === 'cutting' ? (message.match(/CUT-[A-Z0-9-]+/) || [])[0] || '' : '';
        const productionBatchId = _isMaklunMode()
          ? 0
          : role === 'jahit'
            ? Number($('prod_batch_jahit')?.value || 0)
            : role === 'packing'
              ? Number($('prod_batch_packing')?.value || 0)
              : role === 'linked'
                ? Number($('prod_batch_linked')?.value || 0)
                : 0;
        const productionGoodQty = _isMaklunMode()
          ? _maklunQty(role)
          : role === 'jahit'
            ? Number($('prod_jahit_baik')?.value || 0)
            : role === 'linked'
              ? Number($('prod_linked_baik')?.value || 0)
              : 0;
        // Retur produksi dicatat pada tahapnya; pengurangan stok tetap dilakukan satu kali saat Packing.
        const productionRejectQty = _isMaklunMode()
          ? 0
          : role === 'linked'
            ? _linkedStageAllowsRetur()
              ? Number($('prod_linked_retur')?.value || 0)
              : 0
            : role === 'jahit'
              ? Number($('prod_jahit_retur')?.value || 0)
              : 0;
        const productionRejectReason = _isMaklunMode()
          ? ''
          : role === 'linked'
            ? _linkedStageAllowsRetur()
              ? String($('prod_linked_retur_reason')?.value || '').trim()
              : ''
            : role === 'jahit'
              ? String($('prod_jahit_ket')?.value || '').trim()
              : '';
        const payrollData = {
          tanggal,
          tanggalISO,
          nama,
          bagian,
          jenis: 'PRODUKSI ' + role.toUpperCase(),
          production_model: jenisProduksi,
          production_batch_id: productionBatchId,
          production_batch_code: productionBatchCode,
          production_items: productionItems,
          production_good_qty: productionGoodQty,
          production_reject_qty: productionRejectQty,
          production_reject_reason: productionRejectReason,
          production_color: _isMaklunMode()
            ? _maklunColor(role)
            : role === 'linked'
              ? _prodBatches.find((b) => Number(b.id) === productionBatchId)?.warna || ''
              : $('prod_warna')?.value || '',
          brand: brandProduksi,
          qty: payrollQty,
          harga: hargaProduksi,
          jumlah: hargaProduksi * payrollQty,
          production_stage: productionStage,
          waktu: new Date().toISOString(),
        };
        // Simpan sebelum request dimulai. Jika Inventory sudah berhasil tetapi
        // Payroll gagal/timeout, transaksi ini tetap dapat diulang dengan ID
        // yang sama tanpa membuat duplikat payroll_input.
        const payrollTx = await _getOrCreatePendingInput(payrollData);
        payrollTx.kind = 'production';
        if (role === 'linked' && !_isMaklunMode()) {
          const stage = _currentLinkedStage();
          payrollTx.reservation = {
            batchId: productionBatchId,
            qty,
            knownUsed: _linkedBatchUsed(productionBatchId, stage),
            productionStage: stage,
          };
        }
        await _savePendingInput(payrollTx);
        await sbInsertRowIdempotent(COL.input, payrollTx.id, payrollTx.data);
        if (role === 'linked' && !_isMaklunMode()) {
          try {
            await _reserveLinkedBatchAtomic(
              payrollTx.id,
              productionBatchId,
              qty,
              payrollTx.reservation.knownUsed,
              payrollTx.reservation.productionStage,
            );
          } catch (reservationError) {
            try {
              await sbDeleteRow(COL.input, payrollTx.id);
            } catch (cleanupError) {
              console.warn('Gagal membersihkan input batch yang ditolak:', cleanupError);
            }
            throw reservationError;
          }
        }
        await _removePendingInput(payrollTx.id);
      } catch (payrollError) {
        console.warn('Jejak Payroll produksi gagal disimpan:', payrollError);
        if (_prodRole() === 'linked') {
          throw new Error(
            `Payroll tertunda dan batch belum dikurangi. ${payrollError.message || 'Coba sinkronkan data.'}`,
            { cause: payrollError },
          );
        }
        showToast(
          `${message} ⚠ Produksi tersimpan di Inventory, tetapi Payroll tertunda. Data akan dicoba otomatis; gunakan tombol Sinkronkan Data jika perlu.`,
          7000,
        );
      }
      if (_prodRole() !== 'linked') showToast(message, 5000);
      _resetWorkEntryFormAfterSave();
      await _loadProductionBatches();
    } catch (e) {
      if (e.code === 'RETUR_REASON_REQUIRED') {
        const reason = $(e.fieldId);
        const hint = $('p_hargaHint');
        if (reason) {
          reason.classList.add('field-error');
          reason.setAttribute('aria-invalid', 'true');
          reason.style.setProperty('border-color', '#dc2626', 'important');
          reason.style.setProperty('box-shadow', '0 0 0 3px rgba(220,38,38,.22)', 'important');
          reason.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        if (hint) {
          hint.style.display = '';
          hint.className = 'harga-hint show error';
          hint.textContent = 'Catatan wajib diisi';
        }
      } else {
        console.error(e);
        showToast('❌ ' + (e.message || 'Gagal menyimpan produksi'), 5000);
      }
    } finally {
      if (btnProd) {
        btnProd.textContent = 'Simpan Data';
        if (_prodRole()) _updateProductionTotal();
        else _updateBtnSimpan();
      }
      hideSavingToast();
      _saveInFlight = false;
    }
    return;
  }
  const brand = $('p_brand').value;
  const jenis = $('p_jenis').value;
  const qty = parseInt($('p_qty').value) || 0;
  if (!nama || !brand || !jenis || qty < 1) {
    showToast('⚠ Lengkapi semua field dulu!');
    return;
  }
  const harga = hargaProduksiFor(brand, bagian, jenis);
  if (!harga) {
    showToast('⚠ Harga belum diset admin!');
    return;
  }
  const jumlah = harga * qty;

  const btn = $('btnSimpan');
  const label = btn.textContent;
  btn.textContent = 'Menyimpan...';
  btn.classList.remove('active');
  btn.style.pointerEvents = 'none';
  showSavingToast('Menyimpan data...');
  let tx = null;
  try {
    const tanggalISO = todayISO();
    const tanggal =
      String(new Date().getDate()).padStart(2, '0') +
      '/' +
      String(new Date().getMonth() + 1).padStart(2, '0') +
      '/' +
      new Date().getFullYear();
    const payload = {
      tanggal,
      tanggalISO,
      nama,
      bagian,
      jenis,
      brand,
      qty,
      harga,
      jumlah,
      waktu: new Date().toISOString(),
    };
    // Simpan transaksi yang sedang dikirim sebelum request dimulai. Jika
    // response timeout, retry memakai ID yang sama dan tidak membuat duplikat.
    tx = await _getOrCreatePendingInput(payload);
    await sbInsertRowIdempotent(COL.input, tx.id, tx.data);
    await _removePendingInput(tx.id);
    showToast('✅ Data berhasil disimpan!');
    btn.textContent = label;
    _resetWorkEntryFormAfterSave();
  } catch (e) {
    const isNetworkError =
      !navigator.onLine ||
      /network|offline|timeout|failed to fetch|load failed|fetch failed/i.test(
        String((e && e.message) || e),
      );
    if (tx && isNetworkError) {
      showToast('⚠ Data tersimpan sementara. Akan dikirim otomatis saat koneksi kembali.', 5000);
    } else if (tx) {
      showToast('❌ Belum masuk database. Data diamankan sementara dan akan dicoba lagi.', 5000);
    } else {
      showToast('❌ Gagal simpan: ' + e.message);
    }
    btn.textContent = label;
    _updateBtnSimpan();
  } finally {
    btn.style.pointerEvents = '';
    hideSavingToast();
    _saveInFlight = false;
  }
};

// ===== RIWAYAT PERIODE INI (Minggu s/d Sabtu, khusus pegawai yang sedang dipilih) =====
let _riwayatRowsCache = new Map();
let _riwayatLoadedKey = '';
let _riwayatRequestKey = '';
let _riwayatRequest = null;
let _riwayatRequestVersion = 0;
let _riwayatWeekOffset = 0;
function _selectedHistoryWeek() {
  const referenceDate = new Date();
  referenceDate.setDate(referenceDate.getDate() - 7 * _riwayatWeekOffset);
  return {
    start: _getMingguISO(referenceDate),
    end: _getSabtuISO(referenceDate),
  };
}
function _renderHistoryPeriod() {
  const range = $('historyWeekRange');
  const week = _selectedHistoryWeek();
  if (range) {
    const formatDate = (iso) =>
      new Date(`${iso}T12:00:00`).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    range.textContent = `${formatDate(week.start)} – ${formatDate(week.end)}`;
  }
  const nextButton = $('rwNextWeekBtn');
  if (nextButton) nextButton.disabled = _riwayatWeekOffset === 0;
}
window.ubahPeriodeRiwayat = (delta) => {
  if (!Number.isInteger(delta) || delta === 0) return;
  _riwayatWeekOffset = Math.min(0, _riwayatWeekOffset + delta);
  _riwayatLoadedKey = '';
  _riwayatRequestKey = '';
  _riwayatRequest = null;
  _riwayatRequestVersion++;
  _renderHistoryPeriod();
  window.muatRiwayat(true);
};
async function _fetchRiwayatRows(nama, mingguISO, sabtuISO) {
  const [currentWeekResult, legacyResult] = await Promise.all([
    sb
      .from(COL.input)
      .select('id, data')
      .eq('data->>nama', nama)
      .gte('data->>tanggalISO', mingguISO)
      .lte('data->>tanggalISO', sabtuISO),
    sb
      .from(COL.input)
      .select('id, data')
      .eq('data->>nama', nama)
      .is('data->>tanggalISO', null),
  ]);
  if (currentWeekResult.error) throw currentWeekResult.error;
  if (legacyResult.error) throw legacyResult.error;
  const rowsById = new Map(
    [...(currentWeekResult.data || []), ...(legacyResult.data || [])].map((row) => [
      String(row.id),
      row,
    ]),
  );
  return [...rowsById.values()]
    .map((row) => ({ id: row.id, data: row.data || {} }))
    .filter((row) => {
      const data = row.data;
      let iso = String(data.tanggalISO || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
        const match = String(data.tanggal || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (match) iso = `${match[3]}-${match[2]}-${match[1]}`;
      }
      return (
        String(data.nama || '').trim() === String(nama).trim() &&
        iso >= mingguISO &&
        iso <= sabtuISO
      );
    })
    .sort((a, b) => String(b.data.waktu || '').localeCompare(String(a.data.waktu || '')));
}
window.tutupEditRiwayat = function () {
  const el = $('editRiwayatOverlay');
  if (el) el.remove();
};
function _historyProductionDetail(data) {
  if (data.production_stage !== 'cutting') return '';
  const items = Array.isArray(data.production_items) ? data.production_items : [];
  if (!items.length)
    return '<div id="editRiwayatSizeDetail" style="margin-top:13px;padding:10px;border-radius:9px;background:#f6f8fc;color:#63718a;font-size:10px;">Rincian ukuran belum tersimpan pada data lama.</div>';
  const selectedColor = String(data.production_color || items.find((x) => x.warna)?.warna || 'UMUM');
  return (
    '<div id="editRiwayatSizeDetail" style="margin-top:13px;"><div style="font-size:11px;font-weight:900;margin-bottom:7px;">RINCIAN SIZE CUTTING</div><div style="display:grid;gap:7px;">' +
    items
      .map(
        (x) =>
          `<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(92px,.7fr);gap:7px;align-items:end;"><div style="font-size:10px;font-weight:800;">Warna<div class="edit-prod-size-color" style="display:flex;align-items:center;gap:7px;width:100%;height:54px;min-height:54px;box-sizing:border-box;margin-top:3px;padding:9px 8px;border:1px solid rgba(151,190,219,.5);border-radius:10px;background:rgba(38,82,116,.96)!important;color:#f8fbff!important;-webkit-text-fill-color:#f8fbff!important;"><span class="prod-size-swatch edit-prod-size-swatch" data-edit-color-swatch style="background:${_prodColorHex(selectedColor)}"></span><span data-edit-color-name style="color:#f8fbff!important;-webkit-text-fill-color:#f8fbff!important;">${_escProd(selectedColor)}</span></div></div><label style="font-size:10px;font-weight:800;">Size<input class="f-input" style="color:#14213d;background:#eef4fc;border-color:#b6cbe5;margin-top:3px;" value="${_escProd(x.ukuran)}" readonly></label><label style="font-size:10px;font-weight:800;">Qty<input class="f-input edit-prod-size" data-size="${_escProd(x.ukuran)}" style="color:#14213d;background:#eef4fc;border-color:#b6cbe5;margin-top:3px;" type="number" min="0" value="${Math.max(0, Number(x.qty || 0))}" data-inline-input="this.value=this.value.replace(/\D/g,'');_syncEditProductionQty()"></label></div>`,
      )
      .join('') +
    '</div></div>'
  );
}
function _syncEditProductionColors() {
  const color = $('editRiwayatColor')?.value || 'UMUM';
  const triggerLabel = document.querySelector('[data-edit-color-trigger-label]');
  const triggerSwatch = document.querySelector('[data-edit-color-trigger-swatch]');
  if (triggerLabel) triggerLabel.textContent = color;
  if (triggerSwatch) triggerSwatch.style.background = _prodColorHex(color);
  document.querySelectorAll('[data-edit-color-name]').forEach((name) => {
    name.textContent = color;
  });
  document.querySelectorAll('[data-edit-color-swatch]').forEach((swatch) => {
    swatch.style.background = _prodColorHex(color);
  });
}
window._syncEditProductionColors = _syncEditProductionColors;
async function _syncProductionHistoryToInventory(data, action) {
  if (!data?.production_stage) return;
  const rawStage = String(data.production_stage).toLowerCase();
  const stage =
    rawStage === 'linked' && String(data.bagian || '').toLowerCase().includes('jahit')
      ? 'jahit'
      : rawStage;
  const batchId = Number(data.production_batch_id || 0);
  let legacyHeader = null;
  if ((stage === 'cutting' || stage === 'maklun') && !data.production_batch_code) {
    const { data: legacyHeaders, error } = await invSb
      .from('riwayat_input')
      .select('id,keterangan')
      .eq('mode', 'masuk')
      .eq('brand', data.brand || '')
      .eq('model', data.production_model || '')
      .ilike('keterangan', '%' + String(data.nama || '') + '%');
    if (error) throw error;
    if ((legacyHeaders || []).length === 1) legacyHeader = legacyHeaders[0];
  }
  if ((stage === 'cutting' || stage === 'maklun') && (data.production_batch_code || legacyHeader)) {
    const { data: headers, error: headerError } = data.production_batch_code
      ? await invSb
          .from('riwayat_input')
          .select('id')
          .ilike('keterangan', '%' + data.production_batch_code + '%')
      : { data: [legacyHeader], error: null };
    if (headerError) throw headerError;
    const header = headers?.[0];
    if (action === 'delete') {
      if (header) {
        const { error } = await invSb.from('riwayat_input').delete().eq('id', header.id);
        if (error) throw error;
      }
      if (data.production_batch_code) {
        const { error } = await invSb
          .from('produksi_batch')
          .delete()
          .eq('batch_code', data.production_batch_code);
        if (error) throw error;
      }
      return;
    }
    if (!header) throw new Error('Data stok Cutting tidak ditemukan untuk batch ini.');
    const { data: oldItems, error: itemError } = await invSb
      .from('riwayat_input_item')
      .select('id,warna,ukuran,qty')
      .eq('riwayat_input_id', header.id);
    if (itemError) throw itemError;
    let items = (data.production_items || []).filter((x) => Number(x.qty || 0) > 0);
    if (!items.length && oldItems?.length) {
      const target = Math.max(0, Number(data.qty || 0));
      const current = oldItems.reduce((s, x) => s + Number(x.qty || 0), 0);
      items = oldItems.map((x) => ({ ukuran: x.ukuran, qty: Number(x.qty || 0) }));
      items[0].qty = Math.max(0, items[0].qty + (target - current));
    }
    for (const item of items) {
      const old = (oldItems || []).find(
        (x) => String(x.ukuran).toUpperCase() === String(item.ukuran).toUpperCase(),
      );
      if (old) {
        const { error } = await invSb
          .from('riwayat_input_item')
          .update({ warna: data.production_color || item.warna || 'UMUM', qty: Number(item.qty) })
          .eq('id', old.id);
        if (error) throw error;
      } else {
        const { error } = await invSb.from('riwayat_input_item').insert({
          riwayat_input_id: header.id,
          warna: data.production_color || 'UMUM',
          ukuran: item.ukuran,
          qty: Number(item.qty),
        });
        if (error) throw error;
      }
    }
    for (const old of oldItems || [])
      if (!items.some((x) => String(x.ukuran).toUpperCase() === String(old.ukuran).toUpperCase())) {
        const { error } = await invSb.from('riwayat_input_item').delete().eq('id', old.id);
        if (error) throw error;
      }
    const total = items.reduce((s, x) => s + Number(x.qty || 0), 0);
    if (data.production_batch_code) {
      const { error: batchError } = await invSb
        .from('produksi_batch')
        .update({ cutting_total: total, updated_at: new Date().toISOString() })
        .eq('batch_code', data.production_batch_code);
      if (batchError) throw batchError;
    }
    return;
  }
  if (!batchId) return;
  if (stage === 'jahit') {
    const { data: logs, error } = await invSb
      .from('produksi_jahit_log')
      .select('id,qty_baik,qty_retur')
      .eq('batch_id', batchId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    if ((logs || []).length !== 1) {
      throw new Error(
        'Koreksi Jahit dibatalkan: batch memiliki beberapa log. Minta Owner melakukan koreksi batch agar semua log tetap konsisten.',
      );
    }
    const targetLog = logs[0];
    if (action === 'delete') {
      const { error: deleteLogError } = await invSb
        .from('produksi_jahit_log')
        .delete()
        .eq('id', targetLog.id);
      if (deleteLogError) throw deleteLogError;
      const { error: resetBatchError } = await invSb
        .from('produksi_batch')
        .update({
          status: 'cutting',
          jahit_baik: 0,
          jahit_retur: 0,
          updated_at: new Date().toISOString(),
        })
        .eq('id', batchId);
      if (resetBatchError) throw resetBatchError;
    } else {
      const { error: e } = await invSb
        .from('produksi_jahit_log')
        .update({
          qty_baik: Number(data.production_good_qty || 0),
          qty_retur: Number(data.production_reject_qty || 0),
        })
        .eq('id', targetLog.id);
      if (e) throw e;
      const { error: e2 } = await invSb
        .from('produksi_batch')
        .update({
          status: 'jahit',
          jahit_baik: Number(data.production_good_qty || 0),
          jahit_retur: Number(data.production_reject_qty || 0),
          updated_at: new Date().toISOString(),
        })
        .eq('id', batchId);
      if (e2) throw e2;
    }
  }
  if (stage === 'packing') {
    if (action !== 'delete') {
      throw new Error(
        'Koreksi Packing setelah stok disimpan memerlukan pembalikan stok atomic dan belum dapat dilakukan dari form ini.',
      );
    }
    const { data: batch, error: batchReadError } = await invSb
      .from('produksi_batch')
      .select('batch_code')
      .eq('id', batchId)
      .single();
    if (batchReadError) throw batchReadError;
    const { data: headers, error: headerError } = await invSb
      .from('riwayat_input')
      .select('id')
      .ilike('keterangan', '%PACKING batch ' + batch.batch_code + '%');
    if (headerError) throw headerError;
    if (action === 'delete') {
      if (headers?.[0]) {
        const { error: deletePackingError } = await invSb.rpc('rp_delete_packing_history', {
          p_batch_id: batchId,
          p_history_id: headers[0].id,
        });
        if (deletePackingError) throw deletePackingError;
      } else {
        throw new Error('Riwayat Inventory Packing tidak ditemukan untuk batch ini.');
      }
    }
  }
}
window._syncEditProductionQty = () => {
  const total = [...document.querySelectorAll('.edit-prod-size')].reduce(
    (s, x) => s + Math.max(0, Number(x.value || 0)),
    0,
  );
  const qty = $('editRiwayatQty');
  if (qty) qty.value = total;
};
window._syncLinkedHistoryEdit = () => {
  const input = $('editRiwayatQty'),
    retur = $('editRiwayatRetur');
  if (!input || !retur) return;
  const allocated = Math.max(0, Number(input.dataset.allocated || 0));
  const good = Math.max(0, Number(input.value || 0));
  retur.value = String(Math.max(0, allocated - good));
};
window.bukaEditRiwayat = (rowId) => {
  const row = _riwayatRowsCache.get(String(rowId));
  if (!row) return;
  const data = row.data || {};
  // Riwayat memakai native <dialog> (top layer). Tutup dulu secara langsung
  // agar popup koreksi yang ditempel ke body tidak tertutup di belakangnya.
  window.tutupRiwayatSheet(true);
  window.tutupEditRiwayat();
  const overlay = document.createElement('div');
  overlay.id = 'editRiwayatOverlay';
  overlay.className = 'popup active';
  const correctionColor = String(
    data.production_color ||
      (Array.isArray(data.production_items) ? data.production_items.find((x) => x.warna)?.warna : '') ||
      'UMUM',
  );
  const correctionColorButtons = $('prod_warna')
    ? [...$('prod_warna').options]
        .filter((option) => option.value)
        .map(
          (option) =>
            `<button type="button" class="prod-color-option" data-edit-color-value="${_escProd(option.value)}"><span class="prod-color-option-swatch" style="background:${_prodColorHex(option.value)}"></span><span>${_escProd(option.textContent.replace(/^Pilih warna:\s*/i, ''))}</span></button>`,
        )
        .join('')
    : `<button type="button" class="prod-color-option" data-edit-color-value="${_escProd(correctionColor)}"><span class="prod-color-option-swatch" style="background:${_prodColorHex(correctionColor)}"></span><span>${_escProd(correctionColor)}</span></button>`;
  const correctionColorSelectOptions = $('prod_warna')
    ? [...$('prod_warna').options]
        .filter((option) => option.value)
        .map(
          (option) =>
            `<option value="${_escProd(option.value)}"${option.value === correctionColor ? ' selected' : ''}>${_escProd(option.textContent.replace(/^Pilih warna:\s*/i, ''))}</option>`,
        )
        .join('')
    : `<option value="${_escProd(correctionColor)}" selected>${_escProd(correctionColor)}</option>`;
  overlay.innerHTML = `<div class="popup-sheet" style="color:#3b2b00!important;background:#f4c542!important;border-color:#e0a900!important;box-shadow:0 18px 46px rgba(105,77,0,.35)!important;">
    <button data-inline-click="window.tutupEditRiwayat()" style="float:right;border:0;background:rgba(20,33,61,.1);border-radius:50%;width:32px;height:32px;font-size:18px;cursor:pointer;">×</button>
    <div style="font-size:17px;font-weight:900;margin:4px 0 3px;color:#3b2b00!important;">${data.production_stage === 'cutting' ? 'Koreksi Hasil Cutting' : 'Koreksi Hasil Pekerjaan'}</div>
    <div style="font-size:11px;color:#5b4500!important;margin-bottom:16px;">${_escProd(data.brand || '')} — ${_escProd(data.jenis || '')}<br>${data.production_color ? `Warna: <b>${_escProd(data.production_color)}</b><br>` : ''}${_escProd(data.tanggal || '')}</div>
    <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;"><label style="display:block;font-size:11px;font-weight:800;color:#3b2b00!important;">${data.production_stage === 'linked' ? 'HASIL BAIK' : 'QTY HASIL PEKERJAAN'}<input id="editRiwayatQty" class="f-input" style="color:#14213d;background:#eef4fc;border-color:#b6cbe5;margin-top:5px;" type="number" min="0" step="1" value="${Math.max(0, Number(data.production_stage === 'linked' ? (data.production_good_qty ?? data.qty) : data.qty) || 0)}" ${data.production_stage === 'linked' ? `data-allocated="${Math.max(0, Number(data.production_good_qty || 0) + Number(data.production_reject_qty || 0))}" data-inline-input="this.value=this.value.replace(/\\D/g,'');_syncLinkedHistoryEdit()"` : ''} data-inline-keydown="if(['e','E','+','-','.',','].includes(event.key))event.preventDefault()" ${data.production_stage === 'linked' ? '' : 'oninput="this.value=this.value.replace(/\\D/g,\'\')"'}></label>${data.production_stage === 'cutting' ? `<label style="display:block;font-size:11px;font-weight:800;color:#3b2b00!important;">WARNA<div class="prod-color-picker" style="margin-top:5px;"><select id="editRiwayatColor" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;" aria-hidden="true">${correctionColorSelectOptions}</select><button type="button" id="editRiwayatColorTrigger" class="prod-color-trigger"><span class="prod-color-trigger-copy"><span class="prod-color-trigger-swatch" data-edit-color-trigger-swatch style="background:${_prodColorHex(correctionColor)}"></span><span data-edit-color-trigger-label>${_escProd(correctionColor)}</span></span><i class="fa-solid fa-chevron-down prod-color-chevron"></i></button><div id="editRiwayatColorMenu" class="prod-color-menu" hidden>${correctionColorButtons}</div></div></label>` : ''}</div>
    ${data.production_stage === 'linked' ? `<div style="margin-top:10px;"><label style="display:block;font-size:11px;font-weight:800;margin-bottom:5px;">SISA PEKERJAAN (OTOMATIS)</label><input id="editRiwayatRetur" class="f-input" style="color:#52677a;background:#e8eef2;border-color:#cbd5df;" readonly value="${Math.max(0, Number(data.production_reject_qty || 0))}"></div>` : ''}
    <div style="font-size:10px;color:#5b4500!important;margin-top:8px;">Harga satuan: <b>Rp ${fmt(data.harga || 0)}</b> · Jumlah akan dihitung ulang otomatis.</div>
    ${_historyProductionDetail(data)}
    ${data.production_stage ? `<div style="margin-top:12px;padding:9px 10px;border-radius:9px;background:#fff7e8;color:#8a5a00;font-size:10px;line-height:1.45;">${data.production_batch_id || data.production_batch_code ? 'Koreksi akan disinkronkan ke Inventory berdasarkan batch produksi.' : 'Data lama belum memiliki penghubung batch; koreksi hanya memperbarui Riwayat Payroll.'}</div>` : ''}
    <div style="display:flex;gap:8px;margin-top:18px;"><button data-inline-click="window.tutupEditRiwayat()" style="flex:1;padding:12px;border:1px solid #b6cbe5;border-radius:10px;background:#fff;color:#52617a;font-weight:800;cursor:pointer;">Batal</button><button data-inline-click="simpanEditRiwayat('${_escProd(row.id)}')" style="flex:1;padding:12px;border:0;border-radius:10px;background:#1f5aa6;color:#fff;font-weight:900;cursor:pointer;">Simpan Koreksi</button></div>
  </div>`;
  document.body.appendChild(overlay);
  if (data.production_stage === 'cutting') {
    const colorSelect = $('editRiwayatColor');
    const colorTrigger = $('editRiwayatColorTrigger');
    const colorMenu = $('editRiwayatColorMenu');
    colorTrigger?.addEventListener('click', () => {
      if (colorMenu) colorMenu.hidden = !colorMenu.hidden;
    });
    colorMenu?.querySelectorAll('[data-edit-color-value]').forEach((button) => {
      button.addEventListener('click', () => {
        if (colorSelect) colorSelect.value = button.dataset.editColorValue || '';
        if (colorMenu) colorMenu.hidden = true;
        _syncEditProductionColors();
      });
    });
    _syncEditProductionColors();
  }
};
window.simpanEditRiwayat = async (rowId) => {
  const row = _riwayatRowsCache.get(String(rowId)),
    input = $('editRiwayatQty');
  if (!row || !input) return;
  const qty = Math.max(0, parseInt(input.value, 10) || 0),
    data = { ...(row.data || {}) };
  if (data.production_stage === 'linked') {
    const allocated = Math.max(0, Number(input.dataset.allocated || 0));
    if (qty < 1 || qty > allocated) {
      showToast('⚠ Hasil pekerjaan melebihi alokasi batch');
      return;
    }
    data.production_good_qty = qty;
    data.production_reject_qty = 0;
    data.production_reject_reason = '';
  }
  if (data.production_stage === 'cutting' && document.querySelectorAll('.edit-prod-size').length) {
    data.production_color = $('editRiwayatColor')?.value || data.production_color || 'UMUM';
    data.production_items = [...document.querySelectorAll('.edit-prod-size')]
      .map((x) => ({ ukuran: x.dataset.size, warna: data.production_color, qty: Math.max(0, parseInt(x.value, 10) || 0) }))
      .filter((x) => x.qty > 0);
    data.qty = data.production_items.reduce((s, x) => s + x.qty, 0);
  }
  if (qty < 1) {
    showToast('⚠ QTY minimal 1');
    return;
  }
  const harga = Number(data.harga || 0);
  data.qty = qty;
  data.jumlah = harga * qty;
  const btn = document.querySelector('#editRiwayatOverlay button[onclick^="simpanEditRiwayat"]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
  }
  try {
    await _syncProductionHistoryToInventory(data, 'edit');
    const { error } = await sb.from(COL.input).update({ data }).eq('id', row.id);
    if (error) throw error;
    row.data = data;
    window.tutupEditRiwayat();
    showToast('✅ Koreksi riwayat berhasil disimpan');
    await window.muatRiwayat(true);
  } catch (e) {
    console.error(e);
    showToast('❌ Gagal menyimpan koreksi: ' + (e.message || 'unknown error'));
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Simpan Koreksi';
    }
  }
};
window.hapusRiwayatPegawai = async (rowId) => {
  const row = _riwayatRowsCache.get(String(rowId));
  if (!row) return;
  const data = row.data || {};
  const total = Number(data.qty || 0);
  const overlay = document.createElement('dialog');
  overlay.className = 'delete-confirm-overlay';
  overlay.setAttribute('role', 'presentation');
  overlay.innerHTML = `<section class="delete-confirm" role="alertdialog" aria-modal="true" aria-labelledby="deleteConfirmTitle" aria-describedby="deleteConfirmCopy">
    <div class="delete-confirm-icon"><i class="fa-solid fa-trash-can" aria-hidden="true"></i></div>
    <div class="delete-confirm-title" id="deleteConfirmTitle">Hapus riwayat ini?</div>
    <div class="delete-confirm-copy" id="deleteConfirmCopy">Riwayat ini akan dihapus dan pemakaian batch terkait akan dikoreksi. Tindakan ini tidak dapat dibatalkan.</div>
    <div class="delete-confirm-item">${_escProd(data.brand || '')} — ${_escProd(data.jenis || '')}<br>${fmt(total)} pcs</div>
    <div class="delete-confirm-actions"><button class="delete-confirm-cancel" type="button">Batal</button><button class="delete-confirm-submit" type="button">Hapus riwayat</button></div>
  </section>`;
  document.body.appendChild(overlay);
  const cancel = overlay.querySelector('.delete-confirm-cancel'),
    confirmDelete = overlay.querySelector('.delete-confirm-submit');
  const close = () => {
    if (overlay.open) overlay.close();
    overlay.remove();
  };
  cancel.addEventListener('click', close);
  overlay.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  overlay.showModal();
  confirmDelete.addEventListener('click', async () => {
    close();
    try {
      await _syncProductionHistoryToInventory(data, 'delete');
      if (data.production_stage === 'linked' && data.production_batch_id) {
        await _releaseLinkedBatchAtomic(row.id, data.production_batch_id);
      }
      const { error } = await sb.from(COL.input).delete().eq('id', row.id);
      if (error) throw error;
      _riwayatRowsCache.delete(String(rowId));
      window.tutupEditRiwayat();
      showToast('✅ Riwayat pekerjaan dihapus');
      await window.muatRiwayat(true);
      if (['linked', 'packing'].includes(data.production_stage)) await _loadProductionBatches();
    } catch (e) {
      console.error(e);
      showToast('❌ Gagal menghapus riwayat: ' + (e.message || 'unknown error'));
    }
  });
};
window.muatRiwayat = async (manual) => {
  const nama = $('p_nama').value;
  const rwList = $('rwList');
  if (rwList && rwList.dataset.historyActionsBound !== 'true') {
    rwList.dataset.historyActionsBound = 'true';
    rwList.addEventListener('click', (event) => {
      const deleteButton = event.target.closest('[data-history-delete]');
      if (deleteButton && rwList.contains(deleteButton)) {
        event.preventDefault();
        event.stopPropagation();
        window.hapusRiwayatPegawai(deleteButton.dataset.historyDelete);
        return;
      }
      const editButton = event.target.closest('[data-history-edit]');
      if (editButton && rwList.contains(editButton)) {
        event.preventDefault();
        event.stopPropagation();
        window.bukaEditRiwayat(editButton.dataset.historyEdit);
        return;
      }
      const row = event.target.closest('[data-history-row]');
      if (row && rwList.contains(row) && !event.target.closest('button'))
        window.bukaEditRiwayat(row.dataset.historyRow);
    });
  }
  if (!nama) {
    $('rwEntri').textContent = '—';
    $('rwTotal').textContent = '—';
    rwList.innerHTML = '<div class="rw-empty">Pilih nama untuk melihat riwayat</div>';
    $('hdrTotalItem').textContent = '0';
    $('hdrTotalQty').textContent = 'Rp 0';
    _riwayatRowsCache = new Map();
    return;
  }
  _renderHistoryPeriod();
  const { start: mingguISO, end: sabtuISO } = _selectedHistoryWeek();
  const requestKey = `${nama}|${mingguISO}|${sabtuISO}`;
  if (!manual && _riwayatLoadedKey === requestKey) return;
  if (_riwayatRequest && _riwayatRequestKey === requestKey) return _riwayatRequest;
  const btn = $('rwRefreshBtn');
  if (manual) btn.classList.add('spin');
  const requestVersion = ++_riwayatRequestVersion;
  const request = (async () => {
    try {
      const rowItems = await _fetchRiwayatRows(nama, mingguISO, sabtuISO);
      if (requestVersion !== _riwayatRequestVersion) return;
      _riwayatRowsCache = new Map(rowItems.map((r) => [String(r.id), r]));
      const items = rowItems.map((r) => r.data);
      const totalMingguIni = items.reduce((s, i) => s + (i.jumlah || 0), 0);
      $('rwEntri').textContent = items.length;
      $('rwTotal').textContent = 'Rp ' + fmt(totalMingguIni);
      $('hdrTotalItem').textContent = items.length;
      $('hdrTotalQty').textContent = 'Rp ' + fmt(totalMingguIni);
      if (items.length === 0) {
        rwList.innerHTML = '<div class="rw-empty">Belum ada data tersimpan minggu ini</div>';
      } else {
        rwList.innerHTML = rowItems
          .map((row) => {
            const it = row.data;
            const tgl = it.tanggal ? it.tanggal + ' · ' : '';
            const productionQtyDetail =
              it.production_stage === 'linked'
                ? `${fmt(it.production_good_qty || it.qty || 0)} hasil · ${fmt(it.production_reject_qty || 0)} sisa`
                : `${fmt(it.qty || 0)}x @ Rp ${fmt(it.harga)}`;
            const correctionButton = it.production_stage
              ? `<button type="button" data-history-edit="${_escProd(row.id)}" title="Koreksi hasil input" style="display:inline-flex;align-items:center;gap:5px;margin-top:7px;padding:5px 8px;border:1px solid #e0a900;border-radius:7px;background:#f4c542;color:#3b2b00;font-size:9px;font-weight:900;cursor:pointer;box-shadow:0 3px 8px rgba(105,77,0,.2);"><i class="fa-solid fa-pen-to-square"></i> KOREKSI</button>`
              : '';
            return `<div class="rw-item" data-history-row="${_escProd(row.id)}" title="Tekan KOREKSI untuk memperbaiki hasil input">
          <div class="rw-item-main">
            <div class="rw-item-title">${it.brand || ''} — ${it.jenis || ''}</div>
            <div class="rw-item-sub">${tgl}${productionQtyDetail}</div>${correctionButton}
          </div>
          <div class="rw-item-jum">Rp ${fmt(it.jumlah)}</div>
          <button type="button" data-history-delete="${_escProd(row.id)}" title="Hapus riwayat" style="width:40px;height:40px;flex-shrink:0;border:1px solid rgba(248,113,113,.5);border-radius:8px;background:rgba(248,113,113,.12);color:#fecaca;cursor:pointer;touch-action:manipulation;"><i class="fa-solid fa-trash-can" aria-hidden="true"></i></button>
        </div>`;
          })
          .join('');
      }
      _riwayatLoadedKey = requestKey;
    } catch (e) {
      if (requestVersion === _riwayatRequestVersion)
        rwList.innerHTML = '<div class="rw-empty">Gagal memuat riwayat: ' + e.message + '</div>';
    } finally {
      if (manual && requestVersion === _riwayatRequestVersion) btn.classList.remove('spin');
    }
  })();
  _riwayatRequestKey = requestKey;
  _riwayatRequest = request;
  try {
    await request;
  } finally {
    if (_riwayatRequest === request) {
      _riwayatRequest = null;
      _riwayatRequestKey = '';
    }
  }
};

// ===== DETAIL PENDAPATAN (POPUP, PERIODE: MINGGU s/d HARI INI) =====
function _getMingguISO(d) {
  const dt = new Date(d);
  dt.setDate(dt.getDate() - dt.getDay());
  dt.setHours(0, 0, 0, 0);
  return (
    dt.getFullYear() +
    '-' +
    String(dt.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(dt.getDate()).padStart(2, '0')
  );
}
function _getSabtuISO(d) {
  const dt = new Date(d);
  dt.setDate(dt.getDate() - dt.getDay() + 6);
  dt.setHours(0, 0, 0, 0);
  return (
    dt.getFullYear() +
    '-' +
    String(dt.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(dt.getDate()).padStart(2, '0')
  );
}
function _tglLabelDDMMYYYY(iso) {
  if (!iso) return '-';
  const p = iso.split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
}
function _nilaiItemTambahanDP(item) {
  if (!item) return 0;
  if (Number(item.jumlah) > 0) return Number(item.jumlah);
  return Number(item.qty || 0) * Number(item.harga || 0);
}

window.tutupDetailPendapatan = () => {
  const el = $('detailPendapatanOverlay');
  if (el) el.remove();
};

window.bukaDetailPendapatan = async () => {
  const nama = $('p_nama').value;
  if (!nama) {
    showToast('⚠ Pilih nama pegawai dulu!');
    return;
  }
  if ($('detailPendapatanOverlay')) return;

  const dari = _getMingguISO(new Date());
  const sampai = todayISO();

  const overlay = document.createElement('div');
  overlay.id = 'detailPendapatanOverlay';
  overlay.className = 'popup active';
  overlay.innerHTML = `
    <div class="popup-sheet dp-sheet" role="status" aria-live="polite">
      <div class="spin-ring"></div>
      <div class="dp-empty">Memuat detail pendapatan...</div>
      <button class="dp-close-btn" data-inline-click="tutupDetailPendapatan()">Tutup</button>
    </div>
  `;
  document.body.appendChild(overlay);

  try {
    const [
      { data: inputRows, error: e1 },
      { data: tamRows, error: e2 },
      { data: bayarRowsPeriode, error: e3 },
      { data: pinjamanRowsAll, error: e4 },
      { data: bayarRowsAll, error: e5 },
    ] = await Promise.all([
      sb
        .from(COL.input)
        .select('id, data')
        .eq('data->>nama', nama)
        .gte('data->>tanggalISO', dari)
        .lte('data->>tanggalISO', sampai),
      sb
        .from(COL.tambahan)
        .select('id, data')
        .eq('data->>nama', nama)
        .gte('data->>tanggalISO', dari)
        .lte('data->>tanggalISO', sampai),
      sb
        .from(COL.bayar)
        .select('id, data')
        .eq('data->>nama', nama)
        .gte('data->>tanggalISO', dari)
        .lte('data->>tanggalISO', sampai),
      sb.from(COL.pinjaman).select('id, data').eq('data->>nama', nama),
      sb.from(COL.bayar).select('id, data').eq('data->>nama', nama),
    ]);

    if (!overlay.isConnected) return;
    if (e1) throw e1;
    const pekerjaanItems = (inputRows || []).map((r) => r.data);
    if (e2) throw e2;
    if (e3) throw e3;
    if (e4) throw e4;
    if (e5) throw e5;

    // ----- Olah data Pekerjaan -----
    const _mergedPekerjaan = {};
    let subtotalPekerjaan = 0;
    pekerjaanItems.forEach((it) => {
      const key = (it.jenis || '-') + '||' + (it.harga || 0);
      if (!_mergedPekerjaan[key])
        _mergedPekerjaan[key] = { jenis: it.jenis, harga: it.harga, qty: 0, jumlah: 0 };
      _mergedPekerjaan[key].qty += it.qty || 0;
      _mergedPekerjaan[key].jumlah += it.jumlah || 0;
      subtotalPekerjaan += it.jumlah || 0;
    });
    const pekerjaanRowsHtml = Object.values(_mergedPekerjaan)
      .sort((a, b) => String(a.jenis || '').localeCompare(String(b.jenis || ''), 'id'))
      .map(
        (it) =>
          `<div class="dp-row"><span>${it.jenis || '-'} <small>(${it.qty || 0} x Rp${fmt(it.harga)})</small></span><span>Rp ${fmt(it.jumlah)}</span></div>`,
      )
      .join('');

    // ----- Olah data Tambahan -----
    const mergedTambahan = {};
    let tamTotal = 0;
    (tamRows || []).forEach((r) => {
      const data = r.data || {};
      let items = {};
      try {
        items = data.itemsJSON ? JSON.parse(data.itemsJSON) : {};
      } catch {
        items = {};
      }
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
            items['|' + jenis] = {
              jenis,
              qty: Number(qty || 0),
              harga,
              jumlah: Number(jumlah || 0),
            };
          }
        });
      }
      Object.entries(items).forEach(([key, item]) => {
        const jumlah = _nilaiItemTambahanDP(item);
        if (jumlah <= 0) return;
        if (!mergedTambahan[key]) mergedTambahan[key] = { ...item, qty: 0, jumlah: 0 };
        mergedTambahan[key].qty += Number(item.qty || 0);
        mergedTambahan[key].jumlah += jumlah;
      });
      const calculated = Object.values(items).reduce((s, it) => s + _nilaiItemTambahanDP(it), 0);
      tamTotal += Number(data.total) > 0 ? Number(data.total) : calculated;
    });
    const tambahanRowsHtml = Object.values(mergedTambahan)
      .filter((it) => it.jumlah > 0 || (it.qty > 0 && it.harga > 0))
      .map((it) => {
        const jumlahTampil = it.jumlah > 0 ? it.jumlah : (it.qty || 0) * (it.harga || 0);
        return `<div class="dp-row"><span>${it.jenis} <small>(${it.qty} ${(it.satuan || 'HARI').toLowerCase()})</small></span><span class="positive">+Rp ${fmt(jumlahTampil)}</span></div>`;
      })
      .join('');

    // ----- Olah data Potongan (periode berjalan, exclude luarGaji) -----
    const potMap = {};
    let totalPotongan = 0;
    (bayarRowsPeriode || []).forEach((r) => {
      const b = r.data || {};
      if (b.luarGaji) return;
      const jenis = b.jenisPinjaman || 'Pinjaman';
      potMap[jenis] = (potMap[jenis] || 0) + (b.bayar || 0);
      totalPotongan += b.bayar || 0;
    });
    const potonganRowsHtml = Object.entries(potMap)
      .map(
        ([jenis, jumlah]) =>
          `<div class="dp-row"><span>${jenis}</span><span class="negative">-Rp ${fmt(jumlah)}</span></div>`,
      )
      .join('');

    // ----- Pinjaman sisa (lifetime) -----
    const totalPinjaman = (pinjamanRowsAll || []).reduce(
      (s, r) => s + ((r.data || {}).nominal || 0),
      0,
    );
    const totalBayarSemua = (bayarRowsAll || []).reduce(
      (s, r) => s + ((r.data || {}).bayar || 0),
      0,
    );
    const sisaPinjaman = totalPinjaman - totalBayarSemua;
    const adaPinjaman = sisaPinjaman > 0;

    const kotor = subtotalPekerjaan + tamTotal;
    const bersih = kotor - totalPotongan;

    const bagian = (MASTER.pegawaiData[nama] || {}).bagian || '-';
    const initials = nama
      .split(' ')
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();

    overlay.innerHTML = `
      <div class="popup-sheet dp-sheet">
        <div class="dp-head">
          <div class="dp-avatar ${adaPinjaman ? 'pinjaman' : ''}">${initials}</div>
          <div class="dp-head-info">
            <div class="dp-name">${nama}</div>
            <div class="dp-periode">${bagian} · Periode ${_tglLabelDDMMYYYY(dari)} — ${_tglLabelDDMMYYYY(sampai)}</div>
          </div>
          <button class="dp-close" data-inline-click="tutupDetailPendapatan()"><i class="fa-solid fa-xmark"></i></button>
        </div>

        <div class="dp-summary">
          <div class="dp-summary-item">
            <div class="dp-summary-label">Kotor</div>
            <div class="dp-summary-val">Rp ${fmt(kotor)}</div>
          </div>
          <div class="dp-summary-item">
            <div class="dp-summary-label">Potongan</div>
            <div class="dp-summary-val red">${totalPotongan > 0 ? '-Rp ' + fmt(totalPotongan) : '-'}</div>
          </div>
          <div class="dp-summary-item">
            <div class="dp-summary-label">Diterima</div>
            <div class="dp-summary-val green">Rp ${fmt(bersih)}</div>
          </div>
        </div>

        ${
          pekerjaanRowsHtml
            ? `
        <div class="dp-section">
          <div class="dp-section-title">Pekerjaan</div>
          ${pekerjaanRowsHtml}
          <div class="dp-row total"><span>Subtotal</span><span>Rp ${fmt(subtotalPekerjaan)}</span></div>
        </div>`
            : `<div class="dp-empty">Belum ada data pekerjaan periode ini</div>`
        }

        ${
          tambahanRowsHtml
            ? `
        <div class="dp-section tambahan">
          <div class="dp-section-title">Tambahan</div>
          ${tambahanRowsHtml}
          <div class="dp-row total"><span>Total</span><span class="positive">+Rp ${fmt(tamTotal)}</span></div>
        </div>`
            : ''
        }

        ${
          potonganRowsHtml
            ? `
        <div class="dp-section potongan">
          <div class="dp-section-title">Potongan</div>
          ${potonganRowsHtml}
          <div class="dp-row total"><span>Total</span><span class="negative">-Rp ${fmt(totalPotongan)}</span></div>
        </div>`
            : ''
        }

        <div class="dp-pinjaman">
          <div class="dp-pinjaman-label">Pinjaman Sisa</div>
          <div class="dp-pinjaman-val ${adaPinjaman ? 'negative' : 'positive'}">${adaPinjaman ? 'Rp ' + fmt(sisaPinjaman) : '✓ Lunas'}</div>
        </div>

        <button class="dp-close-btn" data-inline-click="tutupDetailPendapatan()">Tutup</button>
      </div>
    `;
  } catch (e) {
    if (!overlay.isConnected) return;
    overlay.innerHTML = `
      <div class="popup-sheet dp-sheet">
        <div class="dp-empty">Gagal memuat detail pendapatan. Periksa koneksi, lalu coba lagi.</div>
        <button class="dp-close-btn" data-inline-click="tutupDetailPendapatan()">Tutup</button>
      </div>
    `;
    showToast('❌ Gagal memuat detail: ' + e.message);
  }
};

// ===== INIT =====
(function init() {
  window.__pegawaiBooted = true;
  _loadPendingInputQueue();
  _initTimeout = setTimeout(() => {
    const flags = Object.entries(_initFlags)
      .filter(([, v]) => !v)
      .map(([k]) => k);
    _showDbError(
      '⚠ Koneksi timeout.<br>Data belum termuat: <b>' +
        flags.join(', ') +
        '</b><br><br>Cek koneksi internet, lalu coba lagi.',
    );
  }, 12000);
  initMaster();
})();

// Header Pegawai fixed: ukur tinggi aktual agar konten selalu mulai tepat di bawahnya.
(function syncPegawaiHeaderHeight() {
  const header = document.querySelector('.app-header');
  if (!header) return;
  const sync = () =>
    document.documentElement.style.setProperty(
      '--pegawai-header-height',
      `${Math.ceil(header.getBoundingClientRect().height)}px`,
    );
  sync();
  if (window.ResizeObserver) new ResizeObserver(sync).observe(header);
  window.addEventListener('resize', sync, { passive: true });
})();

// ===== PWA: update aman (shell saja, data tetap live dari Supabase) =====
let _pegawaiWaitingWorker = null;
let _pegawaiReloadAfterUpdate = false;
let _pegawaiUpdatePromptDismissed = false;
let _pegawaiUpdatePromptShown = false;
function _pegawaiFormSedangAktif() {
  const active = document.activeElement;
  return Boolean(
    active &&
    /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) &&
    !active.readOnly &&
    !active.disabled,
  );
}
function _tampilkanUpdatePegawai() {
  if (!_pegawaiWaitingWorker || _pegawaiUpdatePromptDismissed || _pegawaiUpdatePromptShown) return;
  const el = $('swUpdateOverlay');
  if (el) {
    _pegawaiUpdatePromptShown = true;
    el.classList.add('active');
  }
}
function _tundaUpdatePegawaiSampaiAman() {
  if (!_pegawaiWaitingWorker || _pegawaiUpdatePromptDismissed || _pegawaiUpdatePromptShown) return;
  if (!_pegawaiFormSedangAktif()) _tampilkanUpdatePegawai();
}
window.tutupUpdatePegawai = () => {
  _pegawaiUpdatePromptDismissed = true;
  const el = $('swUpdateOverlay');
  if (el) el.classList.remove('active');
};
window.terapkanUpdatePegawai = () => {
  if (!_pegawaiWaitingWorker) return;
  window.tutupUpdatePegawai();
  _pegawaiReloadAfterUpdate = true;
  _pegawaiWaitingWorker.postMessage('SKIP_WAITING');
};

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (_pegawaiReloadAfterUpdate) window.location.reload();
  });
  window.addEventListener('focusout', _tundaUpdatePegawaiSampaiAman);
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        const observe = (worker) => {
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              _pegawaiWaitingWorker = registration.waiting || worker;
              _tundaUpdatePegawaiSampaiAman();
            }
          });
        };
        observe(registration.installing);
        if (registration.waiting && navigator.serviceWorker.controller) {
          _pegawaiWaitingWorker = registration.waiting;
          _tundaUpdatePegawaiSampaiAman();
        }
        registration.update().catch(() => {});
      })
      .catch((e) => console.warn('SW gagal register:', e));
  });
}
}
