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
