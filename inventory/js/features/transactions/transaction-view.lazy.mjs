/* global window */
/* Radja Production - lazy view models for transaction history */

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
    const rules = window.RPTransactionRules;
    return {
        count: rows.length,
        totalNominal: rows.reduce((sum, transaction) => sum + rules.total(transaction), 0),
        creditNominal: rows
            .filter(rules.isCredit)
            .reduce((sum, transaction) => sum + rules.total(transaction), 0),
        settledCount: rows.filter(rules.isSettled).length,
    };
}

export function mountFeature() {
    const api = { groupByVendor, metrics };
    window.RPTransactionView = api;
    return api;
}
