/* Radja Production - master-data repository facade */
(function (global) {
    'use strict';

    function create(repository) {
        if (!repository?.master)
            throw new TypeError('Master repository membutuhkan data repository.');
        return {
            vendor: () => repository.master.vendor(),
            brand: () => repository.master.brand(),
            model: () => repository.master.model(),
            warna: () => repository.master.warna(),
            ukuran: () => repository.master.ukuran(),
            settings: () => repository.master.pengaturan(),
            insert: (table, payload, single = false) =>
                repository.writes.insert(table, payload, single),
            update: (table, values, id) => repository.writes.update(table, values, 'id', id),
            remove: (table, id) => repository.writes.remove(table, 'id', id),
            updateWhere: (table, values, filters) =>
                repository.writes.updateWhere(table, values, filters),
            exists: (table, filters) => repository.exists(table, filters),
            upsert: (table, payload, options) => repository.writes.upsert(table, payload, options),
            all: () =>
                Promise.all([
                    repository.master.vendor(),
                    repository.master.brand(),
                    repository.master.model(),
                    repository.master.warna(),
                    repository.master.ukuran(),
                ]),
        };
    }

    global.RPMasterRepository = { create };
})(window);
