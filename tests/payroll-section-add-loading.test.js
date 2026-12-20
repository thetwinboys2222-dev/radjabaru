'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const payroll = fs.readFileSync(path.join(root, 'payroll/js/app.js'), 'utf8');

test('adding Payroll sections and loan types uses a persistent toast instead of the full-screen loader', () => {
  const addHandler = payroll.slice(
    payroll.indexOf('window.tambahListItem = async'),
    payroll.indexOf('// ===== REKAP =====', payroll.indexOf('window.tambahListItem = async')),
  );

  assert.match(
    addHandler,
    /const toastLoading = \['bagian', 'jenisPinjaman'\]\.includes\(listType\)/,
  );
  assert.match(addHandler, /if \(toastLoading\) showToast\('⏳ Menyimpan\.\.\.', 0\)/);
  assert.match(addHandler, /else showLoading\('Menyimpan\.\.\.'\)/);
  assert.match(addHandler, /if \(!toastLoading\) hideLoading\(\)/);
});

test('persistent Payroll toast timers are cleared when a new notification is shown', () => {
  const toast = payroll.slice(
    payroll.indexOf('let _toastTimeout = null'),
    payroll.indexOf('window.bukaPopup', payroll.indexOf('let _toastTimeout = null')),
  );

  assert.match(toast, /if \(_toastTimeout\) clearTimeout\(_toastTimeout\)/);
  assert.match(toast, /if \(dur > 0\)/);
});
