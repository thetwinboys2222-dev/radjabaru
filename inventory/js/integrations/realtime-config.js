/* Radja Production - realtime channel configuration */
(function (global) {
    'use strict';

    const tables = [
        'vendor',
        'brand',
        'model',
        'warna',
        'ukuran',
        'pengaturan',
        'riwayat_input',
        'riwayat_input_item',
        'transaksi',
        'transaksi_item',
        'pelunasan',
        'beban_operasional',
    ];

    const groups = {
        vendor: 'vendor',
        brand: 'brand',
        model: 'model',
        warna: 'warna',
        ukuran: 'ukuran',
        pengaturan: 'pengaturan',
        riwayat_input: 'riwayatInput',
        riwayat_input_item: 'riwayatInput',
        transaksi: 'transaksi',
        transaksi_item: 'transaksi',
        pelunasan: 'pelunasan',
        bayar_sebagian: 'bayarSebagian',
        beban_operasional: 'bebanOperasional',
        produksi_batch: 'packingStock',
    };

    const packingStockSubscription = {
        event: 'UPDATE',
        schema: 'public',
        table: 'produksi_batch',
        filter: 'status=eq.packing',
    };

    global.RPRealtimeConfig = { tables, groups, packingStockSubscription };
})(window);
