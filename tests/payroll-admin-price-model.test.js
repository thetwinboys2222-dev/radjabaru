'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const payroll = fs.readFileSync(path.join(root, 'payroll/js/app.js'), 'utf8');
const payrollHtml = fs.readFileSync(path.join(root, 'payroll/index.html'), 'utf8');

test('Harga ADMINISTRASI memakai nama pegawai ADMIN sebagai model', () => {
  assert.match(payroll, /_isAdminHargaSelection/);
  assert.match(payroll, /_getAdminHargaModels/);
  assert.match(payroll, /\['ADMINISTRASI'\]/);
  assert.match(
    payroll,
    /const kelompokForm = String\(profile\.kelompok_form \|\| ''\)[\s\S]*?\.trim\(\)[\s\S]*?\.toLowerCase\(\)/,
  );
  assert.match(
    payroll,
    /const bagian = String\(profile\.bagian \|\| ''\)[\s\S]*?\.trim\(\)[\s\S]*?\.toLowerCase\(\)/,
  );
  assert.match(payroll, /return kelompokForm \? kelompokForm === 'admin' : bagian === 'admin';/);
  assert.match(payroll, /nama pegawai ADMIN yang terdaftar/);
  assert.match(payrollHtml, /_getAdminHargaModels/);
  assert.match(payroll, /window\.onHrgBagian = \(\) => \{[\s\S]*?_refreshHrgModelSelects\(\);/);
});

test('nama admin yang sudah dipilih tidak ditampilkan di dropdown baris lain', () => {
  assert.match(
    payroll,
    /const selects = \[\.\.\.document\.querySelectorAll\('#hrg_rows_container \.hrg-model-select'\)\]/,
  );
  assert.match(
    payroll,
    /selects\s*\.filter\(\(other\) => other !== sel\)[\s\S]*?map\(\(other\) => _normHargaPart\(other\.value\)\)/,
  );
  assert.match(payroll, /const availableModels = models\.filter\([\s\S]*?selectedByOtherRows\.has/);
  assert.match(payroll, /data-inline-change="onHrgModelSelectChange\(this\)"/);
  assert.match(payrollHtml, /data-inline-change="onHrgModelSelectChange\(this\)"/);
  assert.match(
    payroll,
    /window\.onHrgModelSelectChange = \(\) => \{[\s\S]*?_refreshHrgModelSelects\(\);/,
  );
  assert.match(payroll, /window\.hapusHrgRow = \(btn\) => \{[\s\S]*?_refreshHrgModelSelects\(\);/);
});

test('input tarif model nonaktif sampai model dipilih, tanpa mengunci tarif pekerjaan manual', () => {
  const refresh = payroll.match(/function _refreshHrgModelSelects\(\) \{([\s\S]*?)\n\}/)?.[1];
  const modelRow = payroll.match(/function _newHrgRowHtml\(\) \{([\s\S]*?)\n\}/)?.[1];
  const manualRow = payroll.match(/function _newHrgManualRowHtml\(\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(refresh, 'refresh dropdown model ditemukan');
  assert.ok(modelRow, 'template baris model ditemukan');
  assert.ok(manualRow, 'template pekerjaan manual ditemukan');
  assert.match(refresh, /priceInput\.disabled = !sel\.value/);
  assert.match(refresh, /if \(!sel\.value\) priceInput\.value = ''/);
  assert.match(modelRow, /class="hrg-harga-inp"[^>]*disabled/);
  assert.match(manualRow, /class="hrg-harga-inp"[^>]*data-rupiah-input/);
  assert.doesNotMatch(manualRow, /hrg-harga-inp[^>]*disabled/);
  assert.match(payrollHtml, /class="hrg-harga-inp"[^>]*disabled/);
  assert.match(payrollHtml, /#hargaPage \.hrg-harga-inp:disabled\{/);
});

test('keluar dari Harga mereset seluruh form dan tombol back memakai jalur reset', () => {
  assert.match(payroll, /function _resetHargaPageForm\(\)/);
  assert.match(payroll, /window\.tutupHarga = \(\) => \{[\s\S]*?_resetHargaPageForm\(\);/);
  assert.match(payroll, /if \(activePage === 'hargaPage'\) _resetHargaPageForm\(\);/);
  assert.match(
    payroll,
    /const rows = \$\('hrg_rows_container'\);[\s\S]*?rows\.innerHTML = _newHrgRowHtml\(\);/,
  );
  assert.match(
    payroll,
    /const bagianTambahan = \$\('tam_bagian_sel'\);[\s\S]*?bagianTambahan\.value = '';/,
  );
  assert.match(payrollHtml, /id="hargaPage"[\s\S]*?data-inline-click="tutupHarga\(\)"/);
});

test('daftar Harga dibuka sebagai popup scrollable dan ditutup saat form Harga direset', () => {
  assert.match(payroll, /window\.tutupDaftarHargaPopup = \(\) => \{/);
  assert.match(
    payroll,
    /window\.tutupDaftarHargaPopup\(\);[\s\S]*?const brand = \$\('hrg_brand'\)/,
  );
  assert.match(payroll, /popup\.id = 'hargaListPopup';/);
  assert.match(payroll, /id="hargaListPopupBody" style="padding:14px;overflow-y:auto/);
  assert.match(payroll, /if \(event\.target === popup\) window\.tutupDaftarHargaPopup\(\);/);
  assert.match(payroll, /const body = \$\('hargaListPopupBody'\) \|\| \$\('daftarHrgBody'\)/);
});

test('Harga mendukung pekerjaan manual di luar daftar model Inventory', () => {
  assert.match(payroll, /function _newHrgManualRowHtml\(\)/);
  assert.match(payroll, /window\.tambahHrgManualRow = \(\) => \{/);
  assert.match(payroll, /class="hrg-manual-pekerjaan"/);
  assert.match(
    payroll,
    /rows\.push\(\{ pekerjaan: pek\.toUpperCase\(\), harga: hrg, manual: !!manual \}\)/,
  );
  assert.match(payroll, /!row\.manual && !allowedModels\.has/);
  assert.match(payrollHtml, /data-inline-click="tambahHrgManualRow\(\)"/);
  assert.match(payrollHtml, /\+ Tambah Pekerjaan Lain/);
});

test('daftar Harga mengurutkan nama pekerjaan secara alfabetis di tiap bagian', () => {
  assert.match(
    payroll,
    /grouped\[bag\]\s*\.sort\(\(a, b\) =>\s*String\(a\.pekerjaan \|\| ''\)\.localeCompare\(String\(b\.pekerjaan \|\| ''\), 'id',\s*\{\s*sensitivity: 'base',\s*\}\),\s*\)\s*\.forEach\(\(h\) => \{/,
  );
  assert.match(
    payrollHtml,
    /grouped\[bag\]\s*\.sort\(\(a, b\) =>\s*String\(a\.pekerjaan \|\| ''\)\.localeCompare\(String\(b\.pekerjaan \|\| ''\), 'id',\s*\{\s*sensitivity: 'base',\s*\}\),\s*\)\s*\.forEach\(\(h\) => \{/,
  );
});
