/**
 * Say thank you, and tell people when an alum waits (198), run as real users: whose Inbox it reaches, that older sponsors stay quiet, who may
 * mark it, that nothing goes to a sponsor, and the one email an alum gets.
 *
 *   node tests/thankAndLetIn.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { one, all } = t;
/** As the database itself: nobody is signed in. */
const sql = async (q, p = []) => { await t.db.query(`select set_config('request.jwt.claim.sub', '', false)`); return (await t.db.query(q, p)).rows; };
const { test, done } = tests('Thank a sponsor; alumni who wait (198)');
const ada = await t.person('Ada Admin', ['admin']);
const bea = await t.person('Bea Business', ['member', 'coordinator']);
const tia = await t.person('Tia Treasurer', ['member', 'treasurer']);   // sees Sponsors, can't edit
const cam = await t.person('Cam Chief', ['member', 'ce']);
const mel = await t.person('Mel Member', ['member']);
const lee = await t.person('Lee Lead', ['member', 'subsystem_lead']);
const gus = await t.person('Gus Guest', ['guest']);
const pat = await t.person('Pat Past', ['alumni']);
const everyone = { ada, bea, tia, cam, mel, lee, gus, pat };

const lines = async (uid, kind) => (await t.by(uid, 'my_inbox')).filter((r) => r.kind === kind);
const save = (fields, id = null, who = bea) => t.by(who, 'save_sponsor_card', id, fields);
const move = (id, stage) => t.by(bea, 'move_sponsor_card', id, stage, null);
const card = (id) => one('select stage, thank_since::text, contacted_on::text from sponsor_cards where id = $1', [id]);
const day = async (d) => (await one('select (os_today() + $1::int)::text as d', [d])).d;
const mails = () => all(`select event, email, channel, payload, recipient_id from notification_outbox where event <> 'sponsor_update' order by id`);
const told = async (kind) => { const out = []; for (const [who, uid] of Object.entries(everyone)) if (uid && (await t.by(uid, 'my_inbox').catch(() => [])).some((r) => r.kind === kind)) out.push(who); return out; };

const season = (await one(`select value ->> 'season' as s from app_settings where key = 'general'`)).s;
const old = (await sql(`insert into sponsor_cards (name, stage, season) values ('Long Ago Inc', 'received', $1) returning id`, [season]))[0].id;
const acme = await save({ name: 'Acme', season, amount: '1500', kind: 'Sponsorship', owner_id: tia });

await test('sponsors already in Received before the update stay quiet, also after "Thanked" was pressed and taken back', async () => {
  assert.deepEqual(await told('thank'), []);
  await t.by(bea, 'sponsor_thanked', old, true);
  assert.equal((await card(old)).stage, 'thanked');
  await t.by(bea, 'sponsor_thanked', old, false);
  assert.deepEqual([(await card(old)).stage, (await card(old)).thank_since], ['received', null]);
  assert.deepEqual(await told('thank'), []);
});

await test('it came in: one line for the lead and for nobody else, with what and when', async () => {
  await save({ stage: 'received', received_on: await day(-3) }, acme);
  assert.deepEqual(await told('thank'), ['tia']);
  const [r] = await lines(tia, 'thank');
  assert.deepEqual([r.app, r.title, r.note, r.href, r.urgent, r.due], ['sponsors', 'Thank Acme', 'Sponsors · $1,500 came in 3 days ago', `sponsors/#/sponsors/${acme}`, false, null]);
  await save({ received_on: await day(0), amount: '1250.5' }, acme);
  assert.equal((await lines(tia, 'thank'))[0].note, 'Sponsors · $1,250.50 came in today');
  await save({ received_on: await day(-1), kind: 'In-kind (parts or services)' }, acme);
  assert.equal((await lines(tia, 'thank'))[0].note, 'Sponsors · It came in yesterday', 'parts are never said as money');
});

await test('nobody leads it, or the lead can\'t see Sponsors: whoever runs Sponsors', async () => {
  await save({ owner_id: '' }, acme);
  assert.deepEqual(await told('thank'), ['bea']);
  await sql('update sponsor_cards set owner_id = $2 where id = $1', [acme, mel]);
  assert.deepEqual(await told('thank'), ['bea']);
});

await test('who may mark it: the lead and who edits Sponsors, like "Log contact"; everybody else is refused', async () => {
  for (const [who, uid] of Object.entries(everyone)) if (!['ada', 'bea'].includes(who)) await assert.rejects(t.by(uid, 'sponsor_thanked', acme, true), /Only whoever is reaching out/, who);
  await assert.rejects(t.by(null, 'sponsor_thanked', acme, true), /permission denied/);
  await save({ owner_id: tia }, acme);
  const before = await card(acme);
  await t.by(tia, 'sponsor_thanked', acme, true);
  assert.equal((await card(acme)).stage, 'thanked');
  await t.by(tia, 'sponsor_thanked', acme, true);   // twice is fine
  assert.deepEqual(await told('thank'), []);
  await t.by(tia, 'sponsor_thanked', acme, false);
  assert.deepEqual(await card(acme), before, 'undone: as it was');
  assert.deepEqual(await told('thank'), ['tia']);
  // somebody else moved it: a lead who can't edit doesn't take that back
  await t.by(bea, 'sponsor_thanked', acme, true);
  await assert.rejects(t.by(tia, 'sponsor_thanked', acme, false), /changed since/);
  const moves = await all(`select from_stage, to_stage from sponsor_activity where card_id = $1 and kind = 'moved' order by id desc limit 1`, [acme]);
  assert.deepEqual(moves, [{ from_stage: 'received', to_stage: 'thanked' }]);
});

await test('nothing came in yet: it says so; back to talks: no line; a board without a Thanked stage still works', async () => {
  const bolt = await save({ name: 'Bolt', season, owner_id: tia });
  await assert.rejects(t.by(tia, 'sponsor_thanked', bolt, true), /Nothing came in/);
  await move(bolt, 'received');
  assert.equal((await lines(tia, 'thank')).length, 1);
  await move(bolt, 'committed');
  assert.deepEqual(await told('thank'), []);
  await move(bolt, 'received');
  const was = (await one(`select value as v from app_settings where key = 'sponsors'`)).v;
  await sql(`update app_settings set value = $1 where key = 'sponsors'`, [{ ...was, stages: was.stages.filter((s) => s.kind !== 'done').map((s) => (s.kind === 'received' ? { ...s, label: 'It is here' } : s)) }]);
  await t.by(tia, 'sponsor_thanked', bolt, true);
  assert.deepEqual([(await card(bolt)).stage, await told('thank')], ['received', []]);
  await sql(`update app_settings set value = $1 where key = 'sponsors'`, [was]);
});

await test('a new card that starts in Received asks; one written down for an earlier season doesn\'t', async () => {
  const now = await save({ name: 'New One', season, stage: 'received', owner_id: bea });
  await save({ name: 'Old One', season: '2019-2020', stage: 'received', owner_id: bea });
  assert.deepEqual((await lines(bea, 'thank')).map((r) => r.title), ['Thank New One']);
  await t.by(bea, 'sponsor_thanked', now, true);
});

await test('their AI can mark it and take it back, and sees who still waits', async () => {
  const cell = await save({ name: 'Cellworks', season, owner_id: tia });
  await move(cell, 'received');
  assert.equal((await t.look(tia, 'sponsors_open', { sponsor: cell })).needs_thanks, true);
  const r = await t.does(tia, 'sponsors_thanked', { sponsor: 'Cellworks' });
  assert.match(r.done, /marked thanked\. Nothing was sent/);
  assert.equal((await t.look(tia, 'sponsors_open', { sponsor: cell })).needs_thanks, undefined);
  await t.does(tia, 'sponsors_thanked', { sponsor: 'Cellworks', undo: true });
  assert.equal((await card(cell)).stage, 'received');
  await t.refused(/Sponsors/, mel, 'sponsors_thanked', { sponsor: 'Cellworks' });
});

await test('nothing of all this was sent to a sponsor', async () => assert.deepEqual(await mails(), []));

// ---- alumni ------------------------------------------------------------------------------------------------------------
let n = 900;
async function asks(name, confirmed = true) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await sql('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `alum${n}@example.com`, { full_name: name, sgaa: 'alum' }]);
  if (!confirmed) await sql('update auth.users set email_confirmed_at = null where id = $1', [id]);
  return id;
}
const mayApprove = async () => (await all(`select distinct role from role_permissions where permission = 'sgaa.alumni'`)).map((r) => r.role);

await test('one line for all who wait, only for who may approve alumni, and only confirmed addresses count', async () => {
  await asks('Junk', false);
  assert.deepEqual(await told('alum_join'), []);
  everyone.daria = await asks('Daria Diaz');
  assert.deepEqual((await mayApprove()).filter((r) => ['subsystem_lead', 'member', 'treasurer', 'guest', 'alumni'].includes(r)), []);
  assert.deepEqual(await told('alum_join'), ['ada', 'bea', 'tia', 'cam']);   // the Treasurer is on the E-board (200)
  assert.equal((await lines(cam, 'alum_join'))[0].title, '1 alum wants to join the Alumni page');
  everyone.eli = await asks('Eli Evans');
  const [r, ...more] = await lines(cam, 'alum_join');
  assert.deepEqual([r.title, r.app, r.count, r.href, more.length], ['2 alumni want to join the Alumni page', 'people', 2, 'sgaa/#/manage/alumni', 0]);
});

const mailOn = (on, events = {}) => sql(`update app_settings set value = value || jsonb_build_object('enabled', $1::boolean, 'events', (value -> 'events') || $2::jsonb) where key = 'notifications'`, [on, events]);
await test('a yes sends one email to them, once; a no, and graduating, send nothing', async () => {
  await mailOn(true);
  await t.by(cam, 'sgaa_review_alum', everyone.daria, true, '');
  await t.by(bea, 'sgaa_review_alum', everyone.daria, true, '');   // a second yes
  const [m, ...more] = await mails();
  assert.deepEqual([m.event, m.channel, m.payload, more.length], ['sgaa_joined', 'email', { recipient_name: 'Daria Diaz', app_path: 'sgaa/#/' }, 0]);
  assert.match(m.email, /^alum\d+@example\.com$/);
  await t.by(cam, 'sgaa_review_alum', everyone.eli, false, 'Nobody knows them');
  await t.by(ada, 'graduate_person', lee, '');
  assert.equal((await mails()).length, 1);
  assert.deepEqual(await told('alum_join'), []);
});

await test('turned off in Admin, or email isn\'t set up: they are let in without it', async () => {
  await mailOn(true, { sgaa_joined: { email: false } });
  const fay = await asks('Fay Field');
  await t.by(cam, 'sgaa_review_alum', fay, true, '');
  await mailOn(false, { sgaa_joined: { email: true } });
  const gil = await asks('Gil Green');
  await t.by(cam, 'sgaa_review_alum', gil, true, '');
  assert.equal((await mails()).length, 1);
  assert.deepEqual((await all(`select status from sgaa_alumni where user_id in ($1, $2)`, [fay, gil])).map((r) => r.status), ['alum', 'alum']);
});

done();
