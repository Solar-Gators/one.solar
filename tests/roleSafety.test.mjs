/**
 * Roles only come from someone who may give them (115): the new season's picks, who leads which subsystem, handing
 * over, and undoing a season. Also what happens to the leads who were there before the update.
 *
 *   node tests/roleSafety.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, MIGRATIONS_DIR } from './support/supabase-stub.mjs';

const db = await freshDb({ upTo: 114 });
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
  const back = async () => {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  };
  try {
    const out = await fn();
    await back();
    return out;
  } catch (err) {
    await back().catch(() => {});   // inside a transaction the refusal ended, "refused" puts it back
    throw err;
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
/** Inside a transaction that is taken back, so each test starts from the same team. */
const trial = async (fn) => {
  await db.exec('begin');
  try { await fn(); } finally { await db.exec('rollback'); }
};
/** A refusal, without ending the transaction around it. */
const refused = async (p, why) => {
  await db.exec('savepoint s');
  await assert.rejects(p(), why);
  await db.exec('rollback to savepoint s');
};
/** What the database does when a call ends. */
const settle = () => db.exec('set constraints all immediate; set constraints all deferred');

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
await db.query(`insert into role_permissions (role, permission) values ($1, 'projects.view') on conflict do nothing`, [LEAD]);
const admin = await person('Ada Admin', ['member', 'admin']);
const ce = await person('Casey Chief', ['member', 'ce']);
const theo = await person('Theo Treasurer', ['member', 'treasurer']);
const nadia = await person('Nadia Lead', ['member', LEAD]);     // leads one
const omar = await person('Omar Two', ['member', LEAD]);        // leads two
const wes = await person('Wes Whole', ['member', LEAD]);        // only in a whole division
const felix = await person('Felix Member', ['member']);
const kim = await person('Kim Member', ['member']);
const gus = await person('Gus Guest', ['guest']);
const fay = await person('Fay Former', ['alumni']);
const div = (await one(`insert into org_divisions (name) values ('Vehicle RS') returning id`)).id;
const sub = async (name) => (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [div, name])).id;
const [battery, aero, brakes] = [await sub('Battery RS'), await sub('Aero RS'), await sub('Brakes RS')];
const space = async (s) => (await one(`select id from pm_projects where subsystem_id = $1`, [s])).id;
const put = (u, s, main = true) => db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, $4)`, [u, div, s, main]);
await put(nadia, battery); await put(omar, aero); await put(omar, brakes, false); await put(wes, null); await put(ce, null); await put(kim, aero);
const FIRST = (await one(`select current_season() s`)).s;
const SECOND = FIRST.split('-').map((y) => Number(y) + 1).join('-');
const NAMES = { [battery]: 'battery', [aero]: 'aero', [brakes]: 'brakes' };
/** The subsystems someone leads, as their Spaces and the evals see it (both have to agree). */
const leads = async (u) => {
  const spaces = [], evals = [];
  for (const s of [aero, battery, brakes]) {
    if ((await one(`select pmx_leads_space($1, $2) r`, [await space(s), u])).r) spaces.push(NAMES[s]);
    if ((await one(`select eval_is_subsystem_lead_of($1, $2, 'Vehicle RS', (select name from org_subsystems where id = $3)) r`, [u, gus, s])).r) evals.push(NAMES[s]);
  }
  if (u !== ce) assert.deepEqual(spaces, evals);
  return spaces.join(' ');
};
const roles = async (u) => (await one('select roles_of($1) r', [u])).r;
const picks = async () => (await one(`select choices -> 'leads' l from season_plans where season = $1`, [SECOND]))?.l;
const save = (who, list) => by(who, 'save_season_step', SECOND, 3, JSON.stringify(list), true);

console.log('Roles only come from someone who may give them (115)');

const before = {};
for (const u of [nadia, omar, wes, kim, ce]) before[u] = await leads(u);
await by(ce, 'save_season_step', SECOND, 3, JSON.stringify([{ role: 'admin', sub: '', from: '', to: felix }, { role: LEAD, sub: battery, from: nadia, to: kim }]), true);   // saved before the update: nobody knows by whom
const eve = await person('Eve Admin', ['member', 'admin']);
await by(theo, 'answer_season', 'back', null);
await by(ce, 'answer_season', 'leaving', eve);   // a Chief Engineer for an Admin, before the update
await db.exec(readFileSync(new URL('115_role_safety.sql', MIGRATIONS_DIR), 'utf8'));
const oldAnswer = await one('delete from season_answers where user_id = $1 returning *', [eve]);   // as the update left it; back in the test about step 1
const picture = async () => JSON.stringify(await all(`select user_id, subsystem_id, main, leads from person_org order by 1, 2`)) + JSON.stringify(await all('select user_id, role from profile_roles order by 1, 2'));

await test('the update: everyone leads exactly what they led before, one or several, and members lead nothing', async () => {
  assert.deepEqual([before[nadia], before[omar], before[wes], before[kim]], ['battery', 'aero brakes', '', '']);
  for (const u of [nadia, omar, wes, kim, ce]) assert.equal(await leads(u), before[u]);
  assert.deepEqual((await all(`select distinct leads_by_name b from person_org where leads`)).map((r) => r.b), ['']);   // "check these"
});

await test('picks saved before the update are shown, and wait, even when an Admin starts; an Admin saving step 3 again confirms them', async () => {
  const seen = (await by(admin, 'season_plan')).choices.leads;
  assert.deepEqual(seen.map((l) => [l.role, l.to_name, l.by_name]), [['admin', 'Felix Member', null], [LEAD, 'Kim Member', null]]);
  assert.ok(seen.every((l) => /isn't known who picked this/.test(l.problem)));
  await trial(async () => {
    const { failed } = await by(admin, 'start_planned_season', SECOND);
    assert.equal(failed.filter((f) => /isn't known who picked this/.test(f)).length, 2, failed.join('\n'));
    assert.deepEqual(await roles(felix), ['member']);
    assert.equal(await leads(nadia), 'battery');
  });
  await trial(async () => {   // a Chief Engineer saving them again changes nothing about the one they can't give
    await save(ce, seen);
    assert.deepEqual((await picks()).map((l) => l.by ?? null), [null, ce]);
    await save(admin, [seen[1]]);   // the Admin takes the first one out
    const { failed } = await by(admin, 'start_planned_season', SECOND);
    assert.deepEqual(failed, []);
    assert.deepEqual([await leads(kim), await leads(nadia), await roles(felix)], ['battery', '', ['member']]);
  });
  await save(admin, []);
});

await test('nobody can pick a role they couldn\'t give in Admin → Users: not for themselves, not for others, not through another line', async () => {
  for (const who of [ce, theo]) {
    await assert.rejects(save(who, [{ role: 'admin', sub: '', from: '', to: who }]), /can't pick|can't change your own roles|manage people/);
    await assert.rejects(save(who, [{ role: 'admin', sub: '', from: '', to: felix }]), /Only an Admin|manage people/);
    await assert.rejects(save(who, [{ role: 'admin', sub: '', from: admin, to: felix, by: admin }]), /Only an Admin|manage people/);   // "by" isn't theirs to say
  }
  await assert.rejects(save(ce, [{ role: 'treasurer', sub: '', from: theo, to: felix }]), /Only an Admin/);
  await assert.rejects(save(admin, [{ role: 'alumni', sub: '', from: '', to: felix }]), /isn't a role to hand over/);
  await assert.rejects(save(admin, [{ role: 'nope', sub: '', from: '', to: felix }]), /doesn't exist/);
  for (const who of [nadia, felix, gus, fay, null]) await assert.rejects(save(who, []), /does not allow|permission denied/);
  assert.deepEqual(await picks(), []);
  await trial(async () => {   // what they may give still works, and an Admin's picks survive a Chief Engineer's save
    await save(admin, [{ role: 'treasurer', sub: '', from: theo, to: felix }]);
    const list = [...(await picks()), { role: LEAD, sub: battery, from: nadia, to: kim }];
    await save(ce, list);
    assert.deepEqual((await picks()).map((l) => l.by), [admin, ce]);
    const { failed } = await by(admin, 'start_planned_season', SECOND);
    assert.deepEqual(failed, []);
    assert.ok((await roles(felix)).includes('treasurer') && (await leads(kim)) === 'battery');
  });
});

await test('a pick stops counting when whoever made it could no longer give the role', async () => {
  await trial(async () => {
    await save(ce, [{ role: LEAD, sub: battery, from: nadia, to: kim }]);
    await db.query(`delete from profile_roles where user_id = $1 and role = 'ce'`, [ce]);
    const { failed } = await by(admin, 'start_planned_season', SECOND);
    assert.match(failed.join('\n'), /Casey Chief picked this and can't give that role/);
    assert.deepEqual([await leads(nadia), await leads(kim)], ['battery', '']);
  });
  await trial(async () => {   // but the picker may hand over their own role in the same start
    await save(ce, [{ role: LEAD, sub: battery, from: nadia, to: kim }, { role: 'ce', sub: '', from: ce, to: felix }]);
    const { failed } = await by(admin, 'start_planned_season', SECOND);
    assert.deepEqual(failed, []);
    assert.ok((await roles(felix)).includes('ce') && !(await roles(ce)).includes('ce') && (await leads(kim)) === 'battery');
  });
});

const everywhere = JSON.stringify([aero, battery, brakes].map((s) => ({ subsystem_id: s })));
await test('listing yourself in every subsystem gives nothing: a role handed to you is for that subsystem only', async () => {
  await trial(async () => {
    await by(felix, 'set_person_org', felix, everywhere);
    assert.equal(await leads(felix), '');
    await by(nadia, 'hand_over_role_now', LEAD, battery, felix);
    await settle();
    assert.deepEqual([await leads(felix), await leads(nadia)], ['battery', '']);
    assert.ok(!(await roles(nadia)).includes(LEAD));
    await refused(() => by(felix, 'set_person_org', felix, JSON.stringify([{ subsystem_id: battery }, { subsystem_id: aero, leads: true }])), /can't make yourself the lead of Aero RS/);
  });
  await trial(async () => {   // the same through the season start
    await by(felix, 'set_person_org', felix, everywhere);
    await save(admin, [{ role: LEAD, sub: battery, from: nadia, to: felix }]);
    await by(admin, 'start_planned_season', SECOND);
    await settle();
    assert.deepEqual([await leads(felix), await leads(nadia)], ['battery', '']);
  });
  await assert.rejects(by(felix, 'set_person_org', felix, JSON.stringify([{ subsystem_id: battery, leads: true }])), /Give them the Subsystem Lead role first/);
  await assert.rejects(as(felix, () => db.query('update person_org set leads = true')), /permission denied/);
});

await test('giving the role in Admin → Users: in one subsystem they lead it; in several nobody guesses, and it\'s chosen', async () => {
  await trial(async () => {
    await by(ce, 'set_user_roles', kim, ['member', LEAD]);
    await settle();
    assert.equal(await leads(kim), 'aero');
    await by(ce, 'set_user_roles', kim, ['member']);
    await settle();
    assert.equal((await one('select count(*)::int c from person_org where user_id = $1 and leads', [kim])).c, 0);
  });
  await trial(async () => {
    await by(felix, 'set_person_org', felix, everywhere);
    await by(admin, 'set_user_roles', felix, ['member', LEAD]);
    await settle();
    assert.equal(await leads(felix), '');
    await db.exec('savepoint chosen');   // leaving the others, and another role later, doesn't choose it for them
    await by(felix, 'set_person_org', felix, JSON.stringify([{ subsystem_id: brakes }]));
    await by(admin, 'set_user_roles', felix, ['member', LEAD, 'coordinator']);
    await settle();
    assert.equal(await leads(felix), '');
    await db.exec('rollback to savepoint chosen');
    await by(ce, 'set_person_org', felix, JSON.stringify([{ subsystem_id: aero, leads: true }, { subsystem_id: battery }, { subsystem_id: brakes }]));
    assert.equal(await leads(felix), 'aero');
    assert.equal((await one('select leads_by_name b from person_org where user_id = $1 and leads', [felix])).b, 'Casey Chief');
    await by(admin, 'set_user_roles', felix, ['member', LEAD, 'coordinator']);   // another role: still leads the same
    await settle();
    assert.equal(await leads(felix), 'aero');
  });
  await trial(async () => {   // the role first, the place after: as today
    await by(admin, 'set_user_roles', felix, ['member', LEAD]);
    await by(ce, 'set_person_org', felix, JSON.stringify([{ subsystem_id: aero }, { subsystem_id: battery }]));
    assert.equal(await leads(felix), 'aero');
    await by(felix, 'set_person_org', felix, JSON.stringify([{ subsystem_id: aero }, { subsystem_id: battery, main: true }]));   // their main one is their own choice
    assert.equal(await leads(felix), 'aero');
  });
});

await test('who may set who leads: whoever may place people (Admins, Chief Engineers, the Treasurer), nobody else; pages from before the update keep it', async () => {
  await trial(async () => {
    await by(omar, 'set_person_org', omar, JSON.stringify([{ subsystem_id: aero }, { subsystem_id: brakes }]));   // no "leads": nothing changes
    assert.equal(await leads(omar), 'aero brakes');
    await by(admin, 'set_person_org', omar, JSON.stringify([{ subsystem_id: aero, leads: true }, { subsystem_id: brakes, leads: false }]));
    assert.equal(await leads(omar), 'aero');
  });
  for (const who of [kim, nadia, gus, fay, null]) await assert.rejects(by(who, 'set_person_org', omar, JSON.stringify([{ subsystem_id: aero, leads: true }])), /own divisions|accepted|permission denied/);
});

await test('a lead hands over only a subsystem they lead, and stops leading it', async () => {
  await db.query(`insert into person_org (user_id, division_id, subsystem_id) values ($1, $2, $3)`, [nadia, div, aero]);   // a member of Aero as well
  await assert.rejects(by(nadia, 'hand_over_role_now', LEAD, aero, felix), /only hand over a subsystem you lead/);
  await assert.rejects(by(nadia, 'hand_over_role', LEAD, aero, felix), /only hand over a subsystem you lead/);
  await assert.rejects(save(admin, [{ role: LEAD, sub: aero, from: admin, to: felix }]), /only hand over a role you have/);
  assert.deepEqual((await by(nadia, 'my_positions')).positions.map((p) => p.label), ['Battery RS lead']);
  await trial(async () => {
    await by(nadia, 'hand_over_role_now', LEAD, battery, felix);
    await settle();
    assert.deepEqual([await leads(nadia), (await roles(nadia)).includes(LEAD), await leads(felix), await leads(omar)], ['', false, 'battery', 'aero brakes']);   // being in Aero doesn't keep her a lead
  });
  await trial(async () => {   // someone who leads two keeps the other; the new one can already be a lead
    await by(omar, 'hand_over_role_now', LEAD, brakes, nadia);
    await settle();
    assert.deepEqual([await leads(omar), await leads(nadia)], ['aero', 'battery brakes']);
    await by(nadia, 'hand_over_role_now', LEAD, brakes, omar);
    assert.deepEqual([await leads(omar), await leads(nadia)], ['aero brakes', 'battery']);
  });
});

await test('a season change moves who leads, and its Undo puts exactly that back; graduates lead nothing until then', async () => {
  await trial(async () => {
    const was = await picture();
    await save(ce, [{ role: LEAD, sub: battery, from: nadia, to: omar }, { role: LEAD, sub: aero, from: omar, to: kim }]);
    await by(ce, 'answer_season', 'graduating', wes);
    const { failed } = await by(ce, 'start_planned_season', SECOND);
    await settle();
    assert.deepEqual(failed, []);
    assert.deepEqual([await leads(omar), await leads(kim), await leads(nadia), (await roles(nadia)).includes(LEAD), await roles(wes)], ['battery brakes', 'aero', '', false, ['alumni']]);
    assert.deepEqual(await by(ce, 'finish_season_people'), []);
    assert.equal(await by(ce, 'season_undo_problem'), '');   // roles a Chief Engineer gives: theirs to undo
    await by(ce, 'undo_new_season');
    await settle();
    assert.equal(await picture(), was);
  });
});

await test('Undo never moves Admin or another role the person couldn\'t change; an Admin can undo it', async () => {
  await trial(async () => {
    await save(admin, [{ role: 'admin', sub: '', from: admin, to: kim }]);
    await by(admin, 'start_planned_season', SECOND);
    assert.deepEqual([(await roles(kim)).includes('admin'), (await roles(admin)).includes('admin')], [true, false]);
    for (const who of [ce, theo, admin]) {
      await refused(() => by(who, 'undo_new_season'), /roles you can't change yourself \(Ada Admin, Kim Member\).*Ask an Admin|does not allow/);
    }
    assert.equal((await by(ce, 'season_plan')).started.undo_wait, true);
    assert.equal((await by(kim, 'season_plan')).started.undo_wait, false);
    await by(kim, 'undo_new_season');
    assert.deepEqual([(await roles(kim)).includes('admin'), (await roles(admin)).includes('admin')], [false, true]);
  });
  await trial(async () => {   // nothing about roles: as before
    await save(admin, []);
    await by(theo, 'start_planned_season', SECOND);
    await by(theo, 'undo_new_season');
    assert.equal((await one('select current_season() s')).s, FIRST);
  });
  for (const fn of ['role_change_problem_for', 'role_move_problem', 'season_picker_problem', 'season_undo_roles_problem', 'season_undo_problem_107', 'season_undo_after', 'season_answer_problem', 'season_leaver_problem', 'person_stop_leading']) {
    const { a } = await one(`select bool_or(has_function_privilege('authenticated', oid, 'execute')) a from pg_proc where proname = $1`, [fn]);
    assert.equal(a, false, fn);
  }
});

await test('a lead who gives up one subsystem and gets another in the same start leads only the new one', async () => {
  const xan = await person('Xan Lead', ['member', LEAD]);
  await put(xan, brakes); await db.query('update person_org set leads = true where user_id = $1', [xan]);
  const after = async (start) => {
    const was = await picture();
    await start();
    assert.deepEqual((await by(admin, 'start_planned_season', SECOND)).failed, []);
    await settle();
    assert.equal(await leads(nadia), 'brakes');
    await refused(() => by(nadia, 'hand_over_role_now', LEAD, battery, felix), /only hand over a subsystem you lead/);
    return was;
  };
  const moves = [{ role: LEAD, sub: battery, from: nadia, to: felix }, { role: LEAD, sub: brakes, from: xan, to: nadia }];
  for (const list of [moves, [...moves].reverse()]) {
    await trial(async () => {   // picked by an Admin, whichever line comes first
      const was = await after(() => save(admin, list));
      assert.deepEqual([await leads(felix), await leads(xan)], ['battery', '']);
      assert.deepEqual(await by(admin, 'finish_season_people'), []);
      assert.equal(await leads(nadia), 'brakes');
      await by(admin, 'undo_new_season');
      await settle();
      assert.equal(await picture(), was);
    });
  }
  await trial(async () => {   // two leads swap, each handing over their own
    await after(async () => {
      await by(nadia, 'hand_over_role', LEAD, battery, xan);
      await by(xan, 'hand_over_role', LEAD, brakes, nadia);
    });
    assert.equal(await leads(xan), 'battery');
  });
  await db.query('delete from auth.users where id = $1', [xan]);
});

await test('Undo never leaves the team with no Admin: it says what to do, and works once someone else is one', async () => {
  await trial(async () => {
    await by(admin, 'set_user_roles', eve, ['member']);
    await save(admin, [{ role: 'admin', sub: '', from: admin, to: felix }]);
    await by(admin, 'start_planned_season', SECOND);
    await db.exec('savepoint started');
    for (const change of [() => by(felix, 'deactivate_person', admin, 'graduated'), () => by(felix, 'set_user_roles', admin, ['member', 'coordinator'])]) {
      await change();
      await refused(() => by(felix, 'undo_new_season'), /^\w*:? ?Undo would leave the team with no Admin.*Make one more person an Admin first/);
      const { started } = await by(felix, 'season_plan');
      assert.ok(started.undo_wait && /no Admin/.test(started.undo_problem));
      await by(felix, 'set_user_roles', kim, ['member', 'admin']);
      await by(felix, 'undo_new_season');
      assert.deepEqual((await all(`select user_id u from profile_roles where role = 'admin'`)).map((r) => r.u), [kim]);
      await db.exec('rollback to savepoint started');
    }
    await by(felix, 'undo_new_season');   // nothing changed since: back to Ada
    assert.deepEqual((await all(`select user_id u from profile_roles where role = 'admin'`)).map((r) => r.u), [admin]);
  });
});

await test('"Check who leads what" is only put away by someone who may change it', async () => {
  const unchecked = async () => (await one(`select count(*)::int c from person_org where user_id = $1 and leads and leads_by_name = ''`, [omar])).c;
  const same = JSON.stringify([{ subsystem_id: aero, leads: true, main: true }, { subsystem_id: brakes, leads: true }]);
  await trial(async () => {
    for (const who of [kim, nadia, omar]) {
      await by(who, 'set_person_org', omar, same).catch(() => {});
      assert.equal(await unchecked(), 2);
    }
    await by(ce, 'set_person_org', omar, same);
    assert.equal(await unchecked(), 0);
  });
});

await test('step 1: what someone answered themselves is theirs, only an Admin answers for an Admin, and every leaver is named with who said so', async () => {
  const row = async (who, u) => (await by(who, 'season_plan')).people.find((p) => p.id === u);
  const answer = async (u) => (await one('select answer a from season_answers where season = $1 and user_id = $2', [SECOND, u]))?.a;
  await db.query('insert into season_answers select * from jsonb_populate_record(null::season_answers, $1)', [JSON.stringify(oldAnswer)]);
  assert.match((await row(admin, eve)).leave_problem, /only an Admin can answer for an Admin/);   // from before the update: shown, and waits
  assert.equal((await row(admin, eve)).answer_by, 'Casey Chief');
  assert.equal((await row(admin, theo)).answer_by, null);   // his own, from before the update
  await trial(async () => {
    const { failed } = await by(admin, 'start_planned_season', SECOND);
    assert.match(failed.join('\n'), /Eve Admin \(leaving\): only an Admin can answer for an Admin/);
    assert.ok((await roles(eve)).includes('admin') && (await roles(theo)).includes('treasurer'));
  });
  for (const who of [ce, theo]) {
    for (const a of ['leaving', 'graduating', 'back', '', null]) await assert.rejects(by(who, 'answer_season', a, eve), /Only an Admin can answer for an Admin/);
  }
  await by(eve, 'answer_season', 'back', null);
  await by(kim, 'answer_season', 'back', null);
  for (const a of ['leaving', 'graduating', 'back', '', null]) {   // not by clearing it first either
    await assert.rejects(by(ce, 'answer_season', a, theo), /Theo Treasurer answered this themselves/);
    await assert.rejects(by(theo, 'answer_season', a, kim), /Kim Member answered this themselves/);
  }
  assert.deepEqual([await answer(eve), await answer(theo), await answer(kim)], ['back', 'back', 'back']);
  assert.match((await row(ce, kim)).answer_locked, /answered this themselves/);
  await trial(async () => {   // for someone who hasn't answered: as before, with a name to it
    await by(ce, 'answer_season', 'leaving', felix);
    await by(ce, 'answer_season', 'graduating', felix);
    const p = await row(admin, felix);
    assert.deepEqual([p.answer, p.answer_by, p.answer_locked, p.leave_problem], ['graduating', 'Casey Chief', '', '']);
    await by(admin, 'answer_season', 'leaving', kim);   // an Admin may
    await by(felix, 'answer_season', 'back', null);      // and people change their own
    await assert.rejects(as(ce, () => db.query(`update season_answers set by_user = user_id`)), /permission denied/);
  });
  await trial(async () => {   // made an Admin after someone else filled it in
    await by(ce, 'answer_season', 'leaving', felix);
    await by(admin, 'set_user_roles', felix, ['member', 'admin']);
    assert.match((await by(admin, 'start_planned_season', SECOND)).failed.join(' '), /Felix Member \(leaving\): only an Admin/);
  });
});

await test('deleting the Subsystem Lead role leaves nobody marked as a lead', async () => {
  await trial(async () => {
    await by(admin, 'delete_role', LEAD);
    await settle();
    assert.equal((await one('select count(*)::int c from person_org where leads')).c, 0);
    await db.query(`insert into roles (key, label) values ('subsystem_lead', 'Subsystem Lead')`);
    await by(admin, 'set_user_roles', omar, ['member', 'subsystem_lead']);
    await settle();
    assert.equal(await leads(omar), '');   // in two: somebody chooses
  });
});

console.log(`\n${passed} role safety tests passed`);
