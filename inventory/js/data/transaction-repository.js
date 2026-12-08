/* Radja Production - transaction-specific data access */
(function (global) {
    'use strict';

    function create(client) {
        if (!client) throw new TypeError('Transaction repository membutuhkan Supabase client.');

        async function stockForVariant(model, brand, warna, ukuran) {
            const [inputResult, transactionResult] = await Promise.all([
                client.from('riwayat_input_item')
                    .select('qty, riwayat_input!inner(mode, model, brand)')
                    .eq('warna', warna)
                    .eq('ukuran', ukuran)
                    .eq('riwayat_input.brand', brand),
                client.from('transaksi_item')
                    .select('qty, transaksi!inner(model, brand)')
                    .eq('warna', warna)
                    .eq('ukuran', ukuran)
                    .eq('transaksi.brand', brand),
            ]);
            if (inputResult.error) throw inputResult.error;
            if (transactionResult.error) throw transactionResult.error;

            let stock = 0;
            (inputResult.data || []).forEach(row => {
                if (row.riwayat_input?.model !== model || row.riwayat_input?.brand !== brand) return;
                stock += global.RPInputRules.stockDelta(row.riwayat_input.mode, row.qty);
            });
            (transactionResult.data || []).forEach(row => {
                if (row.transaksi?.model === model && row.transaksi?.brand === brand) {
                    stock -= Number(row.qty) || 0;
                }
            });
            return stock;
        }

        return { stockForVariant };
    }

    global.RPTransactionRepository = { create };
})(window);
