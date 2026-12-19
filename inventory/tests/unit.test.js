const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const { test } = require('node:test');

function loadBrowserModule(relativePath) {
  const context = { window: {}, performance: { now: () => 0 } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8'), context, {
    filename: relativePath,
  });
  return context.window;
}

test('data mappers handle empty input and unsafe group keys', () => {
  const { RPDataMappers } = loadBrowserModule('js/data/data-mappers.js');
  assert.deepEqual(JSON.parse(JSON.stringify(RPDataMappers.mapMasterData({}, null))), {
    vendor: [],
    brand: [],
    model: [],
    warna: [],
    ukuran: [],
  });

  const result = RPDataMappers.mapInputHistory(
    [{ id: 1, mode: 'masuk', brand: 'A', model: 'M' }],
    [{ riwayat_input_id: 1, warna: '__proto__', ukuran: 'L', qty: 2 }],
  );
  assert.equal(result[0].items[0].warna, '__proto__');
  assert.equal(result[0].items[0].qty, 2);
});

test('supabase repository paginates rows in safe chunks', async () => {
  const ranges = [];
  const pages = [[{ id: 1 }, { id: 2 }], [{ id: 3 }]];
  const client = {
    from: () => ({
      select() {
        return this;
      },
      order() {
        return this;
      },
      range(from, to) {
        ranges.push([from, to]);
        return Promise.resolve({ data: pages[ranges.length - 1] || [], error: null });
      },
    }),
  };
  const { RPDataRepository } = loadBrowserModule('js/data/supabase-repository.js');
  const repository = RPDataRepository.create(client);
  const rows = await repository.rows('riwayat_input', '*', { pageSize: 2 });

  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(ranges)), [
    [0, 1],
    [2, 3],
  ]);
});

test('supabase repository includes rows beyond the default 1000-row page', async () => {
  const ranges = [];
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({ id: index + 1 }));
  const secondPage = [{ id: 1001 }];
  const client = {
    from: () => ({
      select() {
        return this;
      },
      order() {
        return this;
      },
      range(from, to) {
        ranges.push([from, to]);
        const page = ranges.length === 1 ? firstPage : secondPage;
        return Promise.resolve({ data: page, error: null });
      },
    }),
  };
  const { RPDataRepository } = loadBrowserModule('js/data/supabase-repository.js');
  const repository = RPDataRepository.create(client);
  const rows = await repository.rows('transaksi', 'id');

  assert.equal(rows.length, 1001);
  assert.equal(rows.at(-1).id, 1001);
  assert.deepEqual(JSON.parse(JSON.stringify(ranges)), [
    [0, 999],
    [1000, 1999],
  ]);
});

test('supabase repository can target every row by a non-null primary key', async () => {
  const filters = [];
  const query = {
    delete() {
      return this;
    },
    not(column, operator, value) {
      filters.push([column, operator, value]);
      return this;
    },
    then(resolve) {
      return Promise.resolve({ error: null }).then(resolve);
    },
  };
  const { RPDataRepository } = loadBrowserModule('js/data/supabase-repository.js');
  const repository = RPDataRepository.create({ from: () => query });

  await repository.writes.removeWhere('produksi_batch_linked_claim', [
    { column: 'request_id', op: 'not.is', value: null },
  ]);

  assert.deepEqual(JSON.parse(JSON.stringify(filters)), [['request_id', 'is', null]]);
});

test('supabase repository checks filtered row existence with a one-row limit', async () => {
  const calls = [];
  let matchingRows = [{ id: 4 }];
  const client = {
    from: (table) => ({
      select: (columns) => {
        calls.push(['select', table, columns]);
        return {
          eq(column, value) {
            calls.push(['eq', column, value]);
            return this;
          },
          ilike(column, value) {
            calls.push(['ilike', column, value]);
            return this;
          },
          limit(count) {
            calls.push(['limit', count]);
            return Promise.resolve({ data: matchingRows, error: null });
          },
        };
      },
    }),
  };
  const { RPDataRepository } = loadBrowserModule('js/data/supabase-repository.js');
  const repository = RPDataRepository.create(client);
  const filters = [{ column: 'vendor', value: 'Lama' }];

  assert.equal(await repository.exists('transaksi', filters), true);
  matchingRows = [];
  assert.equal(await repository.exists('transaksi', filters), false);
  matchingRows = [{ id: 5 }];
  assert.equal(
    await repository.exists('transaksi', [{ column: 'brand', op: 'ilike', value: 'Radja' }]),
    true,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(0, 3))), [
    ['select', 'transaksi', 'id'],
    ['eq', 'vendor', 'Lama'],
    ['limit', 1],
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(6, 9))), [
    ['select', 'transaksi', 'id'],
    ['ilike', 'brand', 'Radja'],
    ['limit', 1],
  ]);
});

test('maintenance reset clears every Inventory and Payroll table and restarts IDs', async () => {
  const calls = [];
  const payrollCalls = [];
  const events = [];
  const { RPMaintenanceRepository } = loadBrowserModule('js/data/maintenance-repository.js');
  const maintenance = RPMaintenanceRepository.create({
    writes: {
      removeWhere: async (table, filters) => {
        calls.push({ table, filters });
        events.push(`inventory:${table}`);
        return { error: null };
      },
    },
    rpc: async (name) => {
      events.push(`rpc:${name}`);
      return null;
    },
  });
  const payrollClient = {
    from: (table) => ({
      delete() {
        return this;
      },
      not(column, operator, value) {
        payrollCalls.push({ table, column, operator, value });
        events.push(`payroll:${table}`);
        return Promise.resolve({ error: null });
      },
    }),
  };

  const cleared = await maintenance.resetAllApplicationData(payrollClient);
  const inventoryTables = calls.map((call) => call.table);
  const payrollTables = payrollCalls.map((call) => call.table);
  const inventoryDirectTables = RPMaintenanceRepository.RESET_TABLES.filter(
    (table) => table !== 'produksi_batch_linked_claim',
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(inventoryTables)),
    JSON.parse(JSON.stringify(inventoryDirectTables)),
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(payrollTables)),
    JSON.parse(JSON.stringify(RPMaintenanceRepository.PAYROLL_RESET_TABLES)),
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(cleared.inventory)),
    JSON.parse(JSON.stringify(RPMaintenanceRepository.RESET_TABLES)),
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(cleared.payroll)),
    JSON.parse(JSON.stringify(RPMaintenanceRepository.PAYROLL_RESET_TABLES)),
  );
  assert.equal(inventoryTables[0], 'produksi_jahit_log');
  assert.ok(inventoryTables.indexOf('transaksi_item') < inventoryTables.indexOf('transaksi'));
  assert.ok(inventoryTables.indexOf('model') < inventoryTables.indexOf('brand'));
  assert.ok(inventoryTables.includes('pengaturan'));
  assert.equal(events[0], 'rpc:rp_reset_linked_claims');
  assert.ok(payrollTables.includes('payroll_input'));
  assert.ok(calls.every((call) => call.filters[0].op === 'not.is'));
  assert.ok(
    payrollCalls.every(
      (call) => call.column === 'id' && call.operator === 'is' && call.value === null,
    ),
  );
  assert.ok(events.indexOf('inventory:pengaturan') < events.indexOf('payroll:payroll_bayar'));
  assert.equal(events.at(-1), 'rpc:fix_id_sequences');
});

test('maintenance reset stops before direct table deletes when linked-claim RPC fails', async () => {
  let directDeletes = 0;
  const { RPMaintenanceRepository } = loadBrowserModule('js/data/maintenance-repository.js');
  const maintenance = RPMaintenanceRepository.create({
    writes: {
      removeWhere: async () => {
        directDeletes += 1;
        return { error: null };
      },
    },
    rpc: async (name) => {
      if (name === 'rp_reset_linked_claims') throw new Error('OWNER_REQUIRED');
      return null;
    },
  });

  await assert.rejects(maintenance.resetAllApplicationData({ from: () => ({}) }), /OWNER_REQUIRED/);
  assert.equal(directDeletes, 0);
});

test('maintenance reset stops on the first failed Inventory table', async () => {
  const calls = [];
  const { RPMaintenanceRepository } = loadBrowserModule('js/data/maintenance-repository.js');
  const maintenance = RPMaintenanceRepository.create({
    writes: {
      removeWhere: async (table) => {
        calls.push(table);
        return table === 'produksi_batch'
          ? { error: { message: 'permission denied' } }
          : { error: null };
      },
    },
    rpc: async (name) => {
      calls.push(`rpc:${name}`);
      return null;
    },
  });
  const payrollClient = { from: () => ({}) };

  await assert.rejects(
    maintenance.resetAllApplicationData(payrollClient),
    /produksi_batch: permission denied/,
  );
  assert.equal(calls.at(-1), 'produksi_batch');
  assert.equal(calls.includes('produksi_orders'), false);
  assert.equal(calls.includes('rpc:fix_id_sequences'), false);
});

test('maintenance reset reports completed tables when Payroll fails partway through', async () => {
  const { RPMaintenanceRepository } = loadBrowserModule('js/data/maintenance-repository.js');
  const maintenance = RPMaintenanceRepository.create({
    writes: {
      removeWhere: async () => ({ error: null }),
    },
    rpc: async () => null,
  });
  const payrollClient = {
    from: (table) => ({
      delete() {
        return this;
      },
      not() {
        return Promise.resolve(
          table === 'payroll_input' ? { error: { message: 'permission denied' } } : { error: null },
        );
      },
    }),
  };

  await assert.rejects(maintenance.resetAllApplicationData(payrollClient), (error) => {
    assert.match(
      error.message,
      /Reset Payroll berhenti pada tabel payroll_input: permission denied/,
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(error.clearedTables.inventory)),
      JSON.parse(JSON.stringify(RPMaintenanceRepository.RESET_TABLES)),
    );
    assert.deepEqual(JSON.parse(JSON.stringify(error.clearedTables.payroll)), [
      'payroll_bayar',
      'payroll_pinjaman',
    ]);
    return true;
  });
});

test('maintenance reset does not delete Inventory when Payroll connection is unavailable', async () => {
  let inventoryDeletes = 0;
  const { RPMaintenanceRepository } = loadBrowserModule('js/data/maintenance-repository.js');
  const maintenance = RPMaintenanceRepository.create({
    writes: {
      removeWhere: async () => {
        inventoryDeletes += 1;
        return { error: null };
      },
    },
    rpc: async () => null,
  });

  await assert.rejects(maintenance.resetAllApplicationData(null), /Tidak ada tabel yang dihapus/);
  assert.equal(inventoryDeletes, 0);
});

test('stock calculator applies input, return, packing, and transaction signs', () => {
  const { RPStockCalculator } = loadBrowserModule('js/domain/stock-calculator.js');
  const calculator = RPStockCalculator.create({
    masterData: { brand: [{ id: 7, nama: 'Radja' }] },
    appData: {
      riwayatInput: [
        {
          brand: 'RADJA',
          model: 'Kaos',
          mode: 'masuk',
          items: [{ warna: 'Hitam', ukuran: 'M', qty: 10 }],
        },
        {
          brand: 'Radja',
          model: 'Kaos',
          mode: 'retur',
          items: [{ warna: 'Hitam', ukuran: 'M', qty: 2 }],
        },
      ],
      riwayatTransaksi: [
        { brand: 'radja', model: 'Kaos', items: [{ warna: 'Hitam', ukuran: 'M', qty: 3 }] },
      ],
    },
  });

  assert.equal(calculator.item('kaos', 'hitam', 'm', 'radja'), 5);
  assert.equal(calculator.brand(7)['KAOS||HITAM||M'], 5);
  assert.equal(calculator.allBrands()[0].total, 5);
});

test('stock calculator counts models that have any positive-stock variant', () => {
  const { RPStockCalculator } = loadBrowserModule('js/domain/stock-calculator.js');
  const calculator = RPStockCalculator.create({
    masterData: { brand: [{ id: 7, nama: 'Radja' }] },
    appData: {
      riwayatInput: [
        {
          brand: 'Radja',
          model: 'Stok Ada',
          mode: 'masuk',
          items: [{ warna: 'Hitam', ukuran: 'M', qty: 6 }],
        },
        {
          brand: 'Radja',
          model: 'Retur Saja',
          mode: 'retur',
          items: [{ warna: 'Hitam', ukuran: 'M', qty: 2 }],
        },
        {
          brand: 'Radja',
          model: 'Packing Saja',
          mode: 'packing',
          items: [{ warna: 'Hitam', ukuran: 'M', qty: 1 }],
        },
        {
          brand: 'Radja',
          model: 'Habis',
          mode: 'masuk',
          items: [{ warna: 'Hitam', ukuran: 'M', qty: 4 }],
        },
        {
          brand: 'Radja',
          model: 'Habis',
          mode: 'masuk',
          items: [{ warna: 'Hitam', ukuran: 'L', qty: 3 }],
        },
        {
          brand: 'Radja',
          model: 'Sebagian',
          mode: 'masuk',
          items: [{ warna: 'Hitam', ukuran: 'M', qty: 5 }],
        },
        {
          brand: 'Radja',
          model: 'Sebagian',
          mode: 'masuk',
          items: [{ warna: 'Hitam', ukuran: 'L', qty: 1 }],
        },
      ],
      riwayatTransaksi: [
        { brand: 'Radja', model: 'Habis', items: [{ warna: 'Hitam', ukuran: 'M', qty: 4 }] },
        { brand: 'Radja', model: 'Habis', items: [{ warna: 'Hitam', ukuran: 'L', qty: 3 }] },
        { brand: 'Radja', model: 'Sebagian', items: [{ warna: 'Hitam', ukuran: 'L', qty: 4 }] },
      ],
    },
  });

  assert.equal(calculator.allBrands()[0].modelCount, 2);
});

test('storage adapter falls back safely and serializes JSON values', () => {
  const values = new Map();
  const context = {
    window: {
      localStorage: {
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, value),
      },
    },
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/core/storage.js'), 'utf8'),
    context,
    { filename: 'js/core/storage.js' },
  );

  assert.equal(context.window.RPStorage.get('missing', 'fallback'), 'fallback');
  assert.equal(context.window.RPStorage.setJson('preferences', { compact: true }), true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.window.RPStorage.getJson('preferences', {}))),
    { compact: true },
  );
});

test('app state exposes a stable, resettable state boundary', () => {
  const { RPAppState } = loadBrowserModule('js/core/app-state.js');
  const state = RPAppState.create();
  state.masterData.brand.push({ id: 1, nama: 'Radja' });
  state.appData.riwayatTransaksi.push({ id: 10 });
  state.reset();

  assert.equal(state.masterData.brand.length, 0);
  assert.equal(state.appData.riwayatTransaksi.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(RPAppState.MASTER_KEYS)), [
    'vendor',
    'brand',
    'model',
    'warna',
    'ukuran',
  ]);
});

test('DOM helpers tolerate missing elements and update existing nodes', () => {
  const nodes = new Map([['status', { textContent: '', style: {} }]]);
  const context = {
    window: {},
    document: {
      querySelector: () => null,
      getElementById: (id) => nodes.get(id) || null,
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js/ui/dom.js'), 'utf8'), context, {
    filename: 'js/ui/dom.js',
  });

  context.window.RPDom.setText('status', 'READY');
  context.window.RPDom.setVisible('status', false);
  assert.equal(nodes.get('status').textContent, 'READY');
  assert.equal(nodes.get('status').style.display, 'none');
  assert.equal(context.window.RPDom.byId('missing'), null);
});

test('stock service creates calculators from the latest snapshot', () => {
  const context = loadBrowserModule('js/domain/stock-calculator.js');
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/features/stock/stock-service.js'), 'utf8'),
    { window: context },
    { filename: 'js/features/stock/stock-service.js' },
  );
  const snapshot = {
    masterData: { brand: [{ id: 1, nama: 'A' }] },
    appData: { riwayatInput: [], riwayatTransaksi: [] },
  };
  const service = context.RPStockService.create(() => snapshot);
  assert.equal(service.item('M', 'H', 'L', 'A'), 0);
  assert.equal(service.allBrands()[0].total, 0);
});

test('stock service maps server aggregates by brand', () => {
  const context = loadBrowserModule('js/domain/stock-calculator.js');
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/features/stock/stock-service.js'), 'utf8'),
    { window: context },
    { filename: 'js/features/stock/stock-service.js' },
  );
  const serverMap = new Map([
    ['RADJA||KAOS||HITAM||M', 4],
    ['RADJA||KAOS||PUTIH||M', -1],
    ['LAIN||TOPI||HITAM||L', 8],
  ]);
  const brands = [
    { id: 1, nama: 'Radja' },
    { id: 2, nama: 'Lain' },
  ];
  const radja = context.RPStockService.brandFromServerMap(serverMap, brands, 1);
  const totals = context.RPStockService.allBrandsFromServerMap(serverMap, brands);

  assert.equal(radja['KAOS||HITAM||M'], 4);
  assert.equal(totals[0].total, 3);
  assert.equal(totals[0].modelCount, 1);
});

test('stock service counts server models with any positive-stock variant', () => {
  const context = loadBrowserModule('js/domain/stock-calculator.js');
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/features/stock/stock-service.js'), 'utf8'),
    { window: context },
    { filename: 'js/features/stock/stock-service.js' },
  );
  const serverMap = new Map([
    ['RADJA||STOK ADA||HITAM||M', 5],
    ['RADJA||HABIS||HITAM||M', 0],
    ['RADJA||SEBAGIAN||HITAM||M', 5],
    ['RADJA||SEBAGIAN||HITAM||L', -3],
    ['RADJA||RETUR SAJA||HITAM||M', -2],
  ]);
  const totals = context.RPStockService.allBrandsFromServerMap(serverMap, [
    { id: 1, nama: 'Radja' },
  ]);

  assert.equal(totals[0].modelCount, 2);
});

test('stock service calculates dashboard totals locally and from RPC data', () => {
  const context = loadBrowserModule('js/domain/stock-calculator.js');
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/features/stock/stock-service.js'), 'utf8'),
    { window: context },
    { filename: 'js/features/stock/stock-service.js' },
  );
  const snapshot = {
    appData: {
      riwayatInput: [
        { model: 'Kaos', mode: 'masuk', items: [{ qty: 5 }] },
        { model: 'Kaos', mode: 'retur', items: [{ qty: 1 }] },
        { model: 'Habis', mode: 'masuk', items: [{ qty: 2 }] },
        { model: 'Retur Saja', mode: 'retur', items: [{ qty: 1 }] },
      ],
      riwayatTransaksi: [
        { model: 'Kaos', items: [{ qty: 2 }] },
        { model: 'Habis', items: [{ qty: 2 }] },
      ],
    },
  };
  assert.deepEqual(JSON.parse(JSON.stringify(context.RPStockService.dashboardTotals(snapshot))), {
    masuk: 7,
    retur: 2,
    keluar: 4,
    modelCount: 1,
  });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        context.RPStockService.dashboardTotals(snapshot, {
          masuk: 10,
          retur: 2,
          keluar: 4,
          totalModel: 3,
        }),
      ),
    ),
    { masuk: 10, retur: 2, keluar: 4, modelCount: 1 },
  );
});

test('stock view builds stable brand and vendor view models', () => {
  const context = loadBrowserModule('js/domain/stock-calculator.js');
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/domain/transaction-rules.js'), 'utf8'),
    { window: context },
    { filename: 'js/domain/transaction-rules.js' },
  );
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/features/stock/stock-view.js'), 'utf8'),
    { window: context },
    { filename: 'js/features/stock/stock-view.js' },
  );
  const brands = context.RPStockView.visibleBrands([
    { id: 1, nama: 'Zeta', total: 4 },
    { id: 2, nama: 'Alpha', total: 4 },
    { id: 3, nama: 'Kosong', total: 0 },
  ]);
  const vendors = context.RPStockView.vendorSummary([
    { vendor: 'B', status: 'lunas', harga: 10, items: [{ qty: 2 }] },
    { vendor: 'A', status: 'credit', harga: 20, items: [{ qty: 1 }] },
  ]);

  assert.deepEqual(JSON.parse(JSON.stringify(brands.map((brand) => brand.nama))), [
    'Alpha',
    'Zeta',
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(vendors.map((vendor) => vendor.nama))), ['A', 'B']);
  assert.equal(vendors[1].lunasNominal, 20);
});

test('transaction rules normalize quantity and monetary totals', () => {
  const { RPTransactionRules } = loadBrowserModule('js/domain/transaction-rules.js');
  const transaction = { status: 'credit', harga: '12500', items: [{ qty: 2 }, { qty: '3' }] };

  assert.equal(RPTransactionRules.quantity(transaction), 5);
  assert.equal(RPTransactionRules.total(transaction), 62500);
  assert.equal(RPTransactionRules.isCredit(transaction), true);
  assert.equal(RPTransactionRules.isSettled(transaction), false);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        RPTransactionRules.mergeItems([
          { warna: 'Hitam', ukuran: 'M', qty: 2 },
          { warna: ' Hitam ', ukuran: 'M', qty: '3' },
        ]),
      ),
    ),
    [{ warna: 'Hitam', ukuran: 'M', qty: 5 }],
  );
});

test('transaction view groups vendors and calculates metrics', async () => {
  const context = loadBrowserModule('js/domain/transaction-rules.js');
  global.window = context;
  const { mountFeature } = await import(
    pathToFileURL(path.join(__dirname, '..', 'js/features/transactions/transaction-view.lazy.mjs'))
      .href
  );
  const view = mountFeature();
  const transactions = [
    { vendor: 'A', status: 'credit', harga: 100, items: [{ qty: 2 }] },
    { vendor: 'A', status: 'lunas', harga: 50, items: [{ qty: 1 }] },
    { vendor: 'B', status: 'credit', harga: 25, items: [{ qty: 4 }] },
  ];
  const groups = view.groupByVendor(transactions);
  const metrics = view.metrics(groups.A);

  assert.equal(groups.A.length, 2);
  assert.equal(groups.B.length, 1);
  assert.equal(metrics.totalNominal, 250);
  assert.equal(metrics.creditNominal, 200);
  assert.equal(metrics.settledCount, 1);
  delete global.window;
});

test('payment rules calculate paid amount, outstanding balance, and progress', () => {
  const context = loadBrowserModule('js/domain/transaction-rules.js');
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/domain/payment-rules.js'), 'utf8'),
    { window: context },
    { filename: 'js/domain/payment-rules.js' },
  );
  const transaction = { harga: 100, items: [{ qty: 5 }] };
  const payments = [{ jumlah: 100 }, { jumlah: '150' }];

  assert.equal(context.RPPaymentRules.paidAmount(payments), 250);
  assert.equal(context.RPPaymentRules.outstanding(transaction, payments), 250);
  assert.equal(context.RPPaymentRules.progress(transaction, payments), 50);
});

test('master rules normalize and validate master-data input', () => {
  const { RPMasterRules } = loadBrowserModule('js/domain/master-rules.js');
  const rows = [{ id: 1, nama: 'Radja' }];

  assert.deepEqual(
    JSON.parse(JSON.stringify(RPMasterRules.validateName('  Brand Baru  ', 'Brand'))),
    {
      valid: true,
      value: 'Brand Baru',
    },
  );
  assert.equal(RPMasterRules.validateName('   ', 'Brand').valid, false);
  assert.equal(RPMasterRules.isDuplicate(rows, ' radja '), true);
  assert.equal(
    RPMasterRules.isDuplicate(rows, 'radja', (row) => row.nama, 1),
    false,
  );
  assert.equal(RPMasterRules.parseMoney('12.9'), 12);
  assert.equal(RPMasterRules.parseMoney('Rp 1.234.567'), 1234567);
  assert.equal(RPMasterRules.parseMoney('-5'), 0);
});

test('master repository facade delegates master queries consistently', async () => {
  const calls = [];
  const repository = {
    writes: {
      update: async (...args) => {
        calls.push(['update', ...args]);
        return { error: null };
      },
      updateWhere: async (...args) => {
        calls.push(['updateWhere', ...args]);
        return { error: null };
      },
    },
    exists: async (...args) => {
      calls.push(['exists', ...args]);
      return false;
    },
    master: {
      vendor: async () => {
        calls.push('vendor');
        return [];
      },
      brand: async () => {
        calls.push('brand');
        return [];
      },
      model: async () => {
        calls.push('model');
        return [];
      },
      warna: async () => {
        calls.push('warna');
        return [];
      },
      ukuran: async () => {
        calls.push('ukuran');
        return [];
      },
      pengaturan: async () => {
        calls.push('settings');
        return [];
      },
    },
  };
  const context = loadBrowserModule('js/data/master-repository.js');
  const facade = context.RPMasterRepository.create(repository);
  await facade.all();
  await facade.settings();
  const brandFilters = [{ column: 'brand', value: 'OLD' }];
  await facade.update('brand', { nama: 'NEW' }, 7);
  await facade.updateWhere('transaksi', { brand: 'NEW' }, brandFilters);
  await facade.exists('transaksi', brandFilters);

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    'vendor',
    'brand',
    'model',
    'warna',
    'ukuran',
    'settings',
    ['update', 'brand', { nama: 'NEW' }, 'id', 7],
    ['updateWhere', 'transaksi', { brand: 'NEW' }, brandFilters],
    ['exists', 'transaksi', brandFilters],
  ]);
});

test('expense rules normalize source, amounts, totals, and filters', () => {
  const { RPExpenseRules } = loadBrowserModule('js/domain/expense-rules.js');
  const expenses = [
    { sumber: 'admin', nominal: '1000' },
    { sumber: 'OWNER', nominal: 2500 },
    { nominal: null },
  ];
  const totals = RPExpenseRules.totals(expenses);

  assert.equal(RPExpenseRules.sourceOf(expenses[2]), 'ADMIN');
  assert.equal(totals.total, 3500);
  assert.equal(totals.ADMIN, 1000);
  assert.equal(totals.OWNER, 2500);
  assert.equal(RPExpenseRules.filterBySource(expenses, 'owner').length, 1);
  assert.equal(RPExpenseRules.filterBySource(expenses, 'semua').length, 3);
});

test('input rules normalize modes and calculate stock deltas', () => {
  const { RPInputRules } = loadBrowserModule('js/domain/input-rules.js');

  assert.equal(RPInputRules.normalizeMode('retur'), 'retur');
  assert.equal(RPInputRules.normalizeMode('unknown'), 'masuk');
  assert.equal(RPInputRules.quantity('-3'), 0);
  assert.equal(RPInputRules.quantity('4.8'), 4);
  assert.equal(RPInputRules.stockDelta('masuk', 4), 4);
  assert.equal(RPInputRules.stockDelta('packing', 4), -4);
});

test('transaction repository verifies stock through centralized data access', async () => {
  const context = loadBrowserModule('js/domain/input-rules.js');
  const rowsByTable = {
    riwayat_input_item: [
      { qty: 10, riwayat_input: { mode: 'masuk', model: 'Kaos', brand: 'Radja' } },
    ],
    transaksi_item: [{ qty: 3, transaksi: { model: 'Kaos', brand: 'Radja' } }],
  };
  const client = {
    from(table) {
      const result = { data: rowsByTable[table], error: null };
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        then(resolve, reject) {
          return Promise.resolve(result).then(resolve, reject);
        },
      };
    },
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '..', 'js/data/transaction-repository.js'), 'utf8'),
    { window: context },
    { filename: 'js/data/transaction-repository.js' },
  );

  const repository = context.RPTransactionRepository.create(client);
  assert.equal(await repository.stockForVariant('Kaos', 'Radja', 'Hitam', 'M'), 7);
});

test('maintenance repository batches restore data and delegates cleanup', async () => {
  const calls = [];
  const repository = {
    writes: {
      removeWhere: async (table) => {
        calls.push(`clear:${table}`);
        return { error: null };
      },
      insertRaw: async (table, rows) => {
        calls.push(`insert:${table}:${rows.length}`);
        return { error: null };
      },
      upsert: async () => ({ error: null }),
    },
    rpc: async (name) => {
      calls.push(name);
      return null;
    },
  };
  const context = loadBrowserModule('js/data/maintenance-repository.js');
  const maintenance = context.RPMaintenanceRepository.create(repository);
  await maintenance.clearForRestore();
  await maintenance.insertBatch('brand', [{ id: 1 }, { id: 2 }], 1);
  await maintenance.syncSequences();

  assert.equal(calls.filter((call) => call.startsWith('clear:')).length, 10);
  assert.equal(calls.includes('insert:brand:1'), true);
  assert.equal(calls.includes('fix_id_sequences'), true);
});

test('maintenance repository sends legacy restore as one atomic RPC call', async () => {
  const calls = [];
  const repository = {
    writes: {},
    rpc: async (name, params) => {
      calls.push({ name, params });
      return { riwayat_input_item: 4 };
    },
  };
  const context = loadBrowserModule('js/data/maintenance-repository.js');
  const maintenance = context.RPMaintenanceRepository.create(repository);
  const payload = { riwayat_input_item: [{ id: 1 }, { id: 2 }] };

  const result = await maintenance.restoreLegacyInventory(payload, true);

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      name: 'rp_restore_legacy_inventory',
      params: { p_payload: payload, p_migrate_catalog: true },
    },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { riwayat_input_item: 4 });
});

test('inventory repository removes corrupt input details before headers', async () => {
  const calls = [];
  const repository = {
    writes: {
      removeWhere: async (table) => {
        calls.push(table);
        return { error: null };
      },
    },
  };
  const context = loadBrowserModule('js/data/inventory-repository.js');
  const inventory = context.RPInventoryRepository.create(repository);
  await inventory.removeCorruptInputs([1, 2]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), ['riwayat_input_item', 'riwayat_input']);
});

test('input repository exposes header, item, update, and rollback operations', async () => {
  const calls = [];
  const repository = {
    writes: {
      insert: async (table, payload, single) => {
        calls.push(`insert:${table}:${Boolean(single)}`);
        return { data: { id: 1 }, error: null };
      },
      update: async (table) => {
        calls.push(`update:${table}`);
        return { error: null };
      },
      remove: async (table) => {
        calls.push(`remove:${table}`);
        return { error: null };
      },
      removeWhere: async (table) => {
        calls.push(`removeWhere:${table}`);
        return { error: null };
      },
    },
  };
  const context = loadBrowserModule('js/data/input-repository.js');
  const input = context.RPInputRepository.create(repository);
  await input.insertHeader({ mode: 'masuk' });
  await input.insertItems([{ qty: 1 }]);
  await input.updateItem(1, { qty: 2 });
  await input.removeHeader(1);

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    'insert:riwayat_input:true',
    'insert:riwayat_input_item:false',
    'update:riwayat_input_item',
    'remove:riwayat_input',
  ]);
});

test('expense repository centralizes list, photo, insert, and remove operations', async () => {
  const calls = [];
  const repository = {
    expenses: {
      list: async () => {
        calls.push('list');
        return [];
      },
    },
    one: async () => {
      calls.push('photo');
      return null;
    },
    writes: {
      insert: async () => {
        calls.push('insert');
        return { error: null };
      },
      remove: async () => {
        calls.push('remove');
        return { error: null };
      },
    },
  };
  const context = loadBrowserModule('js/data/expense-repository.js');
  const expense = context.RPExpenseRepository.create(repository);
  await expense.list('*');
  await expense.findPhoto(1);
  await expense.insert({ nominal: 10 });
  await expense.remove(1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), ['list', 'photo', 'insert', 'remove']);
});

test('realtime config keeps tables and data groups aligned', () => {
  const { RPRealtimeConfig } = loadBrowserModule('js/integrations/realtime-config.js');
  assert.equal(RPRealtimeConfig.tables.includes('transaksi_item'), true);
  assert.equal(RPRealtimeConfig.groups.transaksi_item, 'transaksi');
  assert.equal(RPRealtimeConfig.groups.riwayat_input_item, 'riwayatInput');
  assert.equal(RPRealtimeConfig.tables.includes('produksi_batch'), false);
  assert.equal(RPRealtimeConfig.groups.produksi_batch, 'packingStock');
  assert.deepEqual(JSON.parse(JSON.stringify(RPRealtimeConfig.packingStockSubscription)), {
    event: 'UPDATE',
    schema: 'public',
    table: 'produksi_batch',
    filter: 'status=eq.packing',
  });

  const inventoryHtml = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.match(
    inventoryHtml,
    /packingStock:\s*\{ fetch: fetchRiwayatInputData, render: \(\) => \{ renderStokDashboard\(\); \} \}/,
  );
  assert.match(
    inventoryHtml,
    /if \(groupsToProcess\.includes\('riwayatInput'\) && groupsToProcess\.includes\('packingStock'\)\)/,
  );
});
