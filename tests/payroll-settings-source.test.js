const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'payroll/settings.html'), 'utf8').trimEnd();
const runtime = fs.readFileSync(path.join(root, 'payroll/index.html'), 'utf8');
const startMarker = '<!-- BEGIN GENERATED PAYROLL SETTINGS -->';
const endMarker = '<!-- END GENERATED PAYROLL SETTINGS -->';

function getGeneratedBlock() {
  const start = runtime.indexOf(startMarker);
  const contentStart = start + startMarker.length;
  const end = runtime.indexOf(endMarker, contentStart);
  assert.notEqual(start, -1, 'marker awal markup Payroll harus tersedia');
  assert.notEqual(end, -1, 'marker akhir markup Payroll harus tersedia');
  return runtime.slice(start, end + endMarker.length);
}

test('markup Pengaturan Payroll yang dikirim ke browser berasal dari partial sumber', () => {
  assert.equal(
    getGeneratedBlock(),
    `${startMarker}\n${source}\n${endMarker}`,
    'jalankan npm run sync:payroll-settings setelah mengedit payroll/settings.html',
  );
});

test('markup Pengaturan mempertahankan kontrol reset PIN yang dipakai layar', () => {
  const generated = getGeneratedBlock();
  for (const id of [
    'set_peg_reset_pin_panel',
    'set_peg_reset_pin',
    'set_peg_reset_pin_confirm',
    'btnResetPegawaiPin',
    'resetPinLoadingTrack',
  ]) {
    assert.equal(
      (source.match(new RegExp(`id="${id}"`, 'g')) || []).length,
      1,
      `${id} harus unik pada sumber`,
    );
    assert.equal(
      (generated.match(new RegExp(`id="${id}"`, 'g')) || []).length,
      1,
      `${id} harus unik pada runtime`,
    );
  }
});
