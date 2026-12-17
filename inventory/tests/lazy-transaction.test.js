const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const lazyPath = path.join(root, 'js/features/transactions/transaction-view.lazy.mjs');

test('Riwayat Transaksi tidak lagi meng-inline transaction-view saat startup', () => {
  assert.ok(fs.existsSync(lazyPath));
  assert.doesNotMatch(html, /Inline module: js\/features\/transactions\/transaction-view\.js/);
  assert.match(html, /import\('\.\/js\/features\/transactions\/transaction-view\.lazy\.mjs'\)/);
  assert.match(html, /transactionFeaturePromise/);
  assert.match(html, /data-rp-retry-transaction-feature/);
});
