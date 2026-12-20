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
