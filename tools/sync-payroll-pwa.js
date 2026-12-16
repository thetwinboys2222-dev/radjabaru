#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');
const versionPattern = /payroll-radja-v[0-9a-f]{12}/;
const registrationPattern = /\.\/sw\.js\?v=[^'"`]+/;
const inputFiles = [
  'payroll/index.html',
  'payroll/js/app.js',
  'payroll/settings.html',
  'payroll/manifest.json',
  'shared/rupiah-input.js',
  'payroll/sw.js',
  'payroll/payroll-background.webp',
  'payroll/icon-192.png',
  'payroll/icon-512.png',
];

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath));
}

function normalized(relativePath, content) {
  if (!['payroll/index.html', 'payroll/sw.js'].includes(relativePath)) return content;
  let text = content.toString('utf8');
  if (relativePath === 'payroll/index.html') {
    text = text.replace(registrationPattern, './sw.js?v=000000000000');
  } else {
    text = text.replace(versionPattern, 'payroll-radja-v000000000000');
  }
  return Buffer.from(text);
}

function computeVersion() {
  const hash = crypto.createHash('sha256');
  for (const relativePath of inputFiles) {
    const absolutePath = path.join(root, relativePath);
    if (!fs.existsSync(absolutePath)) continue;
    hash.update(relativePath);
    hash.update('\0');
    hash.update(normalized(relativePath, read(relativePath)));
  }
  return hash.digest('hex').slice(0, 12);
}

function fail(message) {
  console.error(`[Payroll PWA] ${message}`);
  process.exitCode = 1;
}

function main() {
  const version = computeVersion();
  const expectedCache = `payroll-radja-v${version}`;
  const swPath = path.join(root, 'payroll/sw.js');
  const indexPath = path.join(root, 'payroll/index.html');
  const sw = fs.readFileSync(swPath, 'utf8');
  const index = fs.readFileSync(indexPath, 'utf8');
  const actualCache = sw.match(/const CACHE_NAME = '([^']+)'/)?.[1];
  const actualRegistration = index.match(registrationPattern)?.[0];
  const expectedRegistration = `./sw.js?v=${version}`;

  if (actualCache === expectedCache && actualRegistration === expectedRegistration) {
    console.log(`[Payroll PWA] versi aset ${version} tersinkron`);
    return;
  }

  if (checkOnly) {
    fail(
      `versi tidak sinkron (cache=${actualCache || 'hilang'}, registrasi=${actualRegistration || 'hilang'}, ` +
        `harapan=${expectedCache} dan ${expectedRegistration}). Jalankan npm run sync:payroll-pwa.`,
    );
    return;
  }

  const updatedSw = sw.replace(
    /const CACHE_NAME = '[^']+';/,
    `const CACHE_NAME = '${expectedCache}';`,
  );
  const updatedIndex = index.replace(registrationPattern, expectedRegistration);
  fs.writeFileSync(swPath, updatedSw);
  fs.writeFileSync(indexPath, updatedIndex);
  console.log(`[Payroll PWA] cache key dan URL service worker diperbarui ke ${version}`);
}

if (require.main === module) main();

module.exports = { computeVersion, inputFiles, normalized };
