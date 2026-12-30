/** What a person's AI can do in Inventory (migration 174), and never more than they can.   node tests/aiParts.test.mjs */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { level, forecast, takeFrom, matchLine, unitsPer, putInto, placeCode } from '../orders/js/inventory/simple.js';
import { suggestedOrder } from '../orders/js/inventory/core.js';

const t = await aiTeam();
const { test, done } = tests('Inventory, through an AI');
const gus = await t.person('Gus Guest', ['guest']);
const mel = await t.person('Mel Member', ['member']);
const oli = await t.person('Oli Other', ['member']);
const cam = await t.person('Cam Chief', ['ce', 'member']);
const tia = await t.person('Tia Treasurer', ['treasurer', 'member']);
const ina = await t.person('Ina Inventory', ['inventory_manager', 'member']);
const J = JSON.stringify;
const today = (await t.one('select os_day(now())::text d')).d;
const part = (uid, p) => t.look(uid, 'inventory_part', { part: p });
const yes = async (name, f, who = ina) => { await t.does(who, name, f); return t.confirm(who); };
const add = (f) => t.does(ina, 'inventory_add_stock', f);

await test('places and parts: only for who may, a double is refused, and only what is given changes', async () => {
  await t.refused(/./, gus, 'inventory_list');
  await t.refused(/manager|role/i, mel, 'inventory_save_place', { name: 'Flammables cabinet' });
  const p = await t.does(ina, 'inventory_save_place', { name: 'Flammables cabinet', restrictions: 'Flammables only' });
  assert.equal(p.code, placeCode('Flammables cabinet'));
  await t.does(ina, 'inventory_save_place', { name: 'Shelf 1', inside: 'Flammables cabinet' });
  await t.does(ina, 'inventory_save_place', { name: 'Office' });
  await t.does(ina, 'inventory_save_category', { name: 'Fasteners' });
  await t.does(ina, 'inventory_save_part', { name: 'M5 bolt', place: 'Office', category: 'Fasteners', low_at: 10, storage: 'Dry', manufacturer: 'Bolt Co', part_number: 'B-55-1', supplier: 'McMaster', supplier_part_number: '91290A' });
  await t.refused(/already in the catalog/, ina, 'inventory_save_part', { name: 'm5 bolt' });
  let i = await part(mel, 'M5 bolt');
  assert.deepEqual([i.category, i.usual_place, i.suppliers[0].part_number], ['Fasteners', 'Office', '91290A']);
  await t.refused(/version/, ina, 'inventory_save_part', { part: 'M5 bolt', low_at: 12 });
  await t.does(ina, 'inventory_save_part', { part: 'M5 bolt', version: i.version, low_at: 12 });
  const now = await part(ina, 'M5 bolt');
  assert.deepEqual([now.low_at, now.storage, now.mpn, now.usual_place, now.category], [12, 'Dry', 'B-55-1', 'Office', 'Fasteners']);
  await t.refused(/changed since/, ina, 'inventory_save_part', { part: 'M5 bolt', version: i.version, low_at: 1 });
  await t.does(ina, 'inventory_save_part', { part: 'M5 bolt', version: now.version, category: '', no_low_level: true });
  i = await part(ina, 'M5 bolt');
  assert.deepEqual([i.category, i.low_at], [undefined, undefined]);
  await t.does(ina, 'inventory_save_part', { part: 'M5 bolt', version: i.version, category: 'Fasteners', low_at: 10 });
  await t.refused(/./, mel, 'inventory_save_part', { name: 'Mine' });
});

await test('taking, putting back and undoing: the place is asked when there are two, and the report stays right', async () => {
  await add({ part: 'M5 bolt', quantity: 20 });
  await t.refused(/./, mel, 'inventory_add_stock', { part: 'M5 bolt', quantity: 1 });
  await t.refused(/for_whom/, mel, 'inventory_take', { part: 'M5 bolt', quantity: 2 });
  const r = await t.does(mel, 'inventory_take', { part: 'M5 bolt', quantity: 5, for_whom: 'General shop' });
  assert.equal(r.left, 15);
  await t.refused(/aren't 99/, mel, 'inventory_take', { part: 'M5 bolt', quantity: 99, for_whom: 'General shop' });
  await add({ part: 'M5 bolt', quantity: 4, place: 'Shelf 1' });
  await t.refused(/more than one place.*Office/, mel, 'inventory_take', { part: 'M5 bolt', quantity: 1, for_whom: 'General shop' });
  await t.does(mel, 'inventory_take', { part: 'M5 bolt', quantity: 1, for_whom: 'General shop', place: 'Shelf 1' });
  await t.does(mel, 'inventory_put_back', { taken: r.undo, quantity: 2 });
  await t.refused(/already came back/, mel, 'inventory_put_back', { taken: r.undo, quantity: 4 });
  await t.refused(/At most 4/, mel, 'inventory_put_back', { part: 'M5 bolt', quantity: 5 });
  const act = await t.look(oli, 'inventory_activity', { part: 'M5 bolt', person: 'Mel Member' });
  assert.deepEqual(act.activity.map((x) => x.what), ['put back', 'taken', 'taken']);
  await t.refused(/Only an inventory manager/, oli, 'inventory_undo', { id: act.activity[1].id, reason: 'not mine' });
  await t.does(mel, 'inventory_undo', { id: act.activity[1].id, reason: 'wrong shelf' });
  const use = await t.look(mel, 'inventory_use_report', { by: 'part' });
  assert.deepEqual([use.used[0].name, use.used[0].quantity], ['M5 bolt', 3]);
  assert.equal((await t.look(mel, 'inventory_use_report', { by: 'subsystem' })).used[0].name, 'General shop');
});

await test('moving, setting aside, releasing, and correcting only from what is really there', async () => {
  await t.does(ina, 'inventory_move', { part: 'M5 bolt', quantity: 2, from: 'Office', to: 'Shelf 1' });
  await t.does(ina, 'inventory_set_aside', { part: 'M5 bolt', quantity: 3, place: 'Shelf 1', reason: 'Bent' });
  let p = await part(mel, 'M5 bolt');
  assert.deepEqual([p.available, p.set_aside], [18, 3]);
  const aside = (await t.look(ina, 'inventory_activity', { part: 'M5 bolt' })).activity[0].id;
  await t.refused(/inventory_release/, ina, 'inventory_undo', { id: aside, reason: 'It is fine' });
  await t.does(ina, 'inventory_release', { part: 'M5 bolt' });
  assert.equal((await part(mel, 'M5 bolt')).set_aside, 3, 'nothing before the yes');
  await t.confirm(ina);
  p = await part(mel, 'M5 bolt');
  assert.deepEqual([p.available, p.set_aside], [21, undefined]);
  await t.refused(/changed since you looked/, ina, 'inventory_correct', { part: 'M5 bolt', place: 'Office', was: 99, now: 14, reason: 'Counted' });
  await t.does(ina, 'inventory_correct', { part: 'M5 bolt', place: 'Office', was: 15, now: 14, reason: 'Counted' });
  await t.refused(/./, mel, 'inventory_correct', { part: 'M5 bolt', place: 'Office', was: 14, now: 1, reason: 'Counted' });
});

await test('lots: the soonest to expire first, expired ones never, and bad ones usable again only with a yes', async () => {
  await t.does(ina, 'inventory_save_part', { name: 'Epoxy', unit: 'tube', uses_lots: true, hazardous: true, hazards: ['irritant'], place: 'Shelf 1' });
  await t.refused(/expires/, ina, 'inventory_add_stock', { part: 'Epoxy', quantity: 2 });
  await add({ part: 'Epoxy', quantity: 2, expires: '2099-01-01', new_lot: 'late' });
  await add({ part: 'Epoxy', quantity: 2, expires: '2098-01-01', new_lot: 'soon' });
  await add({ part: 'Epoxy', quantity: 5, expires: '2020-01-01', new_lot: 'old' });
  await t.does(mel, 'inventory_take', { part: 'Epoxy', quantity: 1, for_whom: 'General shop' });
  const p = await part(mel, 'Epoxy');
  assert.deepEqual([p.available, p.expired_or_bad, p.stock.find((s) => s.lot === 'soon').quantity, p.safety.hazardous], [3, 5, 1, true]);
  await t.refused(/can't be used/, mel, 'inventory_take', { part: 'Epoxy', quantity: 1, for_whom: 'General shop', place: 'Shelf 1', lot: 'old' });
  const old = p.stock.find((s) => s.lot === 'old').lot_id;
  await t.refused(/inventory_lot_ok/, ina, 'inventory_save_lot', { id: old, expires: '2099-01-01' });
  assert.equal((await part(mel, 'Epoxy')).available, 3);
  await yes('inventory_lot_ok', { id: old, expires: '2099-01-01' });
  assert.equal((await part(mel, 'Epoxy')).available, 8);
  await t.does(ina, 'inventory_save_lot', { id: old, condition: 'damaged' });
  assert.ok((await t.look(mel, 'inventory_list', { bad_lots: true })).parts.some((x) => x.name === 'Epoxy'));
  assert.equal((await t.good(mel, 'inventory_find', { q: 'epoxy' })).parts[0].available, 3);
});

const order = async (items) => {
  const n = await t.by(mel, 'save_request', null, J({ requester: 'Mel Member', title: 'Things', subsystem: 'Battery', priority: 'Normal', needed_by: '2027-02-01', justification: 'x' }), J(items), 'submit');
  const id = (await t.one('select id from requests where request_number = $1', [n])).id;
  await t.by(cam, 'review_request', id, 'approve', '');
  await t.db.query(`update requests set status = 'Ordered' where id = $1`, [id]);
  return [n, id];
};
await test('an order goes in all or nothing; what a line is, its pack and place are what the page would tick', async () => {
  const s = (await part(ina, 'M5 bolt')).suppliers[0];
  await t.does(ina, 'inventory_save_supplier', { id: s.id, version: s.version, pack: 50, price: 9 });
  assert.equal((await part(ina, 'M5 bolt')).suppliers[0].part_number, '91290A');
  const [n, id] = await order([{ item_name: 'Bolts, box', vendor: 'McMaster', part_number: '91290A', quantity: '2', unit_price: '9' }, { item_name: 'epoxy', vendor: 'McMaster', quantity: '3', unit_price: '5' }, { item_name: 'Foam', vendor: 'McMaster', quantity: '1', unit_price: '4' }]);
  const lines = await t.by(ina, 'inventory_order_lines', id, true);
  const items = (await t.by(ina, 'inventory_overview')).items;
  const stock = await t.all('select * from inventory_stock');
  const mine = await t.as(ina, () => t.all('select n, part, per, place from ai_arrival($1) order by n', [id]));
  assert.deepEqual(mine.map((x) => [x.part, Number(x.per), x.place]), lines.map((l) => { const m = matchLine(l, items); return [m, unitsPer(l, m), m ? putInto(items.find((i) => i.id === m), stock) : null]; }));
  assert.ok(mine[0].part && mine[1].part && !mine[2].part);
  const plan = await t.look(ina, 'inventory_arrival', { order: n });
  assert.deepEqual([plan.lines[0].pack_of, plan.lines[0].goes_in, /new part/.test(plan.lines[2].ask)], [50, 'Office', true]);
  assert.ok((await t.look(mel, 'inventory_waiting')).lines.every((l) => !J(l).includes('McMaster')), 'no vendor: it can be hidden');
  const had = (await part(mel, 'M5 bolt')).available;
  await t.refused(/isn't in the inventory yet/, ina, 'inventory_receive_order', { order: n, lines: [{ line: plan.lines[0].line }, { line: plan.lines[2].line }] });
  assert.equal((await part(mel, 'M5 bolt')).available, had);
  await t.refused(/./, mel, 'inventory_receive_order', { order: n });
  await t.does(ina, 'inventory_receive_order', { order: n, lines: [{ line: plan.lines[0].line, quantity: 1 }] });
  assert.equal((await part(mel, 'M5 bolt')).available, had + 50);
  const r = await t.does(ina, 'inventory_receive_order', { order: n, lines: [{ line: plan.lines[0].line }, { line: plan.lines[1].line, expires: '2097-01-01' }, { line: plan.lines[2].line, new_part: true, place: 'Office', unit: 'sheet' }] });
  assert.match(r.done, /Received/);
  assert.deepEqual([(await part(mel, 'Foam')).available, (await part(mel, 'Foam')).unit_cost], [1, 4]);
});

await test('low, running out soon and what to take first are what the page says', async () => {
  const mk = async (name, f = {}, n = 0) => { await t.does(ina, 'inventory_save_part', { name, place: 'Office', ...f }); if (n) await add({ part: name, quantity: n }); };
  await mk('Washer', { low_at: 5 }, 5); await mk('Nut', { low_at: 5 }); await mk('Glue stick', {}, 1); await mk('Rag', { low_at: 1 }, 6); await mk('Spare', {}, 50);
  for (const k of [40, 20, 3]) await t.db.query(`with o as (insert into inventory_ops (id, kind, item_id, actor_id) select gen_random_uuid(), 'consume', id, $2 from inventory_items where name = 'Rag' returning id, item_id) insert into inventory_movements (op_id, kind, item_id, location_id, status, qty, use_for, occurred_on) select o.id, 'consume', o.item_id, (select id from inventory_locations where name = 'Office'), 'available', -5, 'general', os_day(now()) - $1::int from o`, [k, mel]);
  const items = (await t.by(ina, 'inventory_overview')).items;
  const moves = await t.all('select item_id, kind, qty, reversal, occurred_on::text as occurred_on from inventory_movements where occurred_on >= os_day(now()) - 90');
  const mine = new Map((await t.as(ina, () => t.all('select id, state, coming, days from ai_parts()'))).map((x) => [x.id, x]));
  for (const i of items) {
    const f = forecast(i, moves.filter((m) => m.item_id === i.id), today); const l = level(i, f); const x = mine.get(i.id);
    assert.deepEqual([i.name, x.state, x.coming, x.days], [i.name, l.label, l.coming, f ? f.days : null]);
  }
  assert.equal(mine.get(items.find((i) => i.name === 'Rag').id).state, 'Low soon');
  const low = (await t.look(mel, 'inventory_list', { low: true })).parts.map((p) => p.name);
  assert.deepEqual(low, ['Nut', 'Washer', 'Rag']);
  const stock = await t.all('select id::int as id, item_id, location_id, lot_id, status, qty from inventory_stock order by id');
  const lots = new Map((await t.all('select id, item_id, condition, expires_on::text as expires_on, retest_on::text as retest_on, received_on::text as received_on from inventory_lots')).map((l) => [l.id, l]));
  for (const i of items) {
    const sql = await t.as(ina, () => t.all('select location_id, lot_id from ai_take_from($1) order by n', [i.id]));
    assert.deepEqual(sql.map((x) => [x.location_id, x.lot_id]), takeFrom(i, stock, lots, today).map((x) => [x.location_id, x.lot_id]), i.name);
  }
});

await test('what is low becomes drafts, one per supplier, once', async () => {
  const items = (await t.by(ina, 'inventory_overview')).items;
  const r = await t.does(ina, 'inventory_restock', {});
  assert.deepEqual(r.drafts.map((d) => d.parts), [['10 × Nut', '5 × Washer']]);
  assert.deepEqual([suggestedOrder(items.find((i) => i.name === 'Nut')), suggestedOrder(items.find((i) => i.name === 'Washer'))], [10, 5]);
  const q = await t.one('select status, created_by from requests where request_number = $1', [r.drafts[0].order]);
  assert.deepEqual([q.status, q.created_by], ['Draft', ina]);
  assert.equal((await t.one('select count(*)::int c from inventory_order_links l join request_items i on i.id = l.request_item_id join requests r on r.id = i.request_id where r.request_number = $1', [r.drafts[0].order])).c, 2);
  await t.does(mel, 'inventory_restock', { parts: ['M5 bolt'] });
  await t.refused(/./, gus, 'inventory_restock', {});
});

await test('counting: blind stays blind, only the person\'s numbers, and nothing changes before the yes', async () => {
  await yes('inventory_settings', { blind_counts: true, warn_days_before_expiry: 20, days_class_a: 30, days_class_b: 90, days_class_c: 180, manager_from_dollars: 50, manager_from_percent: 10 });
  await t.refused(/./, mel, 'inventory_count_start', { place: 'Office' });
  const c = await t.does(ina, 'inventory_count_start', { place: 'Office' });
  let l = await t.look(mel, 'inventory_counts', { count: c.id });
  assert.ok(l.blind && l.lines.every((x) => !('expected' in x)));
  const w = l.lines.find((x) => x.part === 'Washer');
  const r = await t.does(ina, 'inventory_count', { count: c.id, lines: [{ line: w.id, counted: 6 }] });
  await t.does(ina, 'inventory_count', { count: c.id, lines: [{ line: w.id, again: true, counted: 7 }] });
  assert.deepEqual(Object.keys(r).sort(), ['done', 'still_to_count']);
  l = await t.look(ina, 'inventory_counts', { count: c.id, different: true });
  assert.equal(l.total, 0, 'which lines differ would tell');
  await t.does(ina, 'inventory_count', { count: c.id, submit: true });
  l = await t.look(ina, 'inventory_counts', { count: c.id, different: true });
  assert.deepEqual([l.lines[0].expected, l.lines[0].difference], [5, 2]);
  await t.does(ina, 'inventory_count_apply', { count: c.id });
  assert.equal((await part(mel, 'Washer')).available, 5);
  // one is taken before the yes: that yes was for something else
  await t.does(mel, 'inventory_take', { part: 'Washer', quantity: 1, for_whom: 'General shop' });
  assert.match(J(await t.confirm(ina).catch((e) => e.message)), /changed after/);
  await t.does(ina, 'inventory_count_apply', { count: c.id });
  assert.match(J((await t.waiting(ina))[0].facts.items), /4 now → 6 \(counted 7 when the site said 5/);
  await t.confirm(ina);
  assert.equal((await part(mel, 'Washer')).available, 6);
  const d = await t.does(ina, 'inventory_count_start', { parts: ['Washer'] });
  await yes('inventory_count_cancel', { count: d.id });
  assert.equal((await t.look(ina, 'inventory_counts')).total, 0);
  await yes('inventory_settings', { classes: [{ part: 'Washer', class: 'A' }] });
  assert.equal((await part(mel, 'Washer')).count_class, 'A');
  assert.equal((await t.one(`select value -> 'expiryWarnDays' v from app_settings where key = 'inventory'`)).v, 20);
});

await test('every field of what is prepared is on the page for the yes', async () => {
  const shown = async (name, f, more) => { await t.db.query('delete from ai_requests'); return t.does(ina, name, f, more); };
  await t.does(ina, 'inventory_save_part', { name: 'Resin', unit: 'tube', uses_lots: true, place: 'Shelf 1' });
  for (const lot of ['R1', 'R2']) { await add({ part: 'Resin', quantity: 3, place: 'Shelf 1', expires: '2020-01-01', new_lot: lot }); await add({ part: 'Resin', quantity: 3, place: 'Office', expires: '2099-01-01', new_lot: `${lot} good` }); }
  const lots = async () => (await part(ina, 'Resin')).stock;
  const id = async (n) => (await lots()).find((x) => x.lot === n).lot_id;
  await shown('inventory_lot_ok', { id: await id('R1'), name: 'R1b', expires: '2099-01-01', retest_on: '2099-02-01', opened_on: '2026-12-01', container: 'Can', condition: 'good', notes: 'Looked at it' }, { other: { id: await id('R2') } });
  await t.does(ina, 'inventory_save_part', { name: 'Clip', place: 'Office' });
  await t.does(ina, 'inventory_save_part', { name: 'Pin', place: 'Office' });
  for (const p of ['Clip', 'Pin']) for (const place of ['Office', 'Shelf 1']) { await add({ part: p, quantity: 5, place }); await t.does(ina, 'inventory_set_aside', { part: p, quantity: 3, place, reason: 'Bent' }); }
  await shown('inventory_release', { part: 'Clip', place: 'Office', quantity: 2, note: 'Straight again' }, { other: { part: 'Pin', place: 'Shelf 1' } });
  for (const lot of ['R1 good', 'R2 good']) await t.does(ina, 'inventory_set_aside', { part: 'Resin', quantity: 2, place: 'Office', lot, reason: 'Dented' });
  await shown('inventory_release', { part: 'Resin', place: 'Office', lot: 'R1 good', quantity: 1 }, { other: { lot: 'R2 good' } });
  const counts = [];
  for (const [i, p] of ['Clip', 'Pin'].entries()) {
    const c = await t.does(ina, 'inventory_count_start', { parts: [p], name: `Count ${p}` });
    const lines = (await t.look(ina, 'inventory_counts', { count: c.id })).lines.map((l) => ({ line: l.id, counted: 9 + i }));
    await t.does(ina, 'inventory_count', { count: c.id, lines, submit: true });
    counts.push(c.id);
  }
  await shown('inventory_count_apply', { count: counts[0] }, { other: { count: counts[1] } });
  await shown('inventory_count_cancel', { count: counts[0] }, { other: { count: counts[1] } });
  await shown('inventory_settings', { classes: [{ part: 'Clip', class: 'B' }] }, { other: { 'classes.0.part': 'Pin' } });
  const sup = [];
  for (const supplier of ['Uline', 'Grainger']) sup.push((await t.does(ina, 'inventory_save_supplier', { part: 'Clip', supplier })).id);
  await shown('inventory_remove_supplier', { id: sup[0] }, { other: { id: sup[1] } });
  for (const link of ['https://example.org/1', 'https://example.org/2']) await t.does(ina, 'inventory_add_link', { part: 'Clip', link });
  const files = (await part(ina, 'Clip')).files;
  await shown('inventory_remove_link', { id: files[0].id }, { other: { id: files[1].id } });
  for (const c of counts) { await t.db.query('delete from ai_requests'); await yes('inventory_count_cancel', { count: c }); }
});

await test('suppliers, links, places and parts are taken off, and the app can be left out', async () => {
  const s = await t.does(ina, 'inventory_save_supplier', { part: 'Washer', supplier: 'Uline', pack: 10 });
  await yes('inventory_remove_supplier', { id: s.id });
  assert.equal((await part(mel, 'Washer')).suppliers, undefined);
  await t.does(ina, 'inventory_add_link', { part: 'Washer', link: 'https://example.org/w', name: 'Sheet' });
  await yes('inventory_remove_link', { id: (await part(ina, 'Washer')).files[0].id });
  await t.refused(/still has stock/, ina, 'inventory_save_place', { place: 'Shelf 1', removed: true });
  const nut = await part(ina, 'Nut');
  await t.does(ina, 'inventory_save_part', { part: 'Nut', version: nut.version, removed: true });
  await t.refused(/no part/, mel, 'inventory_part', { part: 'Nut' });
  assert.match(J(await t.look(mel, 'inventory_changes', { part: nut.sku })), /archived/);
  assert.ok((await t.look(mel, 'inventory_places')).places.some((p) => p.inside === 'Flammables cabinet'));
  await t.team(['orders']);
  await t.refused(/left Orders out/, ina, 'inventory_restock', { parts: ['Washer'] });
  assert.equal((await t.look(ina, 'inventory_waiting')).total, 0);
  await t.team(['inventory']);
  await t.refused(/./, ina, 'inventory_list');
  await t.team();
});

done();
await t.db.close();
