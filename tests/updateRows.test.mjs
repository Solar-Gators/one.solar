/**
 * Inbox → Updates (orders/js/updateRows.js): one row per thing, who did it, and what happened in a few words.
 *
 *   node tests/updateRows.test.mjs
 */
import assert from 'node:assert/strict';
import { updateRows } from '../orders/js/updateRows.js';

const at = (n) => `2026-12-29T${String(20 - n).padStart(2, '0')}:00:00Z`;
let n = 0;
const line = (kind, note, thing, more = {}) => ({ id: `n${++n}`, app: 'projects', kind, title: `${kind}: x`, note, href: `projects/#/projects/item/${thing?.id || ''}`, at: at(n), unread: true, thing, ...more });
const bus = { who: 'Lee Lead', name: 'Busbar drawing', id: 'BAT-2', due: '2026-12-27', status: 'In progress' };
const says = (r) => `${r.strong}${r.strong && r.soft ? ' ' : ''}${r.soft}`;
const one = (...a) => { const [r] = updateRows([line(...a)]); return [r.title, says(r)]; };

const rows = updateRows([
  line('due', 'BAT-2 "Busbar drawing" was due Dec 27.', { ...bus, who: undefined }),
  line('comment', 'Lee Lead commented on BAT-2: 3 mm copper: stays under 40 C', bus, { unread: false }),
  line('due', 'VDR-1 "Vent path" was due Dec 24.', { name: 'Vent path', id: 'VDR-1', waits: 2, status: 'To do' }),
]);
assert.deepEqual(rows.map((r) => [r.title, r.who, says(r), r.ids, r.unread, r.due]), [
  ['Busbar drawing', 'Lee Lead', 'Lee: "3 mm copper: stays under 40 C"', ['n1', 'n2'], true, '2026-12-27'],   // the reminder and the comment are one row
  ['Vent path', '', '2 others wait on it', ['n3'], true, null]]);
assert.deepEqual(one('due', '', { name: 'Weld', id: 'A-1', status: 'In review' }), ['Weld', 'In review']);
assert.deepEqual(one('assigned', 'Lee Lead gave you BAT-2 "Busbar drawing".', bus), ['Busbar drawing', 'Lee gave it to you']);
assert.deepEqual(one('status', 'Lee Lead moved BAT-2 from "To do" to "In review".', bus), ['Busbar drawing', 'Lee moved it to In review']);
assert.deepEqual(one('status', 'Lee Lead moved BAT-2 from "To do" to "Rejected". "Too thin"', bus), ['Busbar drawing', 'Lee moved it to Rejected Too thin']);
assert.deepEqual(one('updated', 'Lee Lead changed Due Date on BAT-2.', bus), ['Busbar drawing', 'Lee changed Due Date.']);
assert.deepEqual(one('updated', 'Lee Lead marked BAT-2 blocked: no copper.', bus), ['Busbar drawing', 'Lee marked it blocked: no copper.']);
assert.deepEqual(one('dependency', 'BAT-1 "Module" is done, so nothing is holding up BAT-2 any more.', bus)[1], 'BAT-1 "Module" is done, so nothing is holding up it any more.'.replace('up it', 'it up'));

const order = (did, more = {}, app = 'orders') => { const [r] = updateRows([{ id: 's1', app, kind: 'request', title: 'Your request SG-1 …', note: 'x', href: 'orders/#/requests/SG-1', at: at(0), unread: true, thing: { who: 'Vic Cash', did, name: 'M5 screws', id: 'SG-1', ...more } }]); return [r.title, r.strong, r.soft, r.mark]; };
assert.deepEqual(order('Ordered', { vendor: 'McMaster-Carr' }), ['M5 screws', 'Vic ordered it', 'from McMaster-Carr', 'purchase']);
assert.deepEqual(order('Received'), ['M5 screws', 'It has arrived.', '', null]);
assert.deepEqual(order('Rejected', { why: 'We have two' }), ['M5 screws', 'Vic rejected it', 'We have two', null]);
assert.deepEqual(order('Back', { who: undefined, status: 'Approved' }), ['M5 screws', 'It was put back', "It's Approved now", null]);

// several at once, a role, or a database from before 167: the line as it was, never merged with another
const kept = updateRows([line('assigned', 'A, B', null, { list: [{}, {}], href: 'projects/#/projects' }), line('assigned', 'C, D', undefined, { list: [{}, {}], href: 'projects/#/projects' })]);
assert.deepEqual(kept.map((r) => [r.title, says(r), r.ids.length]), [['assigned: x', 'A, B', 1], ['assigned: x', 'C, D', 1]]);
console.log('  ✓ one row per thing, who did it, and what happened in a few words');
console.log('\n1 passed');
