'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const payroll = fs.readFileSync(path.join(root, 'payroll/js/app.js'), 'utf8');
const payrollHtml = fs.readFileSync(path.join(root, 'payroll/index.html'), 'utf8');
const employeeApprovals = fs.readFileSync(
  path.join(root, 'payroll/js/employee-approvals.js'),
  'utf8',
);
const loginHtml = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
const pegawai = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
const schema = fs.readFileSync(path.join(root, 'supabase/access/schema.sql'), 'utf8');
const migration = fs.readFileSync(
  path.join(root, 'supabase/access/migrations/20261215194500_add_admin_form_group.sql'),
  'utf8',
);
const readme = fs.readFileSync(path.join(root, 'supabase/access/README.md'), 'utf8');

test('ADMIN tersedia pada dua runtime Payroll dan dropdown pengaturan', () => {
  assert.match(payroll, /\{ value: 'admin', label: 'ADMIN' \}/);
  assert.match(payrollHtml, /<option value="admin">ADMIN<\/option>/);
  assert.match(payrollHtml, /\{ value: 'admin', label: 'ADMIN' \}/);
  assert.match(employeeApprovals, /\['admin', 'ADMIN'\]/);
});

test('ADMIN tersedia pada dropdown sign up mandiri', () => {
  assert.match(
    loginHtml,
    /<select[^>]+id="kelompok_form"[^>]*>[\s\S]*<option value="admin">ADMIN<\/option>/,
  );
});

test('ADMIN memakai form standar dan tidak jatuh ke role produksi', () => {
  assert.match(pegawai, /\['cutting', 'primary', 'secondary', 'packing', 'admin'\]/);
  assert.match(pegawai, /if \(group === 'admin'\) return '';/);
});

test('RPC registrasi menerima ADMIN pada bootstrap dan migration', () => {
  const allowed = /p_kelompok_form not in \('cutting','primary','secondary','packing','admin'\)/g;
  assert.equal((schema.match(allowed) || []).length, 1);
  assert.equal((migration.match(allowed) || []).length, 1);
  assert.match(readme, /Kelompok `admin` memakai form Payroll standar/);
});
