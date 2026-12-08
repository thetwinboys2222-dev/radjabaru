/* Radja Production - shared application state boundary */
(function (global) {
    'use strict';

    const MASTER_KEYS = ['vendor', 'brand', 'model', 'warna', 'ukuran'];

    function create() {
        const masterData = Object.fromEntries(MASTER_KEYS.map((key) => [key, []]));
        const appData = {
            riwayatInput: [],
            riwayatTransaksi: [],
            pelunasan: [],
            bayarSebagian: [],
        };

        return {
            masterData,
            appData,
            reset() {
                MASTER_KEYS.forEach((key) => {
                    masterData[key].length = 0;
                });
                Object.keys(appData).forEach((key) => {
                    appData[key].length = 0;
                });
            },
        };
    }

    global.RPAppState = { create, MASTER_KEYS: [...MASTER_KEYS] };
})(window);
