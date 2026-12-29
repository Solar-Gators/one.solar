/**
 * A making Space (migration 148): anyone on the team asks, each process keeps its own list of builders, and every process
 * shares one workflow with its own request form.
 *
 *   node tests/making.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
/** Each test runs inside a transaction that is taken back, so it starts from the same Space. */
async function test(name, fn) {
  await db.exec('begin');
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 8).join('\n    ')}`);
    process.exitCode = 1;
  }
  await db.exec('rollback');
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function as(uid, fn) {
  await db.exec('savepoint s');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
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
const refused = (why, promise) => assert.rejects(promise, why);
let n = 0;
async function person(name, ...roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.toLowerCase()}${n}@ufl.edu`, { full_name: `${name} Tester` }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles.length ? roles : ['member']) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const ada = await person('Ada', 'member', 'admin');
const lea = await person('Lea');            // leads the Space
const pat = await person('Pat');            // builds 3D prints
const wes = await person('Wes');            // builds the other process
const rae = await person('Rae');            // asks
const otis = await person('Otis');          // asks too
const gus = await person('Gus', 'guest');
const alum = await person('Alma', 'alumni');

const template = await one(`select id, config from pm_templates where name = 'Build (3D prints)'`);
await db.exec('begin');
const S = (await by(ada, 'pm_save_project', null, { key: 'MAKE', name: 'Build', template_id: template?.id })).id;
await db.exec('commit');   // the team's own kinds of work come in here, at the end of the transaction
await db.exec('begin');
await by(ada, 'pm_save_project', S, { lead_id: lea });
const print = (await one(`select id from pm_types where project_id = $1 and name = '3D print'`, [S])).id;
await by(lea, 'pm_set_builder', print, pat, true);
const jet = (await by(lea, 'pm_add_process', S, { name: 'Example process', icon: '✂', color: 'teal', copy_from: print })).id;
await by(lea, 'pm_set_builder', jet, wes, true);
await db.exec('commit');

const ask = async (uid, type = print, extra = {}) => (await by(uid, 'pm_create_item', randomUUID(), {
  project_id: S, type_id: type, title: 'Sensor bracket', due_date: '2027-02-01', ...extra, custom: { [type === print ? 'how_many' : 'how_many_2']: 4, [type === print ? 'material' : 'material_2']: 'Not sure', ...extra.custom } })).id;
const row = (id) => one(`select i.*, s.name as step from pm_items i join pm_statuses s on s.id = i.status_id where i.id = $1`, [id]);
async function move(uid, id, name, p = {}) {
  const i = await row(id);
  const t = await one(`select id from pm_transitions where project_id = $1 and name = $2 and from_status = $3`, [S, name, i.status_id]);
  assert.ok(t, `a move "${name}" from ${i.step}`);
  await by(uid, 'pm_transition', id, t.id, p);
  return (await row(id)).step;
}
const pickup = { comment: 'On the second shelf', fields: { custom: { good_pieces: 4 } } };
const told = (uid) => all(`select kind, title, body from pm_notifications where user_id = $1 order by id`, [uid]);

console.log('A making Space');
await test('the start sets up one process, the five steps and Not made, and no team kinds of work', async () => {
  assert.deepEqual((await all(`select name from pm_types where project_id = $1 order by sort`, [S])).map((t) => t.name), ['3D print', 'Example process']);
  assert.deepEqual((await all(`select name from pm_statuses where project_id = $1 order by sort`, [S])).map((t) => t.name),
    ['Requested', 'Reviewing', 'In progress', 'Ready to pickup', 'Done', 'Not made']);
  assert.equal((await all(`select 1 from pm_workflows where project_id = $1`, [S])).length, 1, 'one shared workflow');
  const cols = (await one(`select config from pm_views where project_id = $1 and kind = 'board'`, [S])).config.columns.flatMap((c) => c.status_ids);
  assert.equal((await all(`select 1 from pm_statuses where project_id = $1 and id = any($2::uuid[])`, [S, cols])).length, 6, 'every step is on the board');
  await by(ada, 'pm_save_kind', null, { name: 'Another kind' });
  assert.equal((await all(`select 1 from pm_types where project_id = $1`, [S])).length, 2);
});

await test('from request to done, and the requester hears where it is', async () => {
  const id = await ask(rae);
  assert.equal((await row(id)).owner_id, null);
  assert.equal(await move(pat, id, 'Review'), 'Reviewing');
  assert.equal((await row(id)).owner_id, pat, 'whoever reviews it owns it');
  assert.equal(await move(pat, id, 'Start'), 'In progress');
  await refused(/Good Pieces|Good pieces/i, move(pat, id, 'Ready to pickup', { comment: 'Shelf' }));
  await refused(/comment/, move(pat, id, 'Ready to pickup', { fields: pickup.fields }));
  assert.equal(await move(pat, id, 'Ready to pickup', pickup), 'Ready to pickup');
  const mine = await told(rae);
  assert.ok(mine.some((x) => /Ready to pickup/.test(x.title) && /On the second shelf/.test(x.body)), JSON.stringify(mine));
  assert.ok(!mine.some((x) => /Owner/.test(x.body)), 'no second notice about the owner');
  await refused(/For the requester/, move(otis, id, 'Got it'));
  assert.equal(await move(rae, id, 'Got it'), 'Done');
});

await test('going back needs a reason, and the requester sees it', async () => {
  const id = await ask(rae);
  await move(pat, id, 'Review');
  await move(pat, id, 'Start');
  await refused(/comment/, move(pat, id, 'Try again'));
  assert.equal(await move(pat, id, 'Try again', { comment: 'It came off the bed' }), 'Reviewing');
  assert.ok((await told(rae)).some((x) => /came off the bed/.test(x.body)));
  await move(pat, id, 'Start');
  await move(pat, id, 'Ready to pickup', pickup);
  assert.equal(await move(rae, id, 'Doesn\'t fit', { comment: 'The hole is too small' }), 'Reviewing');
  assert.ok((await told(pat)).some((x) => /hole is too small/.test(x.body)));
  assert.equal(await move(pat, id, 'Can\'t make it', { comment: 'The wall is too thin' }), 'Not made');
  assert.ok((await told(rae)).some((x) => /wall is too thin/.test(x.body)));
});

await test('a requester withdraws their own, only before a builder looks', async () => {
  const id = await ask(rae);
  await refused(/For the requester/, move(otis, id, 'Withdraw'));
  assert.equal(await move(rae, id, 'Withdraw'), 'Not made');
  const later = await ask(rae);
  await move(pat, later, 'Review');
  assert.equal((await one(`select count(*)::int c from pm_transitions where project_id = $1 and name = 'Withdraw' and from_status = $2`, [S, (await row(later)).status_id])).c, 0);
});

await test('only that process\'s builders, the lead and Admins make builder moves', async () => {
  for (const [who, why] of [[rae, /Only a builder for "3D print"/], [wes, /Only a builder for "3D print"/], [gus, /./], [alum, /./], [null, /./]])
    await refused(why, move(who, await ask(rae), 'Review'));
  await refused(/Only a builder for "Example process"/, move(pat, await ask(rae, jet), 'Review'));
  for (const who of [pat, lea, ada]) assert.equal(await move(who, await ask(rae), 'Review'), 'Reviewing');
  assert.equal(await move(wes, await ask(rae, jet), 'Review'), 'Reviewing');
});

await test('making a request straight into a later step follows the same rule', async () => {
  const st = (await one(`select id from pm_statuses where project_id = $1 and name = 'Reviewing'`, [S])).id;
  await refused(/Only a builder/, ask(rae, print, { status_id: st }));
});

await test('someone taken off the list, or off the team, can\'t build any more', async () => {
  const a = await ask(rae);
  await by(lea, 'pm_set_builder', print, pat, false);
  await refused(/Only a builder/, move(pat, a, 'Review'));
  await by(lea, 'pm_set_builder', print, pat, true);
  await db.query(`delete from profile_roles where user_id = $1`, [pat]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'alumni')`, [pat]);
  await refused(/./, move(pat, a, 'Review'));
  await db.query(`delete from pm_notifications`);
  await ask(rae);
  assert.equal((await told(pat)).length, 0, 'and hears nothing');
});

await test('the builder list is the lead\'s: nobody else changes it, and only the team is on it', async () => {
  for (const who of [rae, pat, gus, alum, null]) await refused(/./, by(who, 'pm_set_builder', print, otis, true));
  for (const who of [gus, alum, randomUUID()]) await refused(/on the team/, by(lea, 'pm_set_builder', print, who, true));
  await refused(/permission denied/, as(rae, () => db.query(`insert into pm_builders (type_id, user_id, project_id) values ($1, $2, $3)`, [print, rae, S])));
  await by(lea, 'pm_set_builder', print, otis, true);
  await by(lea, 'pm_set_builder', print, otis, true);
  assert.equal((await as(rae, () => all(`select 1 from pm_builders where type_id = $1`, [print]))).length, 2, 'the team can see who builds');
  assert.equal((await as(gus, () => all(`select 1 from pm_builders`))).length, 0, 'guests can\'t');
  const other = (await by(ada, 'pm_save_project', null, { key: 'OTHR', name: 'Other' })).id;
  const task = (await one(`select id from pm_types where project_id = $1 limit 1`, [other])).id;
  await refused(/no moves for builders/, by(ada, 'pm_set_builder', task, pat, true));
});

await test('a private making Space: only someone added to it can be a builder', async () => {
  await by(ada, 'pm_save_project', S, { visibility: 'private' });
  await refused(/People and roles first/, by(ada, 'pm_set_builder', print, otis, true));
});

await test('a new request tells that process\'s builders, or the lead when there are none', async () => {
  await ask(rae);
  const got = await told(pat);
  assert.equal(got.length, 1);
  assert.equal(got[0].title, 'New request: Sensor bracket');
  assert.match(got[0].body, /Rae Tester asked for MAKE-\d+ \(3D print\), needed by Feb 1\./);
  assert.equal((await told(wes)).length, 0);
  assert.equal((await told(lea)).length, 0);
  await by(lea, 'pm_set_builder', print, pat, false);
  await ask(rae);
  assert.equal((await told(lea)).length, 1);
});

await test('a request changed to another process tells those builders', async () => {
  const id = await ask(rae);
  await by(rae, 'pm_update_item', id, null, { type_id: jet });
  assert.equal((await told(wes)).length, 1);
  await refused(/Only a builder for "Example process"/, move(pat, id, 'Review'));
});

await test('the request form asks for what it needs', async () => {
  await refused(/Material/, by(rae, 'pm_create_item', null, { project_id: S, type_id: print, title: 'x', due_date: '2027-02-01' }));
  await refused(/choices/, ask(rae, print, { custom: { material: 'Gold' } }));
  await refused(/less than 1/, ask(rae, print, { custom: { how_many: 0 } }));
  await refused(/./, ask(gus));
  await refused(/./, ask(alum));
});

const form = (type) => one(`select sections, updated_at from pm_layouts where type_id = $1 and kind = 'create'`, [type]);
/** The questions of a process as the page sends them back, unchanged. */
const questions = async (type) => {
  const fields = await all(`select * from pm_fields where project_id = $1 and archived_at is null`, [S]);
  return (await form(type)).sections.flatMap((s) => s.fields).map((q) => {
    const f = fields.find((x) => `cf.${x.key}` === q.key);
    return { key: q.key, name: f?.name || q.label, kind: f?.type, hint: f?.description ?? q.hint, options: f?.options || [], need: q.required ? 'required' : 'optional', picture: q.picture };
  });
};
const save = async (uid, type, qs) => by(uid, 'pm_save_questions', type, { seen: (await one(`select updated_at::text as t from pm_layouts where type_id = $1 and kind = 'create'`, [type])).t, questions: qs });

await test('a new process shares the workflow and has questions of its own', async () => {
  const [a, b] = await Promise.all([print, jet].map((t) => one(`select workflow_id from pm_types where id = $1`, [t])));
  assert.equal(a.workflow_id, b.workflow_id);
  const [mine, copy] = [await questions(print), await questions(jet)];
  assert.deepEqual(copy.map((q) => q.name), ['Model', 'How many', 'Needed by', 'Material', 'Color', 'What is it for?'], 'a copy to start from');
  copy.find((q) => q.name === 'Material').options = ['Example sheet'];
  Object.assign(copy.find((q) => q.name === 'Model'), { name: 'Flat cut file', options: ['DXF'], hint: '' });
  await save(lea, jet, copy);
  assert.deepEqual(await questions(print), mine, 'the first one stays as it was');
  await refused(/choices/, ask(rae, jet));
  await ask(rae, jet, { custom: { material_2: 'Example sheet' } });
  assert.equal((await all(`select 1 from pm_builders where type_id = $1 and user_id = $2`, [jet, pat])).length, 0, 'builders aren\'t copied');
  const cards = (await one(`select config from pm_views where project_id = $1`, [S])).config.card_fields;
  assert.ok(cards.includes('cf.material_2'), 'its cards show the same answers');
});

await test('the lead adds, changes, reorders, turns off and removes questions', async () => {
  let qs = await questions(print);
  qs.unshift({ name: '2nd drawing!', kind: 'files', options: ['PDF', 'DXF'], hint: 'With sizes', need: 'required' });
  qs.push({ name: 'Material', kind: 'text', hint: '', need: 'optional' });   // the same name twice is fine: its own key
  qs.find((q) => q.name === 'Color').need = 'off';
  qs.find((q) => q.name === 'Needed by').name = 'Need it by';
  await save(lea, print, qs);
  const now = await questions(print);
  assert.deepEqual(now.slice(0, 2).map((q) => [q.name, q.need, q.hint]), [['2nd drawing!', 'required', 'With sizes'], ['Model', 'required', 'One part per request.']]);
  assert.ok(now.some((q) => q.name === 'Need it by') && !now.some((q) => q.name === 'Color'));
  assert.equal((await one(`select archived_at from pm_fields where project_id = $1 and key = 'color'`, [S])).archived_at, null, 'not asked, but still there');
  // a removed question goes, unless a request has an answer to it
  await ask(rae);
  const { kept } = await save(lea, print, now.filter((q) => !['2nd drawing!', 'Material'].includes(q.name)));
  assert.deepEqual(kept, ['Material', 'Color', 'Drawing'].filter((x) => kept.includes(x)));
  assert.ok(kept.includes('Material'), 'its answers stay');
  assert.equal((await all(`select 1 from pm_fields where project_id = $1 and name = '2nd drawing!' and archived_at is null`, [S])).length, 0);
  assert.equal((await one(`select custom from pm_items where type_id = $1`, [print])).custom.material, 'Not sure');
  assert.equal((await one(`select archived_at from pm_fields where project_id = $1 and key = 'good_pieces'`, [S])).archived_at, null, 'what a step needs is never removed');
});

await test('questions that make no sense are refused, and two leads don\'t undo each other', async () => {
  const qs = await questions(print);
  for (const who of [rae, pat, gus, alum, null]) await refused(/./, save(who, print, qs));
  await refused(/name/, save(lea, print, [...qs, { name: ' ', kind: 'text', need: 'optional' }]));
  await refused(/file type/, save(lea, print, [...qs, { name: 'x', kind: 'files', options: [], need: 'optional' }]));
  await refused(/file type/, save(lea, print, [...qs, { name: 'x', kind: 'files', options: ['EXE'], need: 'optional' }]));
  for (const kind of ['formula', 'pictures']) await refused(/kind/, save(lea, print, [...qs, { name: 'x', kind, need: 'optional' }]));   // (164: pictures go in the description)
  await refused(/twice/, save(lea, print, [...qs, qs[0]]));
  await refused(/at least one question/, save(lea, print, []));
  await refused(/exist any more/, save(lea, print, [{ ...qs[0], key: 'cf.model_2' }]));   // the other process's
  await refused(/Someone else/, by(lea, 'pm_save_questions', print, { seen: '2020-01-01', questions: qs }));
});

await test('a field several kinds share stays shared', async () => {
  await by(lea, 'pm_save_field', S, null, { key: 'nozzle', name: 'Nozzle', type: 'text', type_ids: [print, jet] });
  const id = (await by(lea, 'pm_add_process', S, { name: 'Third', copy_from: print })).id;
  assert.deepEqual((await one(`select type_ids from pm_fields where project_id = $1 and key = 'nozzle'`, [S])).type_ids, [print, jet, id]);
  await refused(/other kinds of work/, save(lea, print, [...await questions(print), { key: 'cf.nozzle', name: 'Tip', need: 'optional' }]));
});

const file = (uid, item, key, name, mime, width = null, path = `item/${item}/${randomUUID()}-x`) => by(uid, 'pm_add_file', item, key, path, name, 1000, mime, '', width);
await test('files and pictures answer a question: the right kinds, only by who may change the request', async () => {
  const id = await ask(rae);
  await by(lea, 'pm_save_field', S, null, { key: 'pictures', name: 'Pictures', type: 'pictures', type_ids: [print] });   // a question from before 164
  await file(rae, id, 'model', 'bracket.STL', 'model/stl');
  await file(rae, id, 'model', 'bracket.stp', 'model/step');
  await refused(/it takes STL, 3MF, STEP/, file(rae, id, 'model', 'bracket.dxf', 'application/dxf'));
  await refused(/isn't a picture/, file(rae, id, 'pictures', 'a.pdf', 'application/pdf'));
  await refused(/isn't asked/, file(rae, id, 'model_2', 'a.dxf', 'application/dxf'));
  await refused(/isn't asked/, file(rae, id, 'material', 'a.png', 'image/png'));
  await refused(/wrong place/, file(rae, id, 'model', 'a.stl', 'model/stl', null, `item/${randomUUID()}/x`));
  const plain = await file(rae, id, 'pictures', 'plain.png', 'image/png');
  assert.equal((await one(`select width from attachments where id = $1`, [plain])).width, null, 'the usual size until someone sizes it');
  await by(rae, 'delete_attachment', plain);
  const pic = await file(rae, id, 'pictures', 'a.png', 'image/png', 5000);
  assert.equal((await one(`select width from attachments where id = $1`, [pic])).width, 2000);
  for (const who of [otis, pat, gus, alum, null]) {
    await refused(/./, file(who, id, 'pictures', 'b.png', 'image/png'));
    await refused(/./, by(who, 'pm_set_picture', pic, { width: 200 }));
  }
  await by(rae, 'pm_set_picture', pic, { width: 412.4, place: 5 });
  assert.deepEqual(await one(`select width, place::int from attachments where id = $1`, [pic]), { width: 412, place: 5 });
  await by(rae, 'pm_set_picture', pic, { width: 1 });
  assert.equal((await one(`select width from attachments where id = $1`, [pic])).width, 80);
  // whoever builds it owns it, so they can add pictures too
  await move(pat, id, 'Review');
  await file(pat, id, 'pictures', 'done.png', 'image/png', 300);
  const sees = async (uid) => (await as(uid, () => all(`select 1 from attachments where pm_item_id = $1`, [id])).catch(() => [])).length;
  assert.deepEqual([await sees(rae), await sees(otis), await sees(gus), await sees(alum), await sees(null)], [4, 4, 0, 0, 0], 'the team can see them, guests and alumni can\'t');
  await by(ada, 'pm_save_project', S, { visibility: 'private' });
  assert.equal(await sees(otis), 0, 'a private Space keeps them to its people');
  await db.query(`update pm_items set archived_at = now() where id = $1`, [id]);
  await refused(/./, by(ada, 'pm_set_picture', pic, { width: 200 }));
});

await test('a picture in the description (164): asked for as the lead chose, and when it has to be there the request isn\'t sent without one', async () => {
  const choose = async (picture) => save(lea, print, (await questions(print)).map((q) => (q.key === 'description' ? { ...q, picture } : q)));
  const chosen = async () => (await questions(print)).find((q) => q.key === 'description').picture;
  const put = async (uid, project = S) => {
    const pic = randomUUID();
    await by(uid, 'pm_add_picture', 'space', project, pic, `space/${project}/${pic}.png`, 'a.png', 1, 'image/png');
    return `![](picture:${pic} 320x200)`;
  };
  assert.equal(await chosen(), 'optional', 'as the Pictures question was');
  await ask(rae);
  await choose('required');
  const need = /needs a picture: paste one into "What is it for\?"/;
  await refused(need, ask(rae));
  await refused(need, ask(rae, print, { description: 'No picture' }));
  await refused(need, ask(rae, print, { description: `![](picture:${randomUUID()} 320x200)` }), 'one that never arrived');
  const hidden = (await by(ada, 'pm_save_project', null, { key: 'HID', name: 'Hidden' })).id;
  const theirs = await put(ada, hidden);
  await by(ada, 'pm_save_project', hidden, { visibility: 'private' });
  await refused(need, ask(rae, print, { description: theirs }), 'one the sender can\'t open');
  const id = await ask(rae, print, { description: `Here ${await put(rae)}` });
  assert.equal((await one(`select count(*)::int n from attachments where pm_item_id = $1 and picture is not null and field_key is null`, [id])).n, 1);
  await by(rae, 'pm_update_item', id, null, { description: 'Taken out later' });
  await ask(rae, jet, { custom: { material_2: 'PLA' } });   // the other process has its own choice
  await choose('off');
  assert.equal(await chosen(), undefined);
  await ask(rae);
});

await test('only the lead adds a process, with a new name', async () => {
  for (const who of [rae, pat, gus, null]) await refused(/./, by(who, 'pm_add_process', S, { name: 'Mine', copy_from: print }));
  await refused(/already has/, by(lea, 'pm_add_process', S, { name: ' 3d PRINT ', copy_from: print }));
  await refused(/name/, by(lea, 'pm_add_process', S, { name: ' ', copy_from: print }));
  await refused(/Pick one/, by(lea, 'pm_add_process', S, { name: 'x', copy_from: randomUUID() }));
});

await test('archived: no new requests, no new builders, and an archived request stays put', async () => {
  const id = await ask(rae);
  await db.query(`update pm_items set archived_at = now() where id = $1`, [id]);
  await refused(/archived/, move(pat, id, 'Review'));
  await by(lea, 'pm_save_type', S, jet, { archived: true });
  await refused(/Pick one/, ask(rae, jet));
  await refused(/archived/, by(lea, 'pm_set_builder', jet, otis, true));
  await by(ada, 'pm_save_project', S, { archived: true });
  await refused(/archived/, ask(rae));
});

await test('nobody is made a builder by a level: the list of builders does that', async () => {
  const role = (await one(`select id from pm_roles where project_id = $1 and key = 'builder'`, [S])).id;
  await refused(/Processes and builders/, by(ada, 'pm_set_member', S, otis, role));
  await refused(/Only a builder/, move(otis, await ask(rae), 'Review'));
});

await test('other Spaces: a move for people who work there is refused for whoever only looks', async () => {
  const P = (await by(ada, 'pm_save_project', null, { key: 'REG', name: 'Regular' })).id;
  const role = (await one(`select id from pm_roles where project_id = $1 and key = 'contributor'`, [P])).id;
  const type = await one(`select id, workflow_id from pm_types where project_id = $1 and name = 'Task'`, [P]);
  const t = (await one(`update pm_transitions set role_ids = array[$2::uuid] where id = (select id from pm_transitions where workflow_id = $1 order by sort desc limit 1) returning id`, [type.workflow_id, role])).id;
  await by(ada, 'pm_set_member', P, otis, role);
  await by(ada, 'pm_set_member', P, wes, (await one(`select id from pm_roles where project_id = $1 and key = 'viewer'`, [P])).id);
  const id = (await by(ada, 'pm_create_item', null, { project_id: P, type_id: type.id, title: 'Task' })).id;
  await refused(/Only people who work in this Space/, by(wes, 'pm_transition', id, t, {}));
  await by(otis, 'pm_transition', id, t, {});
});

console.log(`\n${passed} passed`);
