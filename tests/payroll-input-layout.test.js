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

test('kolom Input Data langsung menampilkan enam warna termasuk saat isian nonaktif', () => {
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
  assert.match(html, /\.input-color-blue\{background:linear-gradient\(145deg,#dbeafe,#eff6ff\)/);
  assert.match(html, /\.input-color-green\{background:linear-gradient\(145deg,#dcfce7,#f0fdf4\)/);
  assert.match(
    html,
    /\.input-color-card select:disabled\{background:rgba\(226,232,240,\.82\)!important/,
  );
});
