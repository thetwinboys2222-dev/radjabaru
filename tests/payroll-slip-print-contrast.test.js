const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'js', 'app.js'), 'utf8');

test('slip cetak memakai teks metadata lebih gelap dan terbaca', () => {
  assert.equal(
    (
      source.match(
        /\.print-job-meta \{ display:block; color:#374151; font-size:7\.5px; font-weight:700/g,
      ) || []
    ).length,
    3,
  );
  assert.equal((source.match(/\.co \{ font-size:7\.5px; color:#4B5563/g) || []).length, 3);
  assert.equal((source.match(/\.pr \{ font-size:7\.5px; color:#4B5563/g) || []).length, 3);
  assert.equal((source.match(/font-size:7\.5px; color:#111827/g) || []).length, 3);
});

test('rincian tambahan dan potongan pada slip cetak memakai warna kontras', () => {
  assert.equal(
    (source.match(/\.grn \{ color:#047857; font-size:7\.5px; font-weight:700/g) || []).length,
    3,
  );
  assert.equal(
    (source.match(/\.pt-detail \{ color:#B91C1C; font-weight:700; font-size:7\.5px/g) || []).length,
    3,
  );
});
