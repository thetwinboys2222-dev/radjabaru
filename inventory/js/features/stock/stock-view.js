/* Radja Production - pure view models for the stock dashboard */
(function (global) {
    'use strict';

    function visibleBrands(brands) {
        return [...(brands || [])]
            .filter((brand) => Number(brand.total) > 0)
            .sort((left, right) => {
                if (right.total !== left.total) return right.total - left.total;
                return String(left.nama || '').localeCompare(String(right.nama || ''), 'id', {
                    sensitivity: 'base',
                });
            });
    }

    function vendorSummary(transactions) {
        const byVendor = new Map();
        (transactions || []).forEach((transaction) => {
            const vendor = transaction.vendor || '';
            if (!byVendor.has(vendor)) byVendor.set(vendor, { lunasNominal: 0, credit: 0 });
            const summary = byVendor.get(vendor);
            const nominal = global.RPTransactionRules.total(transaction);
            if (global.RPTransactionRules.isSettled(transaction)) summary.lunasNominal += nominal;
            else summary.credit += 1;
        });
        return [...byVendor.entries()]
            .sort(([left], [right]) =>
                String(left).localeCompare(String(right), 'id', { sensitivity: 'base' }),
            )
            .map(([nama, summary]) => ({ nama, ...summary }));
    }

    global.RPStockView = { visibleBrands, vendorSummary };
})(window);
