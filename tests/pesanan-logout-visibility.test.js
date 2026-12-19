const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'Pesanan/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'Pesanan/js/app.js'), 'utf8');

test('Pesanan removes owner home button and keeps buyer logout only on home', () => {
  assert.match(
    html,
    /updatePesananAccountAction = function \(view\)[\s\S]*?button\.classList\.toggle\('show', view === 'home'\)/,
  );
  assert.match(html, /data-inline-click'\) !== 'logoutPesanan\(\)'[\s\S]*?return/);
  assert.match(html, /if \(!button \|\| role !== 'buyer'\) return/);
  assert.match(html, /id="pesanan-account-action"[^>]*data-inline-click="logoutPesanan\(\)"/);
  assert.doesNotMatch(html, /goPesananOwnerHome|pesanan-owner-home/);
  assert.match(app, /window\.updatePesananAccountAction\?\.\(v\)/);
  assert.match(
    html,
    /window\.updatePesananAccountAction\(document\.querySelector\('\.view\.on'\)/,
  );
});
