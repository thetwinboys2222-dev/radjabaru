/* Radja Production - transaction-specific data access */
(function (global) {
    'use strict';

    function create(client) {
        if (!client) throw new TypeError('Transaction repository membutuhkan Supabase client.');

        async function stockForVariant(model, brand, warna, ukuran) {
            const [inputResult, transactionResult] = await Promise.all([
                client
                    .from('riwayat_input_item')
                    .select('qty, riwayat_input!inner(mode, model, brand)')
                    .eq('warna', warna)
                    .eq('ukuran', ukuran)
                    .eq('riwayat_input.brand', brand),
                client
                    .from('transaksi_item')
                    .select('qty, transaksi!inner(model, brand)')
                    .eq('warna', warna)
                    .eq('ukuran', ukuran)
                    .eq('transaksi.brand', brand),
            ]);
            if (inputResult.error) throw inputResult.error;
            if (transactionResult.error) throw transactionResult.error;

            let stock = 0;
            (inputResult.data || []).forEach((row) => {
                if (row.riwayat_input?.model !== model || row.riwayat_input?.brand !== brand)
                    return;
                stock += global.RPInputRules.stockDelta(row.riwayat_input.mode, row.qty);
            });
            (transactionResult.data || []).forEach((row) => {
                if (row.transaksi?.model === model && row.transaksi?.brand === brand) {
                    stock -= Number(row.qty) || 0;
                }
            });
            return stock;
        }

        return {
            stockForVariant,
            listHeadersByOrder: (orderCode) =>
                client.from('transaksi').select('id,brand,model').eq('order_code', orderCode),
            insertOrderHeader: (payload) =>
                client.from('transaksi').insert(payload).select('id,brand,model').single(),
            listItems: (transaksiId) =>
                client
                    .from('transaksi_item')
                    .select('id,warna,ukuran,qty')
                    .eq('transaksi_id', transaksiId),
            updateItem: (id, values) => client.from('transaksi_item').update(values).eq('id', id),
            updateItemByVariant: (transaksiId, warna, ukuran, values) =>
                client
                    .from('transaksi_item')
                    .update(values)
                    .eq('transaksi_id', transaksiId)
                    .eq('warna', warna)
                    .eq('ukuran', ukuran),
            insertItem: (payload) => client.from('transaksi_item').insert(payload),
            removeItem: (id) => client.from('transaksi_item').delete().eq('id', id),
            removeItemByVariant: (transaksiId, warna, ukuran) =>
                client
                    .from('transaksi_item')
                    .delete()
                    .eq('transaksi_id', transaksiId)
                    .eq('warna', warna)
                    .eq('ukuran', ukuran),
            removeItems: (transaksiId) =>
                client.from('transaksi_item').delete().eq('transaksi_id', transaksiId),
            removeHeader: (id) => client.from('transaksi').delete().eq('id', id),
            updateStatus: (id, status) => client.from('transaksi').update({ status }).eq('id', id),
            removeCorrupt: async (ids) => {
                let result = await client.from('transaksi_item').delete().in('transaksi_id', ids);
                if (result.error) return result;
                return client.from('transaksi').delete().in('id', ids);
            },
            insert: (payload) => client.from('transaksi').insert(payload).select().single(),
            insertItems: (payload) => client.from('transaksi_item').insert(payload).select(),
        };
    }

    global.RPTransactionRepository = { create };
})(window);
