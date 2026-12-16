'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'pegawai', 'sw.js'), 'utf8');
function TestRequest(input, init) {
  const resolved =
    typeof input === 'string'
      ? new URL(input, 'https://example.test').href
      : input?.url || input;
  return new globalThis.Request(resolved, init);
}
const listeners = {};
const cacheRecords = new Map();
const cache = {
  put: async (key) => cacheRecords.set(String(key), true),
  match: async (key) => (cacheRecords.has(String(key)) ? new Response('cached') : undefined),
};
const cacheNames = ['pegawai-shell-old', 'other-origin-cache'];
const deleted = [];
const context = {
  URL,
  Request: TestRequest,
  Response,
  Promise,
  console,
  self: {
    location: { origin: 'https://example.test' },
    addEventListener: (name, handler) => { listeners[name] = handler; },
    skipWaiting: () => { context.didSkipWaiting = true; },
  },
  caches: {
    open: async () => cache,
    keys: async () => cacheNames,
    delete: async (key) => { deleted.push(key); return true; },
    match: async (key) => cache.match(key),
  },
  fetch: async (request) => {
    const url = String(request.url || request);
    if (url.includes('icon-512')) throw new Error('simulated partial asset failure');
    return new Response('asset', { status: 200 });
  },
};
vm.runInNewContext(source, context, { filename: 'pegawai/sw.js' });

(async () => {
  assert.ok(listeners.install && listeners.activate && listeners.fetch && listeners.message);

  let installPromise;
  listeners.install({ waitUntil: (promise) => { installPromise = promise; } });
  await installPromise;
  assert.ok(cacheRecords.size >= 4, 'asset shell lain tetap dicache saat satu asset gagal');
  assert.equal(context.didSkipWaiting, undefined, 'install tidak memaksa skipWaiting');

  let activatePromise;
  listeners.activate({ waitUntil: (promise) => { activatePromise = promise; } });
  await activatePromise;
  assert.deepEqual(deleted, ['pegawai-shell-old'], 'cleanup hanya menghapus cache Pegawai lama');

  const apiEvent = { request: new Request('https://example.test/rest/v1/payroll_input'), respondWith: () => { throw new Error('API tidak boleh diintersep'); } };
  listeners.fetch(apiEvent);

  const navigationEvent = {
    request: { url: 'https://example.test/pegawai/', method: 'GET', mode: 'navigate' },
    respondWith: (promise) => { navigationEvent.promise = promise; },
  };
  listeners.fetch(navigationEvent);
  await navigationEvent.promise;
  assert.equal((await navigationEvent.promise).status, 200);

  listeners.message({ data: 'SKIP_WAITING' });
  assert.equal(context.didSkipWaiting, true, 'skipWaiting hanya terjadi setelah pilihan pengguna');
  console.log('Pegawai service worker tests: lulus');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
