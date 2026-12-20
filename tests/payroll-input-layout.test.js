const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'index.html'), 'utf8');

test('form Input Pegawai memberi jarak cukup antara dua kolom', () => {
  assert.match(
    html,
    /<!-- NAMA PEGAWAI \+ BAGIAN \(2 kolom\) -->\s*<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">/,
  );
  assert.match(
    html,
    /<!-- PEKERJAAN \+ QTY \(2 kolom\) -->\s*<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:14px;">/,
  );
});

test('form Input Data tidak menampilkan teks petunjuk batch awal', () => {
  assert.match(html, /<div id="inp_batch_hint"[^>]*><\/div>/);
  assert.doesNotMatch(html, /Pekerjaan harus dikaitkan ke batch Cutting/);
});

test('kolom Input Data memakai variasi warna menu Payroll dan status nonaktif tetap jelas', () => {
  assert.match(
    html,
    /#inputPage #inp_nama\{background:linear-gradient\(135deg,#1765a8,#2588d0\)!important/,
  );
  assert.match(
    html,
    /#inputPage #inp_bagian\{background:linear-gradient\(135deg,#146448,#20885e\)!important/,
  );
  assert.match(
    html,
    /#inputPage #inp_brand\{background:linear-gradient\(135deg,#815018,#b7771e\)!important/,
  );
  assert.match(
    html,
    /#inputPage #inp_batch\{background:linear-gradient\(135deg,#713346,#a64759\)!important/,
  );
  assert.match(
    html,
    /#inputPage #inp_jenis\{background:linear-gradient\(135deg,#1765a8,#2588d0\)!important/,
  );
  assert.match(
    html,
    /#inputPage #inp_qty_display\{background:linear-gradient\(135deg,#146448,#20885e\)!important/,
  );
  assert.match(
    html,
    /#inputPage #inp_nama:disabled[^}]*filter:saturate\(\.58\) brightness\(\.82\)!important/,
  );
});
