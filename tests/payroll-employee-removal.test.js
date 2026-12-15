'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const client = fs.readFileSync(path.join(root, 'payroll/js/app.js'), 'utf8');
const access = fs.readFileSync(path.join(root, 'shared/radja-access.js'), 'utf8');
const approvals = fs.readFileSync(
  path.join(root, 'payroll/js/employee-approvals.js'),
  'utf8',
);
const edge = fs.readFileSync(path.join(root, 'supabase/functions/radja-access/index.ts'), 'utf8');

test('archived Payroll masters are excluded from active employee settings', () => {
  assert.match(client, /data\.type === 'pegawai' && data\.archived !== true/);
  assert.match(client, /data\.archived === true/);
  assert.match(client, /const _removedPegawaiNames = new Set\(\)/);
  assert.match(client, /_removedPegawaiNames\.add\(nama\)/);
});

test('employee removal clears every Payroll Setting field and only targets active accounts', () => {
  assert.match(client, /\$\('set_peg_bagian'\)\.value = ''/);
  assert.match(client, /\$\('set_peg_kelompok'\)\.value = ''/);
  assert.match(client, /item\.status === 'active' && item\.name === nama/);
  assert.match(client, /await window\.reloadEmployeeApprovals\?\.\(\)/);
  assert.match(approvals, /window\.reloadEmployeeApprovals = load/);
});

test('permanent removal deletes the account instead of archiving it as rejected', () => {
  const permanent = edge.slice(
    edge.indexOf('async function permanentlyDeleteLocalEmployee'),
    edge.indexOf('async function compensateLocalArchive'),
  );
  assert.match(permanent, /\.from\(TABLE\)\.delete\(\)/);
  assert.doesNotMatch(permanent, /status:\s*["']rejected["']/);
  const clientRemoval = access.slice(
    access.indexOf('export async function permanentlyDeleteEmployee'),
    access.indexOf('export async function listEmployees'),
  );
  assert.match(clientRemoval, /ownerRequest\(payload, 'payroll'\)/);
  assert.match(clientRemoval, /ownerRequest\(payload, 'inventory'\)/);
  assert.doesNotMatch(clientRemoval, /archivePeerConfig/);
});

test('rejected employees cannot be approved back into the active master list', () => {
  assert.match(edge, /row\.status === "rejected"/);
  assert.match(approvals, /const canApprove = employee\.status !== 'rejected'/);
  assert.match(approvals, /approve\.disabled = !canApprove/);
  assert.match(approvals, /Hapus Permanen/);
  assert.match(approvals, /permanentlyDeleteEmployee\(employee\.id\)/);
});

test('approved employees are removed from the registration panel', () => {
  assert.match(approvals, /item\.status !== 'active'/);
  assert.doesNotMatch(approvals, /key: 'active'/);
  assert.doesNotMatch(approvals, /SUDAH DISETUJUI/);
});
