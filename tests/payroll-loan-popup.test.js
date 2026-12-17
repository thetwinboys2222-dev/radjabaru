const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const html = fs.readFileSync(path.resolve(__dirname, '../payroll/index.html'), 'utf8');

test('popup Pinjaman memakai tinggi layar yang cukup dan dropdown nama tetap dapat digulir', () => {
  const sheet = html.match(/#pinjamanSheet\s*\{([^}]*)\}/)?.[1];
  const body = html.match(/#pinjamanSheet\s+\.popup-body\s*\{([^}]*)\}/)?.[1];
  const menu = html.match(/#pinjamanSheet\s+\.rp-payroll-select-menu\s*\{([^}]*)\}/)?.[1];

  assert.ok(sheet, 'aturan sheet Pinjaman ditemukan');
  assert.match(sheet, /height:\s*min\(94dvh,\s*720px\)/);
  assert.match(sheet, /max-height:\s*calc\(100dvh - env\(safe-area-inset-top\) - 8px\)/);
  assert.ok(body, 'aturan body popup Pinjaman ditemukan');
  assert.match(body, /min-height:\s*0/);
  assert.match(body, /overflow-y:\s*auto/);
  assert.ok(menu, 'aturan tinggi dropdown nama Pinjaman ditemukan');
  assert.match(menu, /max-height:\s*min\(220px,\s*24dvh\)/);
});
