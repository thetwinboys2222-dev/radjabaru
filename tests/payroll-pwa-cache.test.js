const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const sw = fs.readFileSync(path.join(root, 'payroll/sw.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'payroll/index.html'), 'utf8');

function runVersionCheck() {
  return spawnSync(process.execPath, ['tools/sync-payroll-pwa.js', '--check'], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('versi cache dan URL service worker dihasilkan dari fingerprint aset', () => {
  const result = runVersionCheck();
  assert.equal(result.status, 0, result.stderr);
  assert.match(sw, /const CACHE_NAME = 'payroll-radja-v[0-9a-f]{12}';/);
  assert.match(index, /register\('\.\/sw\.js\?v=[0-9a-f]{12}'/);
});

test('install pertama tetap selesai ketika sebagian aset offline', () => {
  assert.match(sw, /Promise\.allSettled\(/);
  assert.match(sw, /fetch\(url, \{ cache: 'no-store' \}\)/);
  assert.doesNotMatch(sw, /cache\.addAll\(STATIC_ASSETS\)/);
});

test('update hanya reload setelah aktivasi diminta, bukan saat kontrol awal berpindah', () => {
  assert.match(sw, /self\.skipWaiting\(\)/);
  assert.match(sw, /event\.data && event\.data\.type === 'SKIP_WAITING'/);
  assert.match(index, /updateViaCache: 'none'/);
  assert.match(index, /function isSafeToApplyUpdate\(\)/);
  assert.match(index, /reloadAfterUpdate = true/);
  assert.match(
    index,
    /controllerchange'[\s\S]{0,250}if \(!reloadAfterUpdate\) return;[\s\S]{0,100}window\.location\.reload/,
  );
});

test('update tertunda ditampilkan melalui banner dan tombol Update', () => {
  assert.match(index, /if \(reg\.waiting\) \{/);
  assert.match(index, /showUpdateBanner\(\)/);
  assert.match(index, /id="appUpdateBtn"/);
  assert.match(
    index,
    /function activateUpdate\(\)[\s\S]{0,400}swReg\.waiting\.postMessage\(\{ type: 'SKIP_WAITING' \}\)/,
  );
});

test('respons Supabase dan manifest tidak masuk cache aplikasi', () => {
  assert.match(sw, /url\.hostname\.includes\('supabase\.co'\)/);
  assert.match(sw, /url\.hostname\.includes\('supabase\.in'\)/);
  assert.match(sw, /url\.pathname\.endsWith\('manifest\.json'\)/);
  assert.match(sw, /url\.pathname\.endsWith\('icon-192\.png'\)/);
  assert.match(sw, /url\.pathname\.endsWith\('icon-512\.png'\)/);
});

test('aset lokal cache-first dan hanya request baru yang mengisi cache', () => {
  assert.match(sw, /fetch\(event\.request, \{ cache: 'no-store' \}\)/);
  assert.match(sw, /response\.status === 200/);
  assert.match(sw, /cache\.put\(event\.request, response\.clone\(\)\)/);
  assert.match(sw, /const networkAsset = fetch\(event\.request/);
  assert.match(sw, /cached \|\| networkAsset/);
  assert.doesNotMatch(sw, /event\.waitUntil\(refreshAsset/);
});
