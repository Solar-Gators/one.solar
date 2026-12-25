/**
 * Notes for a role (116): who may read and write them, that they stay with the role, and that no season change, undo or
 * removed account loses one.
 *
 *   node tests/roleNotes.test.mjs
 */
import assert from 'node:assert/strict';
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
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    try {
      await db.exec('reset role');
      await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    } catch { /* refused inside a transaction: refused() goes back to before it */ }
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.replace(' ', '.')}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
await db.query(`insert into roles (key, label) values ('subsystem_lead', 'Subsystem Lead') on conflict do nothing`);
const LEAD = (await one(`select eval_seed_key('subsystem_lead') k`)).k;
const admin = await person('Ada Admin', ['admin', 'member']);
const ce = await person('Casey Chief', ['member', 'ce']);
const theo = await person('Theo Treasurer', ['member', 'treasurer']);
const kira = await person('Kira Next', ['member']);
const nadia = await person('Nadia Lead', ['member', LEAD]);
const zara = await person('Zara Newlead', ['member']);
const mel = await person('Mel Member', ['member']);
const gus = await person('Gus Guest', ['guest']);
const fay = await person('Fay Former', ['alumni']);
const FIRST = (await one(`select current_season() s`)).s;
const SECOND = FIRST.split('-').map((y) => Number(y) + 1).join('-');
const div = (await one(`insert into org_divisions (name) values ('Electrical NS') returning id`)).id;
const sub = async (name) => (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [div, name])).id;
const battery = await sub('Battery NS');
const motor = await sub('Motor NS');
const place = (u, s, leads = false) => db.query(`insert into person_org (user_id, division_id, subsystem_id, leads) values ($1, $2, $3, $4)`, [u, div, s, leads]);
await place(nadia, battery, true);
await place(mel, battery);   // in the subsystem, but not its lead

const T = ['treasurer', null];
const B = [LEAD, battery];
const M = [LEAD, motor];
const notes = (who, key) => by(who, 'role_notes_of', ...key);
const save = async (who, key, words, seen) => by(who, 'save_role_note', ...key, JSON.stringify({ unfinished: words }), seen === undefined ? (await notes(who, key)).mine?.written_at ?? null : seen);
const texts = (d) => d.notes.map((x) => `${x.season} ${x.by}: ${x.unfinished}`);
const news = async (who) => (await by(who, 'my_updates')).items.filter((x) => x.kind === 'role');
/** Everything inside is undone afterwards. The refusals inside need their own savepoint. */
const trial = async (fn) => { await db.exec('begin'); try { await fn(); } finally { await db.exec('rollback'); } };
const refused = async (fn, why) => {
  const inside = (await one(`select pg_current_xact_id_if_assigned() is not null x`)).x;
  if (inside) await db.exec('savepoint r');
  await assert.rejects(fn, why);
  if (inside) await db.exec('rollback to savepoint r');
};
const later = (days) => db.query(`update role_notes set handed_at = handed_at - make_interval(days => $1)`, [days]);

await test('who may read and write: the person who has the role, and Admins read; nobody else, Chief Engineers and the Treasurer with "Manage people", signed out and through the table included', async () => {
  await save(theo, T, 'Ask the department');
  await save(nadia, B, 'Cells on order');
  assert.equal((await notes(theo, T)).mine.unfinished, 'Ask the department');
  assert.deepEqual(texts(await notes(admin, T)), [`${FIRST} Theo Treasurer: Ask the department`]);
  assert.equal((await notes(admin, B)).may_write, false);
  assert.equal((await all(`select role from role_permissions where role in ('ce', 'treasurer') and permission = 'users.manage'`)).length, 2);   // having it isn't enough
  for (const who of [ce, kira, nadia, mel, gus, fay]) {
    await assert.rejects(notes(who, T), /Only whoever has this role now/);
    await assert.rejects(by(who, 'save_role_note', ...T, '{"unfinished":"x"}', null), /only write notes for a role you have/);
  }
  for (const who of [theo, ce, mel, zara]) await assert.rejects(notes(who, B), /Only whoever/);
  await assert.rejects(notes(nadia, M), /Only whoever/);
  await assert.rejects(by(admin, 'save_role_note', ...T, '{"unfinished":"x"}', null), /only write/);
  await assert.rejects(by(mel, 'save_role_note', 'member', null, '{"unfinished":"x"}', null), /only write/);
  for (const f of ['role_notes_of', 'role_notes_left']) await assert.rejects(by(null, f, ...T), /permission denied/);
  await assert.rejects(by(null, 'my_role_notes'), /permission denied/);
  for (const who of [admin, theo, null]) await assert.rejects(as(who, () => db.query('select * from role_notes')), /permission denied/);
  await assert.rejects(as(theo, () => db.query(`update role_notes set unfinished = 'x'`)), /permission denied/);
  await assert.rejects(by(theo, 'role_note_handed', mel, 'treasurer', null, FIRST), /permission denied/);
  await assert.rejects(by(theo, 'set_user_roles_044', mel, ['treasurer']), /permission denied/);
  await assert.rejects(by(theo, 'set_person_org_115', mel, '[]'), /permission denied/);
  assert.equal(await by(mel, 'role_notes_left', ...T), 0);   // not even how many there are
  assert.deepEqual((await by(ce, 'my_role_notes')).all, []);
  assert.deepEqual((await by(admin, 'my_role_notes')).all.map((x) => [x.label, x.notes]), [['Battery NS lead', 1], ['Treasurer', 1]]);
});

await test('an old tab, too long a text, and emptying the boxes', async () => {
  await assert.rejects(save(theo, T, 'from an old tab', null), /somewhere else since you opened/);
  await assert.rejects(save(theo, T, 'x'.repeat(10001)), /too long/);
  await trial(async () => {
    await save(theo, T, ' \n ');
    assert.equal((await notes(theo, T)).mine, null);
    assert.deepEqual((await by(admin, 'my_role_notes')).all.map((x) => x.label), ['Battery NS lead']);   // an empty note isn't a note
  });
});

await test('handing over: the successor reads it and is told; the writer may finish theirs for 30 days, then only read it', () => trial(async () => {
  await by(theo, 'hand_over_role_now', ...T, kira);
  assert.deepEqual(texts(await notes(kira, T)), [`${FIRST} Theo Treasurer: Ask the department`]);
  const [n] = await news(kira);
  assert.match(n.note, /handed this over to you\. .* There are notes from whoever had it before you\.$/);
  assert.equal(n.notes, 'account/#/account?notes=treasurer');
  await save(kira, T, 'My first week');
  const mine = await notes(theo, T);
  assert.deepEqual([mine.may_write, mine.holds, mine.holders, texts(mine)], [true, false, ['Kira Next'], []]);   // not what Kira writes
  await save(theo, T, 'Finished it');
  assert.equal((await notes(kira, T)).notes[0].unfinished, 'Finished it');
  const row = (await by(theo, 'my_role_notes')).mine[0];
  assert.ok(!row.holds && row.written && new Date(row.until) > Date.now() + 29 * 864e5);
  await later(31);
  await refused(() => by(theo, 'save_role_note', ...T, '{"unfinished":"late"}', null), /for 30 days after/);
  assert.deepEqual(texts(await notes(theo, T)), [`${FIRST} Theo Treasurer: Finished it`]);
  assert.equal((await by(theo, 'my_role_notes')).mine[0].until, null);
}));

await test('notes first written after the hand-over make the message new again, once; without notes it has no link', () => trial(async () => {
  await db.query('delete from role_notes');
  await by(theo, 'hand_over_role_now', ...T, kira);
  assert.equal((await news(kira))[0].notes, null);
  await by(kira, 'my_updates_read', null);
  await save(theo, T, 'Sorry, late');
  const [n] = await news(kira);
  assert.deepEqual([n.unread, n.notes], [true, 'account/#/account?notes=treasurer']);
  await by(kira, 'my_updates_read', null);
  await save(theo, T, 'Sorry, late, and a typo');
  assert.equal((await news(kira))[0].unread, false);
}));

await test('two people with one role each write their own and read both', () => trial(async () => {
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'treasurer')`, [kira]);
  await save(kira, T, 'The other half');
  assert.equal((await notes(theo, T)).mine.unfinished, 'Ask the department');
  assert.deepEqual(texts(await notes(theo, T)), [`${FIRST} Kira Next: The other half`]);
  assert.deepEqual(texts(await notes(kira, T)), [`${FIRST} Theo Treasurer: Ask the department`]);
}));

await test('a lead of two subsystems: one set of notes each; handing one over opens only that one', () => trial(async () => {
  await place(nadia, motor);   // works there too, but doesn't lead it: its notes aren't hers (115)
  await refused(() => notes(nadia, M), /Only whoever/);
  await refused(() => by(nadia, 'save_role_note', ...M, '{"unfinished":"x"}', null), /only write/);
  assert.equal((await by(nadia, 'my_role_notes')).mine.length, 1);
  await db.query('update person_org set leads = true where user_id = $1', [nadia]);
  await save(nadia, M, 'Spin test');
  assert.deepEqual((await by(nadia, 'my_role_notes')).mine.map((x) => x.label), ['Battery NS lead', 'Motor NS lead']);
  await by(nadia, 'hand_over_role_now', ...B, zara);
  assert.equal((await notes(zara, B)).notes[0].unfinished, 'Cells on order');
  await refused(() => notes(zara, M), /Only whoever/);
  assert.deepEqual((await by(nadia, 'my_role_notes')).mine.map((x) => [x.label, x.holds, !!x.until]), [['Motor NS lead', true, false], ['Battery NS lead', false, true]]);
  assert.equal((await news(zara))[0].notes, `account/#/account?notes=${LEAD}.${battery}`);
}));

await test('a role nobody has: the notes wait, Admins read them, and whoever an Admin gives it to is told', () => trial(async () => {
  await by(admin, 'set_user_roles', theo, ['member']);
  assert.deepEqual((await notes(admin, T)).holders, []);
  await refused(() => save(theo, T, 'after it was taken away', null), /only write/);   // taken, not handed over
  assert.deepEqual(texts(await notes(theo, T)), [`${FIRST} Theo Treasurer: Ask the department`]);
  assert.equal((await news(theo)).length, 0);
  await by(admin, 'set_user_roles', kira, ['member', 'treasurer']);
  const [n] = await news(kira);
  assert.deepEqual([n.title, n.notes], ["You're now Treasurer", 'account/#/account?notes=treasurer']);
  assert.match(n.note, /^Ada Admin gave you this\./);
  await by(admin, 'set_user_roles', kira, ['member', 'treasurer', 'ce']);   // nothing new with notes: told once
  assert.equal((await news(kira)).length, 1);
}));

await test('a new lead who is in one subsystem leads it as soon as the role is given, and is told about its notes', () => trial(async () => {
  await place(kira, battery);
  await by(admin, 'set_user_roles', kira, ['member', LEAD]);
  assert.deepEqual((await news(kira)).map((x) => [x.title, x.notes]), [["You're now Battery NS lead", `account/#/account?notes=${LEAD}.${battery}`]]);
}));

await test('a lead an Admin puts in a subsystem is told about its notes; without notes nobody gets a message', () => trial(async () => {
  await by(admin, 'set_user_roles', zara, ['member', LEAD]);
  assert.equal((await news(zara)).length, 0);
  await by(admin, 'set_person_org', zara, JSON.stringify([{ subsystem_id: battery, main: true, leads: true }, { subsystem_id: motor }]));
  assert.deepEqual((await news(zara)).map((x) => x.title), ["You're now Battery NS lead"]);
  await by(admin, 'set_person_org', kira, JSON.stringify([{ subsystem_id: battery, main: true }]));   // in it, not its lead
  assert.equal((await news(kira)).length, 0);
}));

const all_ = async () => JSON.stringify(await all('select season, role, sub, author_id, author_name, unfinished from role_notes where written_at is not null order by id'));
await test('the season change: a graduate finishes theirs as an alum; Undo keeps every note, also the new person\'s', () => trial(async () => {
  await by(admin, 'answer_season', 'graduating', theo);
  await by(admin, 'answer_season', 'leaving', nadia);
  await by(theo, 'hand_over_role', ...T, kira);
  await by(admin, 'save_season_step', SECOND, 3, JSON.stringify([{ role: LEAD, sub: battery, from: nadia, to: zara }, { role: 'treasurer', from: theo, to: kira }]), true);
  assert.deepEqual((await by(admin, 'start_planned_season', SECOND)).failed, []);
  assert.deepEqual(texts(await notes(kira, T)), [`${FIRST} Theo Treasurer: Ask the department`]);
  assert.match((await news(kira))[0].note, new RegExp(`for ${SECOND}.*There are notes`));
  await save(theo, T, 'Finished as an alum');
  assert.deepEqual((await by(theo, 'my_role_notes')).mine.map((x) => [x.label, x.holds]), [['Treasurer', false]]);
  await refused(() => by(nadia, 'save_role_note', ...B, '{"unfinished":"x"}', null), /only write/);   // left without graduating: no account to write with
  await refused(() => notes(theo, B), /Only whoever/);
  await save(kira, T, 'New year');
  assert.equal((await notes(kira, T)).season, SECOND);
  const was = await all_();
  await by(admin, 'undo_new_season');
  assert.equal(await all_(), was);
  const back = await notes(theo, T);
  assert.deepEqual([back.holds, back.season, back.mine.unfinished, texts(back)], [true, FIRST, 'Finished as an alum', [`${SECOND} Kira Next: New year`]]);
  await refused(() => save(kira, T, 'not mine any more', null), /only write/);
  await by(admin, 'start_planned_season', SECOND);
  assert.equal((await notes(kira, T)).mine.unfinished, 'New year');   // and it's there again
}));

await test('kept into the next season: last year\'s note moves below and the boxes start empty', () => trial(async () => {
  await by(admin, 'start_planned_season', SECOND);
  const d = await notes(theo, T);
  assert.deepEqual([d.season, d.mine, texts(d)], [SECOND, null, [`${FIRST} Theo Treasurer: Ask the department`]]);
}));

await test('a deleted account or role: the notes stay, with the name', () => trial(async () => {
  await by(admin, 'deactivate_person', theo, '');
  await by(admin, 'remove_person', theo, '');
  await by(admin, 'set_user_roles', kira, ['member', 'treasurer']);
  assert.deepEqual(texts(await notes(kira, T)), [`${FIRST} Theo Treasurer: Ask the department`]);
  await db.query(`insert into roles (key, label) values ('shop', 'Shop manager')`);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'shop')`, [mel]);
  await save(mel, ['shop', null], 'Where the keys are');
  await by(admin, 'delete_role', 'shop');
  assert.equal((await notes(admin, ['shop', null])).label, 'Shop manager');
  assert.equal((await notes(mel, ['shop', null])).notes.length, 1);
}));

console.log(`${passed} passed`);
