const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { computeVersion } = require('../tools/sync-pegawai-pwa.js');

const root = path.resolve(__dirname, '..');
const workerSource = fs.readFileSync(path.join(root, 'pegawai/sw.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'pegawai/js/app.js'), 'utf8');
const cacheName = `pegawai-radja-v${computeVersion()}`;

function createCacheStorage() {
  const entries = new Map();
  return {
    entries,
    async open(name) {
      if (!entries.has(name)) {
        const requests = new Map();
        entries.set(name, {
          async match(request) {
            const response = requests.get(new URL(request.url || request).href);
            return response?.clone();
          },
          async put(request, response) {
            requests.set(new URL(request.url || request).href, response.clone());
          },
          requests,
        });
      }
      return entries.get(name);
    },
    async keys() {
      return [...entries.keys()];
    },
    async delete(name) {
      return entries.delete(name);
    },
  };
}

function loadWorker(fetcher) {
  const listeners = new Map();
  const cacheStorage = createCacheStorage();
  const counters = { skipWaiting: 0, claim: 0 };
  const self = {
    location: new URL('https://radja.test/pegawai/sw.js?v=test'),
    registration: { scope: 'https://radja.test/pegawai/' },
    clients: {
      async claim() {
        counters.claim += 1;
      },
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    skipWaiting() {
      counters.skipWaiting += 1;
    },
  };
  vm.runInNewContext(workerSource, {
    self,
    caches: cacheStorage,
    fetch: fetcher,
    Request,
    Response,
    URL,
    Promise,
  });
  return { listeners, cacheStorage, counters };
}

async function dispatchWorkerEvent(listeners, type, properties = {}) {
  const waits = [];
  let responsePromise = null;
  const event = {
    ...properties,
    waitUntil(promise) {
      waits.push(Promise.resolve(promise));
    },
    respondWith(promise) {
      responsePromise = Promise.resolve(promise);
    },
  };
  listeners.get(type)(event);
  await Promise.all(waits);
  return responsePromise ? responsePromise : undefined;
}

function createPageUpdateHarness({ waiting = null, active = null, controller = active } = {}) {
  const windowListeners = new Map();
  const workerListeners = new Map();
  const registrationListeners = new Map();
  const toasts = [];
  let popupActive = false;
  let loadingActive = false;
  let editing = false;
  let saveReady = false;
  let reloadCount = 0;
  const classNames = new Set();
  const banner = {
    classList: {
      add(name) {
        classNames.add(name);
      },
      remove(name) {
        classNames.delete(name);
      },
      contains(name) {
        return classNames.has(name);
      },
    },
  };
  const buttonListeners = new Map();
  const button = {
    disabled: false,
    textContent: 'Update',
    addEventListener(type, listener) {
      buttonListeners.set(type, listener);
    },
  };
  const saveButton = {
    textContent: 'Simpan hasil kerja',
    classList: { contains: (name) => name === 'active' && saveReady },
  };
  const document = {
    visibilityState: 'visible',
    activeElement: {
      matches() {
        return editing;
      },
    },
    getElementById(id) {
      return id === 'appUpdateBanner' ? banner : id === 'appUpdateBtn' ? button : saveButton;
    },
    querySelector() {
      return popupActive || loadingActive ? { active: true } : null;
    },
    addEventListener() {},
  };
  const serviceWorker = {
    controller,
    addEventListener(type, listener) {
      workerListeners.set(type, listener);
    },
    register: async () => registration,
  };
  const registration = {
    waiting,
    active,
    installing: null,
    async update() {},
    addEventListener(type, listener) {
      registrationListeners.set(type, listener);
    },
  };
  const window = {
    location: {
      reload() {
        reloadCount += 1;
      },
    },
    addEventListener(type, listener) {
      windowListeners.set(type, listener);
    },
  };
  const pwaBlock = appSource.slice(appSource.indexOf('// ===== PWA:'));
  vm.runInNewContext(pwaBlock, {
    navigator: { serviceWorker },
    window,
    document,
    location: { href: 'https://radja.test/pegawai/index.html' },
    URL,
    setInterval() {},
    showToast(message) {
      toasts.push(message);
    },
    console,
  });

  return {
    banner,
    button,
    classNames,
    clickUpdate() {
      buttonListeners.get('click')();
    },
    document,
    get reloadCount() {
      return reloadCount;
    },
    get toasts() {
      return toasts;
    },
    emitControllerChange(nextController) {
      serviceWorker.controller = nextController;
      workerListeners.get('controllerchange')();
    },
    async load() {
      windowListeners.get('load')();
      await new Promise((resolve) => setImmediate(resolve));
    },
    setEditing(value) {
      editing = value;
    },
    setLoading(value) {
      loadingActive = value;
    },
    setPopupActive(value) {
      popupActive = value;
    },
    setSaveReady(value) {
      saveReady = value;
    },
    registration,
  };
}

test('fingerprint Pegawai deterministik dan generator tersinkron', () => {
  assert.match(computeVersion(), /^[0-9a-f]{12}$/);
  assert.equal(computeVersion(), computeVersion());
  const result = require('node:child_process').spawnSync(
    process.execPath,
    ['tools/sync-pegawai-pwa.js', '--check'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('install pertama menyimpan shell yang berhasil dan tidak memaksa skipWaiting', async () => {
  const worker = loadWorker(
    async (request) => new Response(`asset:${request.url}`, { status: 200 }),
  );
  await dispatchWorkerEvent(worker.listeners, 'install');
  assert.equal(worker.counters.skipWaiting, 0);
  const cache = await worker.cacheStorage.open(cacheName);
  assert.ok(cache.requests.size > 0);
  assert.ok(cache.requests.has('https://radja.test/pegawai/index.html'));
});

test('worker hanya menerima skipWaiting melalui pesan bertipe yang eksplisit', () => {
  const worker = loadWorker(async () => new Response('ok', { status: 200 }));
  worker.listeners.get('message')({ data: 'SKIP_WAITING' });
  assert.equal(worker.counters.skipWaiting, 0);
  worker.listeners.get('message')({ data: { type: 'SKIP_WAITING' } });
  assert.equal(worker.counters.skipWaiting, 1);
});

test('install parsial gagal dengan aman dan mempertahankan cache aktif versi lama', async () => {
  const worker = loadWorker(async (request) => {
    if (request.url.endsWith('/shared/route-guard.js')) throw new Error('offline asset');
    return new Response(`asset:${request.url}`, { status: 200 });
  });
  const oldCache = await worker.cacheStorage.open('pegawai-radja-v-old');
  await oldCache.put('https://radja.test/pegawai/index.html', new Response('old-shell'));
  await assert.rejects(dispatchWorkerEvent(worker.listeners, 'install'), /shell belum lengkap/);
  const cache = await worker.cacheStorage.open(cacheName);
  assert.ok(cache.requests.has('https://radja.test/pegawai/index.html'));
  assert.ok(!cache.requests.has('https://radja.test/shared/route-guard.js'));
  assert.equal(
    await (await oldCache.match('https://radja.test/pegawai/index.html')).text(),
    'old-shell',
  );
});

test('update worker lama-ke-baru membersihkan cache Pegawai lama tanpa mencampur aset', async () => {
  const worker = loadWorker(async (request) => new Response(`new:${request.url}`, { status: 200 }));
  const oldCache = await worker.cacheStorage.open('pegawai-radja-v-old');
  await oldCache.put('https://radja.test/pegawai/index.html', new Response('old-version'));
  await worker.cacheStorage.open('payroll-radja-v-old');
  await worker.cacheStorage.open('inventory-radja-v-old');
  await dispatchWorkerEvent(worker.listeners, 'install');
  const current = await worker.cacheStorage.open(cacheName);
  await dispatchWorkerEvent(worker.listeners, 'activate');
  assert.deepEqual(await worker.cacheStorage.keys(), [
    'payroll-radja-v-old',
    'inventory-radja-v-old',
    cacheName,
  ]);
  const cachedBodies = await Promise.all(
    [...current.requests.values()].map((response) => response.clone().text()),
  );
  assert.ok(cachedBodies.length > 0);
  assert.ok(cachedBodies.every((body) => body.startsWith('new:')));
  assert.equal(worker.counters.claim, 1);
});

test('API, auth, RPC, ikon dan request non-shell tidak diintersep atau disimpan', async () => {
  const worker = loadWorker(async () => new Response('ok', { status: 200 }));
  const requests = [
    new Request('https://radja-project.supabase.co/rest/v1/payroll_input'),
    new Request('https://radja-project.supabase.co/auth/v1/user'),
    new Request('https://radja-project.supabase.co/rest/v1/rpc/rls_app_role'),
    new Request('https://radja.test/pegawai/manifest.json'),
    new Request('https://radja.test/pegawai/icon-192.png'),
    new Request('https://radja.test/pegawai/private-data'),
  ];
  for (const request of requests) {
    const response = await dispatchWorkerEvent(worker.listeners, 'fetch', { request });
    assert.equal(response, undefined, request.url);
  }
  assert.deepEqual(await worker.cacheStorage.keys(), []);
});

test('offline shell jatuh ke cache versi aktif saja dan tidak mencampur cache lama', async () => {
  let online = true;
  const worker = loadWorker(async (request) => {
    if (!online) throw new Error('offline');
    return new Response(`new:${request.url}`, { status: 200 });
  });
  await dispatchWorkerEvent(worker.listeners, 'install');
  const current = await worker.cacheStorage.open(cacheName);
  const indexUrl = 'https://radja.test/pegawai/';
  assert.equal((await current.match(indexUrl)).status, 200);

  const old = await worker.cacheStorage.open('pegawai-radja-v-old');
  await old.put(indexUrl, new Response('old-version', { status: 200 }));
  online = false;
  const response = await dispatchWorkerEvent(worker.listeners, 'fetch', {
    request: new Request(indexUrl),
  });
  assert.equal(await response.text(), `new:${indexUrl}`);

  const anotherWorker = loadWorker(async () => {
    throw new Error('offline');
  });
  const staleOnly = await anotherWorker.cacheStorage.open('pegawai-radja-v-old');
  await staleOnly.put(indexUrl, new Response('old-version', { status: 200 }));
  const missing = await dispatchWorkerEvent(anotherWorker.listeners, 'fetch', {
    request: new Request(indexUrl),
  });
  assert.equal(missing.status, 0);
});

test('pemulihan jaringan melayani cache miss tanpa menulis bytes runtime ke cache aktif', async () => {
  let online = true;
  const worker = loadWorker(async (request) => {
    if (!online) throw new Error('offline');
    return new Response(`recovered:${request.url}`, { status: 200 });
  });
  await dispatchWorkerEvent(worker.listeners, 'install');
  const request = new Request('https://radja.test/shared/route-guard.js');
  const cache = await worker.cacheStorage.open(cacheName);
  cache.requests.delete(request.url);
  assert.equal(await cache.match(request), undefined);

  online = false;
  await assert.rejects(dispatchWorkerEvent(worker.listeners, 'fetch', { request }));
  online = true;
  const response = await dispatchWorkerEvent(worker.listeners, 'fetch', { request });
  assert.equal(await response.text(), `recovered:${request.url}`);
  assert.equal(await cache.match(request), undefined);
});

test('update baru menunggu aksi pengguna dan ditunda saat halaman atau form aktif', async () => {
  const messages = [];
  const oldWorker = { scriptURL: 'https://radja.test/pegawai/sw.js?v=old' };
  const waitingWorker = { postMessage: (message) => messages.push(message) };
  const page = createPageUpdateHarness({
    waiting: waitingWorker,
    active: oldWorker,
    controller: oldWorker,
  });
  await page.load();
  assert.ok(page.classNames.has('show'));
  assert.equal(messages.length, 0);

  page.setPopupActive(true);
  page.clickUpdate();
  assert.equal(messages.length, 0);
  assert.match(page.toasts.at(-1), /Selesaikan atau simpan input/);

  page.setPopupActive(false);
  page.setLoading(true);
  page.clickUpdate();
  assert.equal(messages.length, 0);

  page.setLoading(false);
  page.setEditing(true);
  page.clickUpdate();
  assert.equal(messages.length, 0);

  page.setEditing(false);
  page.setSaveReady(true);
  page.clickUpdate();
  assert.equal(messages.length, 0);

  page.setSaveReady(false);
  page.clickUpdate();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'SKIP_WAITING');
  assert.equal(page.button.disabled, true);

  page.emitControllerChange({ scriptURL: 'https://radja.test/pegawai/sw.js?v=new' });
  assert.equal(page.reloadCount, 0);
  assert.ok(!page.classNames.has('show'));
  assert.match(page.toasts.at(-1), /Update siap/);
});

test('install pertama tidak salah dianggap update ketika masih dikontrol worker root', async () => {
  const rootWorker = { scriptURL: 'https://radja.test/sw.js?v=root' };
  const page = createPageUpdateHarness({ active: null, waiting: null, controller: rootWorker });
  await page.load();
  assert.ok(!page.classNames.has('show'));
});
