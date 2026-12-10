import {
  buildMasterImportPlan,
  executeMasterImport,
  masterImportCategories,
  parseMasterWorkbook,
  summarizeMasterImportPlan,
} from './master-data-import.mjs';

const CATEGORY_LABELS = {
  vendor: 'Vendor',
  brand: 'Brand',
  model: 'Model',
  warna: 'Warna',
  ukuran: 'Ukuran',
  bagian: 'Bagian',
  subbagian: 'Pekerjaan / Subbagian',
  pegawai: 'Pegawai',
  jenisPinjaman: 'Jenis Pinjaman',
  tarif: 'Tarif Pekerjaan',
};
const PAGE_SIZE = 1000;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
let xlsxLoadPromise = null;

function node(id) {
  return document.getElementById(id);
}

function setStatus(text, tone = 'normal') {
  const status = node('masterImportStatus');
  if (!status) return;
  status.textContent = text;
  status.style.color =
    tone === 'error'
      ? '#B42318'
      : tone === 'success'
        ? '#087443'
        : tone === 'warning'
          ? '#9A6700'
          : 'var(--muted)';
}

function setRunButtonEnabled(enabled) {
  const button = node('masterImportRunButton');
  if (!button) return;
  button.disabled = !enabled;
  button.style.opacity = enabled ? '1' : '.45';
}

function ensureXlsxLoaded() {
  if (window.XLSX && typeof window.XLSX.read === 'function') return Promise.resolve(window.XLSX);
  if (xlsxLoadPromise) return xlsxLoadPromise;
  xlsxLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./js/vendor/xlsx.full.min.js', document.baseURI).href;
    script.async = true;
    script.onload = () => {
      if (window.XLSX && typeof window.XLSX.read === 'function') resolve(window.XLSX);
      else reject(new Error('Pustaka Excel gagal dimuat.'));
    };
    script.onerror = () =>
      reject(new Error('Pustaka Excel gagal dimuat. Periksa koneksi lalu coba lagi.'));
    document.head.appendChild(script);
  }).catch((error) => {
    xlsxLoadPromise = null;
    throw error;
  });
  return xlsxLoadPromise;
}

async function readAllRows(client, table, columns) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Gagal membaca ${table}: ${error.message || 'kesalahan database'}`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) return rows;
    from += PAGE_SIZE;
  }
}

async function readExistingMasters(inventoryClient, payrollClient) {
  const [vendors, brands, models, colors, sizes, payrollMaster, rates] = await Promise.all([
    readAllRows(inventoryClient, 'vendor', 'id,nama,telp'),
    readAllRows(inventoryClient, 'brand', 'id,nama'),
    readAllRows(inventoryClient, 'model', 'id,nama,brand_id,brand_nama'),
    readAllRows(inventoryClient, 'warna', 'id,nama,kode'),
    readAllRows(inventoryClient, 'ukuran', 'id,nama'),
    readAllRows(payrollClient, 'payroll_master', 'id,data'),
    readAllRows(payrollClient, 'payroll_harga', 'id,data'),
  ]);
  return { vendors, brands, models, colors, sizes, payrollMaster, rates };
}

function signature(plan) {
  return JSON.stringify({
    rows: Object.fromEntries(
      masterImportCategories.map((category) => [category, plan.rows[category].length]),
    ),
    skipped: plan.skipped,
    errors: plan.errors,
  });
}

function renderPlan(plan, fileName = '') {
  const preview = node('masterImportPreview');
  const summary = node('masterImportSummary');
  const body = node('masterImportRows');
  const errorsBox = node('masterImportErrors');
  if (!preview || !summary || !body || !errorsBox) return;
  preview.style.display = 'block';
  body.replaceChildren();
  errorsBox.replaceChildren();

  const counts = summarizeMasterImportPlan(plan);
  summary.textContent = `${fileName ? `${fileName} — ` : ''}${counts.newCount} baris baru; ${counts.duplicateCount} duplikat akan dilewati.`;
  masterImportCategories.forEach((category) => {
    const row = document.createElement('tr');
    const labelCell = document.createElement('td');
    const newCell = document.createElement('td');
    const duplicateCell = document.createElement('td');
    labelCell.textContent = CATEGORY_LABELS[category];
    newCell.textContent = String(plan.rows[category].length);
    duplicateCell.textContent = String(plan.skipped[category] || 0);
    labelCell.style.cssText = 'padding:7px 8px;border-top:1px solid var(--border);';
    newCell.style.cssText =
      'padding:7px 8px;border-top:1px solid var(--border);text-align:right;font-weight:700;';
    duplicateCell.style.cssText =
      'padding:7px 8px;border-top:1px solid var(--border);text-align:right;';
    row.append(labelCell, newCell, duplicateCell);
    body.appendChild(row);
  });

  if (plan.errors.length) {
    errorsBox.style.display = 'block';
    const heading = document.createElement('div');
    heading.textContent = `Ada ${plan.errors.length} kesalahan. Perbaiki file lalu unggah ulang:`;
    heading.style.fontWeight = '800';
    errorsBox.appendChild(heading);
    const list = document.createElement('ul');
    list.style.cssText = 'padding-left:18px;margin:6px 0 0;';
    plan.errors.slice(0, 15).forEach((message) => {
      const item = document.createElement('li');
      item.textContent = message;
      item.style.marginTop = '3px';
      list.appendChild(item);
    });
    if (plan.errors.length > 15) {
      const more = document.createElement('li');
      more.textContent = `dan ${plan.errors.length - 15} kesalahan lainnya`;
      list.appendChild(more);
    }
    errorsBox.appendChild(list);
  } else {
    errorsBox.style.display = 'none';
  }

  setRunButtonEnabled(!plan.errors.length && counts.newCount > 0);
}

function setPreviewError(message) {
  const preview = node('masterImportPreview');
  const errorsBox = node('masterImportErrors');
  if (preview) preview.style.display = 'block';
  if (errorsBox) {
    errorsBox.style.display = 'block';
    errorsBox.textContent = message;
  }
  setRunButtonEnabled(false);
}

export function initPayrollMasterImport({
  inventoryClient,
  payrollClient,
  insertPayrollMaster,
  insertPayrollRate,
  refreshInventory,
  showLoading,
  hideLoading,
}) {
  const fileInput = node('masterImportFile');
  const runButton = node('masterImportRunButton');
  if (!fileInput || !runButton) return;

  const state = { file: null, plan: null, existing: null, parsed: null, busy: false };

  fileInput.addEventListener('change', async () => {
    state.file = fileInput.files && fileInput.files[0] ? fileInput.files[0] : null;
    state.plan = null;
    state.existing = null;
    state.parsed = null;
    setRunButtonEnabled(false);
    if (!state.file) {
      setStatus('Belum ada file dipilih.');
      const preview = node('masterImportPreview');
      if (preview) preview.style.display = 'none';
      return;
    }
    const file = state.file;
    if (!/\.xlsx$/i.test(file.name)) {
      setStatus('Pilih file Excel .xlsx dari template RadjaBaru.', 'error');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setStatus('Ukuran file terlalu besar. Batas file adalah 20 MB.', 'error');
      return;
    }
    setStatus('Membaca file dan memeriksa data master...');
    const preview = node('masterImportPreview');
    if (preview) preview.style.display = 'none';
    try {
      const XLSX = await ensureXlsxLoaded();
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const parsed = parseMasterWorkbook(XLSX, workbook);
      state.parsed = parsed;
      if (parsed.errors.length) {
        state.plan = buildMasterImportPlan(parsed.data, {}, parsed.errors);
        renderPlan(state.plan, file.name);
        setStatus('Periksa kesalahan yang ditampilkan. Belum ada data yang diubah.', 'error');
        return;
      }
      setStatus('Membaca daftar master yang sudah ada...');
      const existing = await readExistingMasters(inventoryClient, payrollClient);
      state.existing = existing;
      state.plan = buildMasterImportPlan(parsed.data, existing);
      renderPlan(state.plan, file.name);
      const counts = summarizeMasterImportPlan(state.plan);
      setStatus(
        state.plan.errors.length
          ? 'Perbaiki kesalahan di pratinjau, lalu unggah ulang. Belum ada data yang diubah.'
          : counts.newCount
            ? 'Pratinjau siap. Belum ada data yang diubah.'
            : 'Tidak ada data baru untuk diimpor.',
        state.plan.errors.length ? 'error' : 'normal',
      );
    } catch (error) {
      setStatus(error.message || 'Gagal membaca file Excel.', 'error');
      setPreviewError(error.message || 'Gagal membaca file Excel.');
      state.file = null;
      fileInput.value = '';
    }
  });

  runButton.addEventListener('click', async () => {
    if (state.busy || !state.file || !state.plan) return;
    state.busy = true;
    setRunButtonEnabled(false);
    try {
      setStatus('Memeriksa ulang data master sebelum impor...');
      const latestExisting = await readExistingMasters(inventoryClient, payrollClient);
      const latestPlan = buildMasterImportPlan(
        state.parsed.data,
        latestExisting,
        state.parsed.errors,
      );
      if (signature(latestPlan) !== signature(state.plan)) {
        state.existing = latestExisting;
        state.plan = latestPlan;
        renderPlan(latestPlan, state.file.name);
        setStatus(
          'Data master berubah sejak pratinjau. Periksa pratinjau terbaru, lalu tekan Impor lagi.',
          'warning',
        );
        return;
      }
      const counts = summarizeMasterImportPlan(latestPlan);
      if (latestPlan.errors.length || counts.newCount === 0) {
        state.plan = latestPlan;
        renderPlan(latestPlan, state.file.name);
        setStatus(
          'Tidak ada data yang diimpor. Periksa pratinjau.',
          latestPlan.errors.length ? 'error' : 'warning',
        );
        return;
      }
      const approved = window.confirm(
        `Impor ${counts.newCount} baris master baru sekarang?\n\n${counts.duplicateCount} baris duplikat akan dilewati. Data lama tidak diubah.`,
      );
      if (!approved) {
        setStatus('Impor dibatalkan. Belum ada data yang diubah.');
        return;
      }

      state.existing = latestExisting;
      state.plan = latestPlan;
      showLoading('Mengimpor data master...');
      setStatus('Sedang menyimpan data master...');
      const result = await executeMasterImport(latestPlan, {
        inventoryClient,
        existingBrands: latestExisting.brands,
        insertPayrollMaster,
        insertPayrollRate,
        onProgress: ({ category, done, total }) => {
          const label = CATEGORY_LABELS[category] || category;
          const message = `Menyimpan ${label}: ${done} dari ${total}...`;
          setStatus(message);
          const loadingText = node('loadingText');
          if (loadingText) loadingText.textContent = message;
        },
      });
      if (typeof hideLoading === 'function') hideLoading();
      const insertedCount = Object.values(result.inserted).reduce((sum, value) => sum + value, 0);
      setStatus(
        `Impor selesai: ${insertedCount} baris baru tersimpan; ${counts.duplicateCount} duplikat dilewati.`,
        'success',
      );
      setRunButtonEnabled(false);
      state.file = null;
      fileInput.value = '';
      try {
        if (typeof refreshInventory === 'function') await refreshInventory();
      } catch (error) {
        console.warn('Refresh master Inventory setelah impor gagal:', error);
      }
      window.setTimeout(() => {
        const preview = node('masterImportPreview');
        if (preview) preview.style.display = 'none';
      }, 7000);
    } catch (error) {
      if (typeof hideLoading === 'function') hideLoading();
      const completed = error.inserted
        ? Object.values(error.inserted).reduce((sum, value) => sum + value, 0)
        : 0;
      const detail = error.message || 'Terjadi kesalahan saat menyimpan.';
      setStatus(
        completed
          ? `Impor berhenti setelah ${completed} baris berhasil disimpan. ${detail} Unggah ulang file yang sama setelah kendala diperbaiki; baris yang sudah masuk akan dilewati.`
          : `Impor gagal. Tidak ada data yang berhasil disimpan. ${detail}`,
        'error',
      );
      setPreviewError(detail);
      state.file = null;
      fileInput.value = '';
    } finally {
      state.busy = false;
      if (state.file && state.plan && !state.plan.errors.length) {
        setRunButtonEnabled(summarizeMasterImportPlan(state.plan).newCount > 0);
      }
    }
  });
}
