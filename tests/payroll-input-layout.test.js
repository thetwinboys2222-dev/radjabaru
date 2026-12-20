const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'index.html'), 'utf8');

test('form Input Pegawai memberi jarak cukup antara dua kolom', () => {
  assert.match(
    html,
    /<!-- NAMA PEGAWAI \+ BAGIAN \(2 kolom\) -->\s*<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">/,
  );
  assert.match(
    html,
    /<!-- PEKERJAAN \+ QTY \(2 kolom\) -->\s*<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:14px;">/,
  );
});

test('form Input Data tidak menampilkan teks petunjuk batch awal', () => {
  assert.match(html, /<div id="inp_batch_hint"[^>]*><\/div>/);
  assert.match(html, /#inputPage #inp_batch_hint:empty\{display:none!important\}/);
  assert.doesNotMatch(html, /Pekerjaan harus dikaitkan ke batch Cutting/);
});

test('Input Data tidak menampilkan kartu RADJA PRODUCTION di atas tab', () => {
  const inputPage = html.split('<!-- ===== INPUT PAGE ===== -->')[1].split('<!-- =====')[0];
  assert.doesNotMatch(inputPage, /RADJA PRODUCTION/);
  assert.match(
    inputPage,
    /<div class="page-body"[^>]*>\s*<!-- TAB NAVIGATION: INPUT \/ RIWAYAT -->/,
  );
});

test('kolom Input Data memakai kartu navy dengan variasi aksen warna di sisi kiri', () => {
  for (const [label, color] of [
    ['Nama Pegawai', 'blue'],
    ['Bagian', 'green'],
    ['Brand', 'orange'],
    ['Batch Cutting', 'rose'],
    ['Pekerjaan', 'purple'],
    ['Qty', 'teal'],
  ]) {
    assert.match(
      html,
      new RegExp(
        `<div class="input-color-card input-color-${color}"(?:\\s[^>]*)?>\\s*<div[^>]*>${label}<\\/div>`,
      ),
    );
  }
  assert.match(
    html,
    /\.input-color-card\{--input-accent:#42a5ff;[^}]*border-left:5px solid var\(--input-accent\);[^}]*background:linear-gradient\(135deg,rgba\(16,42,79,\.98\),rgba\(12,35,68,\.98\)\)/,
  );
  assert.match(html, /\.input-color-green\{--input-accent:#45d58b\}/);
  assert.match(html, /\.input-color-orange\{--input-accent:#ffb11a\}/);
  assert.match(html, /\.input-color-card select:disabled\{background:#183750!important/);
});
