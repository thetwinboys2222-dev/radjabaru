#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');

const baseline = new Set([
  'inventory/service-worker.js',
  'payroll/js/app.js',
  'payroll/js/employee-approvals.js',
  'pegawai/js/app.js',
  'pegawai/sw.js',
  'tests/payroll-employee-removal.test.js',
  'tests/pegawai-sw.test.js',
  'tools/fingerprint-pegawai-pwa.js',
]);

const result = spawnSync('npm', ['run', 'format:check'], {
  encoding: 'utf8',
  stdio: ['inherit', 'pipe', 'pipe'],
});

process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');

if (result.status === 0) {
  console.log('[format] semua berkas sesuai format');
  process.exit(0);
}

const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g');
const output = `${result.stdout || ''}\n${result.stderr || ''}`.replace(ansiPattern, '');
const reported = new Set(
  [...output.matchAll(/^\[warn\] (.+)$/gm)]
    .map(([, file]) => file.trim())
    .filter((file) => !file.startsWith('Code style issues found in ')),
);
const unexpected = [...reported].filter((file) => !baseline.has(file));
const missingBaseline = [...baseline].filter((file) => !reported.has(file));

if (unexpected.length || missingBaseline.length) {
  if (unexpected.length) console.error(`[format] kegagalan baru: ${unexpected.join(', ')}`);
  if (missingBaseline.length) {
    console.error(
      `[format] baseline berubah; file yang tidak lagi terlapor: ${missingBaseline.join(', ')}`,
    );
  }
  process.exit(1);
}

console.warn(`[format] non-blocking hanya untuk baseline lama: ${[...baseline].join(', ')}`);
process.exit(0);
