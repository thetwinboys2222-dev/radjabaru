/* Radja Production - pure view models for transaction screens */
(function (global) {
    'use strict';

    function groupByVendor(transactions) {
        return (transactions || []).reduce((groups, transaction) => {
            const vendor = transaction?.vendor || '';
            if (!groups[vendor]) groups[vendor] = [];
            groups[vendor].push(transaction);
            return groups;
        }, Object.create(null));
    }

    function metrics(transactions) {
        const rows = transactions || [];
        return {
            count: rows.length,
            totalNominal: rows.reduce(
                (sum, transaction) => sum + global.RPTransactionRules.total(transaction),
                0,
            ),
            creditNominal: rows
                .filter(global.RPTransactionRules.isCredit)
                .reduce(
                    (sum, transaction) => sum + global.RPTransactionRules.total(transaction),
                    0,
                ),
            settledCount: rows.filter(global.RPTransactionRules.isSettled).length,
        };
    }

    global.RPTransactionView = { groupByVendor, metrics };
})(window);
