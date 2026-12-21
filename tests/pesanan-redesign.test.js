const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'Pesanan/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'Pesanan/js/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'Pesanan/pesanan-redesign.css'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'Pesanan/sw.js'), 'utf8');

test('Pesanan loads its redesign and reuses the shared full-screen background image', () => {
  assert.match(html, /<link rel="stylesheet" href="\.\/pesanan-redesign\.css">/);
  assert.match(html, /<img class="bg" src="\.\.\/app\/workspace-team\.webp"/);
  assert.match(css, /body::before[\s\S]*url\("\.\.\/app\/workspace-team\.webp"\)/);
  assert.match(css, /body\.bg-catalog::before[\s\S]*rgba\(240, 245, 253, \.96\)/);
});

test('product cards offer a variant action that keeps using the product detail flow', () => {
  const card = app.slice(
    app.indexOf('function cardHTML('),
    app.indexOf('// Setelah kartu katalog'),
  );
  assert.match(card, /class="p-card" onclick="openProduct\(/);
  assert.match(card, /class="p-buy-cta" aria-label="Pilih varian '/);
  assert.match(card, /esc\(p\.name\)/);
});

test('Pesanan service worker caches the redesign stylesheet and shared background', () => {
  assert.match(sw, /const CACHE_VERSION = 'radja-pwa-v14\.12'/);
  assert.match(sw, /'\.\/pesanan-redesign\.css'/);
  assert.match(sw, /'\.\.\/app\/workspace-team\.webp'/);
  assert.doesNotMatch(sw, /'\.\/radja-kids-bg\.webp'/);
});
