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
            const model = parts[1];
            const stockQuantity = Number(quantity) || 0;
            totals.set(brand, (totals.get(brand) || 0) + (Number(quantity) || 0));
            if (stockQuantity > 0 && model) {
                if (!models.has(brand)) models.set(brand, new Set());
                models.get(brand).add(model);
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

    function dashboardTotals(snapshot, serverTotals, serverStockMap) {
        const appData = snapshot?.appData || {};
        const inputs = appData.riwayatInput || [];
        const transactions = appData.riwayatTransaksi || [];
        const stockByVariant = new Map();
        let masuk = 0;
        let retur = 0;
        let keluar = 0;

        inputs.forEach((record) => {
            const model = String(record.model || '')
                .trim()
                .toUpperCase();
            const isReturn = record.mode === 'retur' || record.mode === 'packing';
            const sign = isReturn ? -1 : 1;
            (record.items || []).forEach((item) => {
                const quantity = Number(item.qty) || 0;
                const variant = [
                    model,
                    String(item.warna || '')
                        .trim()
                        .toUpperCase(),
                    String(item.ukuran || '')
                        .trim()
                        .toUpperCase(),
                ].join('||');
                if (model)
                    stockByVariant.set(
                        variant,
                        (stockByVariant.get(variant) || 0) + sign * quantity,
                    );
                if (isReturn) retur += quantity;
                else masuk += quantity;
            });
        });
        transactions.forEach((record) => {
            const model = String(record.model || '')
                .trim()
                .toUpperCase();
            (record.items || []).forEach((item) => {
                const quantity = Number(item.qty) || 0;
                const variant = [
                    model,
                    String(item.warna || '')
                        .trim()
                        .toUpperCase(),
                    String(item.ukuran || '')
                        .trim()
                        .toUpperCase(),
                ].join('||');
                if (model)
                    stockByVariant.set(variant, (stockByVariant.get(variant) || 0) - quantity);
                keluar += quantity;
            });
        });
        const modelsInStock = new Set();
        stockByVariant.forEach((quantity, variant) => {
            const model = variant.split('||')[0];
            if (model && quantity > 0) modelsInStock.add(model);
        });
        let modelCount = modelsInStock.size;
        if (serverStockMap && typeof serverStockMap.forEach === 'function') {
            const serverModelsInStock = new Set();
            serverStockMap.forEach((quantity, key) => {
                const [brand, model] = key.split('||');
                if (brand && model && Number(quantity) > 0) {
                    serverModelsInStock.add(`${brand}||${model}`);
                }
            });
            modelCount = serverModelsInStock.size;
        }

        if (serverTotals) {
            return {
                masuk: Number(serverTotals.masuk) || 0,
                retur: Number(serverTotals.retur) || 0,
                keluar: Number(serverTotals.keluar) || 0,
                modelCount,
            };
        }

        return { masuk, retur, keluar, modelCount };
    }

    global.RPStockService = {
        create,
        brandFromServerMap,
        allBrandsFromServerMap,
        dashboardTotals,
    };
})(window);
