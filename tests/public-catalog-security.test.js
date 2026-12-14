const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = (relativePath) => fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');

const migration = read('supabase/migrations/20261214110000_harden_public_catalog_views.sql');
const access = read('supabase/access/rls_inventory.sql');

test('public catalog hardening uses security invoker and safe anonymous column grants', () => {
  for (const sql of [migration, access]) {
    assert.match(sql, /security_invoker\s*=\s*true/i);
    assert.match(sql, /grant select \(id\s*,\s*nama\) on (?:table )?public\.brand to anon/i);
    assert.match(
      sql,
      /grant select \(id\s*,\s*brand_id\s*,\s*brand_nama\s*,\s*nama\s*,\s*harga\) on (?:table )?public\.model to anon/i,
    );
    assert.doesNotMatch(sql, /grant select on (?:table )?public\.model to anon/i);
    assert.match(sql, /rls_public_brand_catalog_anon/);
    assert.match(sql, /rls_public_model_catalog_anon/);
  }
});

test('public catalog hardening removes anonymous access from the authenticated catalog view', () => {
  assert.match(migration, /revoke all on public\.radja_model_catalog from anon/i);
  assert.match(access, /revoke all on public\.radja_model_catalog from anon/i);
});
