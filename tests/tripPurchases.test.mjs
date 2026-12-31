/**
 * What people buy at a competition (172): who may add it, what counts and when it waits, that every total has it once, who sees it,
 * and paying one person back for all of it at once.
 *
 *   node tests/tripPurchases.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';
import { ledgerLines, budgetTable } from '../orders/js/ledger.js';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 12).join('\n    ')}`);
    process.exitCode = 1;
  }
}
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid || '', JSON.stringify({ sub: uid })]);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)`);
  }
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
const call = async (fn, ...args) => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0]}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const tia = await person('Tia Treasurer', ['member', 'treasurer']);
const casey = await person('Casey Chief', ['member', 'ce']);
const cora = await person('Cora Coordinator', ['member', 'coordinator']);
const mel = await person('Mel Member', ['member']);
const max = await person('Max Member', ['member']);
const guest = await person('Gus Guest', ['guest']);
const alum = await person('Al Alum', ['alumni']);
const SEASON = await call('current_season');
const day = async (d) => (await one(`select to_char(os_today() + $1::int, 'YYYY-MM-DD') as d`, [d])).d;
const TODAY = await day(0);
await db.query(`update app_settings set value = value || $1 where key = 'workflow'`,
  [{ budgets: { field: 'budget_line', amounts: { Competition: '1000', Food: '300' }, parents: { Food: 'Competition' } } }]);
await db.query(`update app_settings set value = jsonb_set(value, '{enabled}', 'true') where key = 'notifications'`);

const TRIP = { name: 'Competition', starts_on: TODAY, ends_on: await day(5), category: 'Competition', free_limit: '100',
  kinds: [{ name: 'Car parts' }, { name: 'Food', line: 'Food' }, { name: ' food ' }, { name: '' }] };
const trip = await by(tia, 'save_trip', null, JSON.stringify(TRIP));
const token = () => crypto.randomUUID();
const add = (uid, amount, more = {}, once = token()) => by(uid, 'trip_add', once, trip, JSON.stringify({ amount: String(amount ?? ''), what: 'Bolts', kind: 'Car parts', ...more }));
const row = (id) => one(`select *, request_state(requests) as state, request_total(id) as total from requests where id = $1`, [id]);
const receipt = (uid, id, name = 'slip.jpg') => by(uid, 'trip_add_receipt', id, `request/${id}/${name}`, name, 9, 'image/jpeg');
const mine = async (uid, id) => (await by(uid, 'trip_mine')).find((x) => x.id === id);
const sees = async (uid, id) => (await as(uid, () => all(`select id from requests where id = $1`, [id]))).length === 1;
const used = async () => Object.fromEntries((await all(`select line, used, pending from budget_counted('budget_line', $1)`, [SEASON])).map((x) => [x.line, [Number(x.used), Number(x.pending)]]));
/* (only other functions call it, so it isn't asked for as the person, but it does look at who they are) */
const links = async (uid, q) => { await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid, JSON.stringify({ sub: uid })]); return (await all(`select * from orders_link_search($1, 10)`, [q])).length; };
const news = (uid) => by(uid, 'my_notice_updates');
const clear = async () => { await db.query(`delete from requests where trip_id = $1`, [trip]); await db.exec('delete from os_notices; delete from notification_outbox'); };
const setLimit = (v) => by(tia, 'save_trip', trip, JSON.stringify({ ...TRIP, free_limit: String(v) }));

await test('only people who edit Finances open, change or close a trip; its amounts are for people who see Finances', async () => {
  for (const who of [casey, cora, mel, guest, alum]) await assert.rejects(by(who, 'save_trip', null, JSON.stringify(TRIP)), /does not allow|not allow/i);
  for (const who of [casey, mel]) for (const [fn, ...a] of [['close_trip', trip, true], ['delete_trip', trip]]) await assert.rejects(by(who, fn, ...a), /allow/i);
  for (const [who, sees] of [[tia, 1], [casey, 1], [cora, 1], [mel, 0], [guest, 0]]) assert.equal((await as(who, () => all('select * from finance_trips'))).length, sees);
  assert.deepEqual((await one('select kinds from finance_trips')).kinds, [{ name: 'Car parts', line: 'Competition' }, { name: 'Food', line: 'Food' }]);
  const [t] = await by(mel, 'trips_open');
  assert.deepEqual(Object.keys(t).sort(), ['ends_on', 'id', 'kinds', 'name', 'starts_on']);
  assert.deepEqual(t.kinds, ['Car parts', 'Food']);
  assert.deepEqual([await by(guest, 'trips_open'), await by(alum, 'trips_open')], [[], []]);
  await assert.rejects(by(null, 'trips_open'), /permission denied/);
});

await test('a trip needs a name, days in order, a category and an amount', async () => {
  for (const [change, says] of [[{ name: ' ' }, /name/], [{ starts_on: '' }, /starts and ends/], [{ ends_on: '2020-01-01' }, /before it starts/], [{ category: '' }, /category/], [{ free_limit: 'lots' }, /amount/]])
    await assert.rejects(by(tia, 'save_trip', null, JSON.stringify({ ...TRIP, ...change })), says);
  await assert.rejects(by(tia, 'save_trip', trip, JSON.stringify({ ...TRIP, seen: '2020-01-01T00:00:00Z' })), /Somebody else changed/);
});

await test('any member adds one, and it counts at once; not a guest, an alum or somebody signed out', async () => {
  for (const who of [guest, alum]) await assert.rejects(add(who, 5), /Only people on the team/);
  await assert.rejects(add(null, 5), /permission denied/);
  const a = await add(mel, 40, { shop: 'Hardware shop' });
  const r = await row(a.id);
  assert.deepEqual([a.status, r.status, r.state, Number(r.total), r.title, r.data.budget_line, r.paid_by, r.season], ['Received', 'Received', 'To be paid back', 40, 'Bolts', 'Competition', mel, SEASON]);
  const f = await add(max, 10, { what: 'Lunch', kind: 'Food' });
  assert.equal((await row(f.id)).data.budget_line, 'Food');
  assert.deepEqual(await used(), { competition: [40, 0], food: [10, 0] });
  assert.equal((await all('select * from notification_outbox')).length, 0, 'nobody gets a message about what needs nobody');
  assert.equal((await one('select approver from approvals where request_id = $1', [a.id])).approver, 'Automatic');
});

await test('once the amount is used up a purchase waits, counts nowhere and says no amounts to the member', async () => {
  const b = await add(mel, 50.01);
  assert.equal(b.status, 'Submitted');
  assert.deepEqual((await used()).competition, [40, 50.01]);
  const m = await mine(mel, b.id);
  assert.equal(m.status, 'Submitted');
  // (not in an id or a time: those hold a 100 now and then by chance)
  const said = JSON.stringify(m).replace(/"[^"]*(\d\d:\d\d|[0-9a-f]{8,})[^"]*"/g, '""');
  assert.ok(!/\b1000?(\.0+)?\b|free_limit/.test(said), 'the limit is nowhere in what the member gets');
  assert.equal((await add(mel, 50)).status, 'Received', 'what still fits needs nobody');
  assert.equal((await add(mel, 0.01)).status, 'Submitted');
  // …it's in the queue that's there, for a Chief Engineer and the Treasurer
  for (const [who, can] of [[casey, true], [tia, true], [cora, false], [mel, false]]) assert.equal((await by(who, 'requests_waiting'))[b.id]?.mine || false, can);
  assert.equal((await by(max, 'requests_waiting'))[b.id], undefined);
  assert.deepEqual((await all(`select distinct recipient_id from notification_outbox where event = 'submitted' and request_id = $1`, [b.id]).catch(() => all(`select distinct payload ->> 'recipient_id' as recipient_id from notification_outbox where request_id = $1`, [b.id]))).map((x) => x.recipient_id).sort(), [tia, casey].sort());
  assert.ok((await by(tia, 'my_inbox_075')).some((x) => /2 requests to approve/.test(x.title)), 'in the Treasurer\'s Inbox');
  for (const who of [mel, max, cora]) await assert.rejects(by(who, 'review_request', b.id, 'approve', ''), /allow/i);
  await by(tia, 'review_request', b.id, 'approve', '');
  assert.equal((await row(b.id)).status, 'Received');
  assert.equal((await used()).competition[0], 140.01);
});

await test('a Chief Engineer can send one back: it is fixed and asked again', async () => {
  const w = await add(max, 30);
  await by(casey, 'review_request', w.id, 'request_changes', 'Which shop?');
  const m = await mine(max, w.id);
  assert.deepEqual([m.status, m.said], ['Changes Requested', 'Which shop?']);
  assert.equal((await by(max, 'trip_change', w.id, JSON.stringify({ amount: '30', what: 'Bolts', kind: 'Car parts', shop: 'Shop A' }), m.updated_at)).status, 'Submitted');
  await by(casey, 'review_request', w.id, 'reject', 'We had some');
  assert.equal((await mine(max, w.id)).status, 'Rejected');
  await assert.rejects(by(max, 'trip_change', w.id, JSON.stringify({ amount: '1', what: 'x' }), null), /rejected/);
});

await test('a higher amount for the trip lets the waiting ones through that fit, oldest first', async () => {
  await clear();
  const [a, b, c] = [await add(mel, 90), await add(mel, 60), await add(max, 30)];
  assert.deepEqual([a.status, b.status, c.status], ['Received', 'Submitted', 'Submitted']);
  await setLimit(130);
  assert.deepEqual([(await row(b.id)).status, (await row(c.id)).status], ['Submitted', 'Received']);
  await setLimit(100);
});

await test('the limit is worked out with the trip locked, so two at the same moment can\'t both use what is left', async () => {
  // (one connection here, so what's checked is that every way in locks the trip before it adds up)
  const sql = readFileSync(new URL('../supabase/migrations/172_trip_purchases.sql', import.meta.url), 'utf8');
  for (const fn of ['trip_add', 'trip_change', 'trip_put_back', 'save_trip', 'trip_write']) {
    const body = sql.slice(sql.indexOf(`function public.${fn}(`)).split('$$;')[0];
    const lock = body.search(/finance_trips where id = [\w.]+ for update/);
    const adds = body.search(/trip_used\(|(return|v_out :=) trip_write\(/);
    assert.ok(lock > 0 && lock < adds, fn);
  }
});

await test('sent twice it is one purchase, with what was sent last', async () => {
  await clear();
  const once = token();
  const a = await add(mel, 12, {}, once);
  assert.equal((await add(mel, 12, {}, once)).id, a.id);
  assert.equal((await add(mel, 13, {}, once)).id, a.id);
  assert.equal(Number((await row(a.id)).total), 13);
  await assert.rejects(add(max, 12, {}, once), /already saved/);
  const [p, q] = [await receipt(mel, a.id), await receipt(mel, a.id)];
  assert.equal(p, q, 'and its photo is there once');
  assert.equal((await all('select * from requests where trip_id = $1', [trip])).length, 1);
});

// ---- What the review of 172 found -----------------------------------------------------------------------------------------------
const change = (uid, id, more, seen = null) => by(uid, 'trip_change', id, JSON.stringify({ amount: '150', what: 'Wheel', kind: 'Car parts', shop: 'Shop', paid_on: TODAY, ...more }), seen);
const wheel = async (more = {}) => add(mel, 150, { what: 'Wheel', shop: 'Shop', ...more });   // more than the trip's amount: it waits
const status = async (id) => (await row(id)).status;

await test('approved by a person: the shop, the day, a receipt and a smaller amount keep the yes; anything else asks again', async () => {
  await clear();
  const w = await wheel();
  await by(casey, 'review_request', w.id, 'approve', '');
  await change(mel, w.id, { shop: 'The Shop', paid_on: await day(-1) });
  await receipt(mel, w.id);
  assert.equal((await change(mel, w.id, { amount: '140', shop: 'The Shop' })).status, 'Received');
  for (const more of [{ what: 'A drone' }, { kind: 'Food' }, { team_card: true }, { amount: '141' }]) {
    assert.equal((await change(mel, w.id, { amount: '140', ...more })).status, 'Submitted', JSON.stringify(more));
    assert.ok((await by(casey, 'requests_waiting'))[w.id].mine);
    // …and putting it back as it was, or lower, doesn't let it through either
    assert.equal((await change(mel, w.id, { amount: '1' })).status, 'Submitted');
    await change(mel, w.id, { amount: '140' });
    await by(casey, 'review_request', w.id, 'approve', '');
  }
});

await test('from the team card to their own money always asks, also one that nobody had to approve', async () => {
  await clear();
  const a = await add(mel, 20, { team_card: true });
  assert.equal(a.status, 'Received');
  assert.equal((await change(mel, a.id, { amount: '20', team_card: false })).status, 'Submitted');
  assert.equal((await change(mel, a.id, { amount: '5', team_card: false })).status, 'Submitted', 'saved again it still asks');
  await setLimit(500);
  assert.equal(await status(a.id), 'Submitted');
  await setLimit(100);
  await by(casey, 'review_request_checked', a.id, 'approve', '', null);
  assert.equal(await status(a.id), 'Received');
});

await test('one that was sent back goes back to a person, however small it gets, also after Delete and Undo or a higher limit', async () => {
  await clear();
  const w = await wheel();
  await by(casey, 'review_request', w.id, 'request_changes', 'Why?');
  assert.equal((await change(mel, w.id, { amount: '5' })).status, 'Submitted');
  await by(mel, 'trip_remove', w.id);
  assert.equal((await by(mel, 'trip_put_back', w.id)).status, 'Submitted');
  await setLimit(500);
  assert.equal(await status(w.id), 'Submitted');
  await setLimit(100);
});

await test('the category the Treasurer picked stays, until the buyer picks another kind', async () => {
  await clear();
  const line = async (id) => (await row(id)).data.budget_line;
  const a = await add(mel, 10, { kind: 'Food' });
  await by(tia, 'set_request_budget_line', a.id, 'Competition');
  await change(mel, a.id, { amount: '9', kind: 'Food' });
  assert.equal(await line(a.id), 'Competition');
  await by(mel, 'trip_remove', a.id);
  await by(mel, 'trip_put_back', a.id);
  assert.equal(await line(a.id), 'Competition');
  await change(mel, a.id, { amount: '9', kind: 'Car parts' });
  await change(mel, a.id, { amount: '9', kind: 'Food' });
  assert.equal(await line(a.id), 'Food');
});

await test('an old try that arrives late changes nothing that was corrected or sent back since', async () => {
  await clear();
  const once = token();
  const a = await add(mel, 12, {}, once);
  await change(mel, a.id, { amount: '20', what: 'Bolts' });
  assert.equal((await add(mel, 12, {}, once)).id, a.id);
  assert.equal(Number((await row(a.id)).total), 20, 'the same thing again');
  await assert.rejects(add(mel, 13, {}, once), (e) => e.code === 'OS409' && /changed since/.test(e.message));
  assert.equal(Number((await row(a.id)).total), 20);
  const late = token();
  const b = await add(mel, 150, {}, late);
  await by(casey, 'review_request', b.id, 'request_changes', 'Why?');
  assert.equal((await add(mel, 150, {}, late)).status, 'Changes Requested');
  assert.equal(await status(b.id), 'Changes Requested');
});

await test('put back by the Treasurer, it is decided about again: nobody approved it, it has no amount, or somebody did', async () => {
  await clear();
  const [w, draft, ok, small] = [await wheel(), await add(mel, '', { what: '' }), await wheel(), await add(mel, 10)];
  await by(casey, 'review_request', ok.id, 'approve', '');
  for (const x of [w, draft, small]) await by(mel, 'trip_remove', x.id);
  await by(tia, 'cancel_request', ok.id, 'Oops');
  const back = {};
  for (const [k, x] of Object.entries({ w, draft, small, ok })) back[k] = [await by(tia, 'restore_request', x.id), await status(x.id)];
  assert.deepEqual(back, { w: ['Submitted', 'Submitted'], draft: ['Draft', 'Draft'], small: ['Paid', 'Received'], ok: ['Paid', 'Received'] });
  assert.ok((await by(casey, 'requests_waiting'))[w.id].mine);
});

await test('everybody takes the trip first and then the purchase, and one that was deleted a moment ago isn\'t let through', async () => {
  // (one connection here: the order is read from the functions as they are in the database)
  for (const fn of ['review_request', 'restore_request', 'trip_add', 'trip_change', 'trip_write', 'trip_remove', 'trip_put_back', 'trip_pay_back', 'rename_category', 'org_budget_line_renamed']) {
    const body = (await one('select prosrc as s from pg_proc where proname = $1', [fn])).s;
    const locks = body.search(/from finance_trips [^;]*for update/);
    const next = body.search(/from requests where [^;()]*for update|update requests|v_field = 'budget_line'/);
    assert.ok(locks > 0 && (next < 0 || locks < next), fn);
  }
  // …and nobody who locks a request first ends up in a function that locks a trip, however many calls away
  const every = (await all(`select proname as n, prosrc as s from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f'`))
    .map((f) => ({ n: f.n, s: f.s.replace(/--.*/g, '').replace(/\/\*[^]*?\*\//g, '') }));
  const locksTrip = /from finance_trips\b[^;]*for update|update finance_trips\b|insert into category_renames\b/;
  const first = new Map();   // function → where it first gets to a trip
  for (let more = true; more;) {
    more = false;
    for (const f of every) {
      const at = [f.s.search(locksTrip), ...[...first.keys()].filter((n) => n !== f.n).map((n) => f.s.search(new RegExp(`\\b${n}\\s*\\(`)))].filter((i) => i >= 0);
      if (at.length && first.get(f.n) !== Math.min(...at)) (first.set(f.n, Math.min(...at)), more = true);
    }
  }
  for (const n of ['review_request_checked', 'ai_do', 'org_orders_rename', 'trip_pay_back']) assert.ok(first.has(n), n);
  const late = every.filter((f) => first.has(f.n) && f.n !== 'trips_follow_rename').filter((f) => {
    const request = f.s.search(/\b(from|join) requests\b[^;]*for update|\bupdate requests\b/);
    return request >= 0 && request < first.get(f.n);
  });
  assert.deepEqual(late.map((f) => f.n), []);
  assert.match((await one(`select prosrc as s from pg_proc where proname = 'save_trip'`)).s, /status = 'Submitted'[^;]*for update loop/);
  await clear();
  const w = await wheel();
  await by(mel, 'trip_remove', w.id);
  await db.query('select trip_let_through($1)', [w.id]);
  assert.equal(await status(w.id), 'Cancelled');
  assert.equal((await all('select * from approvals where request_id = $1', [w.id])).length, 0);
});

await test('where people shopped on a trip is only for people who see Finances, in the list of names too', async () => {
  await clear();
  await add(mel, 5, { shop: 'Secret Taqueria' });
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [max, JSON.stringify({ sub: max })]);
  assert.ok(!(await all('select name from os_logo_uses()')).some((x) => /taqueria/i.test(x.name)));
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [tia, JSON.stringify({ sub: tia })]);
  assert.ok((await all('select name from os_logo_uses()')).some((x) => /taqueria/i.test(x.name)));
});

await test('paid back together and undone one by one: the message that said so goes too', async () => {
  await clear();
  const two = [await add(mel, 10), await add(mel, 12)];
  for (const x of two) await receipt(mel, x.id);
  await by(tia, 'trip_pay_back', trip, mel, TODAY, 22);
  const told = async () => (await all(`select * from os_notices where user_id = $1 and kind = 'paid_back'`, [mel])).length;
  assert.equal(await told(), 1);
  for (const x of two) await by(tia, 'undo_paid_back', x.id);
  assert.equal(await told(), 0);
});

await test('once paid back, its words, receipt and amount stay; one still open is only changed under "I bought something"', async () => {
  await clear();
  const once = token();
  const a = await add(mel, 10, {}, once);
  const file = await receipt(mel, a.id);
  const fix = (uid) => by(uid, 'fix_request_wording', a.id, JSON.stringify({ title: 'A drone' }), '[]');
  await assert.rejects(fix(mel), /I bought something/);
  await assert.rejects(by(casey, 'set_request_owner', a.id, max), /stays with the person who bought it/);
  await assert.rejects(by(mel, 'withdraw_request', a.id), /I bought something/);
  const d = await add(mel, '', { what: '' });
  await assert.rejects(by(mel, 'delete_request', d.id), /I bought something/);
  await by(tia, 'trip_pay_back', trip, mel, TODAY, 10);
  for (const who of [mel, tia]) await assert.rejects(fix(who), /paid back already/);
  for (const who of [mel, tia]) await assert.rejects(by(who, 'delete_attachment', file), /paid back already/);
  await assert.rejects(change(mel, a.id, { amount: '1' }), /paid back for this one already/);
  // the last check is where it's written, whoever calls it (two at the same moment)
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [mel, JSON.stringify({ sub: mel })]);
  await assert.rejects(db.query('select trip_write($1, $2, false)', [a.id, JSON.stringify({ amount: '1', what: 'x' })]), /paid back for this one already/);
  assert.equal((await add(mel, 99, {}, once)).id, a.id);
  assert.equal(Number((await row(a.id)).total), 10);
});

await test('after the season changes, what isn\'t finished is still in the buyer\'s list; what is done isn\'t', async () => {
  await clear();
  const open = [await add(mel, '', { what: '' }), await wheel(), await add(mel, 10)];
  const done = await add(mel, 11);
  await receipt(mel, done.id);
  await receipt(mel, open[2].id);   // owed
  await by(tia, 'mark_paid_back', done.id, TODAY, null);
  const card = await add(mel, 3, { team_card: true });
  await receipt(mel, card.id);
  await db.query(`update requests set season = 'Earlier 2001' where trip_id = $1`, [trip]);
  assert.deepEqual((await by(mel, 'trip_mine')).map((x) => x.id).sort(), open.map((x) => x.id).sort());
  assert.equal((await by(max, 'trip_mine')).length, 0);
});

await test('a photo is enough to start: in no total until it says how much', async () => {
  await clear();
  const a = await add(mel, null, { what: '', kind: '' });
  await receipt(mel, a.id);
  assert.equal(a.status, 'Draft');
  assert.deepEqual(await used(), {});
  assert.ok((await by(mel, 'my_inbox_075')).some((x) => /until you say how much/.test(x.note)));
  for (const [who, yes] of [[mel, true], [tia, true], [cora, true], [casey, true], [max, false]]) assert.equal(await sees(who, a.id), yes);
  await assert.rejects(by(mel, 'trip_change', a.id, JSON.stringify({ amount: '9', what: '' }), null), /what it was/);
  await assert.rejects(by(mel, 'trip_change', a.id, JSON.stringify({ amount: '-9', what: 'Gas' }), null), /above 0/);
  assert.equal((await by(mel, 'trip_change', a.id, JSON.stringify({ amount: '9', what: 'Gas' }), null)).status, 'Received');
  assert.equal((await used()).competition[0], 9);
});

await test('another member finds it nowhere: not the request, its lines, history or receipt, nor in search, hints or links', async () => {
  await clear();
  const a = await add(mel, 20, { what: 'Zebra strap', shop: 'Zoo' });
  const w = await add(mel, 90, { what: 'Zebra clamp' });
  assert.equal(w.status, 'Submitted');
  await receipt(mel, a.id);
  const number = (await row(a.id)).request_number;
  for (const [who, yes] of [[mel, 1], [tia, 1], [casey, 1], [cora, 1], [max, 0], [guest, 0]]) {
    for (const t of ['request_items', 'request_events', 'approvals', 'order_information', 'attachments']) {
      assert.equal((await as(who, () => all(`select 1 from ${t} where request_id = $1`, [a.id]))).length > 0, !!yes, `${t} ${who}`);
    }
  }
  for (const q of ['Zebra', number]) {
    assert.ok(!JSON.stringify(await by(max, 'search_everything', q)).includes(number));
    assert.deepEqual([await links(max, q), await links(mel, q) > 0], [0, true]);
  }
  assert.ok(!/Zebra/.test(JSON.stringify(await by(max, 'request_hints', JSON.stringify([{ name: 'Zebra clamp', vendor: '' }]), '', null))));
  await assert.rejects(by(max, 'os_watch_info', 'request', a.id), /no longer exists/);
  await assert.rejects(by(max, 'trip_add_receipt', a.id, `request/${a.id}/x.jpg`, 'x.jpg', 9, 'image/jpeg'), /can't add/);
  for (const [fn, ...x] of [['trip_change', a.id, '{"amount":"1","what":"x"}', null], ['trip_remove', a.id], ['trip_put_back', a.id]]) for (const who of [max, tia, guest]) await assert.rejects(by(who, fn, ...x), /Only the person who bought it/);
  assert.deepEqual(await by(max, 'trip_mine'), []);
});

await test('its buyer fixes it, with what changed in its history; more than was approved is checked again', async () => {
  await clear();
  const a = await add(mel, 60);
  const seen = (await mine(mel, a.id)).updated_at;
  assert.equal((await by(mel, 'trip_change', a.id, JSON.stringify({ amount: '50', what: 'Nuts', kind: 'Food', shop: 'Shop A', paid_on: await day(-1), team_card: false }), seen)).status, 'Received');
  const ev = (await all(`select changes from request_events where request_id = $1 and kind = 'edited'`, [a.id])).at(-1).changes;
  assert.deepEqual(ev.slice(0, 4), ['Amount: $60.00 → $50.00', 'What it was: Bolts → Nuts', 'Kind: Car parts → Food', 'Shop: not filled in → Shop A']);
  assert.match(ev[4], /^Bought on: /);
  assert.equal((await one(`select to_char(order_date, 'YYYY-MM-DD') as d from order_information where request_id = $1`, [a.id])).d, await day(-1));
  assert.deepEqual(await used(), { food: [50, 0] });
  await assert.rejects(by(mel, 'trip_change', a.id, JSON.stringify({ amount: '50', what: 'x' }), seen), /changed after you opened it/);
  assert.equal((await by(mel, 'trip_change', a.id, JSON.stringify({ amount: '101', what: 'Nuts', kind: 'Food' }), null)).status, 'Submitted');
  assert.deepEqual(await used(), { food: [0, 101] });
  await assert.rejects(by(mel, 'trip_change', a.id, JSON.stringify({ amount: '', what: 'Nuts' }), null), /how much/);
  await assert.rejects(by(mel, 'trip_change', a.id, JSON.stringify({ amount: '5', what: 'Nuts', paid_on: await day(1) }), null), /future/);
  await assert.rejects(by(mel, 'trip_change', a.id, JSON.stringify({ amount: '5', what: 'Nuts', kind: 'Boats' }), null), /kinds/);
  await assert.rejects(by(mel, 'save_request', a.id, '{"title":"x"}', '[]', 'submit'), /I bought something/);
});

await test('its buyer deletes it and can undo that; undone, the amount left is checked again', async () => {
  await clear();
  const a = await add(mel, 80);
  await by(mel, 'trip_remove', a.id);
  assert.deepEqual([await used(), await mine(mel, a.id)], [{}, undefined]);
  assert.equal((await by(mel, 'trip_put_back', a.id)).status, 'Received');
  assert.equal((await used()).competition[0], 80);
  await by(mel, 'trip_remove', a.id);
  await add(max, 80);
  assert.equal((await by(mel, 'trip_put_back', a.id)).status, 'Submitted');
  await by(mel, 'trip_remove', a.id);
  const b = await add(mel, 5);
  await by(tia, 'cancel_request', b.id, 'Twice');
  await assert.rejects(by(mel, 'trip_put_back', b.id), /Somebody else cancelled/);
  assert.equal((await mine(mel, b.id)).said, 'Twice');
});

await test('with the team card it counts, but nobody is owed', async () => {
  await clear();
  const a = await add(mel, 25, { team_card: true });
  await receipt(mel, a.id);
  assert.equal((await row(a.id)).state, 'Paid with the team card');
  assert.equal((await used()).competition[0], 25);
  assert.equal(Number((await mine(mel, a.id)).owed), 0);
  await assert.rejects(by(tia, 'mark_paid_back', a.id, TODAY, null), /team card/);
  await assert.rejects(by(tia, 'trip_pay_back', trip, mel, TODAY, null), /nothing to pay back/);
});

await test('one person is paid back for all complete purchases at once; Undo takes all of it back', async () => {
  await clear();
  await setLimit(500);
  const [a, b, c, d] = [await add(mel, 10), await add(mel, 20.5), await add(mel, 7), await add(max, 3)];
  for (const [w, x] of [[mel, a], [mel, b], [max, d]]) await receipt(w, x.id);
  await assert.rejects(by(tia, 'mark_paid_back', c.id, TODAY, null), /no receipt yet/);
  for (const who of [casey, mel, cora]) await assert.rejects(by(who, 'trip_pay_back', trip, mel, TODAY, 30.5), /allow/i);
  await assert.rejects(by(tia, 'trip_pay_back', trip, mel, TODAY, 37.5), /changed to \$30\.50/);
  const before = await used();
  const paid = await by(tia, 'trip_pay_back', trip, mel, TODAY, 30.5);
  assert.deepEqual([paid.ids.sort(), Number(paid.amount), paid.name], [[a.id, b.id].sort(), 30.5, 'Mel Member']);
  assert.deepEqual([(await row(a.id)).state, (await row(c.id)).state, (await row(d.id)).state], ['Paid back', 'To be paid back', 'To be paid back']);
  assert.deepEqual(await used(), before, 'paying back changes no total');
  const lines = (await news(mel)).filter((x) => x.kind === 'paid_back');
  assert.deepEqual(lines.map((x) => [x.title, /^2 purchases at Competition/.test(x.note)]), [['You were paid back $30.50', true]]);
  await assert.rejects(by(mel, 'trip_change', a.id, JSON.stringify({ amount: '1', what: 'x' }), null), /paid back/);
  await assert.rejects(by(mel, 'trip_remove', a.id), /paid back/);
  await assert.rejects(by(mel, 'trip_pay_back_undo', paid.ids), /allow/i);
  await by(tia, 'trip_pay_back_undo', paid.ids);
  assert.equal((await row(a.id)).state, 'To be paid back');
  assert.equal((await news(mel)).filter((x) => x.kind === 'paid_back').length, 0);
  // one alone says it as it always did
  await by(tia, 'trip_pay_back', trip, max, TODAY, 3);
  assert.deepEqual((await news(max)).filter((x) => x.kind === 'paid_back').map((x) => x.title), ['You were paid back $3.00']);
});

await test('every total has each purchase once: the ledger, the budget table and what a season keeps', async () => {
  await clear();
  const a = await add(mel, 40);
  await add(max, 60, { kind: 'Food', what: 'Lunch', team_card: true });
  await add(mel, null, { what: 'Later' });
  await setLimit(100);
  await add(max, 70);   // waits
  const requests = (await all(`select r.*, to_jsonb(o) as order, request_total(r.id) as total from requests r left join order_information o on o.request_id = r.id where r.season = $1`, [SEASON]));
  const lines = ledgerLines({ requests, purchases: await all('select * from finance_purchases'), field: 'budget_line', season: SEASON });
  assert.deepEqual(lines.map((l) => [l.amount, l.pay, l.owed, l.category]).sort((x, y) => x[0] - y[0]), [[40, 'owed', 40, 'Competition'], [60, 'card', 0, 'Food']]);
  assert.equal(budgetTable(lines, { Competition: '1000', Food: '300' }, [], { Food: 'Competition' }).total.spent, 100);
  const counted = await used();
  assert.equal(counted.competition[0] + counted.food[0], 100);
  const kept = await call('season_finances', SEASON, JSON.stringify({ field: 'budget_line' }));
  const k = kept.requests.filter((x) => x.trip_id === trip);
  assert.deepEqual([k.length, k.reduce((t, x) => t + Number(x.total), 0), k.filter((x) => x.team_card).length], [2, 100, 1]);
  assert.deepEqual(ledgerLines({ requests: k, purchases: [], field: 'budget_line', season: SEASON }).map((l) => l.pay).sort(), ['card', 'owed']);
  assert.ok(a);
});

await test('a category that gets another name keeps the trip and its kinds', async () => {
  await db.query(`insert into category_renames (season, from_name, to_name) values ($1, 'food', 'Meals')`, [SEASON]);
  assert.deepEqual((await one('select kinds from finance_trips where id = $1', [trip])).kinds[1], { name: 'Food', line: 'Meals' });
});

await test('a closed trip takes nothing new; what is in it can still be finished. With purchases in it, it can\'t be deleted', async () => {
  await by(tia, 'close_trip', trip, true);
  assert.deepEqual(await by(mel, 'trips_open'), []);
  await assert.rejects(add(mel, 1), /is closed/);
  const draft = (await by(mel, 'trip_mine')).find((x) => x.status === 'Draft');
  assert.ok(['Received', 'Submitted'].includes((await by(mel, 'trip_change', draft.id, JSON.stringify({ amount: '2', what: 'Later' }), null)).status));
  await assert.rejects(by(tia, 'delete_trip', trip), /Close it instead/);
  await by(tia, 'close_trip', trip, false);
  assert.equal((await by(mel, 'trips_open')).length, 1);
  const second = await by(tia, 'save_trip', null, JSON.stringify({ ...TRIP, name: 'Track day' }));
  assert.equal((await by(mel, 'trips_open')).length, 2, 'several at once');
  await by(tia, 'delete_trip', second);
});

console.log(`\n${passed} passed${process.exitCode ? ', some failed' : ''}`);
