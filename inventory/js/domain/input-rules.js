/* Radja Production - stock-input rules */
(function (global) {
    'use strict';

    const MODES = new Set(['masuk', 'retur', 'packing']);

    function normalizeMode(mode) {
        return MODES.has(mode) ? mode : 'masuk';
    }

    function quantity(value) {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
    }

    function affectsStock(mode) {
        return normalizeMode(mode) !== 'masuk';
    }

    function stockDelta(mode, value) {
        const qty = quantity(value);
        return affectsStock(mode) ? -qty : qty;
    }

    global.RPInputRules = { normalizeMode, quantity, affectsStock, stockDelta };
})(window);
