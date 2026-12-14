/* Radja Production - repositories for external integrations */
(function (global) {
    'use strict';

    function create(client, tables) {
        if (!client) throw new Error('Supabase client belum tersedia.');
        const pesananTable = tables?.pesanan || 'produksi_orders';

        return {
            pesanan: {
                setPaymentStatus: (orderCode, status) =>
                    client
                        .from(pesananTable)
                        .update({ status_bayar: status })
                        .eq('order_code', orderCode),
                confirmInventoryAtomically: (orderCode, items) =>
                    client.rpc('rp_confirm_pesanan_inventory', {
                        p_order_code: orderCode,
                        p_items: items || [],
                    }),
                markPrepared: (orderCode) =>
                    client
                        .from(pesananTable)
                        .update({ disiapkan_selesai: true })
                        .eq('order_code', orderCode),
                listWaiting: () =>
                    client
                        .from(pesananTable)
                        .select('id, order_code, disiapkan_selesai')
                        .eq('stage', 0)
                        .or('disiapkan_selesai.eq.false,disiapkan_selesai.is.null'),
                listWaitingWithStage: () =>
                    client
                        .from(pesananTable)
                        .select('id, order_code, stage, disiapkan_selesai')
                        .eq('stage', 0)
                        .or('disiapkan_selesai.eq.false,disiapkan_selesai.is.null'),
                listActiveOrders: () =>
                    client
                        .from(pesananTable)
                        .select(
                            'order_code, items, note, stage, created_at, disiapkan_selesai, priority_items',
                        )
                        .eq('stage', 0)
                        .order('created_at', { ascending: false }),
                updateItems: (orderCode, items) =>
                    client.from(pesananTable).update({ items }).eq('order_code', orderCode),
            },
            fcm: {
                upsertToken: (payload) =>
                    client.from('fcm_tokens').upsert(payload, { onConflict: 'token' }),
            },
            produksi: {
                removeBatch: (batchCode) =>
                    client.from('produksi_batch').delete().eq('batch_code', batchCode),
                upsertProductMetadata: (models) =>
                    client.from('pesanan_produk_meta').upsert(
                        models.map((model) => ({ model_id: model.id, aktif: false })),
                        { onConflict: 'model_id' },
                    ),
            },
        };
    }

    global.RPExternalRepository = { create };
})(window);
