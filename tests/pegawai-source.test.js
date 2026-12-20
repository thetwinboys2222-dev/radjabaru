const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

test('runtime Pegawai sinkron dengan source app.js', () => {
  const result = spawnSync(process.execPath, ['tools/sync-inline.js', '--check', 'pegawai'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('runtime Pegawai memiliki tepat satu marker source app.js', () => {
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  assert.equal((html.match(/\/\/ Inline module: js\/app\.js/g) || []).length, 1);
  assert.match(html, /<script type="module">[\s\S]*\/\/ Inline module: js\/app\.js/);
});

test('kartu pemilih owner terpisah dari detail pekerjaan dan membulat di semua sisi', () => {
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const pickerCard = html.match(/#employeePickerCard\s*\{([^}]+)\}/)?.[1];
  const brandCard = html.match(/#employeePickerCard \+ \.card-brand\s*\{([^}]+)\}/)?.[1];

  assert.ok(pickerCard, 'style kartu pemilih owner ditemukan');
  assert.ok(brandCard, 'style kartu Brand/Pekerjaan ditemukan');
  assert.match(pickerCard, /margin-bottom:12px!important/);
  assert.match(pickerCard, /border-radius:24px!important/);
  assert.doesNotMatch(pickerCard, /border-bottom-color:transparent/);
  assert.doesNotMatch(brandCard, /border-top-color:transparent/);
});

test('loading masuk Pegawai memakai tampilan yang sama dengan Payroll', () => {
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const payrollHtml = fs.readFileSync(path.join(root, 'payroll/index.html'), 'utf8');
  const overlay = html.match(/\.loading-overlay\s*\{([^}]+)\}/)?.[1];
  const payrollOverlay = payrollHtml.match(/\.loading-overlay\s*\{([^}]+)\}/)?.[1];
  assert.ok(overlay, 'style loading overlay Pegawai ditemukan');
  assert.ok(payrollOverlay, 'style loading overlay Payroll ditemukan');
  assert.match(overlay, /position:fixed;inset:0/);
  assert.equal(overlay.replace(/\s+/g, ''), payrollOverlay.replace(/\s+/g, ''));
});

test('proses simpan Pegawai memakai notifikasi kecil, bukan overlay full-screen', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const saveHandler = app.match(/window\.simpanData = async \(\) => \{([\s\S]*?)\n\};/)?.[1];
  assert.ok(saveHandler, 'handler simpan ditemukan');
  assert.match(saveHandler, /showSavingToast\('Menyimpan produksi\.\.\.'\)/);
  assert.match(saveHandler, /showSavingToast\('Menyimpan data\.\.\.'\)/);
  assert.doesNotMatch(saveHandler, /showLoading\('MENYIMPAN/);
  assert.equal((saveHandler.match(/hideSavingToast\(\)/g) || []).length, 2);
  assert.match(app, /toast\.classList\.add\('saving'\)/);
});

test('riwayat Pegawai memuat data minggu ini saja dan memakai cache antar buka panel', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const fetchHistory = app.match(/async function _fetchRiwayatRows\([\s\S]*?\n\}/)?.[0];
  const historyLoader = app.match(
    /window\.muatRiwayat = async \(manual\) => \{([\s\S]*?)\n\};/,
  )?.[1];
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');

  assert.ok(fetchHistory, 'helper pemuatan riwayat ditemukan');
  assert.ok(historyLoader, 'handler pemuatan riwayat ditemukan');
  assert.match(fetchHistory, /\.gte\('data->>tanggalISO', mingguISO\)/);
  assert.match(fetchHistory, /\.lte\('data->>tanggalISO', sabtuISO\)/);
  assert.match(fetchHistory, /\.is\('data->>tanggalISO', null\)/);
  assert.match(historyLoader, /_riwayatLoadedKey === requestKey/);
  assert.match(historyLoader, /_riwayatRequestKey === requestKey/);
  assert.match(html, /history-sheet-enter \.32s/);
});

test('riwayat Pegawai dapat berpindah minggu dan tidak membuka minggu mendatang', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const changePeriod = app.match(
    /window\.ubahPeriodeRiwayat = \(delta\) => \{([\s\S]*?)\n\};/,
  )?.[1];

  assert.ok(changePeriod, 'handler navigasi periode riwayat ditemukan');
  assert.match(changePeriod, /_riwayatWeekOffset = Math\.min\(0, _riwayatWeekOffset \+ delta\)/);
  assert.match(changePeriod, /_riwayatRequestVersion\+\+/);
  assert.match(
    app,
    /referenceDate\.setDate\(referenceDate\.getDate\(\) - 7 \* _riwayatWeekOffset\)/,
  );
  assert.match(app, /nextButton\.disabled = _riwayatWeekOffset === 0/);
  assert.match(html, /data-inline-click="ubahPeriodeRiwayat\(-1\)"/);
  assert.match(html, /data-inline-click="ubahPeriodeRiwayat\(1\)"[^>]*disabled/);
  assert.match(html, /id="historyWeekRange"/);
  assert.match(html, /aria-describedby="historyWeekRange"/);
});

test('batch dengan riwayat bagian sebelumnya terbanyak ditampilkan paling atas', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const sortBatches = app.match(/function _sortBatchesByPriorHistory\([\s\S]*?\n\}/)?.[0];
  const picker = app.match(/function _renderProductionBatchPicker\(\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(sortBatches, 'pengurut batch berdasarkan riwayat ditemukan');
  assert.match(sortBatches, /historyCount: _batchPriorStageResults\(batch, targetStage\)\.length/);
  assert.match(
    sortBatches,
    /\.sort\(\(a, b\) => b\.historyCount - a\.historyCount \|\| a\.index - b\.index\)/,
  );
  assert.match(picker || '', /_sortBatchesByPriorHistory\(availableBatches, targetStage\)/);
  assert.match(
    app,
    /const orderedBatches = _sortBatchesByPriorHistory\(availableBatches, targetStage\)/,
  );
});

test('urutan riwayat bagian mengikuti waktu pekerjaan pertama tercatat', async () => {
  const { sortPriorStageResultsByCompletion } = await import('../pegawai/js/batch-calculator.mjs');
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const migration = fs.readFileSync(
    path.join(
      root,
      'supabase/payroll-migrations/20261220182500_linked_batch_results_first_completion_order.sql',
    ),
    'utf8',
  );
  const ordered = sortPriorStageResultsByCompletion(
    [
      { stage: 'overdek', qty: 445, reject: 5, good: 440 },
      { stage: 'obras', qty: 450, reject: 5, good: 445 },
      { stage: 'bb', qty: 440, reject: 0, good: 440 },
    ],
    {
      overdek: '2026-12-20T10:20:00.000Z',
      obras: '2026-12-20T09:10:00.000Z',
      bb: '2026-12-20T11:30:00.000Z',
    },
  );

  assert.deepEqual(
    ordered.map((result) => result.stage),
    ['obras', 'overdek', 'bb'],
  );
  assert.match(app, /sortPriorStageResultsByCompletion\(priorResults, completionTimes\)/);
  assert.match(migration, /first_completed_at text/);
  assert.match(migration, /min\(coalesce\([\s\S]*data->>'waktu'/);
});

test('ketikan hasil baik memperbarui hanya field aktif dan menghitung total sekali', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const filledState = app.match(
    /function _updateFilledFieldStates\(target\) \{([\s\S]*?)\n\}/,
  )?.[1];
  const jahitSync = app.match(
    /window\._syncJahitRemainingFromGood = \(\) => \{([\s\S]*?)\n\};/,
  )?.[1];
  const linkedSync = app.match(
    /window\._syncLinkedReturnFromGood = \(\) => \{([\s\S]*?)\n\};/,
  )?.[1];
  const productionTotal = app.match(/function _updateProductionTotal\(\) \{([\s\S]*?)\n\}/)?.[1];
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');

  assert.ok(filledState, 'handler status field ditemukan');
  assert.match(filledState, /field\.matches\('\.f-input'\)/);
  assert.match(filledState, /document\.querySelectorAll\('\.f-input'\)/);
  assert.match(
    app,
    /document\.addEventListener\('input', \(event\) => _updateFilledFieldStates\(event\.target\), true\)/,
  );
  assert.doesNotMatch(productionTotal || '', /_updateFilledFieldStates\(\)/);
  assert.doesNotMatch(jahitSync || '', /_updateProductionTotal\(\)/);
  assert.doesNotMatch(linkedSync || '', /_toggleLinkedReturReason\(\)/);
  assert.match(
    html,
    /prod_jahit_baik"[^>]*_syncJahitRemainingFromGood\(\);_updateProductionTotal\(\)/,
  );
  assert.match(
    html,
    /prod_linked_baik"[^>]*_syncLinkedReturnFromGood\(\);_updateProductionTotal\(\)/,
  );
});

test('Input Pegawai memakai ilustrasi tim bersama sebagai background dan cache PWA', () => {
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const serviceWorker = fs.readFileSync(path.join(root, 'pegawai/sw.js'), 'utf8');

  assert.match(html, /rel="preload" as="image" href="\.\.\/app\/workspace-team\.webp"/);
  assert.match(html, /background-image:[^;]*url\('\.\.\/app\/workspace-team\.webp'\) !important/);
  assert.doesNotMatch(html, /\.\/factory-background\.webp/);
  assert.match(serviceWorker, /'\.\.\/app\/workspace-team\.webp'/);
});

test('ikon Riwayat tetap berfungsi tanpa badge', () => {
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');

  assert.match(html, /id="tabBtn2"[^>]*data-inline-click="switchTab\(2\)"/);
  assert.match(html, /id="tabBtn2"[^>]*>[\s\S]*?fa-clock-rotate-left/);
  assert.doesNotMatch(html, /inpRiwayatBadge/);
});

test('pemilihan warna CUTTING memakai dua kolom dan tetap memilih satu warna', () => {
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const picker = app.slice(
    app.indexOf('function _renderProductionColorPicker'),
    app.indexOf('function _renderProductionSizeRows'),
  );

  assert.match(
    html,
    /#prod_warna_menu\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)\s*\}/,
  );
  assert.match(picker, /if \(select\) select\.value = button\.dataset\.colorValue \|\| ''/);
});

test('warna produksi mengikuti urutan master Inventory', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');

  assert.match(app, /invSb\.from\('warna'\)\.select\('id,nama,kode'\)\.order\('id'\)/);
  assert.match(html, /invSb\.from\('warna'\)\.select\('id,nama,kode'\)\.order\('id'\)/);
  assert.match(app, /_prodColorCodes = new Map\([\s\S]*color\.kode/);
  assert.match(app, /const masterCode = _prodColorCodes\.get\(key\)/);
});

test('loader hasil batch kompatibel dengan variasi Overdek dan format Payroll lama', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');

  assert.match(app, /function _normalizeProductionStage\(value\)/);
  assert.match(app, /over\\s\*deck/);
  assert.match(app, /over\\s\*dek/);
  assert.ok(app.includes('.split(/[+,/&]/)'));
  assert.match(app, /rawStage === 'linked' \|\| !!stageFromSection \|\| !!stageFromField/);
  assert.match(app, /d\.production_batch_code/);
  assert.match(app, /Number\(d\.qty \|\| 0\)/);
});

test('pekerjaan ADMIN memakai tarif ADMINISTRASI sesuai nama akun pegawai yang login', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  assert.match(
    app,
    /_nk\(brand\) === 'administrasi' && _nk\(jenis\) === 'admin' && isCurrentAdmin[\s\S]*?hargaFor\('ADMINISTRASI', bagian, RADJA_IDENTITY\.name\)/,
  );
  assert.match(
    app,
    /hargaFor\('ADMINISTRASI', bagian, RADJA_IDENTITY\.name\) > 0[\s\S]*?pekerjaanList\.push\('ADMIN'\)/,
  );
  assert.match(app, /const harga = hargaProduksiFor\(brand, bagian, jenis\);/);
  assert.match(app, /window\.onGantiJenis = \(\) => \{[\s\S]*?hargaProduksiFor\(/);
});

test('tombol Simpan nonaktif tanpa harga Owner dan memakai warna solid', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const update = app.match(/function _updateBtnSimpan\(\) \{([\s\S]*?)\n\}/)?.[1];
  const save = app.match(/window\.simpanData = async \(\) => \{([\s\S]*?)\n\};/)?.[1];

  assert.ok(update, 'fungsi update tombol Simpan ditemukan');
  assert.ok(save, 'fungsi simpanData ditemukan');
  assert.match(update, /const harga = hargaProduksiFor\(/);
  assert.match(update, /harga > 0/);
  assert.match(update, /saveButton\.disabled = !ok/);
  assert.match(save, /const hargaTerpilih = hargaProduksiFor\(/);
  assert.match(save, /if \(!\(hargaTerpilih > 0\)\)/);
  assert.match(html, /id="btnSimpan"[^>]*disabled/);
  assert.match(html, /\.btn-simpan\.active\s*\{[^}]*background:\s*#45D58B !important/);
  assert.match(
    html,
    /\.btn-simpan:not\(\.active\),\s*\.btn-simpan:disabled\s*\{[^}]*background:\s*#395065 !important/,
  );
  assert.doesNotMatch(html, /\.btn-simpan\.active\s*\{[^}]*linear-gradient/);
});

test('numpad jumlah baru terbuka setelah pegawai menekan kolom jumlah', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const changeJob = app.match(/window\.onGantiJenis = \(\) => \{([\s\S]*?)\n\};/)?.[1];

  assert.ok(changeJob, 'handler perubahan pekerjaan ditemukan');
  assert.doesNotMatch(changeJob, /bukaNumpad/);
  assert.match(html, /id="p_qtyTrigger"[^>]*data-inline-click="bukaNumpad\(\)"/);
});

test('simpan hasil kerja mereset seluruh form setelah sukses untuk semua akun', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const reset = app.match(/function _resetWorkEntryFormAfterSave\(\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(reset, 'fungsi reset form setelah simpan ditemukan');
  assert.match(reset, /RADJA_IDENTITY\.role !== 'employee'/);
  assert.match(reset, /window\.onGantiNama\(\)/);
  assert.match(reset, /_resetProductionFields\(\)/);
  assert.equal((app.match(/_resetWorkEntryFormAfterSave\(\);/g) || []).length, 2);
});

test('dialog update Pegawai hanya muncul saat worker menunggu dan tidak berulang setelah ditutup', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const display = app.match(/function _tampilkanUpdatePegawai\(\) \{([\s\S]*?)\n\}/)?.[1];
  const defer = app.match(/function _tundaUpdatePegawaiSampaiAman\(\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(display, 'fungsi penampil update ditemukan');
  assert.ok(defer, 'fungsi penunda update ditemukan');
  for (const body of [display, defer]) {
    assert.match(body, /!_pegawaiWaitingWorker/);
    assert.match(body, /_pegawaiUpdatePromptDismissed/);
    assert.match(body, /_pegawaiUpdatePromptShown/);
  }
  assert.match(
    app,
    /window\.tutupUpdatePegawai = \(\) => \{\s*_pegawaiUpdatePromptDismissed = true;/,
  );
});

test('numpad Pegawai memakai handler langsung dan respons sentuh cepat', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const keypad = html.split('<!-- NUMPAD QTY -->')[1]?.split('<!-- UPDATE NOTIF -->')[0] || '';

  assert.match(keypad, /data-numpad-key="1"/);
  assert.match(keypad, /data-numpad-key="backspace"/);
  assert.match(keypad, /data-numpad-key="confirm"/);
  assert.doesNotMatch(keypad, /data-inline-click=/);
  assert.match(app, /\$\('numpadOverlay'\)\?\.addEventListener\('click'/);
  assert.match(app, /window\.numpadInput\(key\)/);
  assert.match(html, /\.numpad-btn\{[^}]*touch-action:manipulation;/);
});

test('pilihan batch menampilkan brand-model dan mengunci brand pada semua alur lanjutan', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const syncBrand = app.match(
    /function _syncProductionBatchBrand\(batch, clearWhenMissing = false\) \{([\s\S]*?)\n\}/,
  )?.[1];
  const lockBrand = app.match(/function _syncProductionBatchBrandLock\(\) \{([\s\S]*?)\n\}/)?.[1];
  const resetProduction = app.match(/function _resetProductionFields\(\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(syncBrand, 'sinkronisasi brand dengan batch ditemukan');
  assert.ok(lockBrand, 'penguncian brand dari batch ditemukan');
  assert.match(syncBrand, /brand\.add\(new Option\(nextBrand, nextBrand\)\)/);
  assert.match(syncBrand, /window\.onGantiBrand\(\)/);
  assert.match(syncBrand, /_syncProductionBatchBrandLock\(\)/);
  assert.match(lockBrand, /brand\.disabled = locked/);
  assert.match(lockBrand, /brand\.setAttribute\('aria-readonly'/);
  assert.match(resetProduction || '', /_syncProductionBatchBrandLock\(\)/);

  for (const handler of [
    'window.onProductionBatchLinkedChange',
    'window.onProductionBatchChange',
    'window.onProductionJahitBatchChange',
  ]) {
    const body = app.match(new RegExp(`${handler} = \\(\\) => \\{([\\s\\S]*?)\\n\\};`))?.[1];
    assert.ok(body, `${handler} ditemukan`);
    assert.match(body, /_syncProductionBatchBrand\(/);
  }

  assert.match(app, /_escProd\(b\.brand\)} - \$\{_escProd\(b\.model\)/);
  assert.doesNotMatch(app, /if \(jenis\) jenis\.value/);
});

test('Packing batch picker stays usable before its batch supplies Brand and Model', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const prerequisite = app.match(
    /function _updateProductionPrerequisiteState\(\) \{([\s\S]*?)\n\}/,
  )?.[1];
  assert.ok(prerequisite, 'helper prasyarat produksi ditemukan');
  assert.match(prerequisite, /id !== 'produksiPackingFields'/);
  assert.match(
    app,
    /_syncProductionBatchJob\(batch, true\);\s*_updateProductionPrerequisiteState\(\);/,
  );
});

test('kolom batch memakai teks placeholder yang diminta pada Jahit, lanjutan, dan Packing', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const labels = [...html.matchAll(/class="batch-picker-trigger-title">([^<]+)<\/span>/g)].map(
    ([, label]) => label,
  );

  assert.deepEqual(labels, [
    'Pilih pekerjaan nya disini',
    'Pilih pekerjaan nya disini',
    'Pilih pekerjaan nya disini',
  ]);
  assert.equal((app.match(/title\.textContent = 'Pilih pekerjaan nya disini';/g) || []).length, 3);
});

test('batch Packing ditampilkan sebagai hasil QC Secondary dari batch asal yang sama', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  assert.match(html, /id="prod_packing_batch_field"><label class="card-label">Batch<\/label>/);
  assert.match(app, /Batch · siap dipacking/);
  assert.match(
    app,
    /_prodBatches = _prodBatches\.filter\(\(batch\) => _prodBatchQcInput\.has\(String\(batch\.id\)\)\)/,
  );
});

test('riwayat bagian hanya tampil di popup pemilihan batch Packing', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const picker = app.match(/function _renderProductionBatchPicker\(\) \{([\s\S]*?)\n\}/)?.[1];
  const packing = app.match(/function _renderPackingRows\(\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(picker, 'renderer pemilih batch ditemukan');
  assert.ok(packing, 'renderer form Packing ditemukan');
  assert.match(
    picker,
    /mode === 'linked'[\s\S]*_renderBatchPriorHistory\(b, _currentLinkedStage\(\)\)/,
  );
  assert.match(picker, /mode === 'packing'[\s\S]*_renderBatchPriorHistory\(b, 'packing'\)/);
  assert.doesNotMatch(packing, /_renderBatchPriorHistory\(b, 'packing'\)/);
  assert.match(app, /RIWAYAT HASIL BAGIAN SEBELUMNYA/);
  assert.match(app, /_batchPriorStageResults\(batch, targetStage\)/);
});

test('retur otomatis dibatasi agar hasil baik + retur tidak melebihi sisa batch', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const autoHelper = app.match(/function _autoProductionReturnFromGood\([\s\S]*?\n\}/)?.[0];
  const helper = app.match(/function _limitProductionBatchResult\([\s\S]*?\n\}/)?.[0];
  const linkedReturnSync = app.match(
    /window\._syncLinkedReturnFromGood = \(\) => \{([\s\S]*?)\n\};/,
  )?.[1];
  assert.ok(autoHelper, 'helper pengisian retur otomatis ditemukan');
  assert.ok(helper, 'helper pembatas hasil batch ditemukan');
  assert.ok(linkedReturnSync, 'sinkronisasi retur linked ditemukan');
  const autoReturn = vm.runInNewContext(`(${autoHelper})`);
  const limitResult = vm.runInNewContext(`(${helper})`);

  assert.equal(autoReturn(560, 600), 40);
  assert.equal(autoReturn(600, 600), 0);
  assert.match(
    linkedReturnSync,
    /goodValue === '' \? '' : String\(_autoProductionReturnFromGood\(good, available\)\)/,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(limitResult(560, 50, 600))), {
    baik: 560,
    retur: 40,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(limitResult(610, 50, 600))), {
    baik: 600,
    retur: 0,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(limitResult(560, 0, 600))), {
    baik: 560,
    retur: 0,
  });
  assert.match(app, /_applyProductionBatchResultLimit\([\s\S]*?_linkedBatchRemaining\(batch\)/);
  assert.match(
    app,
    /_applyProductionBatchResultLimit\('prod_jahit_baik', 'prod_jahit_retur', available\)/,
  );
  assert.match(app, /_enforceProductionBatchResultLimit\(role\);/);
  assert.match(app, /role === 'jahit' \? total \+ Math\.max\(0, Number\(\$\('prod_jahit_retur'\)/);
  const linkedGoodInput = html.match(/<input[^>]*id="prod_linked_baik"[^>]*>/)?.[0];
  assert.ok(linkedGoodInput, 'input hasil baik lanjutan ditemukan');
  assert.match(linkedGoodInput, /_syncLinkedReturnFromGood\(\)/);
  for (const fieldId of ['prod_linked_retur', 'prod_jahit_retur']) {
    const input = html.match(new RegExp(`<input[^>]*id="${fieldId}"[^>]*>`))?.[0];
    assert.ok(input, `${fieldId} ditemukan`);
    assert.match(input, /\breadonly\b/);
    assert.match(input, /tabindex="-1"/);
    assert.match(input, /class="f-input auto-return-input"/);
  }
  assert.match(
    app,
    /document\.addEventListener\('focusin',[\s\S]*?auto-return-input[\s\S]*?\.blur\(\)/,
  );
  assert.match(html, /\.auto-return-input\{[^}]*pointer-events:none/);
});

test('Brand tetap terkunci pada alur batch tanpa batch tersedia dan aktif untuk Maklun', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const lockFunction = app.match(
    /function _syncProductionBatchBrandLock\(\) \{([\s\S]*?)\n\}/,
  )?.[1];
  const jobSync = app.match(
    /function _syncProductionBatchJob\(batch = null, clearWhenMissing = false\) \{([\s\S]*?)\n\}/,
  )?.[1];
  const modelRenderer = app.match(/function _renderProductionModels\(\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(lockFunction, 'fungsi penguncian Brand ditemukan');
  assert.match(
    lockFunction,
    /\['linked', 'jahit', 'packing'\]\.includes\(role\) && !_isMaklunMode\(\)/,
  );
  assert.match(
    lockFunction,
    /trigger\?\.style\.setProperty\('background', '#10243d', 'important'\)/,
  );
  assert.doesNotMatch(lockFunction, /_selectedProductionBatchId/);
  assert.ok(jobSync, 'fungsi sinkronisasi pekerjaan dari batch ditemukan');
  assert.match(jobSync, /selectedBatch\?\.model/);
  assert.match(jobSync, /job\.add\(modelOption\)/);
  assert.match(jobSync, /job\.disabled = true/);
  assert.match(jobSync, /trigger\?\.style\.setProperty\('background', '#10243d', 'important'\)/);
  assert.ok(modelRenderer, 'fungsi render ulang model ditemukan');
  assert.match(
    modelRenderer,
    /_syncProductionJobList\(rows\);[\s\S]*?_syncProductionBatchJob\(null, false\)/,
  );
  assert.match(app, /_syncProductionBatchJob\(batch, true\)/);
  assert.match(app, /batch-driven/);
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  assert.match(
    html,
    /batch-driven #p_brandPickerTrigger\{background:#10243d!important;color:#aebed2/,
  );
  assert.match(
    html,
    /batch-driven #p_jenisPickerTrigger\{background:#10243d!important;color:#aebed2/,
  );
});

test('model produksi memetakan brand kosong lewat brand_id dan tidak mencampur brand', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const loader = app.match(/async function _loadProductionMasters\(\) \{([\s\S]*?)\n\}/)?.[1];
  const renderer = app.match(/function _renderProductionModels\(\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(loader, 'loader master produksi ditemukan');
  assert.ok(renderer, 'renderer model produksi ditemukan');
  assert.match(loader, /invSb\.from\('brand'\)\.select\('id,nama'\)/);
  assert.match(
    loader,
    /new Map\([\s\S]*?String\(brand\.id\)[\s\S]*?String\(brand\.nama\)\.trim\(\)/,
  );
  assert.match(loader, /brandNameById\.get\(String\(x\.brand_id\)\)/);
  assert.match(renderer, /String\(m\.brand_nama \|\| ''\)\.trim\(\)\.toLowerCase\(\) === brand/);
  assert.doesNotMatch(renderer, /!m\.brand_nama/);
});

test('batch diteruskan ke bagian berikutnya dengan riwayat dan kuota per bagian', async () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const inventorySql = fs.readFileSync(
    path.join(root, 'supabase/access/rls_inventory.sql'),
    'utf8',
  );
  const stageReservationMigration = fs.readFileSync(
    path.join(
      root,
      'supabase/migrations/20261220155900_restore_stage_scoped_linked_batch_usage.sql',
    ),
    'utf8',
  );
  const calculator = await import('../pegawai/js/batch-calculator.mjs');
  assert.match(
    app,
    /calculateForwardQuantity,[\s\S]*calculatePriorStageResults,[\s\S]*sortPriorStageResultsByCompletion,[\s\S]*from '\.\/js\/batch-calculator\.mjs';/,
  );

  const stageResults = {};
  const availableQty = (batch, stage) =>
    calculator.calculateForwardQuantity({
      batch,
      targetStage: stage,
      primaryStages: ['jahit', 'overdek', 'obras'],
      secondaryStages: ['bb', 'sablon', 'bordir', 'finishing'],
      linkedGood: (_id, currentStage) => stageResults[currentStage]?.good || 0,
      linkedTotal: (_id, currentStage) => stageResults[currentStage]?.total || 0,
    });
  const batch = { id: 42, cutting_total: 450, jahit_baik: 0, jahit_retur: 0 };

  assert.equal(availableQty(batch, 'obras'), 450);
  stageResults.obras = { total: 450, reject: 5, good: 445 };
  assert.equal(availableQty(batch, 'overdek'), 445);
  assert.deepEqual(
    calculator.calculatePriorStageResults({
      targetStage: 'overdek',
      primaryStages: ['jahit', 'overdek', 'obras'],
      secondaryStages: ['bb', 'sablon', 'bordir', 'finishing'],
      stageResults: { obras: { good: 445, reject: 5 } },
    }),
    [{ stage: 'obras', qty: 450, reject: 5, good: 445 }],
  );
  assert.equal(Math.max(0, availableQty(batch, 'obras') - 450), 0);

  stageResults.overdek = { total: 445, reject: 5, good: 440 };
  assert.equal(availableQty(batch, 'bb'), 440);
  assert.deepEqual(
    calculator
      .calculatePriorStageResults({
        targetStage: 'bb',
        primaryStages: ['jahit', 'overdek', 'obras'],
        secondaryStages: ['bb', 'sablon', 'bordir', 'finishing'],
        stageResults: {
          obras: { good: 445, reject: 5 },
          overdek: { good: 440, reject: 5 },
        },
      })
      .map(({ stage, qty, reject, good }) => ({ stage, qty, reject, good })),
    [
      { stage: 'overdek', qty: 445, reject: 5, good: 440 },
      { stage: 'obras', qty: 450, reject: 5, good: 445 },
    ],
  );
  assert.match(app, /available - _linkedBatchUsed\(batch\.id, stage\)/);
  assert.match(app, /knownUsed: _linkedBatchUsed\(productionBatchId, stage\)/);
  assert.match(app, /_prodBatches\.filter\(\(b\) => _linkedBatchRemaining\(b\) > 0\)/);
  for (const sql of [inventorySql, stageReservationMigration]) {
    assert.match(sql, /upper\(trim\(production_stage\)\)\s*=\s*v_stage/);
    assert.doesNotMatch(sql, /v_group_stages/);
  }
});

test('Packing memakai total hasil baik QC (580), bukan total Cutting (600)', async () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const { calculateForwardQuantity } = await import('../pegawai/js/batch-calculator.mjs');
  const batch = { id: 3, cutting_total: 600, jahit_baik: 590, jahit_retur: 10 };
  const results = { overdek: 585, bb: 580, steam: 580 };
  const packingAvailable = calculateForwardQuantity({
    batch,
    targetStage: 'packing',
    primaryStages: ['jahit', 'overdek', 'obras'],
    secondaryStages: [
      'bb',
      'buang benang',
      'steam',
      'aksesoris',
      'aksesori',
      'sablon',
      'bordir',
      'finishing',
      'qc',
    ],
    linkedGood: (_id, stage) => results[stage] || 0,
  });

  assert.equal(packingAvailable, 580);
  assert.match(
    app,
    /function _packingQcAvailable\(batch\) \{\s*return batch \? Math\.max\(0, _batchForwardQty\(batch, 'packing'\)\) : 0;/,
  );
  assert.match(app, /totalFinal > qcAvailable/);
  assert.match(app, /total <= _packingQcAvailable\(linkedBatch\)/);
});

test('Packing RPC mengkualifikasi batch_id agar tidak ambigu dengan kolom output', () => {
  const migration = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261218134500_fix_packing_rpc_batch_id_ambiguity.sql'),
    'utf8',
  );
  assert.equal((migration.match(/where item\.batch_id = p_batch_id/g) || []).length, 2);
  assert.doesNotMatch(migration, /where batch_id\s*=\s*p_batch_id/);
});

test('form Packing menampilkan warna otomatis dan input QTY kosong tanpa angka Cutting', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const render = app.match(/function _renderPackingRows\(\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(render, 'renderer Packing ditemukan');
  assert.match(render, /Size \/ Warna/);
  assert.match(render, /packing-auto-color/);
  assert.match(render, /class="f-input prod-final-qty"[\s\S]*?placeholder="Qty"/);
  assert.match(render, /Number\(x\.qty_final \|\| 0\) > 0 \? x\.qty_final : ''/);
  assert.doesNotMatch(render, /<strong>\$\{x\.qty_cutting \|\| 0\}<\/strong>/);
  assert.doesNotMatch(render, /Asal Cutting per ukuran/);
  assert.match(render, /data-cut="\$\{x\.qty_cutting\}"/);
});

test('detail batch lanjutan memisahkan QTY, retur, dan hasil baik dari bagian sebelumnya', async () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const { calculatePriorStageResults } = await import('../pegawai/js/batch-calculator.mjs');
  const rows = calculatePriorStageResults({
    targetStage: 'overdek',
    primaryStages: ['jahit', 'overdek', 'obras'],
    secondaryStages: ['bb', 'sablon', 'bordir', 'finishing'],
    stageResults: { jahit: { good: 590, reject: 10 } },
  });

  assert.deepEqual(rows, [{ stage: 'jahit', qty: 600, reject: 10, good: 590 }]);
  const downstreamRows = calculatePriorStageResults({
    targetStage: 'sablon',
    primaryStages: ['jahit', 'overdek', 'obras'],
    secondaryStages: ['bb', 'buang benang', 'steam', 'sablon', 'bordir', 'finishing'],
    stageResults: {
      jahit: { good: 590 },
      overdek: { good: 580 },
      bb: { good: 570 },
      bordir: { good: 550 },
    },
  });
  assert.deepEqual(
    downstreamRows.map((row) => row.stage),
    ['jahit', 'overdek', 'bb', 'bordir'],
  );
  assert.match(
    app,
    /RIWAYAT HASIL BAGIAN SEBELUMNYA[\s\S]*?BAGIAN<\/th><th>QTY<\/th><th>RETUR<\/th><th>BAIK<\/th>/,
  );
  assert.match(app, /_renderBatchPriorHistory\(b, _currentLinkedStage\(\)\)/);
  assert.match(
    app,
    /QTY hasil baik sebelumnya \(\$\{_escProd\(_productionStageLabel\(previous\.stage\)\)\}\)/,
  );
  assert.match(
    app,
    /hargaMaster \|\| \(role === 'linked' && !_isMaklunMode\(\) \? 0 : hargaDariTampilan\)/,
  );
});

test('retur linked mengurangi alokasi batch tetapi tidak menambah Qty upah', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  assert.match(
    app,
    /const payrollQty =\s*role === 'linked' \? Number\(\$\('prod_linked_baik'\)\?\.value \|\| 0\) : qty;/,
  );
  assert.match(app, /qty: payrollQty,[\s\S]*?jumlah: hargaProduksi \* payrollQty,/);
  assert.match(app, /payrollTx\.reservation = \{[\s\S]*?qty,[\s\S]*?productionStage: stage,/);
  assert.match(app, /_reserveLinkedBatchAtomic\([\s\S]*?productionBatchId,[\s\S]*?qty,/);
});

test('QC secondary mencatat Retur manual, membatasi batch, dan hanya meneruskan hasil baik', async () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const inventorySql = fs.readFileSync(
    path.join(root, 'supabase/access/rls_inventory.sql'),
    'utf8',
  );
  const migration = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261218090000_allow_qc_linked_batch_stage.sql'),
    'utf8',
  );
  const helperBlock = app
    .match(/function _stageIsSecondary\(stage\) \{[\s\S]*?function _stageIsPrimary/)?.[0]
    .replace(/function _stageIsPrimary[\s\S]*$/, '');
  assert.ok(helperBlock, 'helper kebijakan tahap ditemukan');

  const allowsRetur = (group, stage) => {
    const sandbox = {};
    vm.runInNewContext(
      `function _currentFormGroup(){return ${JSON.stringify(group)};}
       function _currentLinkedStage(){return ${JSON.stringify(stage)};}
       function _normalizeProductionStage(value){return String(value||'').toLowerCase().trim();}
       const SECONDARY_PRODUCTION_STAGES=['bb','qc','sablon'];
       ${helperBlock}
       globalThis.allowed=_linkedStageAllowsRetur();`,
      sandbox,
    );
    return sandbox.allowed;
  };

  assert.equal(allowsRetur('secondary', 'QC'), true);
  assert.equal(allowsRetur('secondary', 'BB'), true);
  assert.equal(allowsRetur('secondary', 'Sablon'), true);
  assert.equal(allowsRetur('primary', 'Jahit'), true);
  assert.match(app, /const LINKED_PRODUCTION_SECTIONS = \[[\s\S]*?'qc'/);
  assert.match(app, /const SECONDARY_PRODUCTION_STAGES = \[[\s\S]*?'qc'/);
  assert.match(app, /function _isManualQcStage\(stage = _currentLinkedStage\(\)/);
  assert.match(app, /retur\.readOnly = !manualQcStage;/);
  assert.match(
    app,
    /if \(batch && allowRetur && !manualQcStage && !_isMaklunMode\(\) && returInput\)/,
  );
  assert.match(
    app,
    /goodValue === '' \? '' : String\(_autoProductionReturnFromGood\(good, available\)\)/,
  );
  assert.match(app, /stageFromSection = _prodStageKey\(d\.bagian \|\| ''\)/);
  assert.match(app, /const usedQty = goodQty \+ returQty;/);
  assert.match(app, /productionRejectQty = _isMaklunMode\(\)[\s\S]*?_linkedStageAllowsRetur\(\)/);
  assert.match(
    app,
    /productionRejectReason = _isMaklunMode\(\)[\s\S]*?_linkedStageAllowsRetur\(\)/,
  );
  assert.match(
    app,
    /const payrollQty =\s*role === 'linked' \? Number\(\$\('prod_linked_baik'\)\?\.value \|\| 0\) : qty;/,
  );
  assert.match(
    html,
    /id="prod_linked_retur"[^>]*data-inline-input="[^"]*_syncLinkedReturnFromGood\(\);_updateProductionTotal\(\)"/,
  );

  const { calculateForwardQuantity } = await import('../pegawai/js/batch-calculator.mjs');
  const downstreamQty = calculateForwardQuantity({
    batch: { id: 7, cutting_total: 100, jahit_baik: 100 },
    targetStage: 'packing',
    primaryStages: ['jahit', 'overdek', 'obras'],
    secondaryStages: ['finishing', 'qc'],
    linkedGood: (_id, stage) => ({ finishing: 70, qc: 62 })[stage] || 0,
  });
  assert.equal(downstreamQty, 62, 'hanya hasil baik QC yang menjadi kuantitas lanjutan');

  assert.match(
    inventorySql,
    /v_stage not in \([\s\S]*?'QC'[\s\S]*?\)\s*then raise exception 'INVALID_STAGE_OR_REQUEST'/,
  );
  assert.match(
    inventorySql,
    /v_stage in \([\s\S]*?'QC'[\s\S]*?\)\s*and lower\(public\.rls_employee_profile\(\)->>'kelompok_form'\)<>'secondary' then raise exception 'SECONDARY_STAGE_REQUIRED'/,
  );
  assert.match(
    migration,
    /v_stage in \([\s\S]*?'QC'[\s\S]*?\)\s*and\s+lower\(public\.rls_employee_profile\(\)->>'kelompok_form'\)\s*<>\s*'secondary'\s+then\s+raise exception 'SECONDARY_STAGE_REQUIRED'/,
  );
});

test('alasan retur linked dan Jahit kosong ditandai pada kolom dan hint tanpa toast', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const saveHandler = app.match(/window\.simpanData = async \(\) => \{([\s\S]*?)\n\};/)?.[1];

  assert.ok(saveHandler, 'handler simpan ditemukan');
  assert.equal((app.match(/error\.code = 'RETUR_REASON_REQUIRED'/g) || []).length, 2);
  assert.match(app, /error\.fieldId = 'prod_linked_retur_reason'/);
  assert.match(app, /error\.fieldId = 'prod_jahit_ket'/);
  assert.match(saveHandler, /e\.code === 'RETUR_REASON_REQUIRED'/);
  assert.match(saveHandler, /reason\.classList\.add\('field-error'\)/);
  assert.match(saveHandler, /reason\.style\.setProperty\('border-color', '#dc2626', 'important'\)/);
  assert.match(saveHandler, /hint\.textContent = 'Catatan wajib diisi'/);
  assert.match(
    html,
    /#produksiFormCard \.retur-reason-input\.field-error[^}]*border-color:#dc2626!important/,
  );
  assert.match(
    html,
    /<input[^>]*class="f-input retur-reason-input"[^>]*id="prod_linked_retur_reason"/,
  );
  assert.match(html, /<input[^>]*class="f-input retur-reason-input"[^>]*id="prod_jahit_ket"/);
  assert.match(app, /reason\.classList\.remove\('field-error'\)/);
  assert.match(app, /reason\.style\.removeProperty\('border-color'\)/);
  assert.match(app, /\['prod_linked_retur_reason', 'prod_jahit_ket'\]\.forEach/);
});

test('tombol hapus riwayat dinamis memakai delegated click handler dan area sentuh memadai', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  assert.match(app, /rwList\.addEventListener\('click', \(event\) =>/);
  assert.match(app, /const deleteButton = event\.target\.closest\('\[data-history-delete\]'\)/);
  assert.match(app, /window\.hapusRiwayatPegawai\(deleteButton\.dataset\.historyDelete\)/);
  assert.match(app, /data-history-delete="\$\{_escProd\(row\.id\)\}"[^>]*width:40px;height:40px/);
  assert.match(app, /fa-solid fa-trash-can/);
  assert.doesNotMatch(app, /fa-regular fa-trash-can/);
  assert.doesNotMatch(
    app,
    /button data-inline-click="event\.stopPropagation\(\);hapusRiwayatPegawai/,
  );
});

test('konfirmasi hapus riwayat memakai native modal agar tampil di atas history dialog', () => {
  const app = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'pegawai/index.html'), 'utf8');
  const deleteHandler = app.match(
    /window\.hapusRiwayatPegawai = async \(rowId\) => \{([\s\S]*?)\n\};/,
  )?.[1];
  assert.ok(deleteHandler, 'handler hapus riwayat ditemukan');
  assert.match(deleteHandler, /document\.createElement\('dialog'\)/);
  assert.match(deleteHandler, /overlay\.showModal\(\)/);
  assert.match(deleteHandler, /if \(overlay\.open\) overlay\.close\(\)/);
  assert.match(
    deleteHandler,
    /if \(\['linked', 'packing'\]\.includes\(data\.production_stage\)\) await _loadProductionBatches\(\)/,
  );
  assert.match(html, /\.delete-confirm-overlay::backdrop\{background:transparent\}/);
});
