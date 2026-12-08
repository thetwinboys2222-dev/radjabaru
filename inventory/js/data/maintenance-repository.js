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
        if (!repository?.writes)
            throw new TypeError('Maintenance repository membutuhkan data repository.');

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

        return {
            clearForRestore,
            insertBatch,
            upsertSettings: (rows) =>
                repository.writes.upsert('pengaturan', rows, { onConflict: 'key' }),
            syncSequences: () => repository.rpc('fix_id_sequences'),
        };
    }

    global.RPMaintenanceRepository = { create, RESTORE_TABLES: [...RESTORE_TABLES] };
})(window);
