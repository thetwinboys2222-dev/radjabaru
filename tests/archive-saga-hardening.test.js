'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const edge = fs.readFileSync(path.join(root, 'supabase/functions/radja-access/index.ts'), 'utf8');
const client = fs.readFileSync(path.join(root, 'shared/radja-access.js'), 'utf8');
const migration = fs.readFileSync(
  path.join(root, 'supabase/access/migrations/20261214150000_cross_project_archive_saga.sql'),
  'utf8',
);

test('archive is coordinated by Payroll with one durable operation id', () => {
  assert.match(client, /const operation_id = crypto\.randomUUID\(\)/);
  assert.match(
    client,
    /ownerRequest\(\{ action: 'archive-employee', id, operation_id \}, 'payroll'\)/,
  );
  assert.doesNotMatch(
    client.slice(
      client.indexOf('export async function archiveEmployee'),
      client.indexOf('export async function listEmployees'),
    ),
    /Promise\.allSettled/,
  );
  assert.match(edge, /action === "archive-employee-peer"/);
  assert.match(edge, /RADJA_ARCHIVE_INTERNAL_SECRET/);
});

test('archive saga is idempotent, snapshots state, compensates, and preserves history', () => {
  for (const token of [
    'radja_archive_operations',
    'radja_archive_snapshots',
    'status',
    'needs_recovery',
  ])
    assert.match(migration, new RegExp(token));
  assert.match(edge, /snapshotArchiveState/);
  assert.match(edge, /compensateLocalArchive/);
  assert.match(edge, /transactions_deleted: 0/);
  assert.match(edge, /markArchive\(admin, operation, "committed"\)/);
  assert.match(edge, /Automatic compensation failed/);
});

test('maintenance endpoints remain Owner-gated and audited', () => {
  assert.match(edge, /action === "maintenance"/);
  assert.match(edge, /requireOwner\(req, anon\)/);
  assert.match(
    fs.readFileSync(
      path.join(root, 'supabase/migrations/20261214110500_audit_maintenance_rpcs.sql'),
      'utf8',
    ),
    /radja_maintenance_audit_log/,
  );
});
