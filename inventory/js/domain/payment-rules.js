/* Radja Production - pure payment and outstanding-balance rules */
(function (global) {
    'use strict';

    function paidAmount(payments) {
        return (payments || []).reduce((sum, payment) => sum + (Number(payment?.jumlah) || 0), 0);
    }

    function outstanding(transaction, payments) {
        const total = global.RPTransactionRules.total(transaction);
        return Math.max(0, total - paidAmount(payments));
    }

    function progress(transaction, payments) {
        const total = global.RPTransactionRules.total(transaction);
        if (total <= 0) return 0;
        return Math.min(100, Math.round((paidAmount(payments) / total) * 100));
    }

    global.RPPaymentRules = { paidAmount, outstanding, progress };
})(window);
