/**
 * What we agreed and Jobs for this day: who writes and reads decisions, work that is made in a meeting by the rules of its Space, what is still
 * open from last time, the jobs offered after check-in, Search, Recently deleted and a person's AI.   node tests/meetingWork.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MIGRATIONS_DIR, migrationFiles, migrationNumber } from './support/supabase-stub.mjs';
import { aiTeam, tests } from './support/ai-team.mjs';
import { seriesKey } from '../orders/js/events/lessons.js';

const t = await aiTeam();
const { db, one, all, by, admin } = t;
const { test, done } = tests('What we agreed, and Jobs for this day');

const div = (await one(`insert into org_divisions (name) values ('W Electrical') returning id`)).id;
const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'W Pack') returning id`, [div])).id;
const other = (await one(`insert into org_subsystems (division_id, name) values ($1, 'W Motor') returning id`, [div])).id;
const host = await t.person('Hal Host', ['member', 'subsystem_lead'], { places: [{ div, sub, leads: true }] });
const co = await t.person('Cody Cohost', ['member']);
const mel = await t.person('Mel Member', ['member'], { places: [{ div, sub }] });
const oz = await t.person('Oz Outside', ['member']);
const lead = await t.person('Lee Lead', ['member', 'subsystem_lead'], { places: [{ div, sub: other, leads: true }] });
const ce = await t.person('Cara Chief', ['member', 'ce']);
const tia = await t.person('Tia Treasurer', ['treasurer', 'member']);
const guest = await t.person('Gus Guest', ['guest']);
const alum = await t.person('Al Alum', ['alumni']);

const pack = await one(`update pm_projects set name = 'Pack space' where subsystem_id = $1 returning *`, [sub]);
const typeOf = async (p) => (await one('select id from pm_types where project_id = $1 and level = 1 and archived_at is null order by sort limit 1', [p])).id;
const type = await typeOf(pack.id);
const hidden = await by(admin, 'pm_save_project', null, { key: 'WH', name: 'Hidden space' });
await db.query(`update pm_projects set visibility = 'private' where id = $1`, [hidden.id]);
const item = async (title, more = {}, p = pack.id) => by(admin, 'pm_create_item', null, { project_id: p, type_id: await typeOf(p), title, ...more });

const at = (days) => new Date(Date.now() + days * 864e5).toISOString();
const cat = async (name) => (await one('select id from ev_categories where name = $1', [name])).id;
async function event(title, days, more = {}) {
  const e = await by(host, 'ev_save_event', null, { title, starts_at: at(days), ends_at: at(days + 0.05), invite: { subsystems: [sub] }, cohosts: [co], ...more });
  await db.query('insert into ev_invitees (event_id, user_id) select $1, unnest($2::uuid[]) on conflict do nothing', [e.id, [host, mel]]);
  return e.id;
}
const first = await event('Pack weekly 1', -7);
const second = await event('Pack weekly 2', -0.02);
const agree = (uid, e, title, more = {}) => by(uid, 'ev_agree_work', null, e, { project_id: pack.id, type_id: type, title, ...more });
const work = (uid, e) => by(uid, 'ev_work', e);
const no = (p, re) => assert.rejects(p, re);

await test('a decision: the host, a co-host and an Admin write, change and remove it; nobody else, whatever their role', async () => {
  const d = await by(host, 'ev_save_decision', null, second, '  We use  M6 bolts ');
  assert.equal(d.text, 'We use M6 bolts');
  assert.equal(d.by, 'Hal Host');
  await by(co, 'ev_save_decision', d.id, null, 'We use M6 bolts everywhere');
  const extra = await by(admin, 'ev_save_decision', null, second, 'Gone soon');
  await by(co, 'ev_delete_decision', extra.id);
  for (const who of [mel, oz, lead, ce, tia, guest, alum]) {
    await no(by(who, 'ev_save_decision', null, second, 'x'), /host|run|team|member/i);
    await no(by(who, 'ev_save_decision', d.id, null, 'x'), /host|run|no longer|team|member/i);
    await by(who, 'ev_delete_decision', d.id).catch(() => {});
  }
  assert.deepEqual((await work(mel, second)).decisions.map((x) => x.text), ['We use M6 bolts everywhere']);
  await no(by(host, 'ev_save_decision', null, second, ' '), /Write what/);
  await no(by(host, 'ev_save_decision', null, second, 'x'.repeat(301)), /too long/);
});

await test('who reads it: whoever can see the event, on its page, in the table and in Search', async () => {
  const table = (uid) => t.as(uid, () => all('select text from ev_decisions'));
  const found = async (uid) => (await t.as(uid, () => one(`select search_everything('m6 bolts', 5) as r`))).r.filter((x) => x.kind === 'decision');
  for (const who of [mel, lead, ce, admin, tia]) {   // the Treasurer is on the E-board (200), which sees every event
    assert.equal((await table(who)).length, 1);
    assert.equal((await found(who))[0].event, second);
  }
  for (const who of [oz, guest, alum]) {
    assert.deepEqual(await table(who), []);
    assert.deepEqual(await found(who), []);
    await no(work(who, second), /doesn't exist|invited/);
  }
  await no(t.as(host, () => db.query(`insert into ev_decisions (event_id, text) values ($1, 'x')`, [second])), /permission denied/);
});

await test('work is an item at once: in the Space, with its owner told, on the list, and not written by who doesn\'t host', async () => {
  const made = await agree(host, second, 'Measure the lid again', { owner_id: mel, due_date: '2030-01-04' });
  const row = await one('select * from pm_items where id = $1', [made.id]);
  assert.deepEqual([row.project_id, row.owner_id, row.reporter_id], [pack.id, mel, host]);
  assert.equal((await one(`select count(*)::int c from pm_notifications where item_id = $1 and user_id = $2 and kind = 'assigned'`, [made.id, mel])).c, 1);
  const seen = (await work(mel, second)).work;
  assert.deepEqual(seen.map((x) => [x.key, x.owner_id, x.due_date]), [[made.key, mel, '2030-01-04']]);
  for (const who of [mel, oz, lead, ce, tia, guest, alum]) await no(agree(who, second, 'Mine'), /host|run|team|member/i);
});

await test('hosting gives nobody more in a Space: no right to add, to give away, or to see it, and then nothing is saved', async () => {
  const before = (await one('select count(*)::int c from pm_items')).c;
  await no(agree(co, second, 'Not mine to add'), /Space|project|works?|access/i);
  await no(by(host, 'ev_agree_work', null, second, { project_id: hidden.id, type_id: await typeOf(hidden.id), title: 'Secret' }), /./);
  assert.equal((await one('select count(*)::int c from pm_items')).c, before);
  const secret = await item('Secret plan', {}, hidden.id);
  await no(by(host, 'ev_event_work', second, secret.id, 'job'), /doesn't exist/);
  const plain = await item('Somebody else\'s');
  await no(by(co, 'ev_event_work', second, plain.id, 'job'), /./);
  // on the list by an Admin: who doesn't see its Space doesn't see it here
  await by(admin, 'ev_event_work', second, secret.id, 'agreed');
  assert.ok(!(await work(mel, second)).work.some((x) => x.key === secret.key));
  assert.ok((await work(admin, second)).work.some((x) => x.key === secret.key));
});

await test('the same press twice makes one item', async () => {
  const op = '11111111-1111-4111-8111-111111111111';
  const p = { project_id: pack.id, type_id: type, title: 'Once' };
  assert.equal((await by(host, 'ev_agree_work', op, second, p)).id, (await by(host, 'ev_agree_work', op, second, p)).id);
  assert.equal((await one(`select count(*)::int c from pm_items where title = 'Once'`)).c, 1);
});

await test('still open from last time: the same title for the same group, only what is open', async () => {
  const open = await agree(host, first, 'Clean the sensor wires');
  const gone = await agree(host, first, 'Taken back');
  await by(admin, 'pm_archive_item', gone.id, true);
  const w = await work(mel, second);
  assert.equal(w.last.event, first);
  assert.deepEqual(w.last.work.map((x) => x.key), [open.key]);
  const others = await event('Pack weekly 3', -0.01, { invite: { subsystems: [other] } });
  assert.equal((await work(host, others)).last, null, 'another group\'s weekly with the same name');
  assert.equal((await work(host, first)).last, null);
  await db.query(`update pm_items set category = 'done' where id = $1`, [open.id]);
  assert.equal((await work(mel, second)).last, null);
  await db.query(`update pm_items set category = 'todo' where id = $1`, [open.id]);
  for (const title of ['Pack weekly 2', 'Test Day #4 (Nov 21)', 'Sept. 3: review!', 'March build', 'Weekly — 12', '2027']) {
    assert.equal((await one('select evx_series_key($1) as k', [title])).k, seriesKey(title), title);
  }
});

await test('new work goes to the Space of the group that is invited, if there is one and the host may add there', async () => {
  assert.equal((await work(host, second)).space, pack.id);
  assert.equal((await work(co, second)).space, null);
  assert.equal((await work(mel, second)).space, null, 'only a host needs it');
  assert.equal((await work(host, await event('All hands', -0.01, { invite: { all: true } }))).space, null);
});

const day = await event('Pack workday 3', -0.03, { category: await cat('Workday'), category_id: await cat('Workday') });
await test('a category says which cards its events have: Workday has jobs, the others what we agreed', async () => {
  assert.deepEqual((await all('select name, agreed, jobs from ev_categories order by sort')).filter((c) => c.jobs || !c.agreed), [{ name: 'Workday', agreed: false, jobs: true }]);
  const id = await cat('Social');
  await by(host, 'ev_save_category', id, { agreed: false });
  assert.deepEqual(await one('select agreed, jobs, name from ev_categories where id = $1', [id]), { agreed: false, jobs: false, name: 'Social' });
  await by(host, 'ev_save_category', id, { name: 'Social' });
  assert.equal((await one('select agreed from ev_categories where id = $1', [id])).agreed, false, 'a page from before changes nothing');
  await no(by(mel, 'ev_save_category', id, { agreed: true }), /Create events/);
});

await test('jobs: the host picks and takes off; people who may work there are offered those nobody has', async () => {
  const [a, b2, mine] = [await item('Clean the corner', { due_date: '2030-01-09' }), await item('Spare holders', { due_date: '2030-01-05' }), await item('Has an owner', { owner_id: mel })];
  for (const i of [a, b2, mine]) await by(host, 'ev_event_work', day, i.id, 'job');
  await no(by(mel, 'ev_event_work', day, a.id, ''), /host|run/i);
  assert.equal((await work(mel, day)).jobs.length, 3);
  assert.deepEqual((await by(mel, 'ev_free_jobs', day)).map((x) => x.key), [b2.key, a.key], 'soonest first, and not one somebody has');
  assert.deepEqual(await by(oz, 'ev_free_jobs', day), [], 'not invited');
  await db.query('insert into ev_invitees (event_id, user_id) values ($1, $2)', [day, oz]);
  assert.deepEqual(await by(oz, 'ev_free_jobs', day), [], 'invited, but may not take work in that Space');
  const taken = await by(mel, 'pm_update_item', b2.id, null, { owner_id: mel });
  assert.equal(taken.owner_id, mel);
  await by(host, 'ev_event_work', day, a.id, '');
  assert.equal((await one(`select count(*)::int c from pm_refs where item_id = $1 and kind = 'event'`, [a.id])).c, 0);
  await no(by(host, 'ev_event_work', day, (await item('Done', { })).id, 'nonsense'), /lists/);
});

await test('nobody picked anything: up to three free ones of their own subsystem, by the rule of My work', async () => {
  const bare = await event('Pack workday 4', 1, { category: await cat('Workday'), category_id: await cat('Workday') });
  const late = await item('Late one', { due_date: '2020-01-01' });
  const stuck = await item('Blocked one', { blocked: true, blocked_reason: 'parts' });
  const jobs = await by(mel, 'ev_free_jobs', bare);
  assert.ok(jobs.length > 0 && jobs.length <= 3);
  for (const j of jobs) assert.ok(![late.key, stuck.key].includes(j.key) && !j.owner_id);
  assert.deepEqual(await by(mel, 'ev_free_jobs', second), [], 'not after an ordinary meeting');
});

await test('a cancelled event and a shift take nothing; a deleted one comes back with its decisions and work', async () => {
  const e = await event('Short one', -0.02);
  await by(host, 'ev_save_decision', null, e, 'Kept');
  await agree(host, e, 'Kept work');
  await by(host, 'ev_delete_event', e);
  assert.equal((await one('select count(*)::int c from ev_decisions where event_id = $1', [e])).c, 0);
  await by(host, 'restore_deleted_record', (await one(`select id from deleted_records where kind = 'event' order by id desc limit 1`)).id);
  const w = await work(host, e);
  assert.deepEqual([w.decisions[0].text, w.work[0].title], ['Kept', 'Kept work']);
  await by(host, 'ev_save_event', e, { cancelled: true });
  await no(by(host, 'ev_save_decision', null, e, 'x'), /cancelled/);
  await no(agree(host, e, 'x'), /cancelled/);
});

await test('their AI: adds what was agreed, all or nothing, picks jobs, and finds one; only what its person could', async () => {
  const ask = (uid, tool, name, fields) => t.tool(uid, tool, { name, fields });
  const r = await ask(host, 'do', 'events_agree', { event: second, decisions: ['Lid first'], work: [{ title: 'Order more tape', assignee: 'Mel Member', due: '2030-02-01' }] });
  assert.ok(r.data, JSON.stringify(r));
  const w = await work(host, second);
  assert.ok(w.decisions.some((d) => d.text === 'Lid first') && w.work.some((i) => i.title === 'Order more tape' && i.owner_id === mel));
  const before = (await one('select count(*)::int c from ev_decisions')).c;
  assert.ok((await ask(host, 'do', 'events_agree', { event: second, decisions: ['Not kept'], work: [{ title: 'x', assignee: 'Nobody Known' }] })).error);
  assert.equal((await one('select count(*)::int c from ev_decisions')).c, before);
  assert.ok((await ask(mel, 'do', 'events_agree', { event: second, decisions: ['Mine'] })).error);
  const open = (await ask(mel, 'look_up', 'events_open', { event: second })).data;
  assert.ok(JSON.stringify(open.decisions).includes('Lid first') && open.still_open_from_last_time, JSON.stringify(open));
  const d = w.decisions.find((x) => x.text === 'Lid first');
  assert.ok((await ask(mel, 'do', 'events_decision', { decision: d.id, text: 'Mine' })).error);
  assert.ok((await ask(host, 'do', 'events_decision', { decision: d.id, text: 'x', remove: true })).error, 'removing is its own ability');
  assert.equal((await ask(host, 'do', 'events_decision', { decision: d.id, text: 'Lid last' })).data.was, 'Lid first');
  const job = await item('Sort the screws', { due_date: '2030-01-02' });
  assert.ok((await ask(host, 'do', 'events_jobs', { event: day, add: [job.key] })).data);
  assert.ok((await ask(mel, 'do', 'events_jobs', { event: day, add: [job.key] })).error);
  const mine = (await ask(mel, 'look_up', 'workbench_free_jobs', { event: day })).data;
  assert.ok(JSON.stringify(mine).includes(job.key), JSON.stringify(mine));
  await t.team(['projects']);
  const less = (await ask(mel, 'look_up', 'events_open', { event: second })).data;
  assert.ok(less.decisions && !less.agreed_work && !less.still_open_from_last_time, 'Workbench left out for AIs: no work here either');
  assert.ok((await ask(host, 'do', 'events_agree', { event: second, work: [{ title: 'x' }] })).error);
  await t.team();
});

await test('what was deleted before these updates can be put back after them', async () => {
  const old = await aiTeam({ upTo: 194 });
  const boss = old.admin;
  const space = await old.by(boss, 'pm_save_project', null, { key: 'OLD', name: 'Old space' });
  const kind = (await old.one('select id from pm_types where project_id = $1 and level = 1 order by sort limit 1', [space.id])).id;
  const i = await old.by(boss, 'pm_create_item', null, { project_id: space.id, type_id: kind, title: 'Linked' });
  const e = await old.by(boss, 'ev_save_event', null, { title: 'Weekly', starts_at: at(-1), ends_at: at(-0.9), invite: { all: true } });
  await old.by(boss, 'pm_add_ref', i.id, 'event', e.id, '');
  await old.by(boss, 'pm_delete_item', i.id, false);
  const columns = () => old.all(`select c.relname || '.' || a.attname as name from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attnotnull order by 1`);
  const tables = new Set((await columns()).map((c) => c.name.split('.')[0])), before = new Set((await columns()).map((c) => c.name));
  for (const f of migrationFiles().filter((x) => migrationNumber(x) > 194)) await old.db.exec(readFileSync(new URL(f, MIGRATIONS_DIR), 'utf8'));
  await old.by(boss, 'restore_deleted_record', (await old.one(`select id from deleted_records where kind = 'work_item' order by id desc limit 1`)).id);
  assert.deepEqual(await old.all('select kind, what from pm_refs where item_id = $1', [i.id]), [{ kind: 'event', what: '' }]);
  // a column that must have a value and is new in a table that was there: old copies don't have it. Categories and roles are never in the copies.
  const added = (await columns()).map((c) => c.name).filter((c) => !before.has(c) && tables.has(c.split('.')[0]));
  assert.deepEqual(added.filter((c) => !/^(ev_categories\.(agreed|jobs)|roles\.(in_eboard|eboard_evals)|profile_roles\.(auto|in_evals))$/.test(c)), ['pm_refs.what']);
});

done();
