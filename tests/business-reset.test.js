const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const inventoryReset = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261219110000_owner_reset_business_data.sql'),
  'utf8',
);
const payrollReset = fs.readFileSync(
  path.join(root, 'supabase/payroll-migrations/20261219110000_owner_reset_business_data.sql'),
  'utf8',
);
const accessFunction = fs.readFileSync(
  path.join(root, 'supabase/functions/radja-access/index.ts'),
  'utf8',
);
const sharedAccess = fs.readFileSync(path.join(root, 'shared/radja-access.js'), 'utf8');
const settings = fs.readFileSync(path.join(root, 'payroll/settings.html'), 'utf8');
const payrollApp = fs.readFileSync(path.join(root, 'payroll/js/app.js'), 'utf8');

test('Inventory reset clears business and production records but preserves system settings and Owner', () => {
  for (const table of [
    'produksi_batch_linked_claim',
    'produksi_batch_item',
    'produksi_jahit_log',
    'produksi_batch',
    'riwayat_input_item',
    'riwayat_input',
    'transaksi_item',
    'transaksi',
    'produksi_orders',
    'pesanan_produk_meta',
    'brand',
    'model',
    'vendor',
    'warna',
    'ukuran',
  ]) {
    assert.match(inventoryReset, new RegExp(`delete from public\\.${table}\\b`));
  }
  assert.match(inventoryReset, /delete from public\.app_access_accounts where role <> 'owner'/);
  assert.doesNotMatch(inventoryReset, /delete from public\.pengaturan\b/);
});

test('Payroll reset clears business masters and payroll records while retaining app state and Owner', () => {
  for (const table of [
    'payroll_input',
    'payroll_pinjaman',
    'payroll_bayar',
    'tambahan',
    'payroll_harga',
  ]) {
    assert.match(payrollReset, new RegExp(`delete from public\\.${table}\\b`));
  }
  assert.match(
    payrollReset,
    /delete from public\.payroll_master\s+where coalesce\(data->>'type', ''\) not in \('app_status', 'device_lock'\)/,
  );
  assert.match(payrollReset, /delete from public\.app_access_accounts where role <> 'owner'/);
});

test('reset API requires Owner authorization and the exact confirmation phrase', () => {
  const actionIndex = accessFunction.indexOf('if (action === "reset-business-data")');
  assert.notEqual(actionIndex, -1);
  const handler = accessFunction.slice(
    actionIndex,
    accessFunction.indexOf('if (action === "create-employee")', actionIndex),
  );
  assert.match(handler, /requireOwner\(req, anon\)/);
  assert.match(handler, /RESET SEMUA DATA RADJA/);
  assert.match(handler, /admin\.rpc\("radja_reset_business_data"\)/);
  assert.match(sharedAccess, /for \(const project of \['payroll', 'inventory'\]\)/);
});

test('reset UI requires owner visibility, exact text confirmation, and a second warning', () => {
  assert.match(
    settings,
    /class="page-body" style="padding-bottom:calc\(180px \+ var\(--safe-bottom\)\)/,
  );
  assert.ok(settings.indexOf('id="businessResetPanel"') < settings.indexOf('setting-master-group'));
  assert.match(settings, /<details id="businessResetPanel" hidden/);
  assert.doesNotMatch(
    settings.match(/<details id="businessResetPanel"[^>]*>/)?.[0] || '',
    /max-height|overflow-y/,
  );
  assert.doesNotMatch(
    settings.match(/<details id="businessResetPanel"[^>]*>/)?.[0] || '',
    /\bopen\b/,
  );
  assert.match(settings, /<summary[^>]*>[\s\S]*?Reset Seluruh Data Bisnis/);
  assert.match(settings, /id="businessResetConfirmation"/);
  assert.match(settings, /id="btnBusinessReset" disabled/);
  assert.match(payrollApp, /\$\('businessResetPanel'\)\.hidden = !isRadjaOwner\(\)/);
  assert.match(payrollApp, /window\.confirm\(/);
  assert.match(payrollApp, /RESET SEMUA DATA RADJA/);
});
