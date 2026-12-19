const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const inventoryReset = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261219130000_owner_only_full_app_reset.sql'),
  'utf8',
);
const payrollReset = fs.readFileSync(
  path.join(root, 'supabase/payroll-migrations/20261219130000_owner_only_full_app_reset.sql'),
  'utf8',
);
const accessFunction = fs.readFileSync(
  path.join(root, 'supabase/functions/radja-access/index.ts'),
  'utf8',
);
const sharedAccess = fs.readFileSync(path.join(root, 'shared/radja-access.js'), 'utf8');
const inventory = fs.readFileSync(path.join(root, 'inventory/index.html'), 'utf8');
const inventoryMaintenance = fs.readFileSync(
  path.join(root, 'inventory/js/data/maintenance-repository.js'),
  'utf8',
);
const settings = fs.readFileSync(path.join(root, 'payroll/settings.html'), 'utf8');
const payrollApp = fs.readFileSync(path.join(root, 'payroll/js/app.js'), 'utf8');

test('Inventory reset clears application data and retains only Owner access', () => {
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
  assert.match(inventoryReset, /delete from public\.pengaturan where true/);
  assert.match(inventoryReset, /delete from public\.app_access_accounts where role <> 'owner'/);
  assert.match(inventoryReset, /delete from public\.radja_archive_operations where true/);
  assert.match(inventoryReset, /delete from public\.radja_access_rate_limits where true/);
});

test('Payroll reset clears application data and retains only Owner access', () => {
  for (const table of [
    'payroll_input',
    'payroll_pinjaman',
    'payroll_bayar',
    'tambahan',
    'payroll_harga',
  ]) {
    assert.match(payrollReset, new RegExp(`delete from public\\.${table}\\b`));
  }
  assert.match(payrollReset, /delete from public\.payroll_master where true/);
  assert.match(payrollReset, /delete from public\.app_access_accounts where role <> 'owner'/);
  assert.match(payrollReset, /delete from public\.radja_archive_operations where true/);
  assert.match(payrollReset, /delete from public\.radja_access_rate_limits where true/);
});

test('reset API requires Owner authorization and deletes non-Owner Auth credentials', () => {
  const actionIndex = accessFunction.indexOf('if (action === "reset-business-data")');
  assert.notEqual(actionIndex, -1);
  const handler = accessFunction.slice(
    actionIndex,
    accessFunction.indexOf('if (action === "create-employee")', actionIndex),
  );
  assert.match(handler, /requireOwner\(req, anon\)/);
  assert.match(handler, /RESET SEMUA DATA RADJA/);
  assert.match(handler, /admin\.rpc\("radja_reset_business_data"\)/);
  assert.match(handler, /admin\.auth\.admin\.listUsers/);
  assert.match(handler, /admin\.auth\.admin\.deleteUser/);
  assert.match(sharedAccess, /for \(const project of \['payroll', 'inventory'\]\)/);
});

test('Inventory Data Master settings own the guarded reset UI', () => {
  assert.match(inventory, /id="rpBusinessResetPanel" hidden/);
  assert.match(inventory, /id="rpBusinessResetButton" disabled/);
  assert.match(inventory, /data-rp-business-reset-confirmation/);
  assert.match(inventory, /data-rp-business-reset/);
  assert.match(
    inventory,
    /import \{ isRadjaOwner, resetBusinessData \} from '\.\.\/shared\/radja-access\.js'/,
  );
  assert.match(inventory, /access\.reset\(\)/);
  assert.match(inventory, /showConfirm\(/);
  assert.match(inventory, /RESET SEMUA DATA RADJA/);
  assert.doesNotMatch(settings, /businessResetPanel|btnBusinessReset/);
  assert.doesNotMatch(payrollApp, /resetBusinessData|runBusinessReset|businessResetPanel/);
  assert.doesNotMatch(inventoryMaintenance, /resetAllApplicationData|RESET_TABLES/);
});
