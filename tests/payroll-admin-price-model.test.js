'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const payroll = fs.readFileSync(path.join(root, 'payroll/js/app.js'), 'utf8');
const payrollHtml = fs.readFileSync(path.join(root, 'payroll/index.html'), 'utf8');

test('Harga ADMINISTRASI memakai nama pegawai ADMIN sebagai model', () => {
  assert.match(payroll, /_isAdminHargaSelection/);
  assert.match(payroll, /_getAdminHargaModels/);
  assert.match(payroll, /\['ADMINISTRASI'\]/);
  assert.match(payroll, /kelompok_form \|\| ''\)\.toLowerCase\(\) === 'admin'/);
  assert.match(payroll, /nama pegawai ADMIN yang terdaftar/);
  assert.match(payrollHtml, /_getAdminHargaModels/);
  assert.match(payroll, /window\.onHrgBagian = \(\) => \{[\s\S]*?_refreshHrgModelSelects\(\);/);
});
