/* Radja Production - inventory cleanup data access */
(function (global) {
    'use strict';

    function create(repository) {
        if (!repository?.writes)
            throw new TypeError('Inventory repository membutuhkan data repository.');
        return {
            removeCorruptInputs: async (ids) => {
                let result = await repository.writes.removeWhere('riwayat_input_item', [
                    { column: 'riwayat_input_id', op: 'in', value: ids },
                ]);
                if (result.error) return result;
                return repository.writes.removeWhere('riwayat_input', [
                    { column: 'id', op: 'in', value: ids },
                ]);
            },
        };
    }

    global.RPInventoryRepository = { create };
})(window);
