/* Radja Production - stock feature boundary */
(function (global) {
    'use strict';

    function create(snapshotProvider) {
        if (typeof snapshotProvider !== 'function') {
            throw new TypeError('Stock service membutuhkan snapshot provider.');
        }

        function calculator() {
            return global.RPStockCalculator.create(snapshotProvider());
        }

        return {
            calculator,
            item: (...args) => calculator().item(...args),
            brand: (...args) => calculator().brand(...args),
            allBrands: (...args) => calculator().allBrands(...args),
        };
    }

    function brandFromServerMap(serverMap, brands, brandId) {
        if (!serverMap) return null;
        const brand = (brands || []).find((item) => item.id == brandId);
        if (!brand) return {};
        const brandKey = String(brand.nama || '')
            .trim()
            .toUpperCase();
        const result = {};
        serverMap.forEach((quantity, key) => {
            const parts = key.split('||');
            if (parts[0] === brandKey) result[parts.slice(1).join('||')] = quantity;
        });
        return result;
    }

    function allBrandsFromServerMap(serverMap, brands) {
        if (!serverMap) return null;
        const totals = new Map();
        const models = new Map();
        serverMap.forEach((quantity, key) => {
            const parts = key.split('||');
            const brand = parts[0];
            totals.set(brand, (totals.get(brand) || 0) + (Number(quantity) || 0));
            if ((Number(quantity) || 0) > 0 && parts[1]) {
                if (!models.has(brand)) models.set(brand, new Set());
                models.get(brand).add(parts[1]);
            }
        });
        return (brands || []).map((brand) => {
            const key = String(brand.nama || '')
                .trim()
                .toUpperCase();
            return {
                ...brand,
                total: totals.get(key) || 0,
                modelCount: (models.get(key) || new Set()).size,
            };
        });
    }

    function dashboardTotals(snapshot, serverTotals) {
        if (serverTotals) {
            return {
                masuk: Number(serverTotals.masuk) || 0,
                retur: Number(serverTotals.retur) || 0,
                keluar: Number(serverTotals.keluar) || 0,
                modelCount: Number(serverTotals.totalModel) || 0,
            };
        }

        const appData = snapshot?.appData || {};
        const inputs = appData.riwayatInput || [];
        const transactions = appData.riwayatTransaksi || [];
        let masuk = 0;
        let retur = 0;
        let keluar = 0;
        const models = new Set();

        inputs.forEach((record) => {
            if (record.model) models.add(String(record.model).trim().toUpperCase());
            const quantity = (record.items || []).reduce(
                (sum, item) => sum + (Number(item.qty) || 0),
                0,
            );
            if (record.mode === 'retur' || record.mode === 'packing') retur += quantity;
            else masuk += quantity;
        });
        transactions.forEach((record) => {
            keluar += (record.items || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
        });
        return { masuk, retur, keluar, modelCount: models.size };
    }

    global.RPStockService = {
        create,
        brandFromServerMap,
        allBrandsFromServerMap,
        dashboardTotals,
    };
})(window);
