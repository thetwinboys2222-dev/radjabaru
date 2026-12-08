/* Radja Production - payment data access */
(function (global) {
    'use strict';

    function create(repository) {
        if (!repository) throw new TypeError('Payment repository membutuhkan data repository.');
        return {
            settlements: () => repository.payments.settlements(),
            partial: () => repository.payments.partial(),
            insertSettlement: (payload) => repository.writes.insert('pelunasan', payload, true),
            removeSettlement: (id) => repository.writes.remove('pelunasan', 'id', id),
        };
    }

    global.RPPaymentRepository = { create };
})(window);
