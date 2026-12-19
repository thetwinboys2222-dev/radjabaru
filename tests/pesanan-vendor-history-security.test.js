const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = (relativePath) => fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');

const migration = read('supabase/migrations/20261219220000_buyer_pesanan_vendor_history.sql');
const app = read('Pesanan/js/app.js');

test('Pesanan vendor history RPC scopes transactions and omits Inventory cost fields', () => {
  assert.match(migration, /where vendor = 'BANG FARID'/);
  assert.match(migration, /public\.rls_app_role\(\) not in \('owner', 'buyer'\)/);
  assert.match(migration, /'transaksi_item', coalesce/);
  assert.doesNotMatch(migration, /'harga_modal'/);
  assert.match(
    migration,
    /revoke all on function public\.rp_list_pesanan_vendor_history\(\) from public, anon/i,
  );
  assert.match(
    migration,
    /grant execute on function public\.rp_list_pesanan_vendor_history\(\) to authenticated/i,
  );
});

test('Pesanan loads vendor invoices through the restricted history RPC', () => {
  const historyLoader = app.slice(
    app.indexOf('async function loadVendorTrxHistory'),
    app.indexOf('function toISODate', app.indexOf('async function loadVendorTrxHistory')),
  );
  assert.match(historyLoader, /rpc\('rp_list_pesanan_vendor_history'\)/);
  assert.doesNotMatch(historyLoader, /\.from\('transaksi'\)/);
});
