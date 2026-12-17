const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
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

test('modul lazy transaction-view memasang API yang sama setelah dimuat', async () => {
  global.window = {
    RPTransactionRules: {
      total: (row) => row.total,
      isCredit: (row) => row.status === 'kredit',
      isSettled: (row) => row.status === 'lunas',
    },
  };
  const module = await import(pathToFileURL(lazyPath).href);
  const api = module.mountFeature();
  assert.equal(typeof api.groupByVendor, 'function');
  assert.deepEqual(
    Object.keys(api.groupByVendor([{ vendor: 'A' }, { vendor: 'B' }, { vendor: 'A' }])),
    ['A', 'B'],
  );
  assert.deepEqual(
    api.metrics([
      { total: 100, status: 'kredit' },
      { total: 250, status: 'lunas' },
    ]),
    { count: 2, totalNominal: 350, creditNominal: 100, settledCount: 1 },
  );
  delete global.window;
});
