#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const swPath = path.join(root, 'pegawai', 'sw.js');
const swSource = fs.readFileSync(swPath, 'utf8');
const shellFiles = [
  'pegawai/index.html',
  ...[...swSource.matchAll(/const SHELL_FILES = \[([\s\S]*?)\];/g)][0][1]
    .matchAll(/['"]([^'"]+)['"]/g),
].map((entry) => (typeof entry === 'string' ? entry : entry[1]));
const swTemplate = swSource.replace(
  /const CACHE_NAME = ['"][^'"]+['"];/,
  "const CACHE_NAME = 'pegawai-shell-FINGERPRINT';",
);
const hash = crypto.createHash('sha256');
for (const relative of shellFiles) {
  const file = path.resolve(
    root,
    relative.startsWith('pegawai/') ? relative : path.join('pegawai', relative.split('?')[0]),
  );
  if (!fs.existsSync(file)) throw new Error(`Asset shell tidak ditemukan: ${relative}`);
  hash.update(relative);
  hash.update(fs.readFileSync(file));
}
hash.update('pegawai/sw.js');
hash.update(swTemplate);
const fingerprint = hash.digest('hex').slice(0, 12);
const next = swTemplate.replace('pegawai-shell-FINGERPRINT', `pegawai-shell-${fingerprint}`);
fs.writeFileSync(swPath, next);
console.log(`[pegawai] shell fingerprint: ${fingerprint}`);
