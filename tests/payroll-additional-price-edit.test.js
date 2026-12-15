'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'payroll/js/app.js'), 'utf8');

test('Payroll Tambahan switches the delete action to an explicit save checkmark when price changes', () => {
  const listRenderer = source.slice(
    source.indexOf('function _renderTamDaftarBagian'),
    source.indexOf('window.onTamBagianChange'),
  );

  assert.doesNotMatch(source, /TAM_DEFAULT|defaultMissing/);
  assert.match(listRenderer, /data-inline-input="onTamHargaEdit\(this\)"/);
  assert.match(listRenderer, /class="tam-edit-action" data-action="delete"/);
  assert.match(listRenderer, /data-inline-click="aksiTambahan\(this,/);
  assert.doesNotMatch(listRenderer, /data-inline-change="simpanEditTambahan/);
  assert.match(source, /window\.aksiTambahan = \(button, bagian, jenis\)/);
  assert.match(source, /button\.innerHTML = changed\s*\? '<i class="fa-solid fa-check"><\/i>'/);
});
