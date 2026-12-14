const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const inventoryHtml = fs.readFileSync(path.join(__dirname, '..', 'inventory/index.html'), 'utf8');
const pesananApp = fs.readFileSync(path.join(__dirname, '..', 'Pesanan/js/app.js'), 'utf8');
const migration = fs.readFileSync(
  path.join(
    __dirname,
    '..',
    'supabase/migrations/20261214130000_atomic_order_inventory_confirmation.sql',
  ),
  'utf8',
);

function loadExternalRepository(client) {
  const context = { window: {} };
  vm.runInNewContext(
    fs.readFileSync(
      path.join(__dirname, '..', 'inventory/js/integrations/external-repository.js'),
      'utf8',
    ),
    context,
  );
  return context.window.RPExternalRepository.create(client);
}

test('checkout tidak memotong stok Inventory', () => {
  assert.match(pesananApp, /async function syncStokKeluarPesanan[\s\S]*?return true;/);
  assert.match(pesananApp, /Checkout hanya membuat antrean pesanan; tidak ada transaksi Inventory/);
  assert.doesNotMatch(pesananApp.slice(2511, 2636), /syncStokKeluarPesanan\(/);
});

test('edit lalu simpan hanya mengubah draft produksi_orders dan tidak mengurangi stok', () => {
  const saveSection = inventoryHtml.slice(
    inventoryHtml.indexOf('async function simpanEditPesanan'),
    inventoryHtml.indexOf('// Event delegation pada wrapper list'),
  );
  assert.match(saveSection, /externalRepository\.pesanan\.updateItems\(orderCode, items\)/);
  assert.doesNotMatch(
    saveSection.slice(0, saveSection.indexOf('if (lanjutKonfirmasi)')),
    /transaksi_item|rp_confirm_pesanan_inventory/,
  );
});

test('STOK AMAN memakai satu RPC atomic dan meneruskan payload item', async () => {
  const calls = [];
  const client = {
    rpc(name, params) {
      calls.push({ name, params });
      return Promise.resolve({ data: [{ order_id: 7, stage: 1 }], error: null });
    },
  };
  const repository = loadExternalRepository(client);
  const items = [{ brand: 'Radja', name: 'Kaos', warna: 'Hitam', ukuran: 'M', qty: 2 }];
  const result = await repository.pesanan.confirmInventoryAtomically('TRX-1', items);
  assert.deepEqual(result.data, [{ order_id: 7, stage: 1 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      name: 'rp_confirm_pesanan_inventory',
      params: { p_order_code: 'TRX-1', p_items: items },
    },
  ]);
});

test('kegagalan di tengah konfirmasi dijamin rollback oleh satu fungsi PostgreSQL', () => {
  assert.match(migration, /create or replace function public\.rp_confirm_pesanan_inventory/);
  assert.match(migration, /update public\.produksi_orders[\s\S]*?set items = p_items/);
  assert.match(migration, /delete from public\.transaksi_item/);
  assert.match(migration, /set stage = 1/);
  assert.match(migration, /PostgreSQL otomatis me-rollback seluruh langkah/);
  assert.doesNotMatch(
    inventoryHtml.slice(
      inventoryHtml.indexOf("if (action === 'konfirmasi-final')"),
      inventoryHtml.indexOf('// Delegasi dipasang'),
    ),
    /_syncPesananItemsToTransaksi\(/,
  );
});

test('edit transaksi menjaga produksi_orders.items dan Inventory tetap konsisten', () => {
  assert.match(inventoryHtml, /confirmInventoryAtomically\(/);
  assert.match(migration, /set items = p_items/);
  assert.match(migration, /from public\.transaksi_item/);
  assert.match(migration, /where t\.order_code = p_order_code/);
});

test('konfirmasi ulang ditolak dan tidak dapat menggandakan transaksi', () => {
  assert.match(migration, /if v_order\.stage <> 0 then raise exception 'ORDER_ALREADY_CONFIRMED'/);
  assert.match(migration, /for update/);
  assert.match(migration, /delete from public\.transaksi_item where transaksi_id = v_header\.id/);
});
