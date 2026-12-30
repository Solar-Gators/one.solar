/**
 * Handing over everything someone holds, in one go (150): what each person sees and may move, all of it or none of it, Undo,
 * and an Admin taking over a finished evaluation that was never shared.
 *
 *   node tests/handOver.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
/** Each test runs inside a transaction that is taken back, so it starts from the same team. */
async function test(name, fn) {
  await db.exec('begin');
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 12).join('\n    ')}${err.where ? `\n    ${String(err.where).split('\n').slice(0, 3).join('\n    ')}` : ''}`);
    process.exitCode = 1;
  }
  await db.exec('rollback');
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function as(uid, fn) {
  await db.exec('savepoint s');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } catch (err) {
    await db.exec('rollback to savepoint s');
    throw err;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r);
const refused = (uid, why, fn, ...args) => assert.rejects(by(uid, fn, ...args), why, `${fn} is refused`);
let n = 0;
async function person(name, ...roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}${n}@ufl.edu`, { full_name: `${name} Tester` }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles.includes('guest') ? roles : ['member', ...roles]) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}

await db.exec('begin');
const ada = await person('Ada', 'admin');
const gabe = await person('Gabe', 'subsystem_lead');   // who leaves
const javi = await person('Javi');                      // next Chassis lead
const kay = await person('Kay', 'subsystem_lead');      // leads Suspension
const cam = await person('Cam', 'ce');
const cora = await person('Cora', 'coordinator');
const tia = await person('Tia', 'treasurer');
const mia = await person('Mia');
const gus = await person('Gus', 'guest');
const name = async (id) => (await one('select full_name from profiles where id = $1', [id])).full_name;

const division = (await one(`insert into org_divisions (name) values ('Mech division') returning id`)).id;
const sub = async (label) => (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [division, label])).id;
const [chassis, susp] = [await sub('Chassis T'), await sub('Suspension T')];
const place = (who, s, leads = false) => db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, $4)`, [who, division, s, leads]);
await place(gabe, chassis, true); await place(javi, chassis); await place(kay, susp, true); await place(cam, null);
/** The Space each subsystem gets by itself (072), only for the people in it unless it's for the team. */
const spaceOf = async (s, lead) => {
  const id = (await one('select id from pm_projects where subsystem_id = $1', [s]))?.id || (await by(ada, 'pm_save_project', null, { key: `T${++n}`, name: 'Space', subsystem_id: s })).id;
  await db.query('update pm_projects set lead_id = $2 where id = $1', [id, lead]);
  return id;
};
const [CHAS, SUSP] = [await spaceOf(chassis, gabe), await spaceOf(susp, kay)];
async function item(space, title, owner = gabe) {
  const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space])).id;
  const id = (await by(ada, 'pm_create_item', randomUUID(), { project_id: space, type_id: type, title })).id;
  await db.query(`update pm_items set owner_id = $2 where id = $1`, [id, owner]);
  return id;
}
const [i1, i2, i3] = [await item(CHAS, 'Weld the frame'), await item(CHAS, 'Drill the mounts'), await item(SUSP, 'Weigh the arms')];
const card = (await one(`insert into sponsor_cards (name, stage, season, owner_id, follow_up) values ('Lakeside Metals', 'contacted', current_season(), $1, os_today() + 3) returning id`, [gabe])).id;
const promise = (await one(`insert into sponsor_promises (card_id, what, owner_id) values ($1, 'Send photos', $2) returning id`, [card, gabe])).id;
const order = async (title, status) => (await one(`insert into requests (request_number, title, requester, status, created_by, season) values ($1, $2, 'Gabe', $3, $4, current_season()) returning id`, [`T-${++n}`, title, status, gabe])).id;
const [draft, coming] = [await order('Secret draft', 'Draft'), await order('Tubes', 'Ordered')];
await order('Old bolts', 'Received');
const event = (await by(ada, 'ev_save_event', null, { title: 'Build day', starts_at: new Date(Date.now() + 5 * 864e5).toISOString(), host_id: gabe, invite: { all: true } })).id;
const evaluation = async (member, status, more = {}) => (await one(`insert into evals (kind, status, subject_id, evaluator_id, member_name, member_email, rubric, semester, ratings, answers, type_id, finalized_at)
  values ('ce', $1, $2, $3, $4, $5, '{}', 'Fall 2026', $6, $7, 'member', case when $1 <> 'draft' then now() end) returning id`,
[status, member, gabe, await name(member), (await one('select email from profiles where id = $1', [member])).email.toLowerCase(), more.ratings || {}, more.answers || {}])).id;
const blank = await evaluation(mia, 'draft');
const started = await evaluation(kay, 'draft', { answers: { b1: 'Private words' } });
const finished = await evaluation(mia, 'final', { answers: { b1: 'Finished words' } });
await db.exec('commit');

const list = (who, whose = gabe) => by(who, 'hand_over_list', whose);
const total = (l) => [l.n, l.groups.reduce((s, g) => s + g.n, 0) + l.others.reduce((s, g) => s + g.n, 0)];
const group = (l, kind, space) => l.groups.find((g) => g.kind === kind && (!space || g.space === space));
const line = (kind, id, to) => ({ kind, id, to });
const save = (who, lines, id = randomUUID(), whose = gabe) => by(who, 'hand_over_save', id, whose, JSON.stringify(lines));
const owner = async (id) => (await one('select owner_id from pm_items where id = $1', [id])).owner_id;
const everything = [line('item', i1, javi), line('item', i2, javi), line('item', i3, kay), line('space', CHAS, javi), line('sponsor', card, cora), line('promise', promise, cora),
  line('request', draft, javi), line('request', coming, javi), line('eval', blank, cam), line('event', event, javi)];
/** Who has what now, to compare before and after. */
const state = async () => JSON.stringify([await all('select id, owner_id from pm_items order by id'), await all('select id, lead_id from pm_projects order by id'), await all('select id, owner_id from sponsor_cards'),
  await all('select id, owner_id from sponsor_promises'), await all('select card_id, user_id from sponsor_watchers order by 1, 2'), await all('select id, created_by, owner_set_by_hand from requests order by id'),
  await all('select id, evaluator_id, ce_id, input_ids, keeper_id, status from evals order by id'), await all('select id, host_id, cohosts from ev_events')]);
const leave = () => by(ada, 'graduate_person', gabe, '');
const PRIVATE = /Private words|Finished words/;

await test('an Admin sees all of it, each kind with who could take it; what is over is not in it', async () => {
  const l = await list(ada);
  assert.deepEqual(total(l), [12, 12]);
  assert.deepEqual(l.groups.map((g) => [g.kind, g.n]), [['space', 1], ['item', 2], ['item', 1], ['sponsor', 2], ['request', 2], ['eval', 2], ['event', 1]]);
  assert.equal(group(l, 'space').to.id, cam, 'nobody picked for it and nobody else leads it: its Chief Engineer');
  assert.equal(group(l, 'sponsor').to.id, cora);
  assert.equal(group(l, 'item', (await one('select name from pm_projects where id = $1', [SUSP])).name).to.id, kay);
  assert.deepEqual(l.others.map((g) => [g.kind, g.n, g.here]), [['finished', 1, 1]], 'its writer is still here to share it');
  assert.ok(!JSON.stringify(l).includes('Old bolts'));
  assert.doesNotMatch(JSON.stringify(l), PRIVATE);
});

await test('what somebody bought at a competition stays with them, and doesn\'t stop the rest', async () => {
  const trip = (await one(`insert into finance_trips (name, season, starts_on, ends_on, category, free_limit) values ('Competition', current_season(), os_today(), os_today(), 'Travel', 0) returning id`)).id;
  const bought = (await by(gabe, 'trip_add', randomUUID(), trip, JSON.stringify({ amount: '20', what: 'Ice' }))).id;
  assert.equal((await one('select status from requests where id = $1', [bought])).status, 'Submitted');
  assert.equal(group(await list(ada), 'request').n, 2, 'the draft and the order');
  const id = randomUUID();
  await save(ada, [line('request', draft, javi)], id);
  const has = async (r) => (await one('select created_by from requests where id = $1', [r])).created_by;
  assert.deepEqual([await has(draft), await has(bought)], [javi, gabe]);
  await by(ada, 'hand_over_undo', id);
  await db.query('delete from requests where id = $1', [bought]);
  await db.query('delete from finance_trips where id = $1', [trip]);
});

await test('whoever they picked for the role next comes first', async () => {
  await db.query(`insert into season_handovers (season, role, sub, from_user, to_user) values ('2027-2028', 'subsystem_lead', $1, $2, $3)`, [chassis, gabe, javi]);
  const l = await list(ada);
  for (const kind of ['space', 'request', 'event']) assert.deepEqual([group(l, kind).to.id, group(l, kind).to.why, group(l, kind).to.of], [javi, 'next', 'Chassis T lead'], kind);
  assert.equal(group(await list(gabe), 'event').to, null, 'for yourself, events wait until you pick');
});

await test('what each person sees: names only of what they may move, numbers and who can for the rest', async () => {
  const sees = async (who) => { const l = await list(who); return [l.groups.map((g) => g.kind), JSON.stringify(l), l]; };
  let [kinds, text, l] = await sees(gabe);
  assert.deepEqual(kinds, ['space', 'item', 'event'], 'the leaver');
  assert.deepEqual(total(l), [12, 12]);
  assert.doesNotMatch(text, /Lakeside|Send photos|Secret draft|Tubes|Private words|Finished words/);
  [kinds, text] = await sees(cam);
  assert.deepEqual(kinds, ['space', 'item', 'item', 'request'], 'a Chief Engineer: their division, and orders');
  assert.doesNotMatch(text, /Lakeside|Send photos|Private words|Finished words/);
  assert.ok(!text.includes(await name(mia)) || l.groups.every((g) => g.kind !== 'eval'));
  [kinds, text] = await sees(cora);
  assert.deepEqual(kinds, ['sponsor'], 'the Business Coordinator');
  assert.doesNotMatch(text, /Secret draft|Tubes|Private words/);
  [kinds, text] = await sees(tia);
  assert.ok(kinds.includes('request') && !kinds.includes('eval') && !kinds.includes('item'), 'the Treasurer');
  [kinds, text, l] = await sees(javi);
  assert.deepEqual([kinds, l.others, l.whole, l.n], [['item'], [], false, 2], 'someone in the same subsystem may assign its items, and learns nothing about the rest');
  assert.ok(!JSON.stringify((await list(kay)).groups).includes('Weld the frame'), 'another lead: only their own Space');
});

await test('the leaver is told which lead can hand over the rest, also when only the subsystem has one', async () => {
  const says = async () => (await list(gabe)).others.find((g) => g.kind === 'item').lead.name;
  assert.equal(await says(), await name(kay));
  await db.query('update pm_projects set lead_id = null where id = $1', [SUSP]);
  assert.equal(await says(), await name(kay));
});

/** A Build Space Kay leads; Gabe builds 3D prints and is making one, and a second process has only its own builder. */
async function building() {
  const template = (await one(`select id from pm_templates where name = 'Build (3D prints)'`)).id;
  const space = (await by(ada, 'pm_save_project', null, { key: 'MAKE', name: 'Build', template_id: template })).id;
  await by(ada, 'pm_save_project', space, { lead_id: kay });
  const print = (await one(`select id from pm_types where project_id = $1 and name = '3D print'`, [space])).id;
  await by(kay, 'pm_set_builder', print, gabe, true);
  const ask = async (title) => {
    const id = (await by(ada, 'pm_create_item', randomUUID(), { project_id: space, type_id: print, title, due_date: '2030-01-15', custom: { how_many: 1, material: 'PLA' } })).id;
    await db.query('update pm_items set owner_id = $2 where id = $1', [id, gabe]);
    return id;
  };
  const builders = async () => (await all('select user_id from pm_builders where type_id = $1 order by 1', [print])).map((x) => x.user_id);
  return { space, print, request: await ask('Duct bracket'), builders };
}

await test('a Build Space: the list of builders and what they were making go together, and Undo puts both back', async () => {
  const { space, print, request, builders } = await building();
  let l = await list(ada);
  assert.deepEqual([group(l, 'builder').n, group(l, 'making').n], [1, 1]);
  assert.equal(group(l, 'builder').to.id, kay, 'nobody else builds it: the Space\'s lead');
  assert.ok(group(l, 'making').among.includes(javi), 'anybody, as the list can go to them too');
  await assert.rejects(save(ada, [line('making', request, javi)]), /isn't a builder for "3D print"/);
  await assert.rejects(save(ada, [line('item', request, javi)]), /changed while the window was open/);
  const id = randomUUID();
  await save(ada, [line('making', request, javi), line('builder', print, javi)], id);
  assert.deepEqual([await builders(), await owner(request)], [[javi], javi]);
  const told = (await by(javi, 'my_notice_updates')).find((x) => x.kind === 'handover');
  assert.equal(told.note, '1 list of builders to be on and 1 request to make');
  assert.deepEqual(told.list.map((x) => x.title.replace(/^MAKE-\d+/, 'KEY')), ['Builder for 3D print', 'KEY · Duct bracket']);
  assert.deepEqual((await by(ada, 'hand_over_undo', id)).left, []);
  assert.deepEqual([await builders(), await owner(request)], [[gabe], gabe]);

  await by(kay, 'pm_set_builder', print, javi, true);   // somebody builds it already
  l = await list(ada);
  assert.deepEqual([group(l, 'builder').to.id, group(l, 'builder').to.why, group(l, 'making').to.id], [javi, 'builds', javi]);
  const again = randomUUID();
  await save(ada, [line('builder', print, javi)], again);
  assert.deepEqual(await builders(), [javi]);
  await by(ada, 'hand_over_undo', again);
  assert.deepEqual(await builders(), [gabe, javi].sort(), 'they were a builder before, and still are');
  const third = randomUUID();
  await save(ada, [line('builder', print, javi)], third);
  await by(kay, 'pm_set_builder', print, cora, true);
  assert.equal((await by(ada, 'hand_over_undo', third)).left.length, 1, 'the list was changed since, so it stays');
  assert.ok(space);
});

await test('a Build Space: its lead may, the leaver and members may not; somebody who left is told nothing', async () => {
  const { print, request, builders } = await building();
  let l = await list(kay);
  assert.deepEqual([group(l, 'builder')?.n, group(l, 'making')?.n], [1, 1], 'the lead');
  l = await list(gabe);
  assert.equal(group(l, 'builder'), undefined);
  assert.deepEqual(l.others.filter((g) => ['builder', 'making'].includes(g.kind)).map((g) => [g.kind, g.n, g.lead.name]), [['builder', 1, await name(kay)], ['making', 1, await name(kay)]]);
  for (const who of [gabe, javi]) await assert.rejects(save(who, [line('builder', print, javi)]), /yourself|can't/);
  assert.deepEqual(await builders(), [gabe]);
  await leave();
  await db.query('delete from pm_notifications');
  await by(mia, 'pm_create_item', randomUUID(), { project_id: (await one('select project_id from pm_items where id = $1', [request])).project_id, type_id: print, title: 'Fan mount', due_date: '2030-01-15', custom: { how_many: 1, material: 'PLA' } });
  assert.deepEqual((await all(`select distinct user_id from pm_notifications where title like 'New request%'`)).map((x) => x.user_id), [kay], 'only somebody who left on the list: the Space\'s lead hears of it');
});

await test('members, guests and people who aren\'t signed in can\'t look or save', async () => {
  for (const who of [mia, gus, null]) {
    await refused(who, /./, 'hand_over_list', gabe);
    await assert.rejects(save(who, [line('item', i1, javi)]), /./);
  }
  assert.equal((await list(mia, mia)).n, 0, 'your own list is always yours');
  await assert.rejects(as(ada, () => all('select * from hand_overs')), /permission denied/);
});

await test('everything in one save, one Inbox line each, and Undo puts all of it back', async () => {
  const before = await state();
  const id = randomUUID();
  assert.deepEqual(await save(ada, everything, id), { id, moved: 10 });
  assert.deepEqual([await owner(i1), await owner(i2), await owner(i3)], [javi, javi, kay]);
  assert.equal((await one('select lead_id from pm_projects where id = $1', [CHAS])).lead_id, javi);
  assert.equal((await one('select owner_id from sponsor_cards')).owner_id, cora);
  assert.equal((await one('select owner_id from sponsor_promises')).owner_id, cora);
  assert.ok(await one('select 1 from sponsor_watchers where card_id = $1 and user_id = $2', [card, cora]), 'reminders of its follow-up go to the new lead');
  assert.equal((await one('select created_by from requests where id = $1', [draft])).created_by, javi);
  assert.equal((await one('select evaluator_id from evals where id = $1', [blank])).evaluator_id, cam);
  assert.equal((await one('select host_id from ev_events where id = $1', [event])).host_id, javi);

  const lines = async (who) => (await by(who, 'my_updates')).items.filter((x) => x.unread);
  const [told, ...more] = await lines(javi);
  assert.equal(more.length, 0, 'six things are one line');
  assert.equal(told.title, 'Ada Tester handed you 6 things from Gabe Tester');
  assert.equal(told.note, '1 Space to lead, 2 Workbench items, 2 orders and 1 event');
  assert.equal(told.list.length, 6);
  assert.equal((await lines(cora)).length, 1);
  assert.deepEqual(await save(ada, everything, id), { id, moved: 10 }, 'the same save sent again changes nothing');
  assert.equal((await one('select count(*)::int c from hand_overs')).c, 1);

  assert.deepEqual(await by(ada, 'hand_over_undo', id), { back: 10, left: [] });
  assert.equal(await state(), before);
  assert.equal((await lines(javi)).length + (await lines(cora)).length, 0);
  assert.deepEqual(await by(ada, 'hand_over_undo', id), { back: 10, left: [] }, 'twice is once');
});

await test('Undo also works after they left, for a day, and only for whoever saved it', async () => {
  await leave();
  const before = await state();
  const id = randomUUID();
  await save(ada, everything, id);
  for (const who of [javi, cam, gus]) await refused(who, /Only/, 'hand_over_undo', id);
  await by(ada, 'hand_over_undo', id);
  assert.equal(await state(), before);
  const old = randomUUID();
  await save(ada, [line('item', i1, javi)], old);
  await db.query(`update hand_overs set at = now() - interval '2 days' where id = $1`, [old]);
  await refused(ada, /more than a day ago/, 'hand_over_undo', old);
});

await test('Undo leaves what somebody changed since, and names it', async () => {
  const id = randomUUID();
  await save(ada, everything, id);
  await by(javi, 'pm_update_item', i1, null, { title: 'Weld the whole frame' });
  await db.query(`update sponsor_promises set done_at = now() where id = $1`, [promise]);
  const out = await by(ada, 'hand_over_undo', id);
  assert.equal(out.back, 8);
  assert.deepEqual(out.left.map((x) => x.kind).sort(), ['item', 'promise']);
  assert.match(out.left.find((x) => x.kind === 'item').title, /Weld the frame/);
  assert.deepEqual([await owner(i1), await owner(i2)], [javi, gabe]);
});

await test('one line that can\'t move means nothing moves', async () => {
  const before = await state();
  const other = await item(CHAS, 'Not theirs', mia);
  const bad = [
    [line('item', other, javi), /changed while the window was open/],
    [line('eval', started, cam), /can't hand over/],
    [line('finished', finished, ada), /can't hand over/],
    [line('eval', blank, mia), /can't have/, 'nobody evaluates themself'],
    [line('sponsor', card, mia), /can't have/, 'someone who can\'t see Sponsors'],
    [line('item', i1, gus), /can't have/, 'a guest'],
    [line('item', i1, gabe), /can't have/, 'the leaver'],
    [line('item', i1, null), /can't have/],
    [line('nonsense', i1, javi), /changed while/],
  ];
  await db.query('delete from pm_items where id = $1', [other]).catch(() => {});
  for (const [l, why, what] of bad) {
    await assert.rejects(save(ada, [...everything.filter((x) => x.id !== l.id), l]), why, what || l.kind);
    assert.equal((await one('select count(*)::int c from hand_overs')).c, 0);
  }
  await assert.rejects(save(ada, [everything[0], everything[0]]), /twice/);
  await assert.rejects(save(ada, []), /Pick at least one/);
  void before;
  assert.equal(await owner(i2), gabe);
});

await test('two people at once: the second is told, and nothing of theirs is saved', async () => {
  await save(cam, [line('item', i1, javi)]);
  await assert.rejects(save(ada, [line('item', i1, kay), line('item', i2, kay)]), (e) => e.code === 'OS409' && /Nothing was handed over/.test(e.message));
  assert.deepEqual([await owner(i1), await owner(i2)], [javi, gabe]);
});

await test('nobody moves what they couldn\'t move one by one', async () => {
  const may = {
    [gabe]: ['item', 'space', 'event'], [cam]: ['item', 'space', 'request'], [cora]: ['sponsor', 'promise'], [kay]: [], [tia]: ['request'], [javi]: ['item'], [mia]: [],
  };
  for (const [who, kinds] of Object.entries(may)) {
    for (const l of everything.filter((x) => x.id !== i3)) {
      const label = `${await name(who)}: ${l.kind}`;
      await db.exec('savepoint t');
      if (kinds.includes(l.kind)) await save(who, [l]).catch((e) => assert.fail(`${label}: ${e.message}`));
      else await assert.rejects(save(who, [l]), /can't hand over/, label);
      await db.exec('rollback to savepoint t');
    }
  }
  await save(kay, [line('item', i3, kay)]);
});

await test('the leaver hands over the Space and its items together, though leading it is what lets them', async () => {
  const id = randomUUID();
  await save(gabe, [line('space', CHAS, javi), line('item', i1, javi), line('item', i2, javi), line('event', event, mia)], id);
  assert.deepEqual([await owner(i1), await owner(i2)], [javi, javi]);
  assert.equal((await by(mia, 'my_updates')).items[0].title, 'Gabe Tester handed you 1 thing');
  assert.deepEqual(await by(gabe, 'hand_over_undo', id), { back: 4, left: [] });
  await leave();
  await assert.rejects(save(gabe, [line('item', i1, javi)]), /Only people on the team/);
  await refused(gabe, /Only people on the team/, 'hand_over_list', gabe);
});

await test('evaluations with words in them stay: whoever took them would read them', async () => {
  const l = await list(ada);
  const lines = group(l, 'eval').lines;
  assert.deepEqual([lines.find((x) => x.id === blank).stays, lines.find((x) => x.id === started).stays], ['', 'started']);
  const [self] = await all(`insert into evals (kind, status, evaluator_id, subject_id, ce_id, member_name, rubric, answers) values ('self', 'final', $1, $1, $2, 'Mia', '{}', '{"q":"Private words"}') returning id`, [mia, gabe]);
  assert.equal(group(await list(ada), 'eval').lines.find((x) => x.id === self.id).stays, 'started', 'a self-evaluation that was sent in');
  await assert.rejects(save(ada, [line('eval', self.id, cam)]), /can't hand over/);
  assert.equal((await as(cam, () => all('select * from evals where id = any($1)', [[self.id, started]]))).length, 0);
});

const read = (who) => as(who, () => all('select answers, evaluator_id, status from evals where id = $1', [finished]));
await test('a finished evaluation: once its writer left, an Admin takes it over to share it, under the writer\'s name', async () => {
  // a kind of evaluation only its writer reads until it's shared
  const only = (await one('select eval_default_settings() as s')).s;
  only.visibility.eval = { ...only.visibility.eval, viewers: 'shared', extra: 'never' };
  await db.query('update evals set type_settings = $2 where id = $1', [finished, only]);
  assert.equal((await read(ada)).length, 0, 'an Admin can\'t read it before');
  await leave();
  const g = group(await list(ada), 'finished');
  assert.deepEqual([g.n, g.to, g.among], [1, null, [ada]], 'never suggested, and only for yourself');
  assert.equal((await read(ada)).length, 0, 'opening the window doesn\'t show it');
  await assert.rejects(save(ada, [line('finished', finished, cam)]), /can't have/);
  await refused(ada, /who wrote this eval/, 'eval_set_status', finished, 'shared');

  const id = randomUUID();
  await save(ada, [line('finished', finished, ada)], id);
  assert.equal((await read(ada))[0].evaluator_id, gabe, 'the writer stays');
  for (const who of [cam, tia, kay, mia, javi]) assert.equal((await read(who)).length, 0, `not ${await name(who)}`);
  await refused(ada, /Only the .* who wrote it can change it/, 'eval_set_status', finished, 'draft');
  await refused(ada, /who wrote this eval can change it/, 'eval_save', finished, { answers: { b1: 'Other words' } });
  await db.exec('savepoint t');
  await by(ada, 'hand_over_undo', id);
  assert.equal((await read(ada)).length, 0, 'Undo takes it away again');
  await db.exec('rollback to savepoint t');

  await by(ada, 'eval_set_status', finished, 'shared');
  assert.equal((await read(mia))[0].answers.b1, 'Finished words');
  assert.match((await by(mia, 'my_updates')).items.find((x) => x.kind === 'eval').note, /from Gabe Tester/);
  await db.query(`delete from profile_roles where user_id = $1 and role = 'admin'`, [ada]);
  assert.equal((await as(ada, () => all('select 1 from evals where id = $1', [finished]))).length, 0, 'and it ends with the Admin role');
});

await test('nobody else takes over a finished evaluation, and an Admin never their own', async () => {
  const own = await evaluation(ada, 'final', { answers: { b1: 'About Ada' } });
  await leave();
  for (const who of [cam, cora, tia]) {
    assert.ok(!group(await list(who), 'finished'));
    await assert.rejects(save(who, [line('finished', finished, who)]), /can't hand over/);
  }
  assert.ok(!group(await list(ada), 'finished').lines.some((x) => x.id === own));
  await assert.rejects(save(ada, [line('finished', own, ada)]), /Nothing was handed over/);
  await assert.rejects(save(ada, [line('eval', own, ada)]), /can't hand over one of these/);
  const bea = await person('Bea', 'admin');
  await save(bea, [line('finished', own, bea)]);
});

await test('nothing left: nothing listed, nothing hidden', async () => {
  const l = await list(ada, javi);
  assert.deepEqual([l.n, l.groups, l.others], [0, [], []]);
});

console.log(`\n${passed} passed`);
await db.close();
