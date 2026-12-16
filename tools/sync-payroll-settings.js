#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const sourcePath = path.join(root, 'payroll/settings.html');
const targetPath = path.join(root, 'payroll/index.html');
const startMarker = '<!-- BEGIN GENERATED PAYROLL SETTINGS -->';
const endMarker = '<!-- END GENERATED PAYROLL SETTINGS -->';
const checkOnly = process.argv.includes('--check');

function fail(message) {
  console.error(`Payroll Pengaturan: ${message}`);
  process.exitCode = 1;
}

function main() {
  if (!fs.existsSync(sourcePath)) {
    fail('sumber tidak ditemukan: payroll/settings.html');
    return;
  }
  if (!fs.existsSync(targetPath)) {
    fail('target runtime tidak ditemukan: payroll/index.html');
    return;
  }

  const source = fs.readFileSync(sourcePath, 'utf8').replace(/\s+$/, '');
  const html = fs.readFileSync(targetPath, 'utf8');
  if (!source) {
    fail('sumber kosong: payroll/settings.html');
    return;
  }
  if (html.split(startMarker).length - 1 !== 1 || html.split(endMarker).length - 1 !== 1) {
    fail('marker awal/akhir harus ada tepat satu kali di payroll/index.html');
    return;
  }

  const start = html.indexOf(startMarker);
  const contentStart = start + startMarker.length;
  const end = html.indexOf(endMarker, contentStart);
  if (end < 0) {
    fail('urutan marker tidak valid; marker akhir harus sesudah marker awal');
    return;
  }

  const expected = `${startMarker}\n${source}\n${endMarker}`;
  const actual = html.slice(start, end + endMarker.length);
  if (actual === expected) {
    console.log('[Payroll Pengaturan] payroll/index.html sesuai dengan payroll/settings.html');
    return;
  }

  if (checkOnly) {
    fail(
      'markup runtime berbeda dari sumber payroll/settings.html. Jalankan npm run sync:payroll-settings lalu tinjau diff.',
    );
    return;
  }

  const updated = html.slice(0, start) + expected + html.slice(end + endMarker.length);
  fs.writeFileSync(targetPath, updated);
  console.log('[Payroll Pengaturan] payroll/index.html dibangun dari payroll/settings.html');
}

main();
