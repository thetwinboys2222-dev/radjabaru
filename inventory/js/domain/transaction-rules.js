/* Radja Production - pure transaction calculations */
(function (global) {
    'use strict';

    function quantity(transaction) {
        return (transaction?.items || []).reduce(
            (total, item) => total + (Number(item?.qty) || 0),
            0,
        );
    }

    function total(transaction, priceKey = 'harga') {
        return quantity(transaction) * (Number(transaction?.[priceKey]) || 0);
    }

    function isSettled(transaction) {
        return transaction?.status === 'lunas';
    }

    function isCredit(transaction) {
        return transaction?.status === 'credit';
    }

    function mergeItems(items) {
        const merged = new Map();
        (items || []).forEach((item) => {
            const warna = String(item?.warna || '').trim();
            const ukuran = String(item?.ukuran || '').trim();
            const key = `${warna}||${ukuran}`;
            const quantityValue = Math.max(0, Number(item?.qty) || 0);
            if (!merged.has(key)) merged.set(key, { ...item, warna, ukuran, qty: quantityValue });
            else merged.get(key).qty += quantityValue;
        });
        return [...merged.values()];
    }

    global.RPTransactionRules = { quantity, total, isSettled, isCredit, mergeItems };
})(window);
