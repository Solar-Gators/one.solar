/** Numbers where you need them: the row of figures, the small card's place, what a band of the Funding picture adds, a request's budget. */
import assert from 'node:assert/strict';
import { bar, figures } from '../shared/look.js';
import { placeCard, pointAt } from '../shared/point-card.js';
import { flowSays } from '../orders/js/financeMath.js';
import { budgetAfter, budgetBar, budgetLeft } from '../orders/js/budgetBar.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

test('figures: empty ones are left out, and what people typed is made safe', () => {
  const html = figures([{ lead: true, label: 'Left <b>', value: '$5' }, null, 0, { label: 'Spent', value: '$2', note: 'a & b' }]);
  assert.equal(html.match(/class="os-fig[ "]/g).length, 2);
  assert.match(html, /Left &#60;b&#62;.*a &#38; b/s);
});

test('the card stays on the screen, on the other side when there is no room', () => {
  const card = { width: 200, height: 80 }, win = { width: 1000, height: 600 }, at = (left, top, w = 10, h = 10) => ({ left, top, right: left + w, bottom: top + h });
  assert.deepEqual(placeCard(at(500, 300), card, '', win), { x: 405, y: 210 });
  assert.deepEqual(placeCard(at(500, 20), card, '', win), { x: 405, y: 40 });        // no room above
  assert.equal(placeCard(at(50, 300), card, 'left', win).x, 70);                      // no room on the left
  assert.equal(placeCard(at(950, 300), card, 'right', win).x, 740);
  assert.deepEqual(placeCard(at(990, 590), card, 'left', win), { x: 780, y: 512 });
  assert.equal(pointAt(['', null]), '');
  assert.match(pointAt(['"5"', '<i>']), /&quot;5&quot;\n&lt;i&gt;/);
});

test('a band says what does not stand beside it: free, waiting, late, its part of the season', () => {
  const rows = [{ category: 'Frame', budget: 1000, spent: 300, pipeline: 120, parent: null }, { category: 'Tubes', budget: null, spent: 50, pipeline: 20, parent: 'Frame' }];
  const lines = [['Frame', 'to_submit', 100], ['Tubes', 'sent', 20], ['Frame', 'ordered', 300], ['Other', 'to_submit', 9]].map(([category, status, amount]) => ({ category, status, amount }));
  const s = { table: { rows }, lines };
  assert.deepEqual(flowSays('out', { key: 'Frame', amount: 300, budget: 1000, kids: [] }, s), ['30% spent', '$580 free to spend', '$120 in 2 orders waiting to be bought']);
  assert.deepEqual(flowSays('out', { key: 'Frame', amount: 300, budget: 400, kids: [] }, s), ['$20 over', '75% of the budget is spent', '$120 in 2 orders waiting to be bought']);
  assert.deepEqual(flowSays('out', { key: 'Frame', amount: 300, budget: 1000, kids: [{}], rest: 250 }, { ...s, over: true, subs: true }), ['30% spent', '$700 not used', '$250 not in a subcategory']);
  assert.deepEqual(flowSays('in', { got: 25, due: 75, date: '2027-01-02', late: true }, { ...s, all: 400 }), ['25% is in', 'Late since 2027-01-02', "25% of the season's money"]);
  assert.deepEqual(flowSays('in', { got: 50, due: 0 }, { ...s, all: 100 }), ['All of it is in', "50% of the season's money"]);
});

test('a request and its budget: left, over, with others waiting, to the cent', () => {
  const b = { value: 'Frame', amount: 500, used: 449.9, pending: 30 };
  assert.deepEqual([budgetAfter(b, 20.05).left, budgetAfter(b, 20.05).over], [30.05, false]);
  assert.deepEqual([budgetAfter(b, 60).left, budgetAfter(b, 60).over], [-9.9, true]);
  assert.equal(budgetAfter(b, 20.05, { waiting: 30 }).left, 0.05);
  assert.match(budgetBar(b, 60), /Over in Frame after this.*\$9\.90.*This one <b>\$60<\/b>.*Budget <b>\$500<\/b>/s);
  assert.match(budgetLeft(b, 0), /\$50\.10<\/strong> left</);
});

test('a bar is read out in words, and only opens a card when asked', () => {
  assert.match(bar([{ n: 2, name: 'done' }, { n: 0, name: 'late' }], { name: 'Frame' }), /aria-label="Frame: 2 done"/);
  assert.doesNotMatch(bar([{ n: 2, name: 'done' }]), /data-point|title=/);
  assert.match(bar([{ n: 4, name: 'left', says: '$4 left' }], { point: true }), /data-point="\$4 left"/);
});

console.log(`${passed} passed`);
