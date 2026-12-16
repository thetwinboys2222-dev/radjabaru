#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');
const versionPattern = /pegawai-radja-v[0-9a-f]{12}/;
const registrationPattern = /\.\/sw\.js\?v=[0-9a-f]{12}/;
const inputFiles = [
  'pegawai/index.html',
  'pegawai/js/app.js',
  'pegawai/manifest.json',
  'pegawai/sw.js',
  'pegawai/icon-192.png',
  'pegawai/icon-512.png',
  'pegawai/icon-512-maskable.png',
  'pegawai/apple-touch-icon.png',
  'pegawai/factory-background.webp',
  'inventory/radja_transaksi_background.webp',
  'inventory/lg2.svg',
  'shared/auth-transition.css',
  'shared/auth-transition.js',
  'shared/route-guard.js',
  'shared/radja-access.js',
  'assets/fonts/fonts.css',
  'assets/fonts/plus-jakarta-sans-400.woff2',
  'assets/fonts/plus-jakarta-sans-500.woff2',
  'assets/fonts/plus-jakarta-sans-600.woff2',
  'assets/fonts/plus-jakarta-sans-700.woff2',
  'assets/fonts/plus-jakarta-sans-800.woff2',
  'assets/fonts/fontawesome/all.min.css',
  'assets/fonts/fontawesome/fa-brands-400.woff2',
  'assets/fonts/fontawesome/fa-regular-400.woff2',
  'assets/fonts/fontawesome/fa-solid-900.woff2',
  'assets/fonts/fontawesome/fa-v4compatibility.woff2',
];

function read(relativePath, basePath = root) {
  return fs.readFileSync(path.join(basePath, relativePath));
}

function normalized(relativePath, content) {
  if (!['pegawai/index.html', 'pegawai/js/app.js', 'pegawai/sw.js'].includes(relativePath)) {
    return content;
  }

  let text = content.toString('utf8');
  if (relativePath === 'pegawai/sw.js') {
    text = text.replace(versionPattern, 'pegawai-radja-v000000000000');
  } else {
    text = text.replace(registrationPattern, './sw.js?v=000000000000');
  }
  return Buffer.from(text);
}

function computeVersion(basePath = root) {
  const hash = crypto.createHash('sha256');
  for (const relativePath of inputFiles) {
    hash.update(relativePath);
    hash.update('\0');
    hash.update(normalized(relativePath, read(relativePath, basePath)));
  }
  return hash.digest('hex').slice(0, 12);
}

function syncInline(check) {
  const args = ['tools/sync-inline.js', ...(check ? ['--check'] : []), 'pegawai'];
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
  });
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  if (result.status !== 0) {
    throw new Error('Gagal memeriksa atau menyinkronkan runtime inline Pegawai.');
  }
}

function fail(message) {
  console.error(`[Pegawai PWA] ${message}`);
  process.exitCode = 1;
}

function main() {
  syncInline(checkOnly);

  const version = computeVersion();
  const expectedCache = `pegawai-radja-v${version}`;
  const expectedRegistration = `./sw.js?v=${version}`;
  const swPath = path.join(root, 'pegawai/sw.js');
  const appPath = path.join(root, 'pegawai/js/app.js');
  const indexPath = path.join(root, 'pegawai/index.html');
  const sw = fs.readFileSync(swPath, 'utf8');
  const app = fs.readFileSync(appPath, 'utf8');
  const index = fs.readFileSync(indexPath, 'utf8');
  const actualCache = sw.match(/const CACHE_NAME = '([^']+)'/)?.[1];
  const actualAppRegistration = app.match(registrationPattern)?.[0];
  const actualIndexRegistration = index.match(registrationPattern)?.[0];

  if (
    actualCache === expectedCache &&
    actualAppRegistration === expectedRegistration &&
    actualIndexRegistration === expectedRegistration
  ) {
    console.log(`[Pegawai PWA] versi aset ${version} tersinkron`);
    return;
  }

  if (checkOnly) {
    fail(
      `versi tidak sinkron (cache=${actualCache || 'hilang'}, source=${actualAppRegistration || 'hilang'}, ` +
        `runtime=${actualIndexRegistration || 'hilang'}; harapan=${expectedCache} dan ${expectedRegistration}). ` +
        'Jalankan npm run sync:pegawai-pwa.',
    );
    return;
  }

  const updatedSw = sw.replace(
    /const CACHE_NAME = '[^']+';/,
    `const CACHE_NAME = '${expectedCache}';`,
  );
  const updatedApp = app.replace(registrationPattern, expectedRegistration);
  fs.writeFileSync(swPath, updatedSw);
  fs.writeFileSync(appPath, updatedApp);
  syncInline(false);

  const syncedIndex = fs.readFileSync(indexPath, 'utf8');
  if (!syncedIndex.includes(expectedRegistration)) {
    fail('runtime Pegawai tidak tersinkron ke versi worker yang baru.');
    return;
  }
  console.log(`[Pegawai PWA] cache key dan URL service worker diperbarui ke ${version}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    fail(error.message);
  }
}

module.exports = { computeVersion, inputFiles, normalized };
