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

    const RESET_TABLES = [
        {
            table: 'produksi_batch_linked_claim',
            primaryKey: 'request_id',
            resetOperation: 'reset-linked-claims',
        },
        { table: 'produksi_jahit_log', primaryKey: 'id' },
        { table: 'produksi_batch_item', primaryKey: 'id' },
        { table: 'produksi_batch', primaryKey: 'id' },
        { table: 'produksi_orders', primaryKey: 'id' },
        { table: 'pelunasan', primaryKey: 'id' },
        { table: 'transaksi_item', primaryKey: 'id' },
        { table: 'transaksi', primaryKey: 'id' },
        { table: 'riwayat_input_item', primaryKey: 'id' },
        { table: 'riwayat_input', primaryKey: 'id' },
        { table: 'bayar_sebagian', primaryKey: 'id' },
        { table: 'beban_operasional', primaryKey: 'id' },
        { table: 'pesanan_produk_meta', primaryKey: 'model_id' },
        { table: 'model', primaryKey: 'id' },
        { table: 'brand', primaryKey: 'id' },
        { table: 'vendor', primaryKey: 'id' },
        { table: 'warna', primaryKey: 'id' },
        { table: 'ukuran', primaryKey: 'id' },
        { table: 'pengaturan', primaryKey: 'id' },
    ];

    const PAYROLL_RESET_TABLES = [
        'payroll_bayar',
        'payroll_pinjaman',
        'payroll_input',
        'tambahan',
        'payroll_harga',
        'payroll_master',
    ];

    function errorText(error) {
        return (error && error.message) || 'gagal menghapus data.';
    }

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

        async function resetAllApplicationData(payrollClient) {
            const clearedTables = { inventory: [], payroll: [] };
            if (!payrollClient || typeof payrollClient.from !== 'function') {
                const error = new Error(
                    'Koneksi database Payroll belum tersedia. Tidak ada tabel yang dihapus.',
                );
                error.clearedTables = clearedTables;
                throw error;
            }

            try {
                for (const entry of RESET_TABLES) {
                    try {
                        const result = entry.resetOperation
                            ? await maintenanceOperation(entry.resetOperation)
                            : await repository.writes.removeWhere(entry.table, [
                                  { column: entry.primaryKey, op: 'not.is', value: null },
                              ]);
                        if (result && result.error) throw result.error;
                        clearedTables.inventory.push(entry.table);
                    } catch (error) {
                        throw new Error(
                            `Reset Inventory berhenti pada tabel ${entry.table}: ${errorText(error)}`,
                            { cause: error },
                        );
                    }
                }

                for (const table of PAYROLL_RESET_TABLES) {
                    try {
                        const result = await payrollClient
                            .from(table)
                            .delete()
                            .not('id', 'is', null);
                        if (result && result.error) throw result.error;
                        clearedTables.payroll.push(table);
                    } catch (error) {
                        throw new Error(
                            `Reset Payroll berhenti pada tabel ${table}: ${errorText(error)}`,
                            { cause: error },
                        );
                    }
                }

                try {
                    await maintenanceOperation('sync-sequences');
                } catch (error) {
                    throw new Error(
                        `Gagal mengembalikan urutan ID Inventory: ${errorText(error)}`,
                        {
                            cause: error,
                        },
                    );
                }
                return clearedTables;
            } catch (error) {
                error.clearedTables = {
                    inventory: [...clearedTables.inventory],
                    payroll: [...clearedTables.payroll],
                };
                throw error;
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

        function restoreLegacyInventory(payload, migrateCatalog = false) {
            return repository.rpc('rp_restore_legacy_inventory', {
                p_payload: payload,
                p_migrate_catalog: Boolean(migrateCatalog),
            });
        }

        return {
            clearForRestore,
            resetAllApplicationData,
            insertBatch,
            restoreLegacyInventory,
            upsertSettings: (rows) =>
                repository.writes.upsert('pengaturan', rows, { onConflict: 'key' }),
            syncSequences: () => maintenanceOperation('sync-sequences'),
        };
    }

    global.RPMaintenanceRepository = {
        create,
        RESTORE_TABLES: [...RESTORE_TABLES],
        RESET_TABLES: RESET_TABLES.map((entry) => entry.table),
        PAYROLL_RESET_TABLES: [...PAYROLL_RESET_TABLES],
    };
})(window);
