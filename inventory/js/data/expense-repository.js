/* Radja Production - operational expense data access */
(function (global) {
    'use strict';

    function create(repository) {
        if (!repository) throw new TypeError('Expense repository membutuhkan data repository.');
        return {
            list: (select, range) => repository.expenses.list(select, range),
            findPhoto: (id) =>
                repository.one('beban_operasional', 'foto', [{ column: 'id', value: id }]),
            insert: (payload) => repository.writes.insert('beban_operasional', payload, false),
            remove: (id) => repository.writes.remove('beban_operasional', 'id', id),
        };
    }

    global.RPExpenseRepository = { create };
})(window);
