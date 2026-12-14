'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const migration = read('supabase/migrations/20261214114500_harden_production_rpc_search_paths.sql');

const functions = [
  'rp_create_cutting_production',
  'rp_record_jahit_production',
  'rp_record_packing_production',
];

test('production SECURITY DEFINER RPCs use an explicit hardened search_path', () => {
  for (const functionName of functions) {
    assert.match(migration, new RegExp(`alter function public\\.${functionName}\\(`));
  }
  assert.equal(
    (migration.match(/set search_path = pg_catalog, public, pg_temp/g) || []).length,
    functions.length,
  );
  assert.doesNotMatch(migration, /grant\s+execute/i);
  assert.doesNotMatch(migration, /insert\s+into|update\s+public\.|delete\s+from/i);
});
