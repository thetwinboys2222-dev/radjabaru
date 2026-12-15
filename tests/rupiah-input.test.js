'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
require('../shared/rupiah-input.js');
const RupiahInput = globalThis.RupiahInput;

test('format groups digits using Indonesian thousands separators', () => {
  assert.equal(RupiahInput.format('1000'), '1.000');
  assert.equal(RupiahInput.format('1234567'), '1.234.567');
  assert.equal(RupiahInput.format(0), '0');
});

test('format keeps large amounts exact and removes non-digit characters', () => {
  assert.equal(RupiahInput.format('Rp 123456789012345678'), '123.456.789.012.345.678');
  assert.equal(RupiahInput.format(''), '');
});

test('parse converts formatted Rupiah input to an integer amount', () => {
  assert.equal(RupiahInput.parse('Rp 1.234.567'), 1234567);
  assert.equal(RupiahInput.parse('001.234'), 1234);
  assert.equal(RupiahInput.parse(''), 0);
});
