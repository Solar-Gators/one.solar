/**
 * Home's line for each group you lead (hub/leadGroups.js): who has one, that each number and the list it opens always hold the
 * same items, and where "In review" is in a workflow (orders/js/projects/quickWork.js). Real users on PGlite with every migration.
 *
 *   node tests/leadGroups.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
globalThis.matchMedia = () => ({ matches: false });
globalThis.addEventListener = () => {};
globalThis.document = { documentElement: { setAttribute() {} } };
globalThis.window = globalThis;
globalThis.location = { href: 'http://localhost/', origin: 'http://localhost', hostname: 'localhost', pathname: '/', hash: '' };
const { leadWork, leadNumbers, leadHtml } = await import('../hub/leadGroups.js');
const { carsInOrder, currentCar, quickWork, reviewSteps, workNow } = await import('../orders/js/projects/quickWork.js');
const { askGroups, groupsSoon } = await import('../shared/my-groups.js');
const { browserOf } = await import('../shared/forget.js');

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (...a) => (await q(...a))[0];
let turn = Promise.resolve();   // one connection: one question at a time, each as its own person
const as = (uid, sql, params) => (turn = turn.catch(() => {}).then(async () => {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return await q(sql, params); } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); }
}));
const rpc = (uid, fn, args) => { const k = Object.keys(args); return as(uid, `select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(', ')}) as r`, Object.values(args)).then((r) => r[0].r); };
/** What the page's database client can do, as this person. asked: each question, in order. */
const client = (uid, asked = []) => {
  const answer = (p) => p.then((data) => ({ data, error: null }), (error) => ({ data: null, error }));
  return { asked, rpc: (fn, args = {}) => (asked.push(fn), answer(rpc(uid, fn, args))),
    from: (t) => { asked.push(t); const w = [], v = []; const z = { cols: '*',
      select: (c) => ((z.cols = c), z), eq: (c, x) => (v.push(x), w.push(`${c} = $${v.length}`), z), in: (c, x) => (v.push(x), w.push(`${c} = any($${v.length})`), z),
      then: (ok, no) => answer(as(uid, `select ${z.cols} from ${t}${w.length ? ` where ${w.join(' and ')}` : ''}`, v)).then(ok, no) };
    return z; } };
};

let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `u-lead${n}@ufl.edu`, { full_name: name }]);
  await q('delete from profile_roles where user_id = $1', [id]);
  for (const r of roles) await q('insert into profile_roles (user_id, role) values ($1, $2)', [id, r]);
  return id;
}
const { k: LEAD } = await one(`select public.eval_seed_key('subsystem_lead') k`), { k: CE } = await one(`select public.eval_seed_key('ce') k`);
const admin = await person('Ada Admin', ['admin']), lee = await person('Lee Lead', [LEAD]), mia = await person('Mia Member', ['member']), cal = await person('Cal Chief', [CE]), nam = await person('Nam Named', ['member']);
const gone = await person('Gil Gone', ['member']);
const { id: division } = await one(`insert into org_divisions (name) values ('Test Power') returning id`);
const subsystem = async (name, sort) => (await one('insert into org_subsystems (division_id, name, sort) values ($1, $2, $3) returning id', [division, name, sort])).id;
const sub = { pack: await subsystem('Test Pack', 1), motor: await subsystem('Test Motor', 2), wheel: await subsystem('Test Wheel', 3) };
const spaceOf = async (s) => one('select id, key from pm_projects where subsystem_id = $1 and archived_at is null order by created_at limit 1', [s]);
for (const [name, s] of Object.entries(sub)) if (!(await spaceOf(s))) await rpc(admin, 'pm_save_project', { p_id: null, p: { key: name.toUpperCase(), name, subsystem_id: s, division_id: division } });
const pack = await spaceOf(sub.pack), motor = await spaceOf(sub.motor), wheel = await spaceOf(sub.wheel);
const place = (who, s, leads = false, main = false) => q('insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, $4, $5)', [who, division, s, main, leads]);
await place(lee, sub.pack, true, true); await place(lee, sub.motor);
await place(mia, sub.pack, false, true); await place(cal, sub.pack, false, true); await place(admin, sub.motor, false, true); await place(nam, sub.wheel, false, true);

const config = async (space) => ({ statuses: await q('select * from pm_statuses where project_id = $1', [space.id]), transitions: await q('select * from pm_transitions where project_id = $1', [space.id]),
  types: await q('select * from pm_types where project_id = $1', [space.id]), roles: await q('select * from pm_roles where project_id = $1', [space.id]) });
const cfg = await config(pack);
const kind = (level) => cfg.types.filter((t) => t.level === level && !t.is_milestone).sort((a, b) => a.sort - b.sort)[0];
const step = (category, nth = 0) => cfg.statuses.filter((s) => s.category === category && s.workflow_id === kind(1).workflow_id).sort((a, b) => a.sort - b.sort)[nth];
const day = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
async function item(title, { level = 1, at = step('todo'), ...set } = {}) {
  const it = await rpc(admin, 'pm_create_item', { p_op: randomUUID(), p: { project_id: pack.id, type_id: kind(level).id, title, ...(set.parent_id ? { parent_id: set.parent_id } : {}) } });
  for (const [k, v] of Object.entries({ owner_id: lee, ...set, status_id: at.id, category: at.category })) await q(`update pm_items set ${k} = $1 where id = $2`, [v, it.id]);
  return it;
}
/** What Home says for this person, as { group: { review, late, blocked, noowner } }. */
const home = async (uid) => { browserOf(uid); const c = client(uid); return leadNumbers(c, await leadWork(c, await askGroups(c, uid))); };
const numbers = async (uid) => Object.fromEntries((await home(uid)).map((w) => [w.group.name, w.counts]));
/** The list behind a number: what …/list?quick= asks the database, for the car a Space opens on. */
const listOf = async (uid, k, space = pack) => {
  const filter = { all: [{ f: 'category', op: 'ne', v: 'done' }, quickWork(k, await config(space)), workNow(await q('select * from pm_programs'))].filter(Boolean) };
  return (await rpc(uid, 'pm_search', { p: { project: space.id, filter, sort: 'due', limit: 1000 } })).items.map((i) => i.title).sort();
};

console.log('Home: a line for each group you lead');

await test('"In review" is read from the workflow: the last step before done, or the step an approval leads out of; never from a name', () => {
  const flow = (steps, moves = [], roles = []) => reviewSteps({ statuses: steps.map(([id, category], i) => ({ id, category, sort: i, workflow_id: 'w', project_id: 'p' })), transitions: moves.map((m) => ({ workflow_id: 'w', project_id: 'p', role_ids: [], ...m })), roles });
  const four = [['a', 'todo'], ['b', 'doing'], ['c', 'doing'], ['d', 'done']];
  assert.deepEqual(flow(four), { ids: ['c'], any: true });
  assert.deepEqual(flow([['a', 'todo'], ['b', 'doing'], ['d', 'done']]), { ids: [], any: false }, 'one step under way is the work itself');
  assert.deepEqual(flow([['a', 'todo'], ['b', 'doing'], ['c', 'doing'], ['e', 'doing'], ['d', 'done']], [{ from_status: 'c', to_status: 'e', require_approval: true }]), { ids: ['c'], any: true }, 'approved comes after it');
  assert.deepEqual(flow(four, [{ from_status: null, to_status: 'd', require_approval: true }]), { ids: [], any: true }, 'approval from anywhere: only what was asked for');
  assert.deepEqual(flow(four, [{ from_status: 'a', to_status: 'b', role_ids: ['x'] }], [{ id: 'x', key: 'builder', project_id: 'p' }]), { ids: [], any: false }, 'a process waits for its builders and whoever asked');
});

const car = async (name, current, start) => (await one('insert into pm_programs (name, is_current, start_date) values ($1, $2, $3) returning id', [name, current, start])).id;
await q('update pm_programs set is_current = false');
const old = await car('Test car old', false, '2024-08-01'), now = await car('Test car now', true, '2026-08-01');
const review = step('doing', 1);
await item('Look at the drawing', { at: review, program_id: now });
await item('Late one', { due_date: day(-3) });
await item('Late and nobody', { due_date: day(-3), owner_id: null, program_id: now });
await item('Whoever left had it', { owner_id: gone });
await q('delete from profile_roles where user_id = $1', [gone]);
const top = await item('A whole project', { level: 0, owner_id: null });
await item('A part of it', { parent_id: top.id, owner_id: null });
const parent = await item('With parts');
await item('A sub-item to review', { level: 2, parent_id: parent.id, at: review, due_date: day(-2), owner_id: null });
const bad = { due_date: day(-9), owner_id: null };
await item('Put away', { ...bad, at: review, archived_at: new Date().toISOString() });
await item('Finished', { ...bad, at: step('done') });
await item('The last car\'s', { ...bad, at: review, program_id: old });

await test('each number and its list hold the same items: archived, done and past cars left out, sub-items in, for whoever leads it', async () => {
  const WANT = { review: ['A sub-item to review', 'Look at the drawing'], late: ['A sub-item to review', 'Late and nobody', 'Late one'], noowner: ['A part of it', 'A sub-item to review', 'Late and nobody', 'Whoever left had it'] };
  const said = (await numbers(lee))['Test Pack'];
  for (const [k, titles] of Object.entries(WANT)) {
    assert.deepEqual(await listOf(lee, k), titles, k);
    assert.equal(said[k], titles.length, k);
  }
});
await test('asked for an approval counts as in review, in any step; decided, it does not', async () => {
  const it = await item('Asks for a yes', { at: step('doing') });
  const move = cfg.transitions.find((t) => t.workflow_id === kind(1).workflow_id);
  const [a] = await q('insert into pm_approvals (item_id, project_id, transition_id, requested_by) values ($1, $2, $3, $4) returning id', [it.id, pack.id, move.id, mia]);
  assert.equal((await numbers(lee))['Test Pack'].review, 3);
  assert.ok((await listOf(lee, 'review')).includes('Asks for a yes'));
  await q(`update pm_approvals set status = 'approved' where id = $1`, [a.id]);
  assert.equal((await numbers(lee))['Test Pack'].review, 2);
});
await test('a Space that changed its workflow: the new step counts, whatever it is called, and the list with it', async () => {
  await q(`update pm_statuses set name = 'Somebody checks' where id = $1`, [review.id]);
  assert.equal((await numbers(lee))['Test Pack'].review, 2);
  const [extra] = await q(`insert into pm_statuses (workflow_id, project_id, name, category, sort) values ($1, $2, 'Second look', 'doing', $3) returning *`, [review.workflow_id, pack.id, review.sort + 1]);
  await item('Nearly done', { at: extra });
  assert.equal((await numbers(lee))['Test Pack'].review, 1);
  assert.deepEqual(await listOf(lee, 'review'), ['Nearly done']);
  await q('delete from pm_items where status_id = $1', [extra.id]);
  await q('delete from pm_statuses where id = $1', [extra.id]);
});
await test('who has a line: whoever was given the group to lead, or is named as its Space\'s lead; not a member, the division\'s Chief Engineer or an Admin', async () => {
  for (const who of [mia, cal, admin, nam]) assert.deepEqual(await numbers(who), {});
  assert.deepEqual(Object.keys(await numbers(lee)), ['Test Pack'], 'in Motor too, and doesn\'t lead it');
  await q('update pm_projects set lead_id = $1 where id = $2', [nam, wheel.id]);
  const it = await rpc(admin, 'pm_create_item', { p_op: randomUUID(), p: { project_id: wheel.id, type_id: (await config(wheel)).types.find((t) => t.level === 1).id, title: 'Spokes' } });
  await q('update pm_items set owner_id = null where id = $1', [it.id]);
  assert.deepEqual(await numbers(nam), { 'Test Wheel': { review: 0, late: 0, blocked: 0, noowner: 1 } });
  // somebody who stops being a lead (the role goes) has none
  await q('delete from profile_roles where user_id = $1', [lee]); await q(`insert into profile_roles (user_id, role) values ($1, 'member')`, [lee]);
  assert.deepEqual(await numbers(lee), {});
  await q('insert into profile_roles (user_id, role) values ($1, $2)', [lee, LEAD]); await q('update person_org set leads = true where user_id = $1 and subsystem_id = $2', [lee, sub.pack]);
});
await test('nothing is counted that can\'t be opened, also while the browser still remembers the group', async () => {
  const c = client(lee), groups = await askGroups(c, lee), work = await leadWork(c, groups);
  assert.equal((await leadNumbers(c, work)).length, 1);
  await q(`update pm_projects set visibility = 'private', subsystem_id = null where id = $1`, [pack.id]);
  assert.deepEqual(await leadNumbers(c, work), []);
  assert.deepEqual(await numbers(lee), {});
  await q(`update pm_projects set visibility = 'team', subsystem_id = $2 where id = $1`, [pack.id, sub.pack]);
});
await test('who leads nothing asks nothing; a lead\'s questions are two steps after the groups, and a browser that knows them skips that', async () => {
  browserOf(mia);
  await askGroups(client(mia), mia);
  const m = client(mia);
  assert.deepEqual(await leadNumbers(m, await leadWork(m, await groupsSoon(m, mia))), []);
  assert.deepEqual(m.asked, []);
  browserOf(lee);
  await askGroups(client(lee), lee);
  const l = client(lee);
  await leadNumbers(l, await leadWork(l, await groupsSoon(l, lee)));
  assert.deepEqual(l.asked, ['pm_programs', 'pm_statuses', 'pm_transitions', 'pm_types', 'pm_roles', 'pm_counts']);
});
await test('more groups than one question takes; an answer that fails says so', async () => {
  const work = await leadWork(client(lee), Array.from({ length: 9 }, (_, i) => ({ key: `G${i}`, name: `G${i}`, leads: pack.id }))), c = client(lee);
  const all = await leadNumbers(c, work);
  assert.equal(all.length, 9);
  assert.ok(all.every((w) => w.counts.late === 3));
  assert.deepEqual(c.asked, ['pm_counts', 'pm_counts', 'pm_counts']);
  await assert.rejects(leadNumbers({ rpc: async () => ({ error: new Error('Failed to fetch') }) }, work), /Failed to fetch/);
});
await test('the line: zero is left out, each number opens its list and says the whole of it out loud; nothing at all, no line', () => {
  const html = leadHtml([{ group: { key: 'BP', name: 'Battery <Pack>', icon: 'bolt', division, tone: 3 }, counts: { review: 1, late: 0, blocked: 2, noowner: 3 } }]);
  assert.equal(html.match(/class="ld-fig/g).length, 3);
  assert.match(html, /quick=blocked" aria-label="[^"]*: 2 stuck"/);
  assert.match(html, /href="[^"]*projects\/#\/projects\/p\/BP\/list\?quick=review" aria-label="Battery &lt;Pack&gt;: 1 to review"/);
  assert.match(html, /quick=noowner" aria-label="[^"]*: 3 free to take"/);
  assert.doesNotMatch(html, /title=|<Pack>|class="btn/);
  assert.equal(leadHtml([]), '');
});
await test('the car a Space opens on: the current one and work without a car; none marked current, the first; no cars, all of it', () => {
  const g = (id, more) => ({ id, name: id, sort: 1, start_date: null, archived_at: null, is_current: false, ...more });
  const cars = [g('b', { start_date: '2026-01-01' }), g('a', { start_date: '2025-01-01' }), g('z', { start_date: '2020-01-01', archived_at: '2025-01-01', is_current: true })];
  assert.deepEqual(carsInOrder(cars).map((x) => x.id), ['a', 'b']);
  assert.equal(currentCar(cars).id, 'a');
  assert.deepEqual(workNow(cars), { any: [{ f: 'program', op: 'in', v: ['a'] }, { f: 'program', op: 'empty' }] });
  assert.equal(workNow([]), null);
});

console.log(`\n${passed} passed`);
