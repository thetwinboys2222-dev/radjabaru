const SHEET_DEFINITIONS = {
  Vendor: {
    columns: { 'nama vendor': 'nama', 'no telepon': 'telp' },
    required: ['nama vendor'],
  },
  Brand: {
    columns: { 'nama brand': 'nama' },
    required: ['nama brand'],
  },
  Model: {
    columns: {
      brand: 'brand',
      'nama model': 'nama',
      'harga jual': 'harga',
      'harga modal': 'harga_modal',
    },
    required: ['brand', 'nama model'],
  },
  Warna: {
    columns: { 'nama warna': 'nama', 'kode warna': 'kode' },
    required: ['nama warna'],
  },
  Ukuran: {
    columns: { 'nama ukuran': 'nama' },
    required: ['nama ukuran'],
  },
  Bagian: {
    columns: { 'nama bagian': 'nama' },
    required: ['nama bagian'],
  },
  Pekerjaan: {
    columns: { 'bagian induk': 'bagianInduk', 'nama pekerjaan': 'nama' },
    required: ['bagian induk', 'nama pekerjaan'],
  },
  Pegawai: {
    columns: {
      'nama pegawai': 'nama',
      bagian: 'bagian',
      'kelompok form': 'kelompok_form',
      subbagian: 'subbagian',
    },
    required: ['nama pegawai', 'bagian', 'kelompok form'],
  },
  'Jenis Pinjaman': {
    columns: { 'nama jenis pinjaman': 'nama' },
    required: ['nama jenis pinjaman'],
  },
  'Tarif Pekerjaan': {
    columns: {
      brand: 'brand',
      bagian: 'bagian',
      pekerjaan: 'pekerjaan',
      'tarif (rp)': 'harga',
    },
    required: ['brand', 'bagian', 'pekerjaan', 'tarif (rp)'],
  },
};

const CATEGORIES = [
  'vendor',
  'brand',
  'model',
  'warna',
  'ukuran',
  'bagian',
  'subbagian',
  'pegawai',
  'jenisPinjaman',
  'tarif',
];
const FORM_GROUP_ALIASES = new Map([
  ['cutting', 'cutting'],
  ['sewing', 'primary'],
  ['primary', 'primary'],
  ['produksi', 'primary'],
  ['qc', 'secondary'],
  ['secondary', 'secondary'],
  ['packing', 'packing'],
]);
const normalizeHeader = (value) =>
  String(value == null ? '' : value)
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
const normalizeKey = (value) =>
  String(value == null ? '' : value)
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
const cleanTextValue = (value) => {
  if (value == null) return '';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return String(value).replace(/\s+/g, ' ').trim();
};
const masterData = (row) =>
  row && row.data && typeof row.data === 'object' ? row.data : row || {};
const rowSource = (sheet, row) => ({ sheet, row });
const sourceLabel = (source) => (source ? `${source.sheet} baris ${source.row}` : 'Data');

function safeText(value, sheet, row, field, { required = true, upper = false } = {}) {
  let text = cleanTextValue(value);
  if (!text) {
    if (required) throw new Error(`${field} wajib diisi.`);
    return '';
  }
  if (/[<>&`\\]/.test(text)) throw new Error(`${field} mengandung karakter yang tidak diizinkan.`);
  if (upper) text = text.toLocaleUpperCase('id-ID');
  return text;
}

function readInteger(value, sheet, row, field, { required = false, positive = false } = {}) {
  const raw = cleanTextValue(value);
  if (!raw) {
    if (required) throw new Error(`${field} wajib diisi.`);
    return 0;
  }
  let number;
  if (typeof value === 'number') {
    number = value;
  } else {
    const compact = raw.replace(/\bRp\b/gi, '').replace(/\s/g, '');
    if (!/^-?[\d.,]+$/.test(compact)) throw new Error(`${field} harus berupa angka bulat.`);
    number = Number(compact.replace(/[.,]/g, ''));
  }
  if (!Number.isSafeInteger(number) || number < 0 || (positive && number === 0)) {
    throw new Error(`${field} harus ${positive ? 'lebih dari 0' : 'angka bulat non-negatif'}.`);
  }
  return number;
}

function parseDataRows(XLSX, worksheet, sheetName, definition) {
  const grid = XLSX.utils.sheet_to_json(worksheet, {
    header: 1,
    defval: '',
    raw: true,
    blankrows: true,
  });
  if (!grid.length) return { rows: [], error: null, recognized: false };
  const headers = (grid[0] || []).map(normalizeHeader);
  const recognized = Object.keys(definition.columns).some((header) => headers.includes(header));
  if (!recognized) {
    const containsData = grid
      .slice(1)
      .some((row) => (row || []).some((cell) => cleanTextValue(cell)));
    return {
      rows: [],
      error: containsData ? `Judul kolom di lembar ${sheetName} tidak dikenali.` : null,
      recognized: false,
    };
  }
  const missing = definition.required.filter((header) => !headers.includes(header));
  if (missing.length) {
    return {
      rows: [],
      error: `Lembar ${sheetName} kehilangan kolom wajib: ${missing.join(', ')}.`,
      recognized: true,
    };
  }

  const columnIndexes = {};
  Object.entries(definition.columns).forEach(([header, field]) => {
    columnIndexes[field] = headers.indexOf(header);
  });
  const rows = [];
  grid.slice(1).forEach((cells, offset) => {
    const values = cells || [];
    if (!values.some((cell) => cleanTextValue(cell))) return;
    const record = { _source: rowSource(sheetName, offset + 2) };
    Object.entries(columnIndexes).forEach(([field, index]) => {
      if (index >= 0) record[field] = values[index] == null ? '' : values[index];
    });
    rows.push(record);
  });
  return { rows, error: null, recognized: true };
}

export function parseMasterWorkbook(XLSX, workbook) {
  if (!XLSX || !XLSX.utils || typeof XLSX.utils.sheet_to_json !== 'function') {
    throw new Error('Pemroses Excel belum siap. Muat ulang halaman dan coba lagi.');
  }
  const data = Object.fromEntries(Object.keys(SHEET_DEFINITIONS).map((sheet) => [sheet, []]));
  const errors = [];
  let recognizedSheets = 0;
  Object.entries(SHEET_DEFINITIONS).forEach(([sheetName, definition]) => {
    const worksheet = workbook && workbook.Sheets && workbook.Sheets[sheetName];
    if (!worksheet) return;
    const parsed = parseDataRows(XLSX, worksheet, sheetName, definition);
    if (parsed.recognized) recognizedSheets += 1;
    if (parsed.error) errors.push(parsed.error);
    data[sheetName] = parsed.rows;
  });
  if (!recognizedSheets)
    errors.push('Tidak ada lembar data master yang dikenali. Gunakan file template RadjaBaru.');
  return { data, errors };
}

function makeSets(existing, sheetRows, selector) {
  const values = new Set();
  (existing || []).forEach((item) => {
    const value = selector(item);
    if (value) values.add(normalizeKey(value));
  });
  (sheetRows || []).forEach((item) => {
    const value = selector(item);
    if (value) values.add(normalizeKey(value));
  });
  return values;
}

function addRow(plan, category, key, row, seen) {
  if (seen.has(key)) {
    plan.skipped[category] += 1;
    return false;
  }
  seen.add(key);
  plan.rows[category].push(row);
  return true;
}

function processRows(rows, plan, sheetName, category, transform, seen, keyForRow) {
  (rows || []).forEach((raw) => {
    try {
      const row = transform(raw);
      addRow(plan, category, keyForRow(row), row, seen);
    } catch (error) {
      plan.errors.push(`${sourceLabel(raw._source)}: ${error.message}`);
    }
  });
}

export function buildMasterImportPlan(parsedData, existing = {}, initialErrors = []) {
  const plan = {
    rows: Object.fromEntries(CATEGORIES.map((category) => [category, []])),
    skipped: Object.fromEntries(CATEGORIES.map((category) => [category, 0])),
    errors: [...(initialErrors || [])],
  };
  const data = parsedData || {};

  const existingVendors = existing.vendors || [];
  const existingBrands = existing.brands || [];
  const existingModels = existing.models || [];
  const existingColors = existing.colors || [];
  const existingSizes = existing.sizes || [];
  const payrollRecords = existing.payrollMaster || [];
  const existingRates = existing.rates || [];

  const vendorSeen = makeSets(existingVendors, [], (item) => item.nama);
  processRows(
    data.Vendor,
    plan,
    'Vendor',
    'vendor',
    (raw) => ({
      nama: safeText(raw.nama, 'Vendor', raw._source.row, 'Nama Vendor', { upper: true }),
      telp: safeText(raw.telp, 'Vendor', raw._source.row, 'No Telepon', { required: false }),
      _source: raw._source,
    }),
    vendorSeen,
    (row) => normalizeKey(row.nama),
  );

  const brandByKey = new Map();
  existingBrands.forEach((item) => {
    if (!item || !item.nama) return;
    brandByKey.set(normalizeKey(item.nama), {
      id: item.id,
      nama: String(item.nama).trim().toLocaleUpperCase('id-ID'),
      existing: true,
    });
  });
  const brandSeen = new Set(brandByKey.keys());
  (data.Brand || []).forEach((raw) => {
    try {
      const row = {
        nama: safeText(raw.nama, 'Brand', raw._source.row, 'Nama Brand', { upper: true }),
        _source: raw._source,
      };
      if (addRow(plan, 'brand', normalizeKey(row.nama), row, brandSeen)) {
        brandByKey.set(normalizeKey(row.nama), { nama: row.nama, id: null, existing: false });
      }
    } catch (error) {
      plan.errors.push(`${sourceLabel(raw._source)}: ${error.message}`);
    }
  });

  const modelSeen = new Set();
  existingModels.forEach((item) => {
    if (!item || !item.nama) return;
    let brandName = item.brand_nama || item.brandName || '';
    if (!brandName && item.brand_id != null) {
      const brand = existingBrands.find(
        (candidate) => String(candidate.id) === String(item.brand_id),
      );
      brandName = brand && brand.nama;
    }
    if (brandName) modelSeen.add(`${normalizeKey(brandName)}|${normalizeKey(item.nama)}`);
  });
  processRows(
    data.Model,
    plan,
    'Model',
    'model',
    (raw) => {
      const requestedBrand = safeText(raw.brand, 'Model', raw._source.row, 'Brand', {
        upper: true,
      });
      const brand = brandByKey.get(normalizeKey(requestedBrand));
      if (!brand)
        throw new Error(
          `Brand "${requestedBrand}" tidak ditemukan. Isi lebih dahulu di lembar Brand atau gunakan brand yang sudah ada.`,
        );
      return {
        brand: brand.nama,
        nama: safeText(raw.nama, 'Model', raw._source.row, 'Nama Model', { upper: true }),
        harga: readInteger(raw.harga, 'Model', raw._source.row, 'Harga Jual'),
        harga_modal: readInteger(raw.harga_modal, 'Model', raw._source.row, 'Harga Modal'),
        _source: raw._source,
      };
    },
    modelSeen,
    (row) => `${normalizeKey(row.brand)}|${normalizeKey(row.nama)}`,
  );

  processRows(
    data.Warna,
    plan,
    'Warna',
    'warna',
    (raw) => {
      const nama = safeText(raw.nama, 'Warna', raw._source.row, 'Nama Warna', { upper: true });
      let kode = safeText(raw.kode, 'Warna', raw._source.row, 'Kode Warna', {
        required: false,
        upper: true,
      });
      if (kode && !/^#?[0-9A-F]{6}$/.test(kode))
        throw new Error('Kode Warna harus berupa warna hex, misalnya #1A2B3C.');
      if (kode && !kode.startsWith('#')) kode = `#${kode}`;
      return { nama, kode, _source: raw._source };
    },
    makeSets(existingColors, [], (item) => item.nama),
    (row) => normalizeKey(row.nama),
  );
  processRows(
    data.Ukuran,
    plan,
    'Ukuran',
    'ukuran',
    (raw) => ({
      nama: safeText(raw.nama, 'Ukuran', raw._source.row, 'Nama Ukuran', { upper: true }),
      _source: raw._source,
    }),
    makeSets(existingSizes, [], (item) => item.nama),
    (row) => normalizeKey(row.nama),
  );

  const sectionByKey = new Map();
  payrollRecords.forEach((item) => {
    const record = masterData(item);
    if (record.type === 'bagian' && record.nama)
      sectionByKey.set(
        normalizeKey(record.nama),
        String(record.nama).trim().toLocaleUpperCase('id-ID'),
      );
  });
  const sectionSeen = new Set(sectionByKey.keys());
  (data.Bagian || []).forEach((raw) => {
    try {
      const row = {
        nama: safeText(raw.nama, 'Bagian', raw._source.row, 'Nama Bagian', { upper: true }),
        _source: raw._source,
      };
      if (addRow(plan, 'bagian', normalizeKey(row.nama), row, sectionSeen)) {
        sectionByKey.set(normalizeKey(row.nama), row.nama);
      }
    } catch (error) {
      plan.errors.push(`${sourceLabel(raw._source)}: ${error.message}`);
    }
  });

  const subbagianByKey = new Map();
  payrollRecords.forEach((item) => {
    const record = masterData(item);
    if (record.type === 'subbagian' && record.nama && record.bagianInduk) {
      subbagianByKey.set(`${normalizeKey(record.bagianInduk)}|${normalizeKey(record.nama)}`, {
        bagianInduk: String(record.bagianInduk).trim().toLocaleUpperCase('id-ID'),
        nama: String(record.nama).trim().toLocaleUpperCase('id-ID'),
      });
    }
  });
  const subbagianSeen = new Set(subbagianByKey.keys());
  (data.Pekerjaan || []).forEach((raw) => {
    try {
      const requestedSection = safeText(
        raw.bagianInduk,
        'Pekerjaan',
        raw._source.row,
        'Bagian Induk',
        { upper: true },
      );
      const section = sectionByKey.get(normalizeKey(requestedSection));
      if (!section)
        throw new Error(
          `Bagian induk "${requestedSection}" tidak ditemukan. Isi di lembar Bagian atau gunakan bagian yang sudah ada.`,
        );
      const row = {
        bagianInduk: section,
        nama: safeText(raw.nama, 'Pekerjaan', raw._source.row, 'Nama Pekerjaan', { upper: true }),
        _source: raw._source,
      };
      const subKey = `${normalizeKey(row.bagianInduk)}|${normalizeKey(row.nama)}`;
      if (addRow(plan, 'subbagian', subKey, row, subbagianSeen)) {
        subbagianByKey.set(subKey, row);
      }
    } catch (error) {
      plan.errors.push(`${sourceLabel(raw._source)}: ${error.message}`);
    }
  });

  const employeesSeen = new Set();
  payrollRecords.forEach((item) => {
    const record = masterData(item);
    if (record.type === 'pegawai' && record.nama) employeesSeen.add(normalizeKey(record.nama));
  });
  processRows(
    data.Pegawai,
    plan,
    'Pegawai',
    'pegawai',
    (raw) => {
      const sectionName = safeText(raw.bagian, 'Pegawai', raw._source.row, 'Bagian', {
        upper: true,
      });
      const section = sectionByKey.get(normalizeKey(sectionName));
      if (!section)
        throw new Error(
          `Bagian "${sectionName}" tidak ditemukan. Isi lebih dahulu di lembar Bagian atau gunakan bagian yang sudah ada.`,
        );
      const groupInput = safeText(
        raw.kelompok_form,
        'Pegawai',
        raw._source.row,
        'Kelompok Form',
      ).toLowerCase();
      const group = FORM_GROUP_ALIASES.get(groupInput);
      if (!group)
        throw new Error('Kelompok Form harus salah satu dari: cutting, sewing, qc, packing.');
      const subName = safeText(raw.subbagian, 'Pegawai', raw._source.row, 'Subbagian', {
        required: false,
        upper: true,
      });
      if (subName && !subbagianByKey.has(`${normalizeKey(section)}|${normalizeKey(subName)}`)) {
        throw new Error(`Subbagian "${subName}" tidak terdaftar pada bagian "${section}".`);
      }
      return {
        nama: safeText(raw.nama, 'Pegawai', raw._source.row, 'Nama Pegawai', { upper: true }),
        bagian: section,
        kelompok_form: group,
        subbagian: subName,
        _source: raw._source,
      };
    },
    employeesSeen,
    (row) => normalizeKey(row.nama),
  );

  const loanSeen = new Set();
  payrollRecords.forEach((item) => {
    const record = masterData(item);
    if (record.type === 'jenisPinjaman' && record.nama) loanSeen.add(normalizeKey(record.nama));
  });
  processRows(
    data['Jenis Pinjaman'],
    plan,
    'Jenis Pinjaman',
    'jenisPinjaman',
    (raw) => ({
      nama: safeText(raw.nama, 'Jenis Pinjaman', raw._source.row, 'Nama Jenis Pinjaman', {
        upper: true,
      }),
      _source: raw._source,
    }),
    loanSeen,
    (row) => normalizeKey(row.nama),
  );

  const modelByKey = new Map();
  existingModels.forEach((item) => {
    if (!item || !item.nama) return;
    let brandName = item.brand_nama || item.brandName || '';
    if (!brandName && item.brand_id != null) {
      const brand = existingBrands.find(
        (candidate) => String(candidate.id) === String(item.brand_id),
      );
      brandName = brand && brand.nama;
    }
    if (brandName) {
      modelByKey.set(`${normalizeKey(brandName)}|${normalizeKey(item.nama)}`, {
        brand: String(brandName).trim().toLocaleUpperCase('id-ID'),
        nama: String(item.nama).trim().toLocaleUpperCase('id-ID'),
      });
    }
  });
  plan.rows.model.forEach((row) => {
    modelByKey.set(`${normalizeKey(row.brand)}|${normalizeKey(row.nama)}`, {
      brand: row.brand,
      nama: row.nama,
    });
  });
  const rateSeen = new Set();
  existingRates.forEach((item) => {
    const record = masterData(item);
    if (record.brand && record.bagian && (record.model || record.pekerjaan)) {
      rateSeen.add(
        `${normalizeKey(record.brand)}|${normalizeKey(record.bagian)}|${normalizeKey(record.model || record.pekerjaan)}`,
      );
    }
  });
  (data['Tarif Pekerjaan'] || []).forEach((raw) => {
    try {
      const brandName = safeText(raw.brand, 'Tarif Pekerjaan', raw._source.row, 'Brand', {
        upper: true,
      });
      const brand = brandByKey.get(normalizeKey(brandName));
      if (!brand) throw new Error(`Brand "${brandName}" tidak ditemukan di Inventory.`);
      const sectionName = safeText(raw.bagian, 'Tarif Pekerjaan', raw._source.row, 'Bagian', {
        upper: true,
      });
      const section = sectionByKey.get(normalizeKey(sectionName));
      if (!section) throw new Error(`Bagian "${sectionName}" tidak ditemukan di Payroll.`);
      const jobName = safeText(raw.pekerjaan, 'Tarif Pekerjaan', raw._source.row, 'Pekerjaan', {
        upper: true,
      });
      const model = modelByKey.get(`${normalizeKey(brand.nama)}|${normalizeKey(jobName)}`);
      if (!model)
        throw new Error(
          `Model "${jobName}" tidak terdaftar pada Brand "${brand.nama}" di Inventory.`,
        );
      const row = {
        brand: brand.nama,
        bagian: section,
        pekerjaan: model.nama,
        harga: readInteger(raw.harga, 'Tarif Pekerjaan', raw._source.row, 'Tarif (Rp)', {
          required: true,
          positive: true,
        }),
        _source: raw._source,
      };
      addRow(
        plan,
        'tarif',
        `${normalizeKey(row.brand)}|${normalizeKey(row.bagian)}|${normalizeKey(row.pekerjaan)}`,
        row,
        rateSeen,
      );
    } catch (error) {
      plan.errors.push(`${sourceLabel(raw._source)}: ${error.message}`);
    }
  });

  return plan;
}

export function summarizeMasterImportPlan(plan) {
  const newCount = CATEGORIES.reduce(
    (total, category) => total + (plan.rows[category] || []).length,
    0,
  );
  const duplicateCount = CATEGORIES.reduce(
    (total, category) => total + (plan.skipped[category] || 0),
    0,
  );
  return { newCount, duplicateCount, errorCount: (plan.errors || []).length };
}

function errorMessage(error) {
  return (error && error.message) || String(error || 'Kesalahan tidak diketahui');
}

async function writeInventory(inventoryClient, table, values, source, returning = false) {
  let query = inventoryClient.from(table).insert(values);
  if (returning) query = query.select('id,nama').single();
  const result = await query;
  if (result && result.error) {
    const error = new Error(errorMessage(result.error));
    error.source = source;
    throw error;
  }
  return result && result.data;
}

export async function executeMasterImport(plan, options) {
  if (plan.errors.length) throw new Error('Perbaiki kesalahan pada pratinjau sebelum mengimpor.');
  const {
    inventoryClient,
    existingBrands = [],
    insertPayrollMaster,
    insertPayrollRate,
    onProgress,
  } = options;
  const inserted = Object.fromEntries(CATEGORIES.map((category) => [category, 0]));
  const brandsByKey = new Map();
  (existingBrands || []).forEach((brand) => {
    if (brand && brand.nama) {
      brandsByKey.set(normalizeKey(brand.nama), {
        id: brand.id,
        nama: String(brand.nama).trim().toLocaleUpperCase('id-ID'),
      });
    }
  });
  const allSteps = CATEGORIES.reduce((total, category) => total + plan.rows[category].length, 0);
  let done = 0;
  const reportProgress = (category, row) => {
    done += 1;
    if (typeof onProgress === 'function') {
      onProgress({ category, done, total: allSteps, source: row._source });
    }
  };
  const failAt = (category, row, error) => {
    const wrapped = new Error(`${sourceLabel(row._source)} gagal disimpan: ${errorMessage(error)}`);
    wrapped.category = category;
    wrapped.source = row._source;
    wrapped.inserted = { ...inserted };
    throw wrapped;
  };
  const runInventoryRows = async (category, table, mapValues, returning = false) => {
    for (const row of plan.rows[category]) {
      try {
        const data = await writeInventory(
          inventoryClient,
          table,
          mapValues(row),
          row._source,
          returning,
        );
        if (category === 'brand') {
          if (!data || data.id == null)
            throw new Error('Database tidak mengembalikan ID Brand yang baru dibuat.');
          brandsByKey.set(normalizeKey(row.nama), { id: data.id, nama: row.nama });
        }
        inserted[category] += 1;
        reportProgress(category, row);
      } catch (error) {
        failAt(category, row, error);
      }
    }
  };
  const runPayrollRows = async (category, callback, mapValues) => {
    for (const row of plan.rows[category]) {
      try {
        await callback(mapValues(row));
        inserted[category] += 1;
        reportProgress(category, row);
      } catch (error) {
        failAt(category, row, error);
      }
    }
  };

  try {
    await runInventoryRows('vendor', 'vendor', (row) => ({ nama: row.nama, telp: row.telp }));
    await runInventoryRows('brand', 'brand', (row) => ({ nama: row.nama }), true);
    await runInventoryRows('warna', 'warna', (row) => ({ nama: row.nama, kode: row.kode }));
    await runInventoryRows('ukuran', 'ukuran', (row) => ({ nama: row.nama }));
    await runInventoryRows('model', 'model', (row) => {
      const brand = brandsByKey.get(normalizeKey(row.brand));
      if (!brand || brand.id == null) throw new Error(`ID Brand "${row.brand}" tidak ditemukan.`);
      return {
        nama: row.nama,
        brand_id: brand.id,
        brand_nama: brand.nama,
        harga: row.harga,
        harga_modal: row.harga_modal,
      };
    });

    await runPayrollRows('bagian', insertPayrollMaster, (row) => ({
      type: 'bagian',
      nama: row.nama,
      waktu: new Date().toISOString(),
    }));
    await runPayrollRows('subbagian', insertPayrollMaster, (row) => ({
      type: 'subbagian',
      nama: row.nama,
      bagianInduk: row.bagianInduk,
      waktu: new Date().toISOString(),
    }));
    await runPayrollRows('pegawai', insertPayrollMaster, (row) => ({
      type: 'pegawai',
      nama: row.nama,
      bagian: row.bagian,
      kelompok_form: row.kelompok_form,
      subbagian: row.subbagian,
      waktu: new Date().toISOString(),
    }));
    await runPayrollRows('jenisPinjaman', insertPayrollMaster, (row) => ({
      type: 'jenisPinjaman',
      nama: row.nama,
      waktu: new Date().toISOString(),
    }));
    await runPayrollRows('tarif', insertPayrollRate, (row) => ({
      brand: row.brand,
      bagian: row.bagian,
      model: row.pekerjaan,
      pekerjaan: row.pekerjaan,
      harga: row.harga,
      waktu: new Date().toISOString(),
    }));
  } catch (error) {
    if (error && error.inserted) throw error;
    const wrapped = new Error(errorMessage(error));
    wrapped.inserted = { ...inserted };
    throw wrapped;
  }
  return { inserted, skipped: { ...plan.skipped } };
}

export const masterImportCategories = CATEGORIES;
export const masterImportSheets = Object.keys(SHEET_DEFINITIONS);
