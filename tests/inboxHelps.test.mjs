/**
 * The Inbox helps you go on (…_inbox_helps.sql): a part that came is told to the owner of the work that waits for it; "Stuck" asks one person,
 * whose comment answers it; self-evals sent to you are one line. Who sees each of them, and above all who doesn't.
 *
 *   node tests/inboxHelps.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one } = t;
const { test, done } = tests('The Inbox helps you go on');

const ada = await t.person('Ada Admin', ['admin']);
const nadia = await t.person('Nadia Nakamura', ['member']);
const hassan = await t.person('Hassan Haddad', ['member']);
const tess = await t.person('Tess Treasurer', ['member', 'treasurer']);
const cleo = await t.person('Cleo Chief', ['ce', 'member']);
const mel = await t.person('Mel Member', ['member']);
const gus = await t.person('Gus Guest', ['guest']);
const alma = await t.person('Alma Alum', ['alumni']);
const everyone = { ada, nadia, hassan, tess, cleo, mel, gus, alma };

const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
const space = await t.by(ada, 'pm_save_project', null, { key: 'bp', name: 'Battery Pack' });
await db.query('update pm_projects set lead_id = $2 where id = $1', [space.id, hassan]);
const secret = await t.by(ada, 'pm_save_project', null, { key: 'sec', name: 'Closed Space', visibility: 'private' });
const add = async (title, owner, project = space) => {
  const type = (await one('select id from pm_types where project_id = $1 and level = 1 order by sort limit 1', [project.id])).id;
  const i = await t.by(ada, 'pm_create_item', randomUUID(), { project_id: project.id, type_id: type, title });
  await db.query('update pm_items set owner_id = $2 where id = $1', [i.id, owner]);
  return i;
};
await t.by(ada, 'pm_set_member', space.id, nadia, (await one('select id from pm_roles where project_id = $1 and key = $2', [space.id, 'contributor'])).id);
const lines = async (uid, kind) => (await t.by(uid, 'my_inbox')).filter((r) => r.kind === kind);
const told = async (uid) => (await t.by(uid, 'my_updates')).items.filter((r) => r.kind === 'part_here');
const nobodyElse = async (read, ...but) => {
  for (const [name, uid] of Object.entries(everyone)) if (!but.includes(uid)) assert.deepEqual(await read(uid), [], name);
};

// ---- a part that came
let n = 0;
async function order(by, ...names) {
  const r = await one(`insert into requests (request_number, title, status, season, requester, created_by) values ($1, $2, 'Ordered', $3, 'Somebody', $4) returning id`, [`IH-${++n}`, names[0], season, by]);
  const ids = [];
  for (const [i, name] of names.entries()) ids.push((await one('insert into request_items (request_id, position, item_name, quantity, unit_price) values ($1, $2, $3, 4, 5) returning id', [r.id, i, name])).id);
  return { ...r, lines: ids };
}
const link = (item, request) => db.query(`insert into pm_refs (item_id, project_id, kind, ref_id) select id, project_id, 'order', $2 from pm_items where id = $1`, [item.id, request.id]);
const status = (uid, request, to) => t.as(uid, async () => { await db.exec('reset role'); await db.query('update requests set status = $2 where id = $1', [request.id, to]); });

const weld = await add('Weld modules 5 to 8', nadia);
await test('the owner of the work is told once, with the amount, and nobody else is', async () => {
  const strip = await order(mel, 'Nickel strip');
  await link(weld, strip);
  await status(tess, strip, 'Received');
  const [row, ...more] = await told(nadia);
  assert.equal(more.length, 0);
  assert.equal(row.note, 'Nickel strip is here: 4');
  assert.deepEqual(row.part, { what: 'Nickel strip', amount: '4', item: weld.id });
  assert.equal(row.href, `projects/#/projects/item/${weld.key}`);
  assert.equal(row.thing.name, 'Weld modules 5 to 8');
  assert.equal(row.thing.who, 'Tess Treasurer');
  await nobodyElse(told, nadia);
  assert.ok((await t.by(mel, 'my_updates')).items.some((r) => r.href === `orders/#/requests/IH-1`), 'who asked for it hears about the order, as before');

  // put into Inventory afterwards: the line says where
  const place = (await one(`insert into inventory_locations (code, name, kind) values ('CAB-B', 'Cabinet B', 'cabinet') returning id`)).id;
  const part = (await one(`insert into inventory_items (sku, name, unit) values ('STRIP', 'Nickel strip', 'roll') returning id`)).id;
  await t.by(ada, 'inventory_link_order_line', strip.lines[0], part, 1);
  await t.by(ada, 'inventory_receive_order', randomUUID(), { line_id: strip.lines[0], qty: 4, destination: 'stock', location_id: place });
  assert.equal((await told(nadia))[0].note, 'Nickel strip is here: 4 rolls, in Cabinet B');
  assert.match(JSON.stringify(await t.look(nadia, 'inbox_updates')), /Nickel strip is here: 4 rolls, in Cabinet B/);

  // an AI kept out of Orders hears nothing of it, and one kept out of Inventory not where it is; the website says it all
  const heard = async () => JSON.stringify(await t.look(nadia, 'inbox_updates'));
  await t.team(['orders']);
  assert.doesNotMatch(await heard(), /Nickel|Cabinet|part is here/);
  assert.equal((await told(nadia))[0].note, 'Nickel strip is here: 4 rolls, in Cabinet B');
  await t.team(['inventory']);
  assert.match(await heard(), /Nickel strip is here: 4 rolls"/);
  assert.doesNotMatch(await heard(), /Cabinet/);
  await t.team();

  await status(tess, strip, 'Ordered');
  assert.deepEqual(await told(nadia), [], 'marked as arrived by mistake');
});
await test('not twice: whoever asked for it, pressed Received or watches the order; and not finished work or a choice against it', async () => {
  const own = await order(nadia, 'Tape'), pressed = await order(mel, 'Glue'), watched = await order(mel, 'Wire'), late = await order(mel, 'Nuts'), off = await order(mel, 'Foam');
  for (const r of [own, pressed, watched, off]) await link(weld, r);
  await status(tess, own, 'Received');
  await status(nadia, pressed, 'Received');
  await db.query('insert into request_watchers (request_id, user_id, added_by) values ($1, $2, $2)', [watched.id, nadia]);
  await status(tess, watched, 'Received');
  const finished = await add('Finished', nadia);
  await link(finished, late);
  await db.query(`update pm_items set category = 'done' where id = $1`, [finished.id]);
  await status(tess, late, 'Received');
  await db.query(`insert into pm_prefs (user_id, notify) values ($1, '{"dependency": {"inapp": false}}') on conflict (user_id) do update set notify = excluded.notify`, [nadia]);
  await status(tess, off, 'Received');
  assert.deepEqual(await told(nadia), []);
  await db.query(`update pm_prefs set notify = '{}' where user_id = $1`, [nadia]);
});
await test('several parts are counted; a Space someone can no longer open says nothing', async () => {
  const many = await order(mel, 'Busbars', 'Bolts', 'Nuts');
  const hidden = await add('Secret work', nadia, secret);
  await link(hidden, many);
  await link(weld, many);
  await status(tess, many, 'Received');
  assert.deepEqual((await told(nadia)).map((r) => [r.note, r.thing.name]), [['Busbars and 2 more parts are here.', 'Weld modules 5 to 8']]);
  const open = (await one('select id from pm_roles where project_id = $1 and key = $2', [secret.id, 'contributor'])).id;
  await t.by(ada, 'pm_set_member', secret.id, nadia, open);
  const more = await order(mel, 'Fuse');
  await link(hidden, more);
  await status(tess, more, 'Received');
  assert.ok((await told(nadia)).some((r) => r.thing.name === 'Secret work'));
  await db.query('delete from pm_members where project_id = $1 and user_id = $2', [secret.id, nadia]);
  assert.ok(!(await told(nadia)).some((r) => /Fuse/.test(r.note)));
});

// ---- Stuck
const bars = await add('Draw the bus bars', nadia);
const ask = (uid, who, q = 'From above or from below?', item = bars) => t.by(uid, 'pm_ask_help', item.id, who, q);
await test('who can help: the lead first, only people who can answer there, not me', async () => {
  const list = await t.by(nadia, 'pm_who_can_help', bars.id);
  assert.deepEqual(list[0], { id: hassan, name: 'Hassan Haddad', leads: 'Battery Pack' });
  const ids = list.map((p) => p.id);
  for (const no of [nadia, gus, alma]) assert.ok(!ids.includes(no));
  for (const no of [gus, alma]) await assert.rejects(t.by(no, 'pm_who_can_help', bars.id));
  const hidden = await add('Hidden', ada, secret);
  await assert.rejects(t.by(nadia, 'pm_who_can_help', hidden.id), /can't see it/);
});
await test('only the person who was asked gets the question; their comment answers it, and then the other is asked if they can go on', async () => {
  await ask(nadia, hassan);
  const now = await one('select blocked, blocked_reason from pm_items where id = $1', [bars.id]);
  assert.deepEqual(now, { blocked: true, blocked_reason: 'From above or from below?' });
  const [q] = await lines(hassan, 'stuck');
  assert.equal(q.title, 'Nadia is stuck and asks you');
  assert.equal(q.note, 'Draw the bus bars: From above or from below?');
  assert.deepEqual([q.help.who_id, q.help.key, q.help.said], [nadia, bars.key, 'From above or from below?']);
  await nobodyElse((u) => lines(u, 'stuck'), hassan);
  for (const u of Object.values(everyone)) if (![nadia, hassan].includes(u)) assert.equal((await t.as(u, () => db.query('select * from pm_help_asks'))).rows.length, 0);
  assert.match(JSON.stringify(await t.look(hassan, 'inbox_waiting')), /Nadia is stuck and asks you/);

  await t.by(mel, 'pm_comment', bars.id, 'No idea', []);
  assert.equal((await lines(hassan, 'stuck')).length, 1, 'somebody else said something');
  await t.by(hassan, 'pm_comment', bars.id, '@Nadia Nakamura From above.', [nadia]);
  assert.deepEqual(await lines(hassan, 'stuck'), []);
  const [a] = await lines(nadia, 'unstuck');
  assert.equal(a.title, 'Hassan answered. Can you go on?');
  assert.match(a.help.said, /From above\.$/);
  await nobodyElse((u) => lines(u, 'unstuck'), nadia);
  await t.by(nadia, 'pm_update_item', bars.id, null, { blocked: false });
  assert.deepEqual(await lines(nadia, 'unstuck'), []);
});
await test('the question goes when the item goes on, is finished or archived, or somebody else is asked; it does not come back', async () => {
  await ask(nadia, hassan);
  await ask(nadia, mel, 'And the gap?');
  assert.deepEqual(await lines(hassan, 'stuck'), []);
  assert.equal((await lines(mel, 'stuck')).length, 1);
  await t.by(nadia, 'pm_update_item', bars.id, null, { blocked: false });
  await t.by(nadia, 'pm_update_item', bars.id, null, { blocked: true, blocked_reason: 'the saw' });
  assert.deepEqual(await lines(mel, 'stuck'), []);
  for (const set of [`category = 'done'`, 'archived_at = now()']) {
    const i = await add('Another', nadia);
    await ask(nadia, hassan, 'Why?', i);
    await db.query(`update pm_items set ${set} where id = $1`, [i.id]);
    assert.deepEqual(await lines(hassan, 'stuck'), []);
  }
});
await test('refused: an item I can not change, a guest, an alum or someone outside the Space to ask, myself, no question; nothing changes', async () => {
  const i = await add('Mine', hassan), hidden = await add('Hidden too', ada, secret);
  await assert.rejects(ask(nadia, nadia, 'Why?', bars), /somebody else/);
  await assert.rejects(ask(nadia, gus, 'Why?', bars), /can't answer/);
  await assert.rejects(ask(nadia, alma, 'Why?', bars), /can't answer/);
  await assert.rejects(ask(nadia, hassan, '  ', bars), /waiting on/);
  await assert.rejects(ask(ada, mel, 'Why?', hidden), /can't answer/);
  await assert.rejects(ask(nadia, hassan, 'Why?', hidden), /can't see it/);
  for (const no of [gus, alma]) await assert.rejects(ask(no, hassan, 'Why?', i));
  const may = await t.as(mel, async () => (await db.query('select (pm_easy_moves($1, null) -> 0 ->> $2)::boolean as r', [[i.id], 'edit'])).rows[0].r);
  if (!may) await assert.rejects(ask(mel, ada, 'Why?', i));
  assert.equal((await one('select blocked from pm_items where id = $1', [i.id])).blocked, false);
  await assert.rejects(t.as(nadia, () => db.query('insert into pm_help_asks (item_id, asked_by, asked_to, question) values ($1, $2, $3, $4)', [i.id, nadia, hassan, 'x'])), /permission denied/);
});
await test('an AI asks for its person, and the asked person\'s AI answers with a comment', async () => {
  const i = await add('Cut the lid', nadia);
  await t.does(nadia, 'workbench_ask_help', { item: i.key, who: 'Hassan Haddad', question: 'Which bolts?' });
  assert.equal((await lines(hassan, 'stuck'))[0].help.said, 'Which bolts?');
  await t.tool(hassan, 'comment', { kind: 'item', id: i.key, text: 'M6' });
  assert.deepEqual(await lines(hassan, 'stuck'), []);
  assert.equal((await lines(nadia, 'unstuck'))[0].help.said, 'M6');
  await t.refused(/./, nadia, 'workbench_ask_help', { item: i.key, who: 'Gus Guest', question: 'You?' });
});

await test('who leaves the team reads none of their questions any more, asked or answered', async () => {
  const read = async (uid) => (await t.as(uid, () => db.query('select question from pm_help_asks'))).rows.length;
  const i = await add('Before leaving', nadia);
  await ask(nadia, mel, 'Which one?', i);
  for (const roles of [['guest'], ['alumni'], []]) {
    for (const uid of [nadia, mel]) {
      await t.setRoles(uid, ['member']);
      assert.ok(await read(uid) > 0);
      await t.setRoles(uid, roles);
      assert.equal(await read(uid), 0, roles.join());
      await t.setRoles(uid, ['member']);
    }
  }
});

// ---- self-evals
await test('self-evals sent to me are one line that names nobody, newest semester only, until each has an evaluation', async () => {
  const self = async (from, to, semester, state = 'final') => (await one(`insert into evals (rubric, type_settings, kind, type_id, evaluator_id, member_id, subject_id, member_name, semester, status, ce_id, finalized_at)
    values ('{"pages": []}', eval_default_settings(), 'self', 'member', $1, $1, $1, 'A Name', $2, $3, $4, now()) returning id`, [from, semester, state, to])).id;
  await self(mel, cleo, 'Spring 2026');
  const a = await self(mel, cleo, 'Fall 2026');
  await self(nadia, cleo, 'Fall 2026');
  await self(hassan, cleo, 'Fall 2026', 'draft');
  const [line, ...more] = await lines(cleo, 'self_evals');
  assert.equal(more.length, 0);
  assert.deepEqual([line.title, line.note, line.count, line.due, line.urgent], ['2 self-evals to answer', 'Fall 2026', 2, null, false]);
  assert.doesNotMatch(JSON.stringify(line), /Mel|Nadia|A Name/);
  await nobodyElse((u) => lines(u, 'self_evals'), cleo);
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);   // (the row is added by nobody, not by the alum who read last)
  await db.query(`insert into evals (rubric, type_settings, kind, type_id, evaluator_id, subject_id, member_name, semester, status, self_eval_id) values ('{"pages": []}', eval_default_settings(), 'ce', 'member', $1, $2, 'A Name', 'Fall 2026', 'draft', $3)`, [cleo, mel, a]);
  assert.equal((await lines(cleo, 'self_evals'))[0].title, '1 self-eval to answer');
  // the same ones as in their list in Solar Evals, and the answers stay closed until their kind opens them
  for (const u of Object.values(everyone)) {
    const list = (await t.as(u, () => db.query(`select count(*)::int n from eval_inbox() where ce_eval_id is null and semester = 'Fall 2026'`))).rows[0].n;
    assert.equal((await lines(u, 'self_evals'))[0]?.count || 0, list);
  }
  assert.equal((await t.as(cleo, () => db.query(`select id from evals where kind = 'self'`))).rows.length, 0);
  // no longer on the team: nothing
  await db.query('delete from profile_roles where user_id = $1', [cleo]);
  assert.deepEqual(await lines(cleo, 'self_evals'), []);
});

done();
