const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');

test('Inventory runtime inline tetap sinkron dengan source modules', () => {
  const result = spawnSync(process.execPath, ['tools/sync-inline-modules.js', '--check'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('Inventory service worker tidak mencache API dan memakai versi konsisten', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  const cacheVersion = sw.match(/const CACHE_NAME = '([^']+)'/)?.[1];
  const staticVersion = sw.match(/const STATIC_CACHE = '([^']+)'/)?.[1];
  const registrationVersion = html.match(/service-worker\.js\?v=([^'"\s)]+)/)?.[1];

  assert.match(cacheVersion || '', /^radja-production-v\d+(?:\.\d+)+$/);
  assert.match(staticVersion || '', /^radja-static-v\d+(?:\.\d+)+$/);
  assert.equal(registrationVersion, cacheVersion?.replace('radja-production-v', ''));
  assert.match(sw, /url\.hostname\.includes\('supabase\.co'\)/);
  assert.match(sw, /cache:\s*'no-store'/);
});
