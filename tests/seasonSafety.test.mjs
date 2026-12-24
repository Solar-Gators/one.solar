/**
 * Season change, made safe (106): only the next season, not twice, undo until something is submitted, and what's
 * submitted from an earlier season gets the new season's number. Who may do it: people with seasons.manage.
 *
 *   node tests/seasonSafety.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { PRESETS } from '../orders/js/views/inventory/seasonDates.js';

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
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0]}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
await person('Ada Admin', ['admin']);
const ce = await person('Casey Chief', ['member', 'ce']);
const treasurer = await person('Tia Treasurer', ['member', 'treasurer']);
const member = await person('Mel Member', ['member']);
const guest = await person('Gus Guest', ['guest']);
const former = await person('Fay Former', ['alumni']);
const general = async () => (await one(`select value v from app_settings where key = 'general'`)).v;
const next = (s, k = 1) => s.split('-').map((y) => Number(y) + k).join('-');
const before = await general();
const FIRST = before.season;
const SECOND = next(FIRST);
const items = [{ item_name: 'Bolt', vendor: 'McMaster', quantity: 1, unit_price: 5, product_link: 'https://x.test', part_number: '1' }];
const save = (uid, id, action, title = 'Bolts') => by(uid, 'save_request', id,
  { title, requester: 'Mel', subsystem: 'Electrical', priority: '', needed_by: '2027-03-01', justification: 'x' }, JSON.stringify(items), action);
const req = (number) => one(`select * from requests where request_number = $1`, [number]);
await by(treasurer, 'set_budgets', { field: 'subsystem', amounts: { Electrical: '900' } });
const oldDraft = await req(await save(member, null, 'draft', 'Started last season'));
const sentBack = await req(await save(member, null, 'submit', 'Sent back last season'));
await by(ce, 'review_request', sentBack.id, 'request_changes', 'Which size?');

await test('members, guests, former members and signed-out visitors can neither start nor undo a season', async () => {
  for (const who of [member, guest, former, null]) {
    await assert.rejects(by(who, 'start_new_season', SECOND), /does not allow|permission denied/);
    await assert.rejects(by(who, 'undo_new_season'), /does not allow|permission denied/);
  }
  assert.equal((await general()).season, FIRST);
});

await test('a year can\'t be skipped', async () => {
  await assert.rejects(by(ce, 'start_new_season', next(FIRST, 2)), new RegExp(`The season after ${FIRST} is ${SECOND}`));
});

await test('two people pressing Start: the second is told who did it, and no year is skipped', async () => {
  await by(ce, 'start_new_season', SECOND);
  await assert.rejects(by(treasurer, 'start_new_season', SECOND), new RegExp(`${SECOND} has already started: Casey Chief started it on`));
  await assert.rejects(by(treasurer, 'start_new_season', next(SECOND)), /too early/);
  const g = await general();
  assert.equal(g.season, SECOND);
  assert.match(g.seasonStarted, /^\d{4}-\d\d-\d\d$/);
});

await test('saving the team settings can\'t change the day the season started', async () => {
  const g = await general();
  await by(ce, 'update_settings', 'general', { ...g, seasonStarted: '2001-01-01' });
  assert.equal((await general()).seasonStarted, g.seasonStarted);
});

await test('members can read who started the season; guests, former members and visitors can\'t; nobody can write it', async () => {
  const rows = (who) => as(who, async () => (await db.query('select * from season_changes')).rows.length);
  assert.equal(await rows(member), 1);
  assert.equal(await rows(guest), 0);
  assert.equal(await rows(former), 0);
  await assert.rejects(rows(null), /permission denied/);
  await assert.rejects(as(ce, () => db.query(`update season_changes set started_by_name = 'x'`)), /permission denied/);
});

await test('undo: the season, its prefix and budgets come back, and a draft begun since moves back with a new number', async () => {
  const draft = await req(await save(member, null, 'draft', 'Begun too early'));
  assert.equal(draft.season, SECOND);
  assert.equal(await by(treasurer, 'season_undo_problem'), '');
  assert.equal(await by(treasurer, 'undo_new_season'), FIRST);
  assert.deepEqual(await general(), before);
  assert.deepEqual((await one(`select value -> 'budgets' -> 'amounts' a from app_settings where key = 'workflow'`)).a, { Electrical: '900' });
  const moved = await one('select * from requests where id = $1', [draft.id]);
  assert.equal(moved.season, FIRST);
  assert.notEqual(moved.request_number, draft.request_number);
  assert.deepEqual(moved.former_numbers, [draft.request_number]);
  await assert.rejects(by(ce, 'undo_new_season'), /no season change to undo/);
});

await test('after an undo it can be started again, numbering from 001', async () => {
  const prefix = await by(ce, 'start_new_season', SECOND);
  assert.equal(await save(member, null, 'draft', 'First of the season'), `${prefix}-001`);
});

await test('saving an old draft keeps its season; submitting it moves it to this one, with a new number and the old one kept', async () => {
  assert.equal(await save(member, oldDraft.id, 'draft'), oldDraft.request_number);
  const number = await save(member, oldDraft.id, 'submit');
  assert.match(number, /-002$/);
  const r = await req(number);
  assert.equal(r.season, SECOND);
  assert.deepEqual(r.former_numbers, [oldDraft.request_number]);
  assert.deepEqual((await one('select changes c from request_events where request_id = $1 order by id desc limit 1', [r.id])).c, [`Was ${oldDraft.request_number} in ${FIRST}`]);
});

await test('something sent back last season moves too when it\'s resubmitted; a second resubmission keeps its number', async () => {
  const number = await save(member, sentBack.id, 'submit');
  assert.match(number, /-003$/);
  await by(ce, 'review_request', sentBack.id, 'request_changes', 'Still which size?');
  assert.equal(await save(member, sentBack.id, 'submit'), number);
  assert.equal((await req(number)).former_numbers.length, 1);
});

await test('once something was submitted in the new season it can\'t be undone', async () => {
  await assert.rejects(by(ce, 'undo_new_season'), /can't be undone any more. 2 requests were already submitted/);
  assert.equal((await general()).season, SECOND);
});

await test('Inventory: "This season" runs from the day it was started, and "Last season" ends the day before', () => {
  const of = (c) => Object.fromEntries(PRESETS(c, new Date('2027-07-01T12:00:00Z')).map(([k, a, b]) => [k, [a, b]]));
  const started = of({ season: '2027-2028', seasonStarted: '2027-05-20' });
  assert.deepEqual(started['This season'], ['2027-05-20', '2027-07-01']);
  assert.deepEqual(started['Last season'], ['2026-08-01', '2027-05-19']);
  assert.deepEqual(of({ season: '2026-2027' })['This season'], ['2026-08-01', '2027-07-01']);
});

console.log(`${passed} passed`);
