/**
 * The E-board goes with a position (200): what the update does to the people there are, every way a role comes or goes,
 * the tick itself, what is shown, and evaluations (a Chief Engineer has their own).
 *
 *   node tests/eboard.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MIGRATIONS_DIR } from './support/supabase-stub.mjs';
import { aiTeam, tests } from './support/ai-team.mjs';
import { boardByHand, canBeGiven, canBeOnBoard, shownRoles } from '../shared/positions.js';

const t = await aiTeam({ upTo: 199 });
const { db, one, all, admin } = t;
/** As t.by, and a refusal inside a transaction keeps its own words. */
async function by(uid, fn, ...args) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]);
  await db.exec('set role authenticated');
  const back = () => db.exec(`reset role; select set_config('request.jwt.claims', '', false)`);
  try { const r = await t.call(fn, ...args); await back(); return r; } catch (err) { await back().catch(() => {}); throw err; }
}
const { test, done } = tests('The E-board goes with a position (200)');
const person = (name, ...roles) => t.person(name, ['member', ...roles]);
const label = (key) => one('select label from roles where key = $1', [key]).then((r) => r?.label);

// As on the live site: most have "E-board" by hand beside their position, some positions were added by hand.
await db.exec(`insert into roles (key, label, sort) values ('vp_2', ' vice president ', 40);
  update eval_chart set role = 'vp_2' where role = 'vp';
  update eval_chart set evaluators = array_replace(evaluators, 'vp', 'vp_2');
  delete from eval_chart where role = 'secretary';
  delete from roles where key in ('vp', 'secretary')`);
const pat = await person('Pat President', 'president', 'eboard');
const val = await person('Val Vice', 'vp_2', 'eboard');
const tia = await person('Tia Treasurer', 'treasurer');                    // hadn't been given it
const cas = await person('Cas Chief', 'ce');
const cod = await person('Cod Chief', 'ce', 'eboard');
const cot = await person('Cot Chief Treasurer', 'ce', 'treasurer', 'eboard');
const eve = await person('Eve Board', 'eboard');                           // no position beside it
const ivy = await person('Ivy Inventory', 'inventory_manager');
const mel = await person('Mel Member');
const kim = await person('Kim Member');
const gus = await t.person('Gus Guest', ['guest'], { level: null });
const fay = await t.person('Fay Former', ['alumni'], { level: null });

const raw = async (u) => (await all('select role, auto, in_evals from profile_roles where user_id = $1 order by role', [u]));
const eb = async (u) => { const r = (await raw(u)).find((x) => x.role === 'eboard'); return !r ? 'no' : r.auto ? 'with a position' : 'by hand'; };
const roles = async (u) => (await one('select roles_of($1) r', [u])).r.filter((r) => r !== 'member').join(' ');
const can = async (u, p) => (await one('select user_has_permission($1, $2) r', [u, p])).r;
const counts = async () => one(`select (select count(*) from os_notices)::int notices, (select count(*) from notification_outbox)::int messages, (select count(*) from role_changes)::int changes`);
const trial = async (fn) => { await db.exec('begin'); try { await fn(); } finally { await db.exec('rollback'); } };
const refused = async (p, why) => { await db.exec('savepoint s'); await assert.rejects(p(), why); await db.exec('rollback to savepoint s; reset role'); };
const settle = () => db.exec('set constraints all immediate; set constraints all deferred');

// An evaluation of each kind that was running before the update.
await db.query(`update eval_types set settings = jsonb_set(settings, '{visibility,extraWho}', '{"rule": "role", "value": "eboard"}') where id = 'eboard'`);
const before = { ...(await counts()), types: await all('select id, settings from eval_types order by id'), may: await can(cas, 'sgaa.messages') };
await db.exec(readFileSync(new URL('200_eboard_by_position.sql', MIGRATIONS_DIR), 'utf8'));
await settle();

await test('the update ticks the seven positions, by key or by name, and no other', async () => {
  const on = (await all('select key from roles where in_eboard order by key')).map((r) => r.key);
  assert.deepEqual(on, ['ce', 'coordinator', 'integration_pm', 'president', 'treasurer', 'vp_2']);   // no Secretary here: nothing goes wrong
});
await test('the update: nobody loses the E-board, whoever has a ticked position gets it, and nobody is told', async () => {
  for (const u of [pat, val, tia, cas, cod, cot]) assert.equal(await eb(u), 'with a position');
  assert.equal(await eb(eve), 'by hand');
  for (const u of [ivy, mel, gus, fay, admin]) assert.equal(await eb(u), 'no');
  const now = await counts();
  assert.deepEqual([now.notices, now.messages, now.changes], [before.notices, before.messages, before.changes]);
  assert.deepEqual(await all('select id, settings from eval_types order by id'), before.types);
  assert.deepEqual([before.may, await can(cas, 'sgaa.messages'), await can(ivy, 'sgaa.messages'), await can(mel, 'sgaa.messages')], [false, true, false, false]);
});
await test('running the update again changes nothing', async () => {
  const was = await all('select * from profile_roles order by 1, 2');
  await trial(async () => { for (const u of [pat, cas, eve, mel]) await db.query('select eboard_settle($1)', [u]); assert.deepEqual(await all('select * from profile_roles order by 1, 2'), was); });
});

await test('only the position is shown and written down', async () => {
  assert.deepEqual([await roles(pat), await roles(cas), await roles(eve)], ['president', 'ce', 'eboard']);
  await trial(async () => {
    await by(admin, 'set_user_roles', kim, ['member', 'president']);
    const c = await one('select old_roles, new_roles from role_changes order by id desc limit 1');
    assert.deepEqual([c.old_roles, c.new_roles], [['member'], ['member', 'president']]);
    assert.equal((await all(`select 1 from role_changes where target_id = $1 and 'eboard' = any(new_roles)`, [kim])).length, 0);
  });
});

await test('giving and taking a position; an older page or AI that still sends "E-board" does no harm', async () => {
  await trial(async () => {
    await by(admin, 'set_user_roles', kim, ['member', 'president', 'eboard']);
    assert.deepEqual([await eb(kim), await roles(kim)], ['with a position', 'president']);
    await by(admin, 'set_user_roles', kim, ['member', 'eboard']);            // the old page took President off
    assert.deepEqual([await eb(kim), await roles(kim)], ['no', '']);
    await by(admin, 'set_user_roles', kim, ['member', 'president', 'treasurer']);
    await by(admin, 'set_user_roles', kim, ['member', 'treasurer']);         // one of two goes
    assert.equal(await eb(kim), 'with a position');
    await by(admin, 'set_user_roles', kim, ['member', 'inventory_manager']);
    assert.equal(await eb(kim), 'no');
  });
});
await test('the E-board by itself is never given by hand; who has it that way keeps it until it is taken', async () => {
  await trial(async () => {
    await refused(() => by(admin, 'set_user_roles', kim, ['member', 'eboard']), /goes with a position/);
    await by(admin, 'set_user_roles', eve, ['member', 'eboard', 'inventory_manager']);
    assert.equal(await eb(eve), 'by hand');
    await by(admin, 'set_user_roles', eve, ['member', 'inventory_manager']);
    assert.equal(await eb(eve), 'no');
  });
});
await test('handing over: it goes along, and nobody can hand over the E-board itself', async () => {
  await trial(async () => {
    const had = (await counts()).notices;
    await by(pat, 'hand_over_role_now', 'president', null, kim);
    await settle();
    assert.deepEqual([await eb(pat), await eb(kim), await roles(kim)], ['no', 'with a position', 'president']);
    const said = await all('select title from os_notices order by created_at desc limit $1', [(await counts()).notices - had]);
    assert.deepEqual(said.map((x) => x.title), ["You're now President"]);
    await refused(() => by(val, 'hand_over_role_now', 'eboard', null, mel), /only hand over a role you have/);
    await refused(() => by(eve, 'hand_over_role_now', 'eboard', null, mel), /only hand over a role you have/);
  });
  assert.deepEqual((await by(pat, 'my_positions')).positions.map((p) => p.role), ['president']);
  assert.deepEqual((await by(eve, 'my_positions')).positions, []);
});
await test('a message about a new position names the position only', async () => {
  await trial(async () => {
    for (const r of ['president', 'eboard']) await db.query(`insert into role_notes (season, role, label, author_id, yearly, written_at) values (current_season(), $1, $1, $2, 'x', now())`, [r, pat]);
    await db.query('delete from os_notices');
    await by(admin, 'set_user_roles', kim, ['member', 'president']);
    assert.deepEqual((await all('select title from os_notices')).map((x) => x.title), ["You're now President"]);
  });
});
await test('leaving, coming back, accepting, and somebody whose position is deleted', async () => {
  await trial(async () => {
    await by(admin, 'deactivate_person', cas, '');
    assert.deepEqual((await raw(cas)).map((r) => r.role), ['alumni']);
    await by(admin, 'reactivate_person', cas, ['ce', 'eboard']);
    assert.deepEqual([await eb(cas), await roles(cas)], ['with a position', 'ce']);
    await refused(() => by(admin, 'reactivate_person', fay, ['eboard']), /goes with a position/);
    await by(admin, 'accept_member', gus);
    assert.equal(await eb(gus), 'no');
    await by(admin, 'set_user_roles', gus, ['member', 'treasurer']);
    assert.equal(await eb(gus), 'with a position');
    await by(admin, 'rename_role', 'vp_2', 'Deputy');
    assert.equal(await eb(val), 'with a position');
    await by(admin, 'delete_role', 'vp_2');
    assert.deepEqual([await eb(val), (await raw(val)).map((r) => r.role)], ['no', ['member']]);
    await refused(() => by(admin, 'delete_role', 'eboard'), /part of the E-board/);
    await by(admin, 'remove_person', fay, '');
    await by(admin, 'deactivate_person', eve, '');                          // had it by hand: may leave too
    assert.equal(await eb(eve), 'no');
    await db.query('delete from profiles where id = $1', [val]);
  });
});
await test('a change made straight in the database is put right too', async () => {
  await trial(async () => {
    await db.query(`delete from profile_roles where user_id = $1 and role = 'eboard'`, [pat]);
    assert.equal(await eb(pat), 'with a position');
    await db.query(`update profile_roles set role = 'inventory_manager' where user_id = $1 and role = 'president'`, [pat]);
    assert.equal(await eb(pat), 'no');
    await db.query(`insert into profile_roles (user_id, role) values ($1, 'president')`, [eve]);
    assert.equal(await eb(eve), 'with a position');
  });
});

await test('the tick: who joins or leaves is known before, and it is kept in the history', async () => {
  await trial(async () => {
    assert.deepEqual(await by(admin, 'eboard_would', 'inventory_manager', true), [ivy]);
    await refused(() => by(admin, 'set_role_eboard', 'inventory_manager', true, [ivy, mel]), /changed just now/);
    await by(admin, 'set_role_eboard', 'inventory_manager', true, [ivy]);
    assert.deepEqual([await eb(ivy), await can(ivy, 'sgaa.messages'), await roles(ivy)], ['with a position', true, 'inventory_manager']);
    const h = await one(`select value, changed_by from settings_history where key = 'eboard' order by id desc limit 1`);
    assert.deepEqual([h.value.inventory_manager, h.changed_by], [true, admin]);
    // off: only who has no other ticked position leaves
    assert.deepEqual([...await by(admin, 'eboard_would', 'ce', false)].sort(), [cas, cod].sort());
    await by(admin, 'set_role_eboard', 'ce', false, null);
    assert.deepEqual([await eb(cas), await eb(cod), await eb(cot)], ['no', 'no', 'with a position']);
    assert.deepEqual(await by(admin, 'eboard_would', 'inventory_manager', false), [ivy]);
    for (const r of ['member', 'guest', 'alumni', 'eboard']) await refused(() => by(admin, 'set_role_eboard', r, true, null), /isn't a position/);
    assert.deepEqual([await eb(mel), await eb(eve)], ['no', 'by hand']);
  });
});
await test('only who may edit roles & permissions may tick, and somebody can still manage people after it', async () => {
  for (const u of [mel, cas, tia, pat, ivy, eve, gus, fay]) await assert.rejects(by(u, 'set_role_eboard', 'inventory_manager', true, null), /does not allow|not allow|team/i);
  await assert.rejects(by(mel, 'eboard_settle', mel), /permission denied/);
  await trial(async () => {
    await db.query(`delete from role_permissions where permission = 'users.manage' and role <> 'eboard'; `);
    await db.query(`insert into role_permissions values ('eboard', 'users.manage') on conflict do nothing`);
    await db.query(`delete from profile_roles where user_id <> $1 and role not in ('admin', 'member')`, [tia]);
    await refused(() => by(admin, 'set_role_eboard', 'treasurer', false, null), /Manage people/);
  });
});
await test('a position with the tick counts with the E-board\'s permissions when somebody gives it', async () => {
  await trial(async () => {
    await db.query(`insert into roles (key, label, sort) values ('helper', 'Helper', 50)`);
    await db.query(`insert into role_permissions values ('helper', 'users.manage'), ('helper', 'evals.assign') on conflict do nothing`);
    await db.query(`insert into profile_roles values ($1, 'helper')`, [mel]);
    assert.match(await by(mel, 'role_change_problem', 'president'), /includes things you can't do yourself/);   // gives more than they have
    await refused(() => by(mel, 'set_user_roles', kim, ['member', 'vp_2']), /includes things you can't do yourself/);
    await by(admin, 'set_role_eboard', 'vp_2', false, null);
    assert.equal(await by(mel, 'role_change_problem', 'vp_2'), '');             // it gives nothing by itself
    await by(admin, 'set_role_eboard', 'vp_2', true, null);
    await db.query(`insert into role_permissions values ('eboard', 'workflow.edit')`);
    assert.match(await by(mel, 'role_change_problem', 'vp_2'), /Only an Admin/);
  });
});

await test('the new season: no line for the E-board, an older pick for it is left, and Undo still knows who had what', async () => {
  await trial(async () => {
    const season = (await one('select current_season() s')).s, next = season.split('-').map((y) => Number(y) + 1).join('-');
    const plan = await by(admin, 'season_plan');
    assert.ok(plan.roles.every((r) => r.key !== 'eboard'));
    assert.deepEqual(plan.people.find((p) => p.id === pat).roles.sort(), ['member', 'president']);
    const line = (role, from, to) => ({ role, sub: '', from, to, by: admin });
    await db.query('insert into season_plans (season, choices) values ($1, $2)', [next, JSON.stringify({ leads: [line('eboard', pat, mel), line('president', pat, kim)] })]);
    await by(admin, 'start_planned_season', next);
    await settle();
    assert.deepEqual([await eb(pat), await eb(kim), await eb(mel)], ['no', 'with a position', 'no']);
    const kept = (await one(`select roles from season_people where user_id = $1 and season = $2`, [pat, season])).roles.map((r) => r.key).sort();
    assert.deepEqual(kept, ['member', 'president']);
    // as a season started before this update wrote it down: with the E-board beside the position
    await db.query(`update season_applied set data = data || jsonb_build_object('roles', jsonb_build_array(
      jsonb_build_object('user', $1::text, 'was', '["eboard", "member", "president"]'::jsonb, 'now', '["member"]'::jsonb),
      jsonb_build_object('user', $2::text, 'was', '["member"]'::jsonb, 'now', '["eboard", "member", "president"]'::jsonb)))`, [pat, kim]);
    await by(admin, 'undo_new_season');
    await settle();
    assert.deepEqual([await eb(pat), await roles(pat), await eb(kim), await roles(kim)], ['with a position', 'president', 'no', '']);
  });
});

const match = async (rule, u) => (await one('select eval_rule_match($1, $2) r', [JSON.stringify(rule), u])).r;
const E = { rule: 'role', value: 'eboard' };
await test('evaluations: somebody who is only Chief Engineer is not E-board there, also not in running ones', async () => {
  for (const u of [pat, val, tia, cot, eve]) assert.equal(await match(E, u), true);
  for (const u of [cas, cod, mel, ivy]) assert.equal(await match(E, u), false);
  assert.equal(await match({ rule: 'role', value: 'ce' }, cas), true);
  assert.equal(await match({ rule: 'anyone', except: ['eboard'] }, cas), true);
  const sets = (await one('select eval_holders(array[\'eboard\']) a, eval_holders(array[\'eboard\', \'ce\']) b', []));
  assert.deepEqual([...sets.a].sort(), [pat, val, tia, cot, eve].sort());
  assert.deepEqual([...sets.b].sort(), [pat, val, tia, cot, eve, cas, cod].sort());   // once each
  await trial(async () => {
    const form = (await one(`select t.id from eval_templates t join eval_types y on y.settings -> 'form' ->> 'track' = t.track_id where y.id = 'eboard' limit 1`)).id;
    const start = (who, about) => by(who, 'eval_save', null, JSON.stringify({ type_id: 'eboard', template_id: form, subject_id: about, semester: 'Spring 2027' }));
    await refused(() => start(cas, pat), /don't write/);
    await refused(() => start(pat, cas), /isn't someone who gets/);
    const id = await start(pat, val);
    assert.equal((await one(`select type_settings -> 'visibility' -> 'extraWho' ->> 'value' v from evals where id = $1`, [id])).v, 'eboard');
    assert.equal(await match((await one(`select type_settings -> 'visibility' -> 'extraWho' r from evals where id = $1`, [id])).r, cas), false);
    // with the chart: the President's feedback is E-board and Chief Engineers, each of them once
    await by(admin, 'eval_chart_use', 'eboard', true);
    const fb = (await one(`select eval_chart_feedback('eboard', $1) r`, [pat])).r;
    assert.equal(new Set(fb).size, fb.length);
    assert.deepEqual([...fb].sort(), [val, tia, cot, eve, cas, cod].sort());
    assert.equal((await all(`select * from eval_chart_boxes('eboard', $1)`, [cas])).length, 1);
  });
});
await test('evaluations follow when a Chief Engineer gets or loses another ticked position', async () => {
  await trial(async () => {
    await by(admin, 'set_user_roles', cas, ['member', 'ce', 'president']);
    assert.equal(await match(E, cas), true);
    await by(admin, 'set_user_roles', cas, ['member', 'ce']);
    assert.deepEqual([await match(E, cas), await eb(cas)], [false, 'with a position']);
  });
});

await test('groups still have everybody on the E-board, Chief Engineers too', async () => {
  const rows = (await all(`select user_id from profile_roles where role = 'eboard'`)).map((r) => r.user_id).sort();
  assert.deepEqual(rows, [pat, val, tia, cas, cod, cot, eve].sort());
});

await test('an AI sees the position, and cannot prepare the E-board by itself', async () => {
  const said = JSON.stringify(await t.tool(admin, 'people_find', { q: 'Pat' }));
  assert.ok(said.includes('President') && !said.includes('E-board'), said);
  assert.ok(!JSON.stringify(await t.tool(pat, 'whoami')).includes('E-board'));
  assert.ok(!JSON.stringify(await t.look(admin, 'people_open', { person: 'Cas Chief' })).includes('E-board'));
  const may = await t.look(admin, 'people_who_may', { position: 'Chief Engineer' });
  assert.ok(may.part_of_the_eboard && may.may.includes((await one(`select label from permissions where key = 'sgaa.messages'`)).label));
  const ask = await t.tool(admin, 'request_role_change', { person: 'Mel Member', roles: ['E-board'] });
  assert.match(JSON.stringify(ask), /goes with a position/);
});

await test('the pages: the position only; E-board by itself is shown, and can be picked for nobody', async () => {
  const list = await all('select * from roles order by sort');
  const people = await all(`select id, roles_of(id) as shown, array(select role from profile_roles where user_id = p.id) as keys from profiles p`);
  const real = (ks) => ks.filter((k) => k !== 'member').sort();
  for (const p of people) assert.deepEqual(real(shownRoles(p.keys, list)), real(p.shown));   // as the database says it
  assert.ok(people.some((p) => p.keys.includes('eboard') && !shownRoles(p.keys, list).includes('eboard')));
  assert.deepEqual([shownRoles(['president', 'eboard'], list), shownRoles(['eboard'], list), shownRoles(['ce'], list)], [['president'], ['eboard'], ['ce']]);
  assert.deepEqual([boardByHand(['president', 'eboard'], list), boardByHand(['member', 'eboard'], list), boardByHand([], list)], [false, true, false]);
  assert.ok(!list.filter(canBeGiven).some((r) => r.key === 'eboard') && list.filter(canBeGiven).some((r) => r.key === 'president'));
  assert.ok(list.filter(canBeOnBoard).length && list.filter(canBeOnBoard).every((r) => !['member', 'guest', 'alumni', 'eboard'].includes(r.key)));
  const older = list.map(({ in_eboard, ...r }) => r);   // the pages before the update ran
  assert.deepEqual([shownRoles(['president', 'eboard'], older), older.filter(canBeGiven).length, older.filter(canBeOnBoard).length], [['president', 'eboard'], older.length, 0]);
});

done();
