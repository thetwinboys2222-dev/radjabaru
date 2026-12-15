(function (global) {
  'use strict';

  const digitsOnly = (value) => String(value ?? '').replace(/\D/g, '');

  function format(value) {
    const digits = digitsOnly(value);
    return digits ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '';
  }

  function parse(value) {
    return Number(digitsOnly(value)) || 0;
  }

  function formatInput(input) {
    if (!input) return '';
    const original = String(input.value ?? '');
    const caret = typeof input.selectionStart === 'number' ? input.selectionStart : original.length;
    const digitsBeforeCaret = digitsOnly(original.slice(0, caret)).length;
    const formatted = format(original);
    input.value = formatted;

    if (typeof input.setSelectionRange === 'function') {
      let nextCaret = 0;
      let digitsSeen = 0;
      while (nextCaret < formatted.length && digitsSeen < digitsBeforeCaret) {
        if (/\d/.test(formatted[nextCaret])) digitsSeen += 1;
        nextCaret += 1;
      }
      try {
        input.setSelectionRange(nextCaret, nextCaret);
      } catch (_) {
        // Some browser input implementations do not expose a writable selection.
      }
    }
    return formatted;
  }

  function formatInputs(root) {
    const scope = root || (global.document && global.document);
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    scope.querySelectorAll('[data-rupiah-input]').forEach(formatInput);
  }

  global.RupiahInput = { format, parse, formatInput, formatInputs };

  if (global.document) {
    global.document.addEventListener(
      'input',
      (event) => {
        const input = event.target;
        if (input && input.matches && input.matches('[data-rupiah-input]')) formatInput(input);
      },
      true,
    );
  }
})(typeof window !== 'undefined' ? window : globalThis);
