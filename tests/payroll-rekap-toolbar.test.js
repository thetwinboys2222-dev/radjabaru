const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'js', 'app.js'), 'utf8');

test('toolbar Rekap mempertahankan kolom cari, Pilih, dan Minggu Ini dalam satu baris', () => {
  assert.match(html, /#rekapPage \.search-bar\{[^}]*flex-wrap:nowrap!important/);
  assert.match(
    html,
    /#rekapPage \.search-bar>div:first-child\{flex:1 1 0%!important;min-width:0\}/,
  );
  assert.match(html, /#rekapPage \.search-bar>button,#rekapPage #weekToggleWrap\{flex:0 0 auto/);
  assert.match(html, /placeholder="Cari" data-inline-input="filterRekap\(this\.value\)"/);
  assert.match(html, /id="btnModePilih"/);
  assert.match(html, /id="weekToggleWrap"[^>]*>[^]*MINGGU INI/);
});

test('kolom pencarian disembunyikan saat mode pilih cetak dan muncul kembali saat batal', () => {
  assert.match(
    html,
    /#rekapPage\.mode-pilih \.search-bar>div:first-child\{display:none!important\}/,
  );
  assert.match(
    appSource,
    /window\.masukModePilih = function \(\) \{[\s\S]*?\$\('rekapPage'\)\.classList\.add\('mode-pilih'\)/,
  );
  assert.match(
    appSource,
    /window\.batalModePilih = function \(\) \{[\s\S]*?\$\('rekapPage'\)\.classList\.remove\('mode-pilih'\)/,
  );
});

test('daftar Rekap dapat di-scroll pada layar ponsel dan memiliki ruang di atas tombol bawah', () => {
  assert.match(html, /#rekapPage \.rekap-inner\{flex:1 1 0;height:auto;min-height:0/);
  assert.match(html, /#rekapPage \.table-section\{flex:1 1 0;min-height:0/);
  assert.match(
    html,
    /#rekapPage #rekapCardList\{min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior-y:contain;touch-action:pan-y;[^}]*padding-bottom:calc\(84px \+ var\(--safe-bottom\)\)!important/,
  );
});

test('halaman Input Data dan Rekap menampilkan background bersama Payroll', () => {
  assert.match(html, /body\s*\{[^}]*background-image:[^}]*workspace-team\.webp/);
  assert.match(
    html,
    /#inputPage\{background-color:transparent!important;color:#f7fbff!important\}/,
  );
  assert.match(
    html,
    /#rekapPage\{background-color:transparent!important;color:#f7fbff!important\}/,
  );
  assert.doesNotMatch(html, /#(?:inputPage|rekapPage)\{background:transparent!important/);
});

test('render Rekap memakai index per pegawai, bukan menyaring ulang seluruh riwayat per kartu', () => {
  const rekapRender = appSource.match(
    /function renderTabelRekap\(filter = ''\) \{([\s\S]*?)\n\}\n\n\/\/ ===== TAMBAHKAN FUNGSI BARU =====/,
  )?.[1];

  assert.ok(rekapRender, 'fungsi render Rekap ditemukan');
  assert.match(appSource, /const inputByNama = new Map\(\)/);
  assert.match(appSource, /const tambahanByNama = _getTambahanByNama\(dari, sampai\)/);
  assert.match(rekapRender, /inputByNama\.get\(r\.nama\)/);
  assert.match(rekapRender, /tambahanByNama\.get\(r\.nama\)/);
  assert.match(rekapRender, /paymentsByNama\.get\(r\.nama\)/);
  assert.doesNotMatch(rekapRender, /getRincianLocal\(r\.nama/);
  assert.doesNotMatch(rekapRender, /getTambahanLocal\(r\.nama/);
  assert.doesNotMatch(rekapRender, /_CACHE\.(input|bayar)\.filter/);
});
