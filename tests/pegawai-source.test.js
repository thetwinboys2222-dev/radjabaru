const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
