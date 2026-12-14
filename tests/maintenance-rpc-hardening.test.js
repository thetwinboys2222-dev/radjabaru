'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261214110500_audit_maintenance_rpcs.sql'),
  'utf8',
);
const isolationMigration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261214112000_isolate_maintenance_rpcs.sql'),
  'utf8',
);
const accessSchema = fs.readFileSync(path.join(root, 'supabase/access/rls_inventory.sql'), 'utf8');
const maintenanceRepository = fs.readFileSync(
  path.join(root, 'inventory/js/data/maintenance-repository.js'),
  'utf8',
);

test('maintenance RPC audit migration keeps audit data service-role-only', () => {
  assert.match(migration, /create table if not exists public\.radja_maintenance_audit_log/);
  assert.match(
    migration,
    /alter table public\.radja_maintenance_audit_log enable row level security/,
  );
  assert.match(
    migration,
    /revoke all on public\.radja_maintenance_audit_log from public, anon, authenticated/,
  );
  assert.match(
    migration,
    /grant select, insert on public\.radja_maintenance_audit_log to service_role/,
  );
  assert.match(migration, /v_role is distinct from 'owner'/);
  assert.match(migration, /OWNER_REQUIRED/);
});

test('maintenance RPCs are isolated behind the Owner-authenticated Edge Function', () => {
  assert.match(
    isolationMigration,
    /revoke execute on function public\.fix_id_sequences\(\) from authenticated, anon, public/,
  );
  assert.match(
    isolationMigration,
    /revoke execute on function public\.rp_reset_linked_claims\(\) from authenticated, anon, public/,
  );
  assert.match(maintenanceRepository, /edgeFunction\('radja-access'/);
  assert.match(maintenanceRepository, /action: 'maintenance'/);
  assert.doesNotMatch(
    accessSchema,
    /grant execute on function public\.fix_id_sequences\(\) to authenticated/,
  );
});

test('maintenance RPC audit source is synchronized to access schema', () => {
  assert.match(accessSchema, /radja_maintenance_audit_log/);
  assert.match(accessSchema, /fix_id_sequences/);
  assert.match(accessSchema, /rp_reset_linked_claims/);
  assert.match(accessSchema, /v_role is distinct from 'owner'/);
  assert.match(accessSchema, /outcome, detail/);
});
