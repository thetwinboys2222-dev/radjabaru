import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import {
  buildMasterImportPlan,
  executeMasterImport,
  parseMasterWorkbook,
  summarizeMasterImportPlan,
} from '../js/master-data-import.mjs';

const require = createRequire(import.meta.url);
const XLSX = require('../js/vendor/xlsx.full.min.js');
const templatePath = fileURLToPath(new URL('../master-data-template.xlsx', import.meta.url));

function workbookFromRows(entries) {
  return {
    Sheets: Object.fromEntries(Object.entries(entries).map(([name, rows]) => [name, { rows }])),
  };
}
const fakeXlsx = { utils: { sheet_to_json: (sheet) => sheet.rows } };

test('empty Excel template exposes every supported sheet with no parse errors', () => {
  const workbook = XLSX.read(readFileSync(templatePath), { type: 'buffer' });
  const parsed = parseMasterWorkbook(XLSX, workbook);
  assert.deepEqual(parsed.errors, []);
  assert.equal(Object.keys(parsed.data).length, 10);
  assert.ok(Object.values(parsed.data).every((rows) => rows.length === 0));
});

test('planner skips existing and workbook duplicates while resolving sheet dependencies', () => {
  const workbook = workbookFromRows({
    Brand: [['Nama Brand'], ['Acme'], [' ACME  ']],
    Model: [
      ['Brand', 'Nama Model', 'Harga Jual', 'Harga Modal'],
      ['Acme', 'Model X', 250000, 125000],
    ],
    Bagian: [['Nama Bagian'], ['jahit']],
    Pekerjaan: [
      ['Bagian Induk', 'Nama Pekerjaan'],
      ['Jahit', 'obras'],
    ],
    Pegawai: [
      ['Nama Pegawai', 'Bagian', 'Kelompok Form', 'Subbagian'],
      ['budi', 'jahit', 'PRIMARY', 'obras'],
    ],
    'Tarif Pekerjaan': [
      ['Brand', 'Bagian', 'Pekerjaan', 'Tarif (Rp)'],
      ['acme', 'jahit', 'model x', 'Rp 12.000'],
    ],
  });
  const parsed = parseMasterWorkbook(fakeXlsx, workbook);
  const plan = buildMasterImportPlan(
    parsed.data,
    {
      brands: [{ id: 1, nama: 'Existing' }],
      models: [],
      payrollMaster: [{ id: 'm1', data: { type: 'bagian', nama: 'CUTTING' } }],
      rates: [],
    },
    parsed.errors,
  );

  assert.deepEqual(plan.errors, []);
  assert.equal(plan.rows.brand.length, 1);
  assert.equal(plan.skipped.brand, 1);
  assert.equal(plan.rows.model[0].brand, 'ACME');
  assert.equal(plan.rows.model[0].harga, 250000);
  assert.equal(plan.rows.bagian[0].nama, 'JAHIT');
  assert.equal(plan.rows.subbagian[0].bagianInduk, 'JAHIT');
  assert.equal(plan.rows.pegawai[0].kelompok_form, 'primary');
  assert.equal(plan.rows.tarif[0].pekerjaan, 'MODEL X');
  assert.equal(plan.rows.tarif[0].harga, 12000);
  assert.deepEqual(summarizeMasterImportPlan(plan), {
    newCount: 6,
    duplicateCount: 1,
    errorCount: 0,
  });
});

test('planner reports invalid form group and unknown dependent names without scheduling writes', () => {
  const workbook = workbookFromRows({
    Pegawai: [
      ['Nama Pegawai', 'Bagian', 'Kelompok Form', 'Subbagian'],
      ['Rina', 'Tidak Ada', 'operator', ''],
    ],
    Model: [
      ['Brand', 'Nama Model', 'Harga Jual', 'Harga Modal'],
      ['Kosong', 'M1', '', ''],
    ],
  });
  const parsed = parseMasterWorkbook(fakeXlsx, workbook);
  const plan = buildMasterImportPlan(parsed.data, {}, parsed.errors);
  assert.equal(plan.rows.pegawai.length, 0);
  assert.equal(plan.rows.model.length, 0);
  assert.equal(plan.errors.length, 2);
  assert.ok(plan.errors.some((error) => error.includes('Bagian "TIDAK ADA" tidak ditemukan')));
  assert.ok(plan.errors.some((error) => error.includes('Brand "KOSONG" tidak ditemukan')));
});

test('executor writes dependent Inventory and Payroll rows in order with resolved brand ID', async () => {
  const workbook = workbookFromRows({
    Brand: [['Nama Brand'], ['Acme']],
    Model: [
      ['Brand', 'Nama Model', 'Harga Jual', 'Harga Modal'],
      ['Acme', 'Model X', 100, 50],
    ],
    Bagian: [['Nama Bagian'], ['Jahit']],
    Pekerjaan: [
      ['Bagian Induk', 'Nama Pekerjaan'],
      ['Jahit', 'Obras'],
    ],
    Pegawai: [
      ['Nama Pegawai', 'Bagian', 'Kelompok Form', 'Subbagian'],
      ['Budi', 'Jahit', 'primary', 'Obras'],
    ],
    'Jenis Pinjaman': [['Nama Jenis Pinjaman'], ['Kasbon']],
    'Tarif Pekerjaan': [
      ['Brand', 'Bagian', 'Pekerjaan', 'Tarif (Rp)'],
      ['Acme', 'Jahit', 'Model X', 5000],
    ],
  });
  const parsed = parseMasterWorkbook(fakeXlsx, workbook);
  const plan = buildMasterImportPlan(parsed.data, {}, parsed.errors);
  assert.deepEqual(plan.errors, []);

  const calls = [];
  const inventoryClient = {
    from(table) {
      return {
        insert(values) {
          calls.push({ table, values });
          const builder = {
            select() {
              return builder;
            },
            single() {
              return Promise.resolve({ data: { id: 321, nama: values.nama }, error: null });
            },
            then(resolve, reject) {
              return Promise.resolve({ data: null, error: null }).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },
  };
  const payrollMasters = [];
  const payrollRates = [];
  const result = await executeMasterImport(plan, {
    inventoryClient,
    existingBrands: [],
    insertPayrollMaster: async (record) => payrollMasters.push(record),
    insertPayrollRate: async (record) => payrollRates.push(record),
  });

  assert.deepEqual(
    calls.map((call) => call.table),
    ['brand', 'model'],
  );
  assert.equal(calls[1].values.brand_id, 321);
  assert.equal(calls[1].values.brand_nama, 'ACME');
  assert.deepEqual(
    payrollMasters.map((record) => record.type),
    ['bagian', 'subbagian', 'pegawai', 'jenisPinjaman'],
  );
  assert.equal(payrollRates[0].model, 'MODEL X');
  assert.deepEqual(result.inserted, {
    vendor: 0,
    brand: 1,
    model: 1,
    warna: 0,
    ukuran: 0,
    bagian: 1,
    subbagian: 1,
    pegawai: 1,
    jenisPinjaman: 1,
    tarif: 1,
  });
});
