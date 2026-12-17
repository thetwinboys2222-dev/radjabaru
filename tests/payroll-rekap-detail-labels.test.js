const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'index.html'), 'utf8');

test('Payroll-Rekap menampilkan nama Brand dan Bagian tanpa judul label', () => {
  assert.match(
    html,
    /rekap-job-meta">\$\{it\.brand \? it\.brand \+ ' · ' : ''\}\$\{it\.bagian \? it\.bagian \+ ' · ' : ''\}\$\{it\.qty \|\| 0\} pcs × Rp \$\{fmt\(it\.harga\)\}/,
  );
  assert.match(
    html,
    /\$\{it\.brand \|\| it\.bagian \? `<div[^`]*>\$\{it\.brand \|\| ''\}\$\{it\.brand && it\.bagian \? ' · ' : ''\}\$\{it\.bagian \|\| ''\}<\/div>` : ''\}/,
  );
  assert.doesNotMatch(html, /Brand: '\s*\+ it\.brand/);
  assert.doesNotMatch(html, /Bagian: '\s*\+ it\.bagian/);
});
