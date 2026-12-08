/* Radja Production - stock input data access */
(function (global) {
    'use strict';

    function create(repository) {
        if (!repository?.writes)
            throw new TypeError('Input repository membutuhkan data repository.');
        return {
            insertHeader: (payload) => repository.writes.insert('riwayat_input', payload, true),
            insertItems: (rows) => repository.writes.insert('riwayat_input_item', rows, false),
            updateItem: (id, values) =>
                repository.writes.update('riwayat_input_item', values, 'id', id),
            removeHeader: (id) => repository.writes.remove('riwayat_input', 'id', id),
            removeHeaderByIds: (ids) =>
                repository.writes.removeWhere('riwayat_input', [
                    { column: 'id', op: 'in', value: ids },
                ]),
        };
    }

    global.RPInputRepository = { create };
})(window);
