/* Radja Production - pure master-data validation rules */
(function (global) {
    'use strict';

    function normalizeName(value) {
        return String(value == null ? '' : value).trim();
    }

    function validateName(value, label = 'Nama') {
        const name = normalizeName(value);
        return name
            ? { valid: true, value: name }
            : {
                  valid: false,
                  value: '',
                  message: `${label} tidak boleh kosong!`,
              };
    }

    function isDuplicate(rows, value, getName = (row) => row?.nama, ignoreId = null) {
        const target = normalizeName(value).toLocaleUpperCase();
        return (rows || []).some(
            (row) =>
                row?.id !== ignoreId && normalizeName(getName(row)).toLocaleUpperCase() === target,
        );
    }

    function parseMoney(value) {
        const normalized = String(value == null ? '' : value)
            .trim()
            .replace(/^Rp\s*/i, '')
            .replace(/\s/g, '');
        const amount = /^\d{1,3}(?:\.\d{3})+$/.test(normalized)
            ? Number(normalized.replace(/\./g, ''))
            : Number(normalized);
        return Number.isFinite(amount) && amount > 0 ? Math.trunc(amount) : 0;
    }

    global.RPMasterRules = { normalizeName, validateName, isDuplicate, parseMoney };
})(window);
