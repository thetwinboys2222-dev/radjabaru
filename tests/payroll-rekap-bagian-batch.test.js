const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'payroll', 'js', 'app.js'), 'utf8');

test('Rekap Bagian memuat batch Inventory dan hasil tiap bagian per batch', () => {
  assert.match(
    source,
    /\.from\('produksi_batch'\)[\s\S]*?\.select\([\s\S]*?id,batch_code,brand,model,warna,cutting_total,jahit_baik,jahit_retur,packing_total,status,created_at,updated_at/,
  );
  assert.match(source, /getRadjaClient\('inventory'\)/);
  assert.match(source, /async function _loadInventoryCuttingTotals\(requireBatches = false\)/);
  assert.match(source, /Promise\.all\(\[_loadInventoryCuttingTotals\(true\),/);
  assert.match(source, /sb\.rpc\('rp_get_linked_batch_results'\)/);
  assert.match(source, /stagesByBatch\.get\(String\(batch\.id\)\)/);
  assert.match(source, /good_qty: Number\(row\.good_qty\)/);
  assert.match(source, /reject_qty: Number\(row\.reject_qty\)/);
});

test('Rekap Bagian menunjukkan alur Cutting, bagian terkait, dan hasil Packing', () => {
  assert.match(source, /label: 'CUTTING'/);
  assert.match(source, /label: 'PACKING'/);
  assert.match(source, /label: String\(row\.production_stage/);
  assert.match(source, /batch\.packing_total == null \? null : Number\(batch\.packing_total\)/);
  assert.match(source, /Total Hasil Packing/);
});

test('Rekap Bagian menampilkan status loading yang jelas dan dapat diakses', () => {
  assert.match(source, /id="rekapBagianContent" aria-live="polite" aria-atomic="true"/);
  assert.match(
    source,
    /class="rb-report-message is-loading" role="status" aria-live="polite" aria-atomic="true"/,
  );
  assert.match(source, /Memuat Rekap Bagian/);
  assert.match(source, /Sedang mengambil data batch dan progres tiap bagian/);
  assert.match(source, /rb-loading-spinner/);
});

test('Rekap Bagian memfilter berdasarkan tanggal pembuatan batch dan pencarian nama', () => {
  assert.match(source, /const batchDate = String\(batch\.created_at \|\| ''\)\.slice\(0, 10\)/);
  assert.match(source, /batchDate < dari \|\| batchDate > sampai/);
  assert.match(source, /batch\.batch_code,[\s\S]*?batch\.brand,[\s\S]*?batch\.model/);
});

test('Modal Rekap Bagian menonaktifkan halaman belakang dan memulihkan interaksi saat ditutup', () => {
  assert.match(source, /overlay\.setAttribute\('aria-modal', 'true'\)/);
  assert.match(source, /element\.inert = true/);
  assert.match(source, /element\.inert = wasInert/);
  assert.match(source, /overlay\._cleanup\(\);\s*overlay\.remove\(\)/);
});

test('Modal Rekap Bagian mempertahankan tinggi saat data batch dimuat', () => {
  assert.match(source, /height:calc\(100dvh - 32px - var\(--safe-top\) - var\(--safe-bottom\)\)/);
  assert.match(source, /const initialPanelHeight = panel\.style\.height/);
  assert.match(source, /panel\.style\.height = `\$\{Math\.max\(180, height - 24\)\}px`/);
  assert.match(source, /panel\.style\.height = initialPanelHeight/);
});

test('Modal Rekap Bagian menyediakan tombol tutup di header dan bawah', () => {
  assert.match(source, /id="rekapBagianTutupAtas"[^>]*aria-label="Tutup Rekap Bagian"/);
  assert.match(source, /class="rb-close"[^>]*>\s*<i class="fa-solid fa-xmark"/);
  assert.match(
    source,
    /getElementById\('rekapBagianTutupAtas'\)\.addEventListener\('click', closeRekapBagian\)/,
  );
  assert.match(
    source,
    /getElementById\('rekapBagianTutup'\)\.addEventListener\('click', closeRekapBagian\)/,
  );
});
