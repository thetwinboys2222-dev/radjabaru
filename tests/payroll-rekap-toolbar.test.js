const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'index.html'), 'utf8');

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
