'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseNumbers, normalizeNumber } = require('../src/utils/numberParser');

test('converts local Egyptian numbers to 201... JIDs', () => {
  const r = parseNumbers('01012345678');
  assert.deepStrictEqual(r.valid.map((v) => v.jid), ['201012345678@c.us']);
});

test('handles newlines, commas, spaces, dashes and plus signs', () => {
  const r = parseNumbers('+20 101 234 5678\n0111-222-3333, 00201234567890; 1551234567');
  assert.deepStrictEqual(r.valid.map((v) => v.number),
    ['201012345678', '201112223333', '201234567890', '201551234567']);
  assert.strictEqual(r.skipped.length, 0);
});

test('removes duplicates and reports invalid entries', () => {
  const r = parseNumbers('01012345678\n+201012345678\nabc\n0123\n\n');
  assert.strictEqual(r.valid.length, 1);
  assert.strictEqual(r.summary.duplicates, 1);
  assert.deepStrictEqual(r.skipped.map((s) => s.input).sort(), ['+201012345678', '0123', 'abc'].sort());
});

test('reads Arabic-Indic digits and CSV rows with names', () => {
  const r = parseNumbers('Name,Phone\nAhmed Ali,٠١٠١٢٣٤٥٦٧٨\nSara 0111 222 3333');
  assert.deepStrictEqual(r.valid.map((v) => v.number), ['201012345678', '201112223333']);
});

test('accepts international numbers and rejects Egyptian landlines', () => {
  assert.strictEqual(normalizeNumber('+966 50 123 4567').number, '966501234567');
  assert.strictEqual(normalizeNumber('0225551234').ok, false);
});

test('tolerates a stray zero after the country code', () => {
  assert.strictEqual(normalizeNumber('+20 01012345678').number, '201012345678');
});
