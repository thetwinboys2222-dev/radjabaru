const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

const pages = [
  {
    name: 'Payroll',
    file: 'payroll/index.html',
    selectors: ['#numpadOverlay', '#numpadQtyOverlay', '#numpadBayarOverlay', '#numpadGenOverlay'],
  },
  { name: 'Pegawai', file: 'pegawai/index.html', selectors: ['#numpadOverlay'] },
  { name: 'Inventory', file: 'inventory/index.html', selectors: ['#qty-custom-numpad-overlay'] },
];

for (const page of pages) {
  test(`${page.name}: numpad menetapkan palet kontras tinggi dan fokus terlihat`, () => {
    const html = fs.readFileSync(path.join(root, page.file), 'utf8');
    for (const selector of page.selectors) {
      assert.ok(html.includes(selector), `selector overlay ${selector} tidak ditemukan`);
    }
    assert.match(html, /#f8fafc/i, 'tombol atau nilai terang harus memakai latar terang');
    assert.match(html, /#0b1d31/i, 'teks utama harus memakai warna gelap eksplisit');
    assert.match(html, /#087443/i, 'aksi utama harus memakai latar hijau dengan kontras');
    assert.match(
      html,
      /focus-visible[^{}]*\{[^}]*outline:\s*3px solid #f59e0b/is,
      'fokus keyboard harus terlihat',
    );
  });
}
