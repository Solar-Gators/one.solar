/**
 * Gaps in the season change (128): two people saving a step, work given to someone who leaves, a hand-over put back, an
 * Admin handing over Admin in the start, and Undo after the leads changed.
 *
 *   node tests/seasonGaps.test.mjs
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
await db.query('update person_org set leads = true where user_id = any($1) and subsystem_id is not null', [[nadia, omar]]);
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


const plan = (who = admin) => by(who, 'season_plan');
const line = (role, from, to, s = '') => ({ role, sub: s, from, to });
const bare = (list) => (list || []).map(({ role, sub: s, from, to }) => line(role, from, to, s));
/** Save step 3 the way the page does: what it read, and what is on it now. */
const save = (who, list, seen = []) => by(who, 'save_season_step_seen', SECOND, 3, JSON.stringify(list), true, JSON.stringify(seen));
const step = (who, n, value, seen) => by(who, 'save_season_step_seen', SECOND, n, JSON.stringify(value), true, JSON.stringify(seen));
const stored = async () => (await one('select choices c from season_plans where season = $1', [SECOND])).c;
const start = async (who) => { const r = await by(who, 'start_planned_season', SECOND); await settle(); return r.failed; };
const undo = async (who) => { await by(who, 'undo_new_season'); await settle(); };
const T = line('treasurer', theo, felix);
const B = line(LEAD, nadia, kim, battery);

console.log('Gaps in the season change (128)');

await test('two people on step 3: both picks are kept, each with who made it', async () => {
  await trial(async () => {
    await save(admin, [T]);          // both pages were opened while nothing was picked
    await save(ce, [B]);
    const leads3 = (await stored()).leads;
    assert.deepEqual(leads3.map((l) => [l.role, l.to, l.by]).sort(), [[LEAD, kim, ce], ['treasurer', felix, admin]].sort());
    await save(admin, [T], [T]);     // the Admin's page never saw the other pick: it stays, and stays the Chief Engineer's
    assert.deepEqual((await stored()).leads.map((l) => [l.role, l.by]).sort(), [[LEAD, ce], ['treasurer', admin]].sort());
    await save(admin, [], [T]);      // taking a pick out takes out only that one
    assert.deepEqual((await stored()).leads.map((l) => l.role), [LEAD]);
  });
});

await test('the same line changed by both is refused, says who it is now, and saves nothing of that save', async () => {
  await trial(async () => {
    await save(admin, [T]);
    await refused(() => save(admin, [line('treasurer', theo, kim), B]), /Treasurer while this page was open: now it's Felix Member\. Nothing was saved/);
    assert.deepEqual((await stored()).leads.map((l) => l.to), [felix]);
    await save(admin, [T]);          // the same pick twice is no conflict
    await refused(() => save(admin, [line('treasurer', theo, theo), B], [line('treasurer', theo, kim)]), /while this page was open/);
  });
});

await test('steps 1, 2 and 7 keep what someone else saved too', async () => {
  await trial(async () => {
    await step(admin, 1, { [nadia]: kim }, {});
    await step(ce, 1, { [omar]: felix }, {});
    assert.deepEqual((await stored()).leavers, { [nadia]: kim, [omar]: felix });
    await refused(() => step(ce, 1, { [nadia]: felix, [omar]: felix }, { [omar]: felix }), /who takes Nadia Lead's work while this page was open/);
    await step(ce, 1, {}, { [omar]: felix });
    assert.deepEqual((await stored()).leavers, { [nadia]: kim });
    await step(theo, 2, { approved: 'move', one: {} }, null);
    await refused(() => step(ce, 2, { approved: 'keep', one: {} }, null), /choices for these orders/);
    await step(ce, 2, { approved: 'keep', one: {} }, { approved: 'move', one: {} });
    assert.equal((await stored()).orders.approved, 'keep');
    await step(admin, 7, { github: { by: 'Ada', at: '1' } }, null);
    await step(ce, 7, { gmail: { by: 'Casey', at: '2' }, github: { by: 'Casey', at: '3' } }, null);
    assert.deepEqual((await stored()).outside, { github: { by: 'Ada', at: '1' }, gmail: { by: 'Casey', at: '2' } });
  });
});

await test('115 holds through the new way of saving: who may pick, "by" isn\'t theirs to say, nobody else may call it', async () => {
  await assert.rejects(save(ce, [T]), /Only an Admin/);
  await assert.rejects(save(ce, [{ ...line('admin', admin, felix), by: admin }]), /Only an Admin/);
  await trial(async () => {   // claiming it was there already adds nothing
    await save(ce, [T], [T]);
    assert.deepEqual((await stored()).leads, []);
  });
  for (const who of [nadia, felix, gus, fay, null]) await assert.rejects(save(who, []), /does not allow|permission denied/);
  assert.equal((await one('select count(*)::int n from season_plans')).n, 0);
  await trial(async () => {   // a pick nobody vouched for, that this person never saw, isn't made theirs
    await db.query(`insert into season_plans (season, choices) values ($1, $2)`, [SECOND, JSON.stringify({ leads: [T] })]);
    await save(admin, [B]);
    assert.deepEqual((await stored()).leads.map((l) => [l.role, l.by ?? null]).sort(), [[LEAD, admin], ['treasurer', null]].sort());
    assert.match((await start(admin)).join('\n'), /isn't known who picked this/);
    assert.ok((await roles(theo)).includes('treasurer'));
  });
  for (const fn of ['season_undo_leads', 'season_plan_115', 'season_apply_people_109', 'person_lead_settle']) {
    assert.equal((await one(`select bool_or(has_function_privilege('authenticated', oid, 'execute')) a from pg_proc where proname = $1`, [fn])).a, false, fn);
  }
});

await test('an Admin puts a handed-over role back and it stays put; someone who can\'t give it is told; the holder can choose again', async () => {
  await trial(async () => {
    await by(theo, 'hand_over_role', 'treasurer', null, kim);
    const seen = bare((await plan()).choices.leads);
    assert.deepEqual(seen, [line('treasurer', theo, kim)]);
    const back = [line('treasurer', theo, theo)];
    await refused(() => save(ce, back, seen), /Theo Treasurer chose who takes over as Treasurer\. Only they, or an Admin/);
    await refused(() => by(ce, 'save_season_step', SECOND, 3, JSON.stringify([line('treasurer', theo, '')]), true), /Only they, or an Admin/);
    await save(admin, back, seen);
    assert.deepEqual(bare((await plan()).choices.leads), back);
    await save(ce, [...back, B], back);   // someone else's save keeps it
    await db.exec('savepoint t');
    assert.deepEqual(await start(admin), []);
    assert.deepEqual([(await roles(theo)).includes('treasurer'), (await roles(kim)).includes('treasurer')], [true, false]);
    await db.exec('rollback to savepoint t');
    await by(theo, 'hand_over_role', 'treasurer', null, felix);
    assert.deepEqual(await start(admin), []);
    assert.deepEqual([(await roles(theo)).includes('treasurer'), (await roles(felix)).includes('treasurer')], [false, true]);
  });
  await trial(async () => {   // the holder's own page, and a hand-over changed while someone else's page was open
    await save(theo, [T]);
    await save(ce, [T, B], [T]);
    await by(theo, 'hand_over_role', 'treasurer', null, kim);
    await save(ce, [T, B], [T, B]);
    assert.deepEqual(bare((await plan()).choices.leads).map((l) => [l.role, l.to]).sort(), [[LEAD, kim], ['treasurer', kim]].sort());
    await save(theo, [B], [line('treasurer', theo, kim), B]);
    assert.equal((await one('select count(*)::int n from season_handovers')).n, 0);
    assert.deepEqual((await stored()).leads.map((l) => l.role), [LEAD]);
  });
});

const type = (await one(`select id from pm_types where project_id = $1 and not is_milestone order by level desc limit 1`, [await space(aero)])).id;
const todo = (await one(`select id from pm_statuses where project_id = $1 and category = 'todo' limit 1`, [await space(aero)])).id;
const item = async (title, owner, i) => (await one(`insert into pm_items (project_id, type_id, title, status_id, category, owner_id, seq, key) values ($1, $2, $3, $4, 'todo', $5, $6, $7) returning id`,
  [await space(aero), type, title, todo, owner, 900 + i, `ZZ-${900 + i}`])).id;
const owner = async (id) => (await one('select owner_id o from pm_items where id = $1', [id])).o;

await test('a leaver\'s work never goes to someone who is leaving too: no owner, listed on step 5, and Undo gives it back', async () => {
  for (const [first, second] of [[felix, kim], [kim, felix]]) await trial(async () => {   // whichever of them comes first
    const mine = await item('Wing mould', first, 1);
    const good = await item('Fairing', nadia, 2);
    await by(first, 'answer_season', 'graduating', null);
    await by(nadia, 'answer_season', 'leaving', null);
    await step(admin, 1, { [first]: second, [nadia]: omar }, {});
    await by(second, 'answer_season', 'graduating', null);
    assert.deepEqual(await start(admin), []);
    assert.deepEqual([await owner(mine), await owner(good)], [null, omar]);
    const left = (await plan()).started.unowned;
    assert.deepEqual(left.map((i) => i.title), ['Wing mould']);
    assert.match(left[0].picked, first === felix ? /Kim/ : /Felix/);
    await undo(admin);
    assert.deepEqual([await owner(mine), await owner(good)], [first, nadia]);
  });
});

await test('an Admin who hands over Admin in the same start still takes the leavers off, in one go', async () => {
  for (const pick of [false, true]) await trial(async () => {
    if (pick) await save(admin, [line('admin', admin, kim), B, T]);
    else { await save(admin, [B, T]); await by(admin, 'hand_over_role', 'admin', null, kim); }
    await by(wes, 'answer_season', 'graduating', null);
    await by(ce, 'answer_season', 'leaving', null);
    assert.deepEqual(await start(admin), []);
    assert.deepEqual([(await roles(kim)).includes('admin'), (await roles(admin)).includes('admin'), await roles(wes), await roles(ce)], [true, false, ['alumni'], ['alumni']]);
    assert.ok((await roles(felix)).includes('treasurer') && (await leads(kim)) === 'battery');
    await refused(() => undo(admin), /does not allow|can't change yourself/);
    await undo(kim);
    assert.deepEqual([await roles(wes), (await roles(admin)).includes('admin'), (await roles(kim)).includes('admin')], [['member', LEAD].sort(), true, false]);
  });
});

await test('the team keeps an Admin: a successor who is leaving gets nothing, and the Admin stays one', async () => {
  await trial(async () => {
    await save(admin, [line('admin', admin, kim)]);
    await by(kim, 'answer_season', 'leaving', null);
    assert.match((await start(admin)).join('\n'), /Kim Member as Admin: they're not on the team any more/);
    assert.ok((await roles(admin)).includes('admin'));
  });
  await trial(async () => {   // leaving themselves: the successor finishes that part
    await save(admin, [line('admin', admin, kim)]);
    await by(admin, 'answer_season', 'graduating', null);
    assert.match((await start(admin)).join('\n'), /Ada Admin \(graduating\)/);
    assert.ok((await roles(kim)).includes('admin') && !(await roles(admin)).includes('admin'));
    assert.deepEqual(await by(kim, 'finish_season_people'), []);
    assert.deepEqual(await roles(admin), ['alumni']);
  });
});

await test('Undo after the new lead handed the subsystem on: one lead, and it says so first', async () => {
  await trial(async () => {
    await db.query('update pm_projects set lead_id = $1 where id = $2', [nadia, await space(battery)]);
    await save(ce, [B]);
    assert.deepEqual(await start(admin), []);
    assert.deepEqual((await plan()).started.undo_leads, []);
    await by(kim, 'hand_over_role_now', LEAD, battery, felix);
    await settle();
    assert.deepEqual((await plan()).started.undo_leads, ["Felix Member leads Battery RS since the start and keeps it. Nadia Lead doesn't get it back."]);
    await undo(admin);
    assert.deepEqual([await leads(felix), await leads(nadia), await leads(kim)], ['battery', '', '']);
    assert.equal((await one('select lead_id l from pm_projects where id = $1', [await space(battery)])).l, felix);
  });
  await trial(async () => {   // an Admin made one more person lead: the season's own change is still there, and goes back
    await save(ce, [B]);
    await start(admin);
    await by(admin, 'set_user_roles', felix, ['member', LEAD]);
    await by(admin, 'set_person_org', felix, JSON.stringify([{ subsystem_id: battery, leads: true }]));
    await undo(admin);
    assert.deepEqual([await leads(felix), await leads(nadia), await leads(kim)], ['battery', 'battery', '']);
  });
});

await test('Undo never makes a returning lead the lead of a subsystem they picked themselves', async () => {
  await trial(async () => {
    await save(ce, [B]);
    await start(admin);
    await by(nadia, 'set_person_org', nadia, JSON.stringify([{ subsystem_id: brakes }]));
    await settle();
    assert.deepEqual((await plan()).started.undo_leads, ["Nadia Lead doesn't lead Battery RS again: their roles or subsystems were changed since the start.", "After this, nobody leads Battery RS. Choose someone in Admin → Divisions & people."]);
    await undo(admin);
    assert.deepEqual([await leads(nadia), await leads(kim), (await roles(nadia)).includes(LEAD)], ['', '', true]);
    await by(admin, 'set_user_roles', wes, ['member']);   // and giving the role still settles as before afterwards
    await by(admin, 'set_person_org', wes, JSON.stringify([{ subsystem_id: brakes }]));
    await by(admin, 'set_user_roles', wes, ['member', LEAD]);
    await settle();
    assert.equal(await leads(wes), 'brakes');
  });
});

await test('Undo: whoever loses the lead role by it keeps no subsystem, so the earlier lead gets it back, and the Space with it', async () => {
  const lead = async (s) => (await one('select lead_id l from pm_projects where id = $1', [await space(s)])).l;
  await db.query('update pm_projects set lead_id = $1 where id = $2', [nadia, await space(battery)]);
  await db.query('update pm_projects set lead_id = $1 where id = $2', [omar, await space(brakes)]);
  await trial(async () => {   // the season makes Kim lead of Brakes, and since the start Felix hands them Battery too
    await save(ce, [line(LEAD, nadia, felix, battery), line(LEAD, omar, kim, brakes)]);
    assert.deepEqual(await start(admin), []);
    await by(felix, 'hand_over_role_now', LEAD, battery, kim);
    await settle();
    assert.deepEqual((await plan()).started.undo_leads, []);   // nothing is left as it is
    await undo(admin);
    assert.deepEqual([await leads(nadia), await leads(omar), await leads(kim), await leads(felix)], ['battery', 'aero brakes', '', '']);
    assert.deepEqual([await lead(battery), await lead(brakes)], [nadia, omar]);
  });
  await trial(async () => {   // Nadia picked another subsystem since: nobody leads Battery, and its Space names nobody who doesn't
    await save(ce, [line(LEAD, nadia, felix, battery)]);
    await start(admin);
    await by(nadia, 'set_person_org', nadia, JSON.stringify([{ subsystem_id: brakes }]));
    await undo(admin);
    assert.deepEqual([await leads(nadia), await leads(felix), await lead(battery)], ['', '', null]);
  });
});

await test('only someone who could give the role takes out an Admin\'s "stays with whoever has it"', async () => {
  await trial(async () => {
    await by(theo, 'hand_over_role', 'treasurer', null, kim);
    const back = line('treasurer', theo, theo);
    await save(admin, [back], [line('treasurer', theo, kim)]);
    const now = async () => bare((await plan()).choices.leads).map((l) => [l.role, l.to]).sort();
    await save(ce, [], [back]);                                              // said to have seen it and taken it out
    assert.deepEqual(await now(), [['treasurer', theo]]);
    await save(ce, [B], []);                                                 // never saw it: once, not twice
    assert.deepEqual(await now(), [[LEAD, kim], ['treasurer', theo]]);
    await by(ce, 'save_season_step', SECOND, 3, '[]', true);                 // a page from before 128 doesn't send that line
    assert.deepEqual(await now(), [['treasurer', theo]]);
    await refused(() => save(ce, [line('treasurer', theo, kim)], [back]), /Only they, or an Admin/);
    await save(admin, [line('treasurer', theo, kim)], [back]);               // an Admin may
    assert.deepEqual(await now(), [['treasurer', kim]]);
  });
});

const again = "Nadia Lead gets the lead role back and leads Battery RS again: Kim Member stops being a lead with this Undo.";
const none = (names) => `After this, nobody leads ${names}. Choose someone in Admin → Divisions & people.`;
const says = async (who = admin) => (await plan(who)).started.undo_leads;
const roleAndSpace = async (u) => [(await roles(u)).includes(LEAD), (await one('select lead_id l from pm_projects where id = $1', [await space(battery)])).l];

await test('Undo: a lead the season did not change handed theirs to someone who loses the role by it: they get it back, and it says so', async () => {
  await db.query('update pm_projects set lead_id = $1 where id = $2', [nadia, await space(battery)]);
  await trial(async () => {
    await save(ce, [line(LEAD, omar, kim, brakes)]);
    assert.deepEqual(await start(admin), []);
    await by(nadia, 'hand_over_role_now', LEAD, battery, kim);
    await settle();
    assert.deepEqual(await says(), [again]);
    await undo(admin);
    assert.deepEqual([await leads(nadia), await leads(kim), await leads(omar)], ['battery', '', 'aero brakes']);
    assert.deepEqual(await roleAndSpace(nadia), [true, nadia]);
    assert.deepEqual((await plan()).no_lead, []);
  });
  await trial(async () => {   // the same through several hands, back to the first and on again
    await save(ce, [line(LEAD, omar, kim, brakes)]);
    await start(admin);
    for (const [a, b] of [[nadia, felix], [felix, kim], [kim, nadia], [nadia, kim]]) { await by(a, 'hand_over_role_now', LEAD, battery, b); await settle(); }
    await undo(admin);
    assert.deepEqual([await leads(nadia), await leads(kim)], ['battery', '']);
  });
  await trial(async () => {   // someone who leads two and gave one away still has the role: that one comes back too
    await save(ce, [line(LEAD, nadia, kim, battery)]);
    await start(admin);
    await by(omar, 'hand_over_role_now', LEAD, brakes, kim);
    await settle();
    assert.deepEqual(await says(), ['Omar Two leads Brakes RS again: Kim Member stops being a lead with this Undo.']);
    await undo(admin);
    assert.deepEqual([await leads(omar), await leads(nadia), await leads(kim)], ['aero brakes', 'battery', '']);
  });
});

await test('Undo gives nobody a role they did not have, or that this person may not give: the subsystem is named before and after', async () => {
  const setup = async () => {
    await save(ce, [line(LEAD, omar, kim, brakes)]);
    await start(admin);
    await by(nadia, 'hand_over_role_now', LEAD, battery, kim);
    await settle();
  };
  await trial(async () => {   // left the team since
    await setup();
    await by(admin, 'deactivate_person', nadia, 'left');
    assert.deepEqual(await says(), [none('Battery RS')]);
    await undo(admin);
    assert.deepEqual([await leads(nadia), await leads(kim), await roles(nadia)], ['', '', ['alumni']]);
    assert.deepEqual((await plan()).no_lead, ['Battery RS']);
    await by(admin, 'set_user_roles', felix, ['member', LEAD]);   // and it's gone once somebody leads it
    await by(admin, 'set_person_org', felix, JSON.stringify([{ subsystem_id: battery, leads: true }]));
    assert.deepEqual((await plan()).no_lead, []);
  });
  await trial(async () => {   // a lead who left the subsystem: nobody led it before this Undo either
    await save(ce, [line(LEAD, omar, kim, brakes)]);
    await start(admin);
    await by(nadia, 'set_person_org', nadia, '[]');
    await settle();
    assert.deepEqual(await says(), [none('Battery RS')]);
    await undo(admin);
    assert.deepEqual((await plan()).no_lead, ['Battery RS']);
  });
  await trial(async () => {   // someone who may start and undo, but may not give this role (it includes something they can't do)
    await save(ce, []);
    await by(ce, 'start_planned_season', SECOND);
    await db.query(`update season_applied set data = data || jsonb_build_object('roles', jsonb_build_array(jsonb_build_object('user', $1::text, 'was', '["member"]'::jsonb, 'now', to_jsonb(array['member', $2::text]))))`, [kim, LEAD]);
    await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [kim, LEAD]);
    await by(nadia, 'hand_over_role_now', LEAD, battery, kim);
    await settle();
    assert.equal((await one('select roles_of($1) = (select array(select jsonb_array_elements_text(data #> \'{roles,0,now}\')) from season_applied order by change_id desc limit 1) same', [kim])).same, true);
    assert.deepEqual(await says(ce), [again]);
    await db.query(`insert into role_permissions (role, permission) values ($1, 'finances.edit') on conflict do nothing`, [LEAD]);
    const told = (await plan(ce)).started;
    if (!told.undo_problem) assert.deepEqual(told.undo_leads, [none('Battery RS')]);
    else await refused(() => undo(ce), /can't change yourself/);
    assert.deepEqual(await says(admin), [again]);
  });
  await trial(async () => {   // it had no lead before the season
    await db.query('update person_org set leads = false where user_id = $1', [nadia]);
    await save(ce, [line(LEAD, '', kim, battery)]);
    await start(admin);
    assert.deepEqual(await says(), [none('Battery RS')]);
    await undo(admin);
    assert.deepEqual((await plan()).no_lead, ['Battery RS']);
  });
});

console.log(`${passed} passed`);
