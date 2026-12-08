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
        const amount = Number(value);
        return Number.isFinite(amount) && amount > 0 ? Math.trunc(amount) : 0;
    }

    global.RPMasterRules = { normalizeName, validateName, isDuplicate, parseMoney };
})(window);
