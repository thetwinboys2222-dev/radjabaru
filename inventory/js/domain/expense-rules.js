/* Radja Production - pure operational-expense rules */
(function (global) {
    'use strict';

    function sourceOf(expense) {
        return (
            String(expense?.sumber || 'ADMIN')
                .trim()
                .toUpperCase() || 'ADMIN'
        );
    }

    function amount(expense) {
        const value = Number(expense?.nominal);
        return Number.isFinite(value) ? value : 0;
    }

    function totals(expenses) {
        return (expenses || []).reduce(
            (summary, expense) => {
                const source = sourceOf(expense);
                const value = amount(expense);
                summary.total += value;
                summary[source] = (summary[source] || 0) + value;
                return summary;
            },
            { total: 0, ADMIN: 0, OWNER: 0 },
        );
    }

    function filterBySource(expenses, source) {
        if (!source || source === 'semua') return [...(expenses || [])];
        const normalized = String(source).toUpperCase();
        return (expenses || []).filter((expense) => sourceOf(expense) === normalized);
    }

    global.RPExpenseRules = { sourceOf, amount, totals, filterBySource };
})(window);
