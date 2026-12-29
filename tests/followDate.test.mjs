/**
 * The next follow-up date offered while logging a contact with a sponsor (orders/js/followDate.js).
 *
 *   node tests/followDate.test.mjs
 */
import assert from 'node:assert/strict';
import { followDate } from '../orders/js/followDate.js';

for (const [key, from, to] of [
  ['week', '2026-12-28', '2027-01-04'],
  ['two', '2026-12-28', '2027-01-11'],
  ['month', '2026-12-28', '2027-01-28'],
  ['month', '2027-01-31', '2027-02-28'],
  ['month', '2028-01-31', '2028-02-29'],
  ['month', '2026-12-31', '2027-01-31'],
  ['week', '2027-03-10', '2027-03-17'],   // the clocks change in between
  ['two', '2026-10-28', '2026-11-11'],
]) assert.equal(followDate(key, from), to, `${key} after ${from}`);
console.log('  ✓ a week, two weeks and a month later, over the end of a year, a short month and a clock change\n\n1 passed');
