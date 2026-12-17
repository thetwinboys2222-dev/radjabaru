const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'payroll/js/app.js'), 'utf8');

test('Payroll realtime mendeduplikasi fetch yang masih berjalan', () => {
  assert.match(source, /let _realtimeFetchPromise = null;/);
  assert.match(source, /let _realtimeRefreshQueued = false;/);
  assert.match(
    source,
    /if \(_realtimeFetchPromise\) \{[\s\S]*?_realtimeRefreshQueued = true;[\s\S]*?return;[\s\S]*?\}/,
  );
  assert.match(source, /_realtimeFetchPromise = _fetchAllRows\(mySeq\)/);
  assert.match(
    source,
    /\.finally\(\(\) => \{[\s\S]*?_realtimeFetchPromise = null;[\s\S]*?if \(_realtimeRefreshQueued\)/,
  );
  assert.match(source, /_realtimeRefreshQueued = false;[\s\S]*?_scheduleFetchAndPush\(\);/);
});

test('Payroll realtime tetap memakai debounce dan subscription postgres_changes', () => {
  assert.match(source, /_realtimeFetchTimer = setTimeout\(_fetchAndPush, 100\);/);
  assert.match(source, /\.on\('postgres_changes', \{ event: '\*', schema: 'public', table \}/);
  assert.match(source, /\.subscribe\(\);/);
});
