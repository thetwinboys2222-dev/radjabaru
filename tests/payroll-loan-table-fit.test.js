const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'index.html'), 'utf8');

test('tabel Rekap Pinjaman muat pada layar tanpa minimum lebar atau scroll horizontal', () => {
  assert.match(html, /#rekapPage #tablePinjaman\{[^}]*overflow-x:hidden!important/);
  assert.match(
    html,
    /#rekapPage #tablePinjaman table\{[^}]*width:100%!important;min-width:0!important;table-layout:fixed!important/,
  );
  assert.match(html, /#rekapPage #tablePinjaman th\{[^}]*padding:8px 2px!important/);
  assert.match(html, /#rekapPage #tablePinjaman td\{[^}]*padding:7px 2px!important/);
  assert.match(html, /#rekapPage #tablePinjaman td:first-child\{text-align:center!important/);
});
