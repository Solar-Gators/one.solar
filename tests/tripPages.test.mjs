/**
 * The plain parts of "I bought something" and a competition's page (172): what a purchase still needs, who is owed what, the bar's
 * numbers, and the PDF with every receipt.
 *
 *   node tests/tripPages.test.mjs
 */
import assert from 'node:assert/strict';
import { stateOf, amountOf, owedTo, tripBudget, budgetNames, startBudget, tripDays, whenBought } from '../orders/js/trips.js';
import { listPages, receiptPage, pdfBytes, plainLetters, fitted, widthOf } from '../orders/js/receiptsFile.js';
import { onNow } from '../shared/trip-open.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 12).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const p = (more = {}) => ({ status: 'Received', person: 'u1', name: 'Mel Member', what: 'Bolts', shop: 'Shop', kind: 'Car parts', amount: 20, owed: 20, receipt: true, receipts: [], paid_on: '2027-07-05', created_at: '2027-07-05T14:00:00Z', ...more });

test('what a purchase still needs', () => {
  const says = (more) => stateOf(p(more))?.text;
  assert.deepEqual([says({ status: 'Draft' }), says({ status: 'Submitted' }), says({ receipt: false }), says(), says({ team_card: true }), says({ paid_back_on: '2027-07-09' })],
    ['How much?', 'Waiting for approval', 'No receipt yet', undefined, 'Team card', 'Paid back Jul 9']);
});
test('a new trip starts with the last one\'s budget, and only a budget that exists', () => {
  const names = budgetNames([{ category: 'Travel', budget: 2400 }, { category: 'Tools', budget: 0 }, { category: 'Competition', budget: null }, { category: 'No category' }]);
  assert.deepEqual(names, ['Travel', 'Tools']);
  assert.equal(startBudget({ category: 'travel ' }, names), 'Travel');
  assert.equal(startBudget({ category: 'Competition' }, names), '', 'it has no budget: it must be picked');
  assert.equal(startBudget({ category: 'Trips' }, names, (c) => (c === 'Trips' ? 'Travel' : c)), 'Travel', 'renamed since');
  assert.equal(startBudget(null, names), '');
});
test('amounts as people type them', () => {
  assert.deepEqual(['', ' ', '12', '$1,250.5', '.5', '0', '-3', 'ten', '1.2.3'].map(amountOf), ['', '', '12.00', '1250.50', '0.50', null, null, null, null]);
});
test('who is owed what: only with a receipt can it be paid back, the most first', () => {
  const list = [p({ owed: 0.1 }), p({ owed: 0.2 }), p({ owed: 5, receipt: false }), p({ person: 'u2', name: 'Ada', owed: 90 }), p({ person: 'u3', name: 'Card', owed: 0, team_card: true })];
  assert.deepEqual(owedTo(list).map((x) => [x.name, x.amount, x.ready.length, x.missingAmount]), [['Ada', 90, 1, 0], ['Mel Member', 0.3, 2, 5]]);
});
test('the bar: this trip, what else counts in its category, and what is left', () => {
  const rows = [{ category: 'Competition', budget: 500, spent: 300, pipeline: 20, left: 180 }];
  const counted = [p({ amount: 100, line: 'Competition' }), p({ amount: 50, line: 'Food' }), p({ amount: 7, line: 'Tools' })];
  assert.deepEqual(tripBudget({ category: 'competition' }, counted, rows, { Food: 'Competition' }), { spent: 157, inside: 150, budget: 500, other: 170, left: 180 });
  assert.equal(tripBudget({ category: 'New' }, counted, rows, {}).budget, null);
});
test('days and times', () => {
  assert.deepEqual([tripDays('2027-07-05', '2027-07-11'), tripDays('2027-07-30', '2027-08-02'), tripDays('2027-07-05', '2027-07-05')], ['Jul 5 to 11', 'Jul 30 to Aug 2', 'Jul 5']);
  assert.equal(whenBought('2027-07-05', '2027-07-05T14:00:00Z', '2027-07-05'), 'Today, 10:00\u00a0AM');
  assert.equal(whenBought('2027-07-04', '2027-07-05T14:00:00Z', '2027-07-05'), 'Jul 4');
  const t = [{ starts_on: '2027-07-05', ends_on: '2027-07-11' }];
  assert.deepEqual(['2027-07-04', '2027-07-05', '2027-07-14', '2027-07-15'].map((d) => !!onNow(t, d)), [false, true, true, false]);
});

const TRIP = { name: 'Competition (2027)', starts_on: '2027-07-05', ends_on: '2027-07-11', category: 'Competition' };
test('the file: every purchase once with the total, long names cut to fit, more pages when needed', () => {
  const rows = Array.from({ length: 70 }, (_, i) => ({ purchase: p({ what: i ? 'Zip ties' : 'A very long name for a thing that would run into the shop beside it', amount: 1.5, owed: 1.5 }), said: 'yes' }));
  const pages = listPages({ trip: TRIP, season: '2026-2027', rows });
  const words = pages.flatMap((x) => x.texts.map((t) => t.text));
  assert.equal(pages.length, 2);
  assert.equal(words.filter((w) => w === '$1.50').length, 70);
  assert.ok(words.includes('$105.00') && words.includes('70'));
  for (const x of pages) for (const t of x.texts) assert.ok(t.x >= 39 && t.x + widthOf(t.text, t.size) <= 575 && t.y >= 40, `${t.text} at ${t.x},${t.y}`);
  const what = pages[0].texts.find((t) => t.text.startsWith('A very long'));
  assert.ok(what.text.endsWith('...') && widthOf(what.text, 9) <= 132);
});
test('letters the font has stay; the rest never breaks it', () => {
  assert.equal(plainLetters('Café “ok” 5€ ☂\n'), 'Café "ok" 5? ? ');
  assert.equal(fitted('short', 9, 100), 'short');
});
test('the PDF: every part is where its table says it is, and a picture goes in as it is', () => {
  const image = { bytes: Uint8Array.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]), width: 900, height: 2400 };
  const page = receiptPage({ n: 1, of: '', purchase: p({ what: 'Bolts (M6) \\ nuts' }), image });
  assert.ok(page.image.y >= 40 && page.image.h <= 700 && Math.abs(page.image.w / page.image.h - 900 / 2400) < 1e-9);
  const bytes = pdfBytes([...listPages({ trip: TRIP, season: '2026-2027', rows: [{ purchase: p(), said: 'yes' }] }), page]);
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4') && text.endsWith('%%EOF\n') && text.includes('Bolts \\(M6\\) \\\\ nuts') && text.includes('/Count 2'));
  assert.ok(text.includes(Buffer.from(image.bytes).toString('latin1')));
  const start = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.equal(text.slice(start, start + 4), 'xref');
  const at = [...text.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
  at.forEach((n, i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, n), `part ${i + 1}`));
  for (const m of text.matchAll(/\/Length (\d+) >>\nstream\n/g)) assert.equal(text.slice(m.index + m[0].length + Number(m[1])).slice(0, 10), '\nendstream');
});
console.log(`\n${passed} passed`);
