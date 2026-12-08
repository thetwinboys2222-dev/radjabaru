/* Radja Production - master-data repository facade */
(function (global) {
    'use strict';

    function create(repository) {
        if (!repository?.master) throw new TypeError('Master repository membutuhkan data repository.');
        return {
            vendor: () => repository.master.vendor(),
            brand: () => repository.master.brand(),
            model: () => repository.master.model(),
            warna: () => repository.master.warna(),
            ukuran: () => repository.master.ukuran(),
            settings: () => repository.master.pengaturan(),
            all: () => Promise.all([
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
