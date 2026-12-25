/**
 * "Today" is the date in Florida (111), whatever time zone the database or the computer is on: in the evening, at both
 * daylight-saving changes, and on New Year's Eve. And nobody goes back to the database's own date by accident.
 *
 *   node tests/teamDate.test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function by(uid, fn, ...args) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try {
    return (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0]}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const floridaNow = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const plus = (iso, days) => new Date(Date.parse(iso) + days * 864e5).toISOString().slice(0, 10);

// What a wrong function or default looks like, and what to write instead
const WRONG = [
  [/\bcurrent_date\b|\bcurrent_timestamp\b[^;]{0,5}::date|\blocaltimestamp\b|'today'::/i, 'today'],
  [/\bnow\(\)\s*::\s*date\b|\bdate\(\s*now\(\)|\bto_char\(\s*now\(\)\s*,|\b(date_trunc|extract|date_part)\((?!\s*epoch)[^()]*\bnow\(\)\s*\)/i, 'today'],
  [/\b\w*_at\)?\s*::\s*date\b|\bto_char\(\s*[\w.]+_at\s*,|\bdate_trunc\(\s*'(day|week|month|quarter|year)'\s*,\s*[\w.]+_at\s*\)/i, 'moment'],
];
const wrongIn = (sql) => {
  const code = sql.replace(/--.*$/gm, '').replace(/\/\*[^]*?\*\//g, '');
  const hit = WRONG.find(([re]) => re.test(code));
  return hit && `"${code.match(hit[0])[0]}": use ${hit[1] === 'today' ? 'os_today()' : 'os_day(the moment)'}`;
};

console.log('The team\'s date');
await test('os_day: evenings, both daylight-saving changes and New Year\'s Eve, whatever the database\'s time zone', async () => {
  const moments = [
    ['2027-01-20 20:30-05', '2027-01-20'], // winter: world time is already the 21st
    ['2027-07-20 20:30-04', '2027-07-20'], // summer
    ['2027-03-14 00:30-05', '2027-03-14'], ['2027-03-14 03:00-04', '2027-03-14'], // the clocks go forward at 2 am
    ['2027-03-13 23:30-05', '2027-03-13'], ['2027-03-14 20:30-04', '2027-03-14'], ['2027-03-14 23:59-04', '2027-03-14'], ['2027-03-15 00:00-04', '2027-03-15'],
    ['2027-11-07 01:30-04', '2027-11-07'], ['2027-11-07 01:30-05', '2027-11-07'], // the clocks go back: 1:30 am happens twice
    ['2027-11-06 23:59-04', '2027-11-06'], ['2027-11-07 20:30-05', '2027-11-07'], ['2027-11-07 23:59-05', '2027-11-07'], ['2027-11-08 00:00-05', '2027-11-08'],
    ['2027-12-31 20:30-05', '2027-12-31'], ['2027-12-31 23:59:59-05', '2027-12-31'], ['2028-01-01 00:00-05', '2028-01-01'],
  ];
  for (const zone of ['UTC', 'America/New_York', 'Pacific/Kiritimati', 'Etc/GMT+12']) {
    await db.exec(`set timezone = '${zone}'`);
    for (const [at, day] of moments) assert.equal((await one(`select os_day($1::text::timestamptz)::text d`, [at])).d, day, `${at} with the database on ${zone}`);
    assert.equal((await one(`select os_today()::text d`)).d, floridaNow(), zone);
  }
});

await db.exec(`set timezone = 'UTC'`); // what Supabase uses
const chief = await person('Casey Chief', ['member', 'ce']);
const boss = await person('Ada Admin', ['admin']);
const buyer = await person('Tia Treasurer', ['member', 'treasurer']);
const space = await by(boss, 'pm_save_project', null, { key: 'BAT', name: 'Battery' });
const type = (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [space.id])).id;
const made = async (title, due) => by(boss, 'pm_create_item', randomUUID(), { project_id: space.id, type_id: type, title, owner_id: boss, due_date: due });
const loc = (await by(boss, 'inventory_save_location', null, { code: 'BAY', name: 'Bay' }));
const part = (await by(boss, 'inventory_save_item', null, { name: 'Bolt', unit: 'ea' }));
const idOf = (x) => x?.id || x;

console.log('With the database on another date than Florida (the real clock)');
await test('wherever its own date is not Florida\'s, dates filled in by the database are still Florida\'s', async () => {
  let differed = 0;
  for (const zone of ['Pacific/Kiritimati', 'Etc/GMT+12']) { // at any moment, one of these is on another date than Florida
    await db.exec(`set timezone = '${zone}'`);
    if ((await one(`select current_date::text d`)).d !== floridaNow()) differed++;
    const r = (await one(`insert into requests (title, status, created_by, season) values ('Wire', 'Approved', $1, current_season()) returning id`, [buyer])).id;
    await by(buyer, 'mark_ordered', r, null, 'A1', '');
    assert.equal((await one(`select order_date::text d from order_information where request_id = $1`, [r])).d, floridaNow(), zone);
    const op = randomUUID();
    await by(boss, 'inventory_receive', op, { item_id: idOf(part), location_id: idOf(loc), qty: 1 });
    assert.equal((await one(`select received_on::text d from inventory_receipts where op_id = $1`, [op])).d, floridaNow(), zone);
  }
  assert.ok(differed, 'neither zone was on another date, so this proved nothing');
  assert.deepEqual((await all(`select pg_get_expr(adbin, adrelid) e from pg_attrdef where adrelid in ('inventory_movements'::regclass, 'inventory_receipts'::regclass) and pg_get_expr(adbin, adrelid) ~ 'today'`)).map((x) => x.e), ['os_today()', 'os_today()']);
  await db.exec(`set timezone = 'UTC'`);
});

console.log('At a chosen moment');
// The functions ask os_today() for the date, so a test can choose the moment it answers for.
await db.exec(`create or replace function public.os_today() returns date language sql stable as $$ select public.os_day(current_setting('test.at')::timestamptz) $$`);
for (const [when, at] of [
  ['8:30 pm in winter', '2027-01-20 20:30-05'], ['8:30 pm in summer', '2027-07-20 20:30-04'],
  ['the evening the clocks go forward', '2027-03-14 20:30-04'], ['the evening the clocks go back', '2027-11-07 20:30-05'],
  ['New Year\'s Eve', '2027-12-31 20:30-05'], ['one minute to midnight', '2027-12-31 23:59-05'], ['one minute past midnight', '2028-01-01 00:01-05'],
]) {
  await test(`${when}: reminders, overdue lists, orders and deliveries use Florida's date`, async () => {
    await db.query(`select set_config('test.at', $1, false)`, [at]);
    const today = at.slice(0, 10);
    const items = {};
    for (const [title, d] of [['Yesterday', -1], ['Today', 0], ['Tomorrow', 1], ['In two days', 2]]) items[title] = await made(title, plus(today, d));
    const ids = Object.values(items).map((i) => i.id);
    await db.query(`update pm_schedule_state set last_run = null`);
    await one(`select pm_run_scheduled()`);
    const told = await all(`select title from pm_notifications where item_id = any($1) and kind = 'due' order by title`, [ids]);
    assert.deepEqual(told.map((x) => x.title), ['Due today: Today', 'Due tomorrow: Tomorrow', 'Overdue: Yesterday']);
    const found = await by(boss, 'pm_search', { filter: { f: 'overdue', v: true } });
    assert.deepEqual((found.items || found.rows).filter((i) => ids.includes(i.id)).map((i) => i.title), ['Yesterday']);

    const r = (await one(`insert into requests (title, status, created_by, season) values ('Wire', 'Approved', $1, current_season()) returning id`, [buyer])).id;
    await by(buyer, 'mark_ordered', r, null, 'A1', '');
    assert.equal((await one(`select order_date::text d from order_information where request_id = $1`, [r])).d, today);
    await assert.rejects(by(buyer, 'mark_received', r, plus(today, 1), 'Office'), /future/);
    await by(buyer, 'mark_received', r, null, 'Office');
    assert.equal((await one(`select received_date::text d from order_information where request_id = $1`, [r])).d, today);
    await assert.rejects(by(boss, 'inventory_receive', randomUUID(), { item_id: idOf(part), location_id: idOf(loc), qty: 1, date: plus(today, 1) }), /future/);
    await db.query(`delete from pm_items where id = any($1)`, [ids]);
  });
}
await test('work made and finished in the evening counts on that evening\'s date in filters', async () => {
  await db.query(`select set_config('test.at', '2027-01-20 20:30-05', false)`);
  const i = await made('Evening work', null);
  await db.exec(`alter table pm_items disable trigger user`);
  await db.query(`update pm_items set created_at = '2027-01-20 20:30-05', updated_at = '2027-01-20 20:30-05' where id = $1`, [i.id]);
  await db.exec(`alter table pm_items enable trigger user`);
  const found = await by(boss, 'pm_search', { filter: { f: 'created', op: 'last', v: 7 } });
  assert.ok((found.items || found.rows).some((x) => x.id === i.id), 'made this evening, so made in the last 7 days');
});
await test('a member may still not call what they could not call before', async () => {
  await assert.rejects(by(chief, 'pmx_run_scheduled_base'), /permission denied/);
});

console.log('Nobody goes back to the database\'s own date');
await test('the check itself catches the usual ways to write it, and leaves the right ones alone', () => {
  for (const bad of ['x < current_date', 'now()::date', `to_char(now(), 'YYYY')`, 'r.created_at::date', `(i.' || f || '_at)::date`, `to_char(d.deleted_at, 'Mon DD')`, `date_trunc('week', completed_at)`, `extract(dow from now())`]) assert.ok(wrongIn(bad), bad);
  for (const ok of ['os_today()', 'os_day(created_at)', `(now() at time zone 'America/New_York')::date`, `(e.starts_at at time zone s.tz)::date`, `to_char(e.starts_at at time zone 'America/New_York', 'Mon')`,
    `extract(month from now() at time zone 'America/New_York')`, 'extract(epoch from now())', '-- current_date', `now() - interval '6 days'`]) assert.ok(!wrongIn(ok), ok);
});
await test('no database function, default, view or read rule works out a day on the database\'s own clock', async () => {
  const places = await all(`
    select 'function ' || proname as what, prosrc as sql from pg_proc where pronamespace = 'public'::regnamespace
    union all select 'default of ' || adrelid::regclass || '.' || attname, pg_get_expr(adbin, adrelid) from pg_attrdef join pg_attribute on attrelid = adrelid and attnum = adnum
    union all select 'rule on ' || tablename, coalesce(qual, '') || ' ' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'check on ' || conrelid::regclass, pg_get_constraintdef(oid) from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace
    union all select 'view ' || viewname, definition from pg_views where schemaname = 'public'`);
  const wrong = places.map((p) => [p.what, wrongIn(p.sql)]).filter(([, w]) => w).map(([what, w]) => `${what} has ${w}`);
  assert.deepEqual(wrong, [], 'In the evening the database is already on tomorrow\'s date. See docs/decisions/015-the-team-date.md');
});
await test('no page takes today from world time: todayISO() is there for that', () => {
  const files = execFileSync('git', ['ls-files', '*.js', '*.html'], { encoding: 'utf8' }).split('\n').filter((f) => /^(orders|hub|shared|evals|sgaa)\//.test(f) || f === 'index.html');
  assert.ok(files.length > 100);
  const wrong = files.filter((f) => /new Date\((Date\.now\(\)[^)]*)?\)\.toISOString\(\)\.(slice\(0, ?10\)|split\('T'\))/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(wrong, []);
});

await db.close();
console.log(`\n${passed} passed${process.exitCode ? ', some failed' : ''}`);
