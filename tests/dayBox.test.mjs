/**
 * A date box that acts by itself (orders/js/dayBox.js): a day typed digit by digit is taken once, when its year is whole,
 * and a day picked in the calendar at one press.
 *
 *   node tests/dayBox.test.mjs
 */
import assert from 'node:assert/strict';
import { bindDay, wholeDay } from '../orders/js/dayBox.js';

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

/** A box as the browser has it: `key` is a key press, after which its value may be another (that reports a change). */
function box(value = '', options) {
  const input = Object.assign(new EventTarget(), { value, told: 0, reportValidity() { this.told++; } });
  const taken = [];
  const { typed } = bindDay(input, (v) => taken.push(v), options);
  const fire = (type, more = {}) => input.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), more));
  const set = (v) => (v === input.value ? null : ((input.value = v), fire('change')));
  return { input, taken, typed, fire, key: (key, after = input.value) => (fire('keydown', { key }), set(after)), press: (day) => (fire('pointerdown'), set(day)), pick: set };
}
const leave = (b, still = null) => ((globalThis.document = { activeElement: still }), b.fire('blur'));

test('an empty box, typed from left to right: once, with the last digit of the year', () => {
  const b = box();
  for (const [k, v] of [['1', ''], ['2', ''], ['0', ''], ['1', ''], ['2', '0002-12-01'], ['0', '0020-12-01'], ['2', '0202-12-01']]) b.key(k, v);
  assert.deepEqual(b.taken, []);
  b.key('7', '2027-12-01');
  assert.deepEqual(b.taken, ['2027-12-01']);
});

test('a day that was there, typed over: its month alone is not an answer; Enter, or its whole year, is', () => {
  const b = box('2026-11-14');
  b.key('1', '2026-01-14');
  b.key('2', '2026-12-14');
  assert.deepEqual([b.taken, b.typed()], [[], '2026-12-14']);
  b.key('Enter');
  assert.deepEqual(b.taken, ['2026-12-14']);
  const c = box('2026-11-14');
  for (const [k, v] of [['2', '0002-11-14'], ['0', '0020-11-14'], ['2', '0202-11-14'], ['8', '2028-11-14']]) c.key(k, v);
  assert.deepEqual(c.taken, ['2028-11-14']);
});

test('the arrow keys step it without an answer; Enter gives it', () => {
  const b = box('2026-11-14');
  b.key('ArrowUp', '2026-12-14');
  b.key('ArrowRight');
  b.key('ArrowDown', '2026-12-13');
  assert.deepEqual(b.taken, []);
  b.key('Enter');
  assert.deepEqual(b.taken, ['2026-12-13']);
});

test('picked with the mouse or on a phone: at one press, also after some typing', () => {
  const phone = box();
  phone.pick('2027-01-05');
  assert.deepEqual(phone.taken, ['2027-01-05']);
  const mouse = box('2026-11-14');
  mouse.key('1', '2026-01-14');
  mouse.press('2026-01-20');
  assert.deepEqual(mouse.taken, ['2026-01-20']);
});

test('a year before 2000 or after 2100 is never taken: Enter says so', () => {
  const b = box();
  b.key('2', '0002-12-01');
  b.key('6', '0026-12-01');
  b.key('Enter');
  assert.deepEqual([b.taken, b.input.told, b.typed()], [[], 1, '']);
  assert.deepEqual([b.input.min, b.input.max], ['2000-01-01', '2100-12-31']);
  assert.deepEqual(['1999-12-31', '2000-01-01', '2100-12-31', '2101-01-01', '20270-01-01', '', null, '2027-03-01T18:30'].map(wholeDay), [false, true, true, false, false, false, false, true]);
});

test('leaving the box takes a typed day only where that is asked for, and not when another window comes in front', () => {
  const typedOver = (options) => { const b = box('2026-11-14', options); b.key('2', '2026-12-14'); return b; };
  const b = typedOver({ leaving: true });
  leave(b, b.input);
  assert.deepEqual(b.taken, []);
  leave(b);
  leave(b);
  assert.deepEqual(b.taken, ['2026-12-14']);
  const c = typedOver();
  leave(c);
  assert.deepEqual(c.taken, []);
  const untouched = box('2026-11-14', { leaving: true });
  leave(untouched);
  assert.deepEqual(untouched.taken, []);
});

console.log(`\n${passed} passed`);
