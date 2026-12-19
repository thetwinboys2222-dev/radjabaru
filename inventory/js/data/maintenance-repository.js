/* Radja Production - backup/restore data access */
(function (global) {
    'use strict';

    const RESTORE_TABLES = [
        'pelunasan',
        'transaksi_item',
        'transaksi',
        'riwayat_input_item',
        'riwayat_input',
        'model',
        'brand',
        'vendor',
        'warna',
        'ukuran',
    ];

    function create(repository) {
        if (!repository?.writes || typeof repository.rpc !== 'function')
            throw new TypeError('Maintenance repository membutuhkan data repository.');

        const maintenanceOperation = (operation) => {
            if (typeof repository.edgeFunction === 'function') {
                return repository.edgeFunction('radja-access', {
                    project: 'inventory',
                    action: 'maintenance',
                    operation,
                });
            }
            // Unit-test seam only; the production repository always provides edgeFunction.
            return repository.rpc(
                operation === 'reset-linked-claims' ? 'rp_reset_linked_claims' : 'fix_id_sequences',
            );
        };

        async function clearForRestore() {
            for (const table of RESTORE_TABLES) {
                const { error } = await repository.writes.removeWhere(table, [
                    { column: 'id', op: 'neq', value: 0 },
                ]);
                if (error) throw error;
            }
        }

        async function insertBatch(table, rows, chunkSize = 100) {
            if (!rows?.length) return;
            for (let index = 0; index < rows.length; index += chunkSize) {
                const { error } = await repository.writes.insertRaw(
                    table,
                    rows.slice(index, index + chunkSize),
                );
                if (error) throw new Error(`Gagal insert ${table}: ${error.message}`);
            }
        }

        function replaceLegacyInventoryAndPesanan(payload, apply = false) {
            return repository.rpc('rp_replace_legacy_inventory_pesanan', {
                p_payload: payload,
                p_apply: Boolean(apply),
            });
        }

        function restoreLegacyInventory(payload, migrateCatalog = false) {
            return repository.rpc('rp_restore_legacy_inventory', {
                p_payload: payload,
                p_migrate_catalog: Boolean(migrateCatalog),
            });
        }

        return {
            clearForRestore,
            insertBatch,
            replaceLegacyInventoryAndPesanan,
            restoreLegacyInventory,
            upsertSettings: (rows) =>
                repository.writes.upsert('pengaturan', rows, { onConflict: 'key' }),
            syncSequences: () => maintenanceOperation('sync-sequences'),
        };
    }

    global.RPMaintenanceRepository = {
        create,
        RESTORE_TABLES: [...RESTORE_TABLES],
    };
})(window);
