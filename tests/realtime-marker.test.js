'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const markerStart = '-- BEGIN RADJA VERSION-ONLY REALTIME MARKER';
const markerEnd = '-- END RADJA VERSION-ONLY REALTIME MARKER';

function extractMarkedBlock(source, label) {
  const start = source.indexOf(markerStart);
  const end = source.indexOf(markerEnd, start);
  assert.notEqual(start, -1, `${label}: marker SQL start missing`);
  assert.notEqual(end, -1, `${label}: marker SQL end missing`);
  return source.slice(start, end + markerEnd.length).trim();
}

test('version marker SQL stays identical across migration, access RLS, and Copy SQL Schema', () => {
  const migration = read('supabase/migrations/20261214090500_buyer_version_realtime_marker.sql');
  const access = read('supabase/access/rls_inventory.sql');
  const app = read('Pesanan/js/app.js');
  const appMarker = app.match(/const REALTIME_MARKER_SQL\s*=\s*`([\s\S]*?)`;/);
  assert.ok(appMarker, 'Pesanan Copy SQL must define REALTIME_MARKER_SQL');

  const expected = extractMarkedBlock(migration, 'migration');
  assert.equal(extractMarkedBlock(access, 'access RLS'), expected);
  assert.equal(extractMarkedBlock(appMarker[1], 'Copy SQL'), expected);
});

test('buyer marker access exposes only a read-only version signal', () => {
  const migration = read('supabase/migrations/20261214090500_buyer_version_realtime_marker.sql');
  const sql = extractMarkedBlock(migration, 'migration');

  assert.match(
    sql,
    /create table if not exists public\.radja_realtime_marker[\s\S]*?version bigint[\s\S]*?updated_at timestamptz/i,
  );
  assert.match(sql, /alter table public\.radja_realtime_marker enable row level security/i);
  assert.match(
    sql,
    /revoke all on public\.radja_realtime_marker from public, anon, authenticated/i,
  );
  assert.match(sql, /grant select on public\.radja_realtime_marker to authenticated/i);
  assert.match(
    sql,
    /for select to authenticated[\s\S]*?public\.rls_app_role\(\) in \('owner', 'buyer', 'employee'\)/i,
  );
  assert.doesNotMatch(
    sql,
    /grant\s+(?:insert|update|delete|all)\s+on\s+(?:table\s+)?public\.radja_realtime_marker/i,
  );
  assert.match(
    sql,
    /security definer[\s\S]*?update public\.radja_realtime_marker[\s\S]*?version = version \+ 1/i,
  );
});

test('Pesanan subscribes only to the marker and refetches authorized data after a signal', () => {
  const app = read('Pesanan/js/app.js');
  const start = app.indexOf('function setupRealtimeStok()');
  const end = app.indexOf('// PERBAIKAN: browser sering menahan/memutus WebSocket', start);
  assert.notEqual(start, -1, 'setupRealtimeStok must exist');
  assert.notEqual(end, -1, 'setupRealtimeStok boundary must exist');
  const subscription = app.slice(start, end);
  const tableNames = [...subscription.matchAll(/table:\s*'([^']+)'/g)].map((match) => match[1]);

  assert.deepEqual(tableNames, ['radja_realtime_marker']);
  assert.match(
    app,
    /function scheduleMarkerRefresh\(\)\s*\{[\s\S]*?scheduleReload\(\);[\s\S]*?scheduleOrdersReload\(\);[\s\S]*?scheduleTrxReload\(\);/,
  );
  assert.match(subscription, /scheduleMarkerRefresh/);
  assert.doesNotMatch(subscription, /payload\.(?:new|old)|payload\[['"](?:new|old)['"]\]/);
});

test('marker SQL bumps once per statement for every prior Pesanan realtime source table', () => {
  const migration = read('supabase/migrations/20261214090500_buyer_version_realtime_marker.sql');
  const sql = extractMarkedBlock(migration, 'migration');
  const expectedTables = [
    'brand',
    'model',
    'warna',
    'ukuran',
    'riwayat_input',
    'riwayat_input_item',
    'pesanan_produk_meta',
    'pesanan_brand_meta',
    'transaksi',
    'transaksi_item',
    'produksi_orders',
  ];
  const triggerTableList = sql.match(/foreach t in array array\[([\s\S]*?)\] loop/i);
  assert.ok(triggerTableList, 'statement-level trigger list must exist');
  expectedTables.forEach((table) => {
    assert.match(triggerTableList[1], new RegExp(`'${table}'`), `${table} must bump the version`);
  });
  assert.match(sql, /after insert or update or delete[\s\S]*?for each statement/i);
  assert.match(sql, /alter publication supabase_realtime add table public\.radja_realtime_marker/i);
});
