const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'Pesanan/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'Pesanan/js/app.js'), 'utf8');

test('Pesanan shows buyer logout only on home and syncs visibility during navigation', () => {
  assert.match(
    html,
    /updatePesananOwnerHomeButton = function \(view\)[\s\S]*?button\.classList\.toggle\('show', view === 'home'\)/,
  );
  assert.match(
    html,
    /data-inline-click'\) !== 'logoutPesanan\(\)'[\s\S]*?return/,
  );
  assert.match(app, /window\.updatePesananOwnerHomeButton\?\.\(v\)/);
  assert.match(html, /window\.updatePesananOwnerHomeButton\(document\.querySelector\('\.view\.on'\)/);
});
