/**
 * One number for the Treasurer (…_orders_to_do.sql): what the pages count (toBuy() in shared/open-requests.js), what the database says in the Inbox and on
 * Today (my_inbox) and what an AI is told (ai_to_buy) are the same, for everyone and whatever the steps are. And nobody hears of a purchase in
 * Finances who couldn't read it there.   node tests/ordersToDo.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { buyWords, toBuy, waitsFor } from '../shared/open-requests.js';

const t = await aiTeam();
const { db, one } = t;
const { test, done } = tests('What the Treasurer can do now: one number');

const PERMS = ['finances.view', 'finances.edit', 'request.order', 'request.review'];
const KINDS = {
  'orders and changes Finances': ['request.order', 'finances.view', 'finances.edit'],
  'orders, no Finances': ['request.order'],
  'orders, looks at Finances': ['request.order', 'finances.view'],
  'approves, changes Finances': ['request.review', 'finances.edit'],
  'looks at Finances': ['finances.view'],
  'neither': [],
};
const people = {};
for (const [i, [name, perms]] of Object.entries(KINDS).entries()) {
  const role = `kind${i}`;
  await db.query(`insert into roles (key, label) values ($1, $2) on conflict do nothing`, [role, name]);
  for (const p of perms) await db.query(`insert into role_permissions (role, permission) values ($1, $2) on conflict do nothing`, [role, p]);
  people[name] = await t.person(`Kind ${i}`, ['member', role]);
  const has = (await t.as(people[name], () => db.query(`select p from unnest($1::text[]) p where has_permission(p)`, [PERMS]))).rows.map((x) => x.p).sort();
  assert.deepEqual(has, [...perms].sort(), name);
}
const mel = await t.person('Mel Member', ['member']);
const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;

/** The pages' own reads, as this person, under the same rules as on the site. */
const reads = (uid) => ({ from: (table) => {
  const where = [], values = [];
  const q = {
    select: () => q,
    eq: (c, v) => (values.push(v), where.push(`${c} = $${values.length}`), q),
    in: (c, v) => (values.push(v), where.push(`${c} = any($${values.length}::text[])`), q),
    then: (ok, bad) => t.as(uid, () => db.query(`select * from ${table}${where.length ? ` where ${where.join(' and ')}` : ''}`, values)).then(({ rows }) => ({ data: rows, error: null }), (error) => ({ data: null, error })).then(ok, bad),
  };
  return q;
} });
const inbox = async (uid, client) => ((await t.as(uid, () => db.query('select my_inbox() r'), client)).rows[0].r).find((r) => r.href === 'orders/#/treasurer' && !/Awaiting delivery$/.test(r.note));
const asked = async (uid, fn, client) => (await t.as(uid, () => db.query(`select ${fn}() r`), client)).rows[0].r;

const own = (key, counts = 'pipeline', more = {}) => ({ key, label: key, counts, ...more });
const std = (key, hidden = false) => ({ key, label: key, hidden });
const LEDGERS = {
  'never set up': null,
  'set up, nothing changed': { steps: ['to_submit', 'sent', 'dept_approved', 'ordered', 'received', 'paid', 'cancelled'].map((k) => std(k)) },
  'her own before and after': { steps: [std('to_submit'), own('x_early'), std('sent'), std('dept_approved'), own('x_late'), std('ordered'), own('x_paid', 'spent')] },
  'no approval by the department': { steps: [std('to_submit'), std('sent'), std('dept_approved', true), std('ordered')] },
  'nothing goes to the department': { steps: [std('to_submit'), std('sent', true), std('dept_approved', true), own('x_early', 'pipeline', { hidden: true })] },
  'another order, some left out': { steps: [std('dept_approved'), own('x_late'), std('to_submit'), std('ordered'), own('x_early', undefined)] },
  'not a list': { steps: 'none' },
};
const setLedger = (v) => (v ? db.query(`insert into app_settings (key, value) values ('ledger', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify(v)]) : db.query(`delete from app_settings where key = 'ledger'`));
const STEPS = ['to_submit', 'x_early', 'sent', 'dept_approved', 'x_late'];

const clear = async () => { await db.query('delete from finance_purchases'); await db.query('delete from requests'); };
let n = 0;
const request = async (step, { status = 'Approved' } = {}) => {
  const { id } = await one(`insert into requests (request_number, title, status, season, requester, created_by) values ($1, 'Thing', $2, $3, 'Mel Member', $4) returning id`, [`TD-${++n}`, status, season, mel]);
  await db.query('delete from finance_purchases where request_id = $1', [id]);
  if (step) await db.query(`insert into finance_purchases (season, request_id, dept_status) values ($1, $2, $3)`, [season, id, step]);
};
const added = (step, at = season) => db.query(`insert into finance_purchases (season, description, amount, dept_status) values ($1, 'Secret glue', 5, $2)`, [at, step]);
const everything = async () => {
  await clear();
  await request(null);
  for (const s of [...STEPS, 'x_paid', 'x_removed']) { await request(s); await added(s); }
  await added('ordered');
  await request(null, { status: 'Ordered' });
  // somebody is owed money: not something to order
  await request(null, { status: 'Received' });
  await db.query(`update requests set already_paid = true, paid_by = $1, paid_by_name = 'Mel Member', paid_on = os_today() where status = 'Received'`, [mel]);
};

await test('what an order waits for: the database says what the pages say, for every step and every way they are set up', async () => {
  for (const [name, ledger] of Object.entries(LEDGERS)) for (const step of [...STEPS, 'x_paid', 'x_removed', 'ordered', null]) {
    const { w } = await one('select order_waits_for($1, $2) w', [step, ledger && JSON.stringify(ledger)]);
    assert.equal(w, waitsFor(step, ledger), `${name}: ${step}`);
  }
});

await test('the same number and the same words on the pages, in the Inbox and for an AI, for everyone and every way the steps are set up', async () => {
  await everything();
  const seen = new Set();
  for (const [how, ledger] of Object.entries(LEDGERS)) {
    await setLedger(ledger);
    for (const [name, uid] of Object.entries(people)) {
      const page = await toBuy(reads(uid), { own: KINDS[name].includes('finances.edit') });
      const db1 = await asked(uid, 'orders_to_do'), ai = await asked(uid, 'ai_to_buy', 'client-ai'), line = await inbox(uid), at = `${how}; ${name}`;
      assert.deepEqual(db1, { buy: page.buy, sent: page.sent, says: buyWords(page) }, at);
      assert.deepEqual(ai, db1, `${at}; their AI`);
      // the line is for who orders, as before
      assert.deepEqual(line && [line.title, line.count], KINDS[name].includes('request.order') ? [buyWords(page), page.buy || null] : undefined, at);
      if (line) seen.add(line.title);
    }
  }
  assert.ok(seen.size >= 6, [...seen].join(' | '));   // (the ways really differ)
  await setLedger(null);
});

await test('who may not see Finances hears of no purchase: not in the number, the words or that there is a line', async () => {
  await clear();
  const says = async (name) => (await inbox(people[name]))?.title;
  await added('to_submit');
  await added('dept_approved');
  assert.equal(await says('orders and changes Finances'), '2 purchases to order', 'also with no request at all');
  for (const name of ['orders, no Finances', 'orders, looks at Finances', 'neither']) {
    assert.equal(await says(name), undefined, name);
    assert.deepEqual(await asked(people[name], 'orders_to_do'), { buy: 0, sent: 0, says: '' }, name);
  }
  await request('sent');
  assert.equal(await says('orders, no Finances'), '1 request to order', 'the step is not said either');
  assert.equal(await says('orders, looks at Finances'), '1 request already sent');
  await added('to_submit', '2020-2021').catch(() => {});   // (a season that ended takes none)
  assert.equal(await says('orders and changes Finances'), '2 purchases to order, 1 already sent');
});

await test('an AI that may not see Finances: all requests are to order, and no purchase, also for who changes Finances', async () => {
  const tia = people['orders and changes Finances'];
  const line = async () => (await t.look(tia, 'inbox_waiting', { limit: 50 })).waiting.find((x) => x.kind === 'queue');
  assert.deepEqual([(await line()).what, (await line()).how_many], ['2 purchases to order, 1 already sent', 2]);
  await t.team(['finances']);
  assert.deepEqual([(await line()).what, (await line()).how_many], ['1 request to order', 1]);
  assert.equal((await inbox(tia)).title, '2 purchases to order, 1 already sent', 'the person themself sees it as before');
  await db.query('delete from requests');
  assert.equal(await line(), undefined, 'nor that there is something');
  await t.team();
});

await test('nobody to order for: no line; signed out, nothing', async () => {
  await clear();
  assert.equal(await inbox(people['orders and changes Finances']), undefined);
  for (const fn of ['orders_to_do()', 'ai_to_buy()', `order_waits_for('sent', null)`]) await assert.rejects(t.as(null, () => db.query(`select ${fn}`)), /permission denied/);
});

done();
