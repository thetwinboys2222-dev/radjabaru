const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'js', 'app.js'), 'utf8');

test('slip cetak menampilkan brand-bagian dan pekerjaan tepat pada dua baris', () => {
  assert.match(
    source,
    /const meta = \[item\.brand, item\.bagian\]\.filter\(Boolean\)\.join\('- '\)/,
  );
  assert.match(
    source,
    /class="print-job-meta">\$\{meta\}<\/span>` : ''\}<span class="print-job-name">\$\{item\.jenis \|\| '-'\}<\/span>/,
  );
  assert.equal((source.match(/\.print-job-meta \{ display:block;/g) || []).length, 3);
  assert.equal((source.match(/\.print-job-name \{ display:block;/g) || []).length, 3);
});

test('format baris pekerjaan dipakai oleh cetak slip satuan dan massal', () => {
  assert.match(source, /const rows = _buatBarisPekerjaanSlip\(data\.items\)/);
  assert.match(source, /const rowsHTML = _buatBarisPekerjaanSlip\(data\.items\)/);
});
