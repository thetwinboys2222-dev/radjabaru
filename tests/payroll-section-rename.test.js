'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const client = fs.readFileSync(path.join(root, 'payroll/js/app.js'), 'utf8');
const access = fs.readFileSync(path.join(root, 'shared/radja-access.js'), 'utf8');
const migration = fs.readFileSync(
  path.join(root, 'supabase/payroll-migrations/20261215111448_rename_payroll_section.sql'),
  'utf8',
);
const inventoryMigration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261215111451_rename_inventory_section_accounts.sql'),
  'utf8',
);

test('Pengaturan Bagian menyediakan aksi rename dengan konfirmasi cakupan riwayat', () => {
  assert.match(client, /ubahNamaBagian\(\$\{i\}\)/);
  assert.match(
    client,
    /Nama baru akan diterapkan ke master pegawai, harga, akun, dan <b>riwayat Payroll<\/b>/,
  );
  assert.match(client, /renamePayrollSection\(oldName, newName\)/);
});

test('rename dijalankan sebagai fungsi database khusus Owner dan memeriksa konflik nama', () => {
  assert.match(migration, /public\.rls_app_role\(\) is distinct from 'owner'/);
  assert.match(migration, /SECTION_NAME_ALREADY_EXISTS/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /rename_payroll_section/);
});

test('rename memperbarui master, harga, akun, semua riwayat Payroll, dan relasi bagian induk', () => {
  for (const table of [
    'payroll_master',
    'payroll_harga',
    'payroll_input',
    'payroll_pinjaman',
    'payroll_bayar',
    'tambahan',
    'app_access_accounts',
  ]) {
    assert.match(migration, new RegExp(`update public\\.${table}\\b`));
  }
  assert.match(migration, /production_stage/);
  assert.match(migration, /bagianInduk/);
  assert.match(migration, /payroll_history/);
});

test('profil akun Inventory hanya dapat disinkronkan oleh Owner dan memiliki kompensasi jika Payroll gagal', () => {
  assert.match(inventoryMigration, /public\.rls_app_role\(\) is distinct from 'owner'/);
  assert.match(inventoryMigration, /rename_inventory_section_accounts/);
  assert.match(inventoryMigration, /update public\.app_access_accounts/);
  assert.match(access, /rename_inventory_section_accounts/);
  assert.match(access, /p_old_name: oldSection/);
  assert.match(access, /p_new_name: newSection/);
  assert.match(access, /rollbackError/);
});
