/**
 * People and roles, My account and New season through a person's AI.
 *
 *   node tests/aiPeople.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fs from 'node:fs';
import { normalizeName } from '../orders/js/sponsorGroups.js';
import { seasonNumbers, unfinished, countedCards, endedSeason } from '../orders/js/seasonMath.js';
import { SUBSYSTEM_ICONS } from '../shared/look.js';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one, all, admin } = t;
const { test, done } = tests('People, My account and New season, through an AI');
await db.exec(`insert into org_divisions (name, sort) values ('Zeta', 91), ('Yota', 92); insert into org_subsystems (division_id, name) select id, name || ' ' || x from org_divisions, unnest('{One,Two}'::text[]) x where name in ('Zeta', 'Yota')`);
const places = await all(`select s.id as sub, s.name, s.division_id as div from org_subsystems s join org_divisions d on d.id = s.division_id where d.name in ('Zeta', 'Yota') order by d.sort, s.name`);
const [z1, z2, y1] = places;
const mel = await t.person('Mel Member', ['member'], { places: [z1] });
const lee = await t.person('Lee Lead', ['subsystem_lead', 'member'], { places: [{ ...z1, leads: true }] });
const cee = await t.person('Cee Chief', ['ce', 'member'], { places: [z1] });
const tia = await t.person('Tia Treasurer', ['treasurer', 'member']);
const guest = async (name) => {
  const id = await t.person(name, ['member'], { level: null });
  await t.setRoles(id, ['guest']);
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [id]);
  return id;
};
const org = async (id) => (await all('select coalesce(s.name, d.name) as name, o.main from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems s on s.id = o.subsystem_id where o.user_id = $1 order by 1', [id])).map((o) => o.name + (o.main ? '*' : ''));
const roles = async (id) => (await all('select role from profile_roles where user_id = $1 and not auto order by 1', [id])).map((r) => r.role);

const text = (x) => JSON.stringify(x);
await test('a person\'s page: attendance only for themselves and people who may see it', async () => {
  await db.query(`insert into ev_events (title, starts_at, ends_at, invite, host_id) values ('Old', now() - interval '3 days', null, '{"all": true}', $1)`, [cee]);
  await db.query(`insert into ev_invitees (event_id, user_id) select id, $1 from ev_events where title = 'Old'`, [mel]);
  const me = await t.look(mel, 'people_open', { person: 'me' });
  assert.deepEqual([me.person, me.subsystems, me.open_work.count], ['Mel Member', 'Zeta One (main)', 0]);
  assert.ok(me.attendance);
  assert.equal((await t.look(mel, 'people_open', { person: 'Lee Lead' })).attendance, undefined);
  assert.ok((await t.look(cee, 'people_open', { person: 'Mel Member' })).attendance);
  await t.refused(/Nobody here is called/, mel, 'people_open', { person: 'Zz' });
});

await test('who may do what', async () => {
  const r = await t.look(mel, 'people_who_may', { q: 'approve' });
  const p = r.permissions.find((x) => x.permission === 'Approve requests');
  assert.ok(p.people.includes('Cee Chief') && !p.people.includes('Mel Member'), JSON.stringify(p));
  assert.deepEqual((await t.look(mel, 'people_who_may', { position: 'Treasurer' })).people, ['Tia Treasurer']);
  const gil = await guest('Gil Guest');
  const g = await t.look(mel, 'people_who_may', { position: 'Guest' });
  assert.deepEqual([g.on_the_team, g.may], [false, []], 'a guest may nothing a Member may');
  assert.doesNotMatch(JSON.stringify(g), /Gil/);
  assert.deepEqual((await t.look(cee, 'people_who_may', { position: 'Guest' })).people, ['Gil Guest']);
  await db.query('delete from auth.users where id = $1', [gil]);
});

await test('notes for a role: only its holder and Admins read them, and writing keeps what changed since', async () => {
  await t.refused(/no role called/, mel, 'people_role_notes', { role: 'Treasurer' });
  await t.refused(/no role called/, mel, 'people_save_role_notes', { role: 'Treasurer', contacts: 'x' });
  await t.does(tia, 'people_save_role_notes', { role: 'Treasurer', contacts: 'Ann at the office', unfinished: 'Receipts' });
  const v = (await t.look(tia, 'people_role_notes', { role: 'treasurer' })).own_notes;
  await t.refused(/send the "version"/, tia, 'people_save_role_notes', { role: 'Treasurer', contacts: 'Bob' });
  const r = await t.does(tia, 'people_save_role_notes', { role: 'Treasurer', contacts: 'Bob', version: v.version });
  assert.equal(r.was.contacts, 'Ann at the office');
  await t.refused(/changed since/, tia, 'people_save_role_notes', { role: 'Treasurer', contacts: 'Cy', version: v.version });
  const seen = await t.look(admin, 'people_role_notes', { role: 'Treasurer' });
  assert.deepEqual([seen.from_others[0].contacts, seen.from_others[0].unfinished], ['Bob', 'Receipts']);
});

await test('subsystems: their own at once, somebody else\'s only on a yes and only with the right', async () => {
  const r = await t.does(mel, 'people_my_subsystems', { join: ['Zeta Two'], main: 'Zeta Two' });
  assert.equal(r.was, 'Zeta One (main)');
  assert.deepEqual(await org(mel), ['Zeta One', 'Zeta Two*']);
  await t.refused(/Hand the role over first/, lee, 'people_my_subsystems', { leave: ['Zeta One'] });
  await t.refused(/no subsystem or division/, mel, 'people_my_subsystems', { join: ['Nope'] });
  await t.refused(/can't do that|Manage people/, mel, 'people_set_subsystems', { person: 'Lee Lead', join: ['Yota One'] });
  await t.does(cee, 'people_set_subsystems', { person: 'Mel Member', leave: ['Zeta One'], join: ['Yota One'] });
  assert.deepEqual(await org(mel), ['Zeta One', 'Zeta Two*']);
  await t.does(mel, 'people_my_subsystems', { leave: ['Zeta Two'] });
  await assert.rejects(t.confirm(cee), /changed after your AI asked/);
  await t.by(cee, 'ai_request_decide', (await t.waiting(cee))[0].id, false);
  await t.does(cee, 'people_set_subsystems', { person: 'Mel Member', leave: ['Zeta One'], join: ['Yota One'], main: 'Yota One', note: 'Moving' });
  assert.equal((await t.waiting(cee))[0].facts.after, 'Yota One (main)');
  await t.confirm(cee);
  assert.deepEqual(await org(mel), ['Yota One*']);
  // the lead role and leading nothing: the first new place makes them its lead, so the page says it, and who leads it already
  assert.equal((await one('select aix_lead_role() as r')).r, (await one(`select eval_seed_key('subsystem_lead') as r`)).r);
  const lou = await t.person('Lou Leadless', ['subsystem_lead', 'member'], { level: null });
  await t.does(cee, 'people_set_subsystems', { person: 'Lou Leadless', join: ['Zeta One', 'Yota One'] });
  const f = (await t.waiting(cee))[0].facts;
  assert.deepEqual(f.rows, [['Who leads Zeta One', 'Lee Lead', 'Lee Lead, Lou Leadless'], ['Who leads Yota One already', 'Nobody']]);
  assert.match(f.warning, /become a lead of Zeta One/);
  await t.confirm(cee);
  assert.deepEqual((await all('select subsystem_id as s from person_org where user_id = $1 and leads', [lou])).map((x) => x.s), [z1.sub]);
  await t.does(cee, 'people_set_subsystems', { person: 'Lou Leadless', join: ['Zeta Two'], leave: ['Yota One'] });
  assert.deepEqual((await t.waiting(cee))[0].facts.rows, [['Who leads Zeta Two already', 'Nobody']]);
  await t.confirm(cee);
  assert.equal((await all('select 1 from person_org where user_id = $1 and leads', [lou])).length, 1);
  await db.query('delete from auth.users where id = $1', [lou]);
});

await test('joining: who waits, accepting with a subsystem, turning away', async () => {
  const [g1, g2] = [await guest('Gus Guest'), await guest('Gia Guest')];
  await t.refused(/can't do that/, mel, 'people_waiting');
  assert.deepEqual((await t.look(cee, 'people_waiting')).waiting.map((w) => w.person).sort(), ['Gia Guest', 'Gus Guest']);
  await t.does(cee, 'people_accept', { person: 'Gus Guest', join: ['Zeta Two'] });
  assert.deepEqual(await roles(g1), ['guest']);
  await t.confirm(cee);
  assert.deepEqual([await roles(g1), await org(g1)], [['member'], ['Zeta Two*']]);
  await t.refused(/on the team already/, cee, 'people_accept', { person: 'Gus Guest' });
  const g3 = await guest('Gus Two');
  await t.does(cee, 'people_accept', { person: 'Gus Two', roles: ['Subsystem Lead'], join: ['Zeta Two', 'Zeta One'], main: 'Zeta One', note: 'Ours' });
  const f = (await t.waiting(cee))[0].facts;
  assert.deepEqual([f.rows.slice(-2), f.twice], [[['Who leads Zeta Two', 'Nobody', 'Gus Two'], ['Who leads Zeta One already', 'Lee Lead']], true]);
  await t.does(cee, 'people_turn_away', { person: 'Gia Guest', reason: 'Wrong team', note: 'x' }, { other: { person: 'Gus Two' } });
  await t.confirm(cee);
  assert.equal((await all('select 1 from auth.users where id = $1', [g2])).length, 0);
  assert.equal((await t.look(admin, 'people_removed')).removed[0].person, 'Gia Guest');
  await t.refused(/can't do that/, mel, 'people_removed');
  await t.does(cee, 'people_turn_away', { person: 'Gus Two' });
  await t.confirm(cee);
  assert.equal((await all('select 1 from auth.users where id = $1', [g3])).length, 0);
  const mail = async (n) => (await one('select email from removed_people where full_name = $1', [n])).email;
  await t.does(admin, 'people_clear_mark', { email: await mail('Gia Guest'), note: 'x' }, { other: { email: await mail('Gus Two') } });
  await t.confirm(admin);
  assert.ok((await one(`select cleared_at from removed_people where full_name = 'Gia Guest'`)).cleared_at);
});

await test('leads, leaving and coming back', async () => {
  await t.refused(/can't do that/, mel, 'people_choose_leads', { subsystem: 'Zeta One', people: ['Mel Member'] });
  await t.refused(/Nobody makes themselves/, cee, 'people_choose_leads', { subsystem: 'Zeta One', people: ['me'] });
  await t.does(admin, 'people_choose_leads', { subsystem: 'Zeta One', people: ['Lee Lead', 'Gus Guest'], note: 'x' }, { other: { subsystem: 'Zeta Two' } });
  await t.confirm(admin);
  assert.equal((await all('select 1 from person_org where subsystem_id = $1 and leads', [z1.sub])).length, 2);
  await t.does(admin, 'people_choose_leads', { subsystem: 'Zeta One', people: ['Lee Lead'] });
  await t.confirm(admin);
  await t.refused(/can't deactivate yourself/, admin, 'people_leave', { person: 'me', what: 'left' });
  await t.refused(/hasn't left/, admin, 'people_leave', { person: 'Gus Guest', what: 'back' });
  for (const [what, want] of [['graduated', ['alumni']], ['not_alum', ['alumni']], ['back', ['member', 'treasurer']]]) {
    await t.does(admin, 'people_leave', { person: 'Gus Guest', what, note: 'x', ...(what === 'graduated' ? { note_for_the_log: 'Done in May' } : what === 'back' ? { roles: ['Member', 'Treasurer'] } : {}) });
    assert.equal((await t.waiting(admin))[0].facts.twice, true);
    await t.confirm(admin);
    assert.deepEqual(await roles((await one(`select id from profiles where full_name = 'Gus Guest'`)).id), want, what);
  }
  await t.setRoles((await one(`select id from profiles where full_name = 'Gus Guest'`)).id, ['member']);
  assert.match(JSON.stringify(await t.look(admin, 'people_role_changes', { person: 'Gus Guest' })), /"came back".*Done in May.*"left the team"/);
  await t.refused(/can't do that/, mel, 'people_role_changes');
});

await test('handing over: never a word about evaluations, whoever they are about', async () => {
  await db.query(`insert into ev_events (title, starts_at, ends_at, invite, host_id) values ('Workday', now() + interval '3 days', null, '{"all": true}', $1)`, [mel]);
  const before = await t.look(mel, 'people_held_work');
  assert.deepEqual(before.can_be_handed_over.map((g) => [g.what, g.count]), [['events', 1]]);
  // Pia may assign evaluations, nothing more. Rob writes one about Pia, and holds nothing else.
  await db.query(`insert into roles (key, label, sort) values ('zz_assign', 'Assigner', 90)`);
  await db.query(`insert into role_permissions (role, permission) values ('zz_assign', 'evals.assign')`);
  const pia = await t.person('Pia President', ['zz_assign', 'member']);
  const rob = await t.person('Rob Reviewer', ['member']);
  const none = await t.refused(/can't hand over this person's work/, pia, 'people_held_work', { person: 'Rob Reviewer' });
  await db.query(`insert into evals (kind, member_id, member_name, subject_id, evaluator_id, ce_id, status, semester, rubric) values ('ce', $1, 'Pia President', $1, $2, $2, 'draft', 'Fall 2026', '[]')`, [pia, rob]);
  await assert.rejects(t.by(pia, 'hand_over_list', rob), /can't hand over this person's work/, 'nor does the website say that there is one about them (174)');
  assert.equal(await t.refused(/./, pia, 'people_held_work', { person: 'Rob Reviewer' }), none, 'the same words as with nothing there');
  assert.equal(await t.refused(/./, pia, 'people_hand_over', { person: 'Rob Reviewer', to: 'Mel Member' }), none);
  assert.doesNotMatch(JSON.stringify(await t.look(admin, 'people_held_work', { person: 'Rob Reviewer' })), /Pia|"count"/);
  await t.refused(/nothing like that/, mel, 'people_hand_over', { to: 'Lee Lead', what: ['orders'] });
  await t.does(mel, 'people_hand_over', { to: 'Lee Lead' });
  assert.deepEqual((await t.waiting(mel))[0].facts.items, ['Workday']);
  await t.confirm(mel);
  assert.equal((await one(`select host_id from ev_events where title = 'Workday'`)).host_id, lee);
  await db.query(`insert into ev_events (title, starts_at, ends_at, invite, host_id) values ('Workday two', now() + interval '4 days', null, '{"all": true}', $1)`, [mel]);
  await t.does(mel, 'people_hand_over', { person: 'me', to: 'Lee Lead', what: ['events'], ids: [(await one(`select id from ev_events where title = 'Workday two'`)).id], note: 'x' });
  await t.confirm(mel);
  const [h2, h1] = (await t.by(mel, 'ai_my_hand_overs')).map((h) => h.id);
  await t.does(mel, 'people_undo_hand_over', { id: h1, note: 'x' }, { other: { id: h2 } });
  await t.confirm(mel);
  assert.equal((await one(`select host_id from ev_events where title = 'Workday'`)).host_id, mel);
  await t.does(mel, 'people_undo_hand_over');
  await t.confirm(mel);
  await db.query(`delete from ev_events where title = 'Workday two'`);
  // one Space only
  const sp = [];
  for (const s of [z2, y1]) sp.push(await one('select id, name from pm_projects where id = $1', [(await t.by(admin, 'pm_save_project', null, JSON.stringify({ name: `Space ${s.name}`, key: s.name === 'Zeta Two' ? 'ZTW' : 'YON', subsystem_id: s.sub }))).id]));
  {
    for (const [i, s] of sp.entries()) await t.by(admin, 'pm_create_item', null, JSON.stringify({ project_id: s.id, type_id: (await one('select id from pm_types where project_id = $1 and archived_at is null order by sort limit 1', [s.id])).id, title: `Piece ${i}`, owner_id: mel }));
    await t.does(admin, 'people_hand_over', { person: 'Mel Member', to: 'Lee Lead', space: sp[0].name }, { other: { space: sp[1].name } });
    assert.match(JSON.stringify((await t.waiting(admin))[0].facts.items), /Piece 0/);
    await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
    await t.does(mel, 'people_hand_over', { to: 'Lee Lead', what: ['events'] }, { other: { what: ['items'] } });
    await t.by(mel, 'ai_request_decide', (await t.waiting(mel))[0].id, false);
    const ids = (await t.look(mel, 'people_held_work')).can_be_handed_over.flatMap((g) => g.list.map((x) => x.id));
    await t.does(mel, 'people_hand_over', { to: 'Lee Lead', ids: [ids[0]] }, { other: { ids: [ids[1]] } });
    await t.by(mel, 'ai_request_decide', (await t.waiting(mel))[0].id, false);
    const key = ids.find((x) => /^[A-Z]+-\d+$/.test(x));   // an item by its key, in any case
    assert.ok(key, ids.join());
    await t.does(mel, 'people_hand_over', { to: 'Lee Lead', ids: [key.toLowerCase()] }, { other: { ids: [ids.find((x) => x !== key)] } });
    assert.match(JSON.stringify((await t.waiting(mel))[0].facts.items), new RegExp(key));
    await t.refused(/aren't in what they hold/, mel, 'people_hand_over', { to: 'Lee Lead', ids: ['ZZZ-999'] });
    await t.by(mel, 'ai_request_decide', (await t.waiting(mel))[0].id, false);
    await db.query(`insert into ev_events (title, starts_at, ends_at, invite, host_id) values ('Tia''s', now() + interval '3 days', null, '{"all": true}', $1)`, [tia]);
    await t.does(admin, 'people_hand_over', { person: 'Mel Member', to: 'Lee Lead' });
    await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  }
  await t.refused(/nothing they handed over/, mel, 'people_undo_hand_over');
  assert.deepEqual(await t.by(lee, 'ai_my_hand_overs'), []);
});

await test('handing over one\'s own role, now and next season', async () => {
  await t.refused(/don't have a role called/, mel, 'people_hand_over_role', { role: 'Treasurer', to: 'Lee Lead', when: 'now' });
  await t.does(tia, 'people_hand_over_role', { role: 'Treasurer', to: 'Mel Member', when: 'next_season' });
  await t.confirm(tia);
  assert.equal((await one('select to_user from season_handovers')).to_user, mel);
  await t.does(tia, 'people_hand_over_role', { role: 'Treasurer', to: 'nobody', when: 'next_season' });
  await t.confirm(tia);
  assert.equal((await all('select 1 from season_handovers')).length, 0);
  const tom = await t.person('Tom Two', ['treasurer', 'member']);
  await t.setRoles(tom, ['treasurer', 'member', 'secretary']);
  await t.does(tom, 'people_hand_over_role', { role: 'Treasurer', to: 'Rob Reviewer', when: 'now', note: 'x' }, { other: { role: 'Secretary' } });
  await t.setRoles(tom, ['treasurer', 'member']);
  assert.deepEqual(await roles(tom), ['member', 'treasurer']);
  await t.confirm(tom);
  assert.deepEqual(await roles(tom), ['member']);
});

await test('divisions and subsystems change only on a yes', async () => {
  await t.refused(/can't do that/, mel, 'people_save_place', { kind: 'division', action: 'add', name: 'Beta' });
  const go = async (f, more) => { await t.does(admin, 'people_save_place', { ...f, note: 'x' }, more); await t.confirm(admin); };
  await go({ kind: 'subsystem', action: 'add', name: 'Zeta Three', division: 'Zeta' });
  await go({ kind: 'subsystem', action: 'put_after', which: 'Zeta Three', after: 'Zeta One' });
  const list = async (div) => (await all(`select s.name from org_subsystems s join org_divisions d on d.id = s.division_id where d.name = $1 and s.archived_at is null order by s.sort, s.name`, [div])).map((x) => x.name);
  assert.deepEqual(await list('Zeta'), ['Zeta One', 'Zeta Three', 'Zeta Two']);
  await go({ kind: 'subsystem', action: 'put_after', which: 'Zeta Two' });
  assert.deepEqual(await list('Zeta'), ['Zeta Two', 'Zeta One', 'Zeta Three']);
  await go({ kind: 'subsystem', action: 'rename', which: 'Zeta Three', name: 'Zeta 3' }, { other: { which: 'Yota One' } });
  await db.exec(`insert into org_divisions (name, sort) values ('Xeta', 93)`);
  await go({ kind: 'subsystem', action: 'move', which: 'Zeta 3', division: 'Yota' }, { other: { division: 'Xeta' } });
  assert.ok((await list('Yota')).includes('Zeta 3'));
  await go({ kind: 'subsystem', action: 'archive', which: 'Zeta 3' });
  await t.refused(/already/, admin, 'people_save_place', { kind: 'subsystem', action: 'archive', which: 'Zeta 3' });
  await go({ kind: 'subsystem', action: 'bring_back', which: 'Zeta 3' });
});

await test('My account: messages as on the page, name and hours', async () => {
  const src = fs.readFileSync(new URL('../orders/js/views/account.js', import.meta.url), 'utf8');
  const page = [...src.slice(src.indexOf('export function myEvents'), src.indexOf('const many')).matchAll(/key: '([a-z_]+)'/g)].map((m) => m[1]);
  const wb = [...src.slice(src.indexOf('const WORKBENCH'), src.indexOf('function passwordForm')).matchAll(/\['([a-z]+)', (?:'[^']*'|"[^"]*"), (true|false)\]/g)].map((m) => [`workbench_${m[1]}`, m[2] === 'true']);
  await db.query(`update app_settings set value = value || '{"showStepsInOrders": "team"}' where key = 'ledger'`);
  const mine = await t.by(admin, 'aix_account_settings', '{}');
  assert.deepEqual(mine.messages.map((m) => m.message).sort(), [...page, ...wb.map((w) => w[0])].sort());
  for (const [k, on] of wb) assert.equal(mine.messages.find((m) => m.message === k).email_and_teams, on, k);
  const inbox = [...src.match(/INBOX_CHOICE = \{(.*?)\};/s)[1].matchAll(/([a-z_]+):/g)].map((m) => m[1]).sort();
  assert.deepEqual(mine.messages.filter((m) => 'inbox' in m && !m.message.startsWith('workbench')).map((m) => m.message).sort(), inbox);
  await db.query(`update app_settings set value = jsonb_set(value, '{events,ordered}', '{"email": true, "teams": false}') where key = 'notifications'`);
  await t.refused(/leads turned teams off/, mel, 'account_messages', { changes: [{ message: 'ordered', where: 'teams', on: true }] });
  await t.refused(/can't be changed for inbox/, mel, 'account_messages', { changes: [{ message: 'submitted', where: 'inbox', on: false }].map((c) => ({ ...c, message: 'event_invite' })) });
  const r = await t.does(mel, 'account_messages', { changes: [{ message: 'ordered', where: 'email', on: false }, { message: 'workbench_comment', where: 'email_and_teams', on: true }], all_teams: false });
  assert.equal(r.was.find((w) => w.message === 'ordered').on, true);
  const p = await one('select notify_email, notify_teams, notify_events from profiles where id = $1', [mel]);
  assert.deepEqual(p, { notify_email: true, notify_teams: false, notify_events: { ordered: { email: false } } });
  assert.deepEqual((await one('select notify from pm_prefs where user_id = $1', [mel])).notify, { comment: { email: true } });
  await t.does(mel, 'account_messages', { changes: [{ message: 'ordered', where: 'email', on: true }] });
  assert.deepEqual((await one('select notify_events from profiles where id = $1', [mel])).notify_events, {});
  await t.refused(/168/, mel, 'account_save', { hours_a_week: 200 });
  await t.does(mel, 'account_save', { hours_a_week: 12 });
  await t.does(mel, 'account_save', { name: 'Mel M. Member' });
  assert.deepEqual([(await t.look(mel, 'account_settings')).hours_a_week, (await t.look(mel, 'account_settings')).name], [12, 'Mel M. Member']);
  await t.does(mel, 'account_save', { name: 'Mel Member' });
});

await test('New season: answers, the plan and its steps', async () => {
  await t.refused(/comes in May/, mel, 'season_answer', { answer: 'coming_back' });
  await t.refused(/can't do that/, mel, 'season_plan');
  await t.refused(/seasons.manage/, mel, 'season_answer', { answer: 'leaving', person: 'Lee Lead' });
  await t.does(admin, 'season_answer', { answer: 'graduating', person: 'Lee Lead' });
  const ppl = await t.look(admin, 'season_plan', { show: 'people', answer: 'graduating' });
  assert.deepEqual(ppl.people.map((p) => [p.person, p.filled_in_by]), [['Lee Lead', 'Ada Admin']]);
  await t.does(admin, 'season_answer', { answer: 'leaving', person: 'Tom Two' });
  await t.refused(/isn't leaving/, admin, 'season_save_step', { step: 'leavers', work_goes_to: [{ from: 'Mel Member', to: 'nobody' }] });
  await t.does(admin, 'season_save_step', { step: 'leavers', work_goes_to: [{ from: 'Lee Lead', to: 'Mel Member' }], done: true, note: 'x' }, { other: { 'work_goes_to.0.from': 'Tom Two' } });
  await t.by(admin, 'aix_season_answer', JSON.stringify({ answer: 'no_answer', person: 'Tom Two' }));
  await t.confirm(admin);
  await t.does(admin, 'season_save_step', { step: 'leads', leads: [{ role: 'Treasurer', to: 'Cee Chief', instead_of: 'Tia Treasurer' }] });
  await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  await t.does(admin, 'season_save_step', { step: 'leads', leads: [{ role: 'Zeta One lead', to: 'Mel Member' }] }, { other: { 'leads.0.role': 'Chief Engineer' } });
  await t.confirm(admin);
  const lead = (await t.look(admin, 'season_plan', { show: 'leads', limit: 50 })).leads.find((l) => l.role === 'Zeta One lead');
  assert.deepEqual([lead.has_it, lead.gets_it], ['Lee Lead', 'Mel Member']);
  await t.refused(/isn't one of those/, admin, 'season_save_step', { step: 'orders', one_by_one: [{ order: 'SG0-1', choice: 'keep' }] });
  for (const [no, st] of [['SG9-1', 'Approved'], ['SG9-2', 'Approved']]) await db.query(`insert into requests (request_number, title, status, season, requester, created_by) values ($1, $1, $2, (select value ->> 'season' from app_settings where key = 'general'), 'Mel', $3)`, [no, st, mel]);
  await t.does(admin, 'season_save_step', { step: 'orders', one_by_one: [{ order: 'SG9-1', choice: 'keep' }] }, { other: { 'one_by_one.0.order': 'SG9-2', 'one_by_one.0.choice': 'move' } });
  await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  await t.does(admin, 'season_save_step', { step: 'orders', orders: { drafts: 'move', approved: 'keep', ordered: 'ask', submitted: 'leave' } });
  await t.confirm(admin);
  // the accounts are the team's own list (191), by the name the page shows
  await t.db.exec(`insert into app_settings (key, value) values ('accounts', '{"list": [{"key": "github", "name": "Code", "note": ""}, {"key": "d1", "name": "Domain", "note": ""}]}')`);
  await t.refused(/no account called "supabase". There are: Code, Domain/, admin, 'season_save_step', { step: 'accounts', accounts_done: ['supabase'] });
  await t.does(admin, 'season_save_step', { step: 'accounts', accounts_done: ['code'] }, { other: { 'accounts_done.0': 'Domain' } });
  await t.confirm(admin);
  const c = (await one('select choices, done from season_plans'));
  assert.deepEqual([c.choices.leavers, c.choices.orders, Object.keys(c.choices.outside), Object.keys(c.done)], [{ [lee]: mel }, { drafts: 'move', approved: 'keep', ordered: 'ask', submitted: 'leave' }, ['github'], ['1']]);
  await t.refused(/hasn't started/, admin, 'season_finish_people');
  await t.refused(/once the season has started/, admin, 'season_money', { copy_budgets: true });
  // unfinished work, Space by Space
  for (const [name, key] of [['Shop', 'SHO'], ['Trailer', 'TRA']]) { const p = await t.by(admin, 'pm_save_project', null, JSON.stringify({ name, key })); await t.by(admin, 'pm_create_item', null, JSON.stringify({ project_id: p.id, type_id: (await one('select id from pm_types where project_id = $1 and archived_at is null order by sort limit 1', [p.id])).id, title: 'Left ' + name })); }
  await t.does(admin, 'season_work', { space: 'Shop', choice: 'archive', note: 'x' }, { other: { space: 'Trailer' } });
  await t.confirm(admin);
  assert.ok((await t.look(admin, 'season_plan', { show: 'spaces' })).spaces.some((x) => x.space === 'Shop' && x.decided === 'archive'));
  // last season's purchases and money still to come, the ones the page asks about
  const from = (await one("select value ->> 'season' as s from app_settings where key = 'general'")).s;
  await db.exec(`insert into finance_purchases (season, description, amount, dept_status, category) values ('${from}', 'Glue', 20, 'to_submit', 'Shell'), ('${from}', 'Tape', null, 'sent', 'Shell'), ('${from}', 'Paid', 7.5, 'paid', 'Shell'), ('${from}', 'Off', 9, 'cancelled', 'Shell');
    insert into finance_funds (season, name, kind, expected, received, position) values ('${from}', 'Student gov', 'Grant', 1000, 400, 1), ('${from}', 'All in', 'Grant', 50, 50, 2), ('${from}', 'Free parts', 'In-kind', 500, 0, 3), ('${from}', 'Drive', 'Donation', 300, 100, 4)`);
  const drive = (await one("select id from finance_funds where name = 'Drive'")).id;
  await db.query("insert into sponsor_cards (name, stage, season, position, amount, fund_id) values ('Gave', 'received', $1, 1, 150, $2), ('Gift', 'received', $1, 2, 30, null)", [from, drive]);
  await db.query("insert into sponsor_cards (name, stage, season, position, amount, kind) values ('Things', 'received', $1, 3, 99, 'In-kind')", [from]);
  const page = await moneyOf(from);
  const open = unfinished(page), said = (await t.look(admin, 'season_plan', { show: 'money' }));
  assert.deepEqual(said.money.map((x) => [x.kind, x.name]).sort(), [...open.purchases.map((l) => ['purchase', l.description]), ...open.funds.map((f) => ['money_to_come', f.name])].sort());
  assert.deepEqual((await all('select id::text, amount::float as amount from aix_season_open_money($1) where kind = $2', [from, 'funds'])).map((x) => [x.id, x.amount]).sort(), open.funds.map((f) => [f.id, f.toCome]).sort());
  await t.refused(/isn't one of those/, admin, 'season_save_step', { step: 'orders', purchases: [{ which: 'Paid', choice: 'leave' }] });
  await t.does(admin, 'season_save_step', { step: 'orders', purchases: [{ which: 'Glue', choice: 'not_buying' }], money_to_come: [{ which: 'Student gov', choice: 'not_coming' }] }, { other: { 'purchases.0.which': 'Tape', 'purchases.0.choice': 'move', 'money_to_come.0.which': 'Drive', 'money_to_come.0.choice': 'still_waiting' } });
  await t.confirm(admin);
  assert.deepEqual(Object.values((await one("select choices -> 'orders' -> 'purchases' as p from season_plans")).p), ['drop']);
  // a choice saved by somebody else in the meantime stops it
  await t.does(admin, 'season_save_step', { step: 'orders', orders: { drafts: 'delete' } });
  await db.query(`update season_plans set choices = jsonb_set(choices, '{orders}', '{"drafts": "leave"}')`);
  await assert.rejects(t.confirm(admin), /changed after your AI asked/);
});

/** A season as Finances adds it up, from the same rows. */
async function moneyOf(season) {
  const stages = (await one("select value -> 'stages' as s from app_settings where key = 'sponsors'")).s;
  const refunds = new Map((await t.by(admin, 'finance_refunds')).map((x) => [x.id, x]));
  const num = (x) => ({ ...x, id: String(x.id) });
  const requests = (await all("select r.*, (select coalesce(sum(round(quantity * unit_price, 2) + coalesce(shipping_cost, 0)), 0) from request_items i where i.request_id = r.id) as total from requests r where season = $1 and status in ('Approved', 'Ordered', 'Received', 'Cancelled')", [season])).map(num);
  const purchases = (await all('select * from finance_purchases order by created_at')).map((p) => ({ ...p, refund: refunds.get(p.id) }));
  const funds = await all('select * from finance_funds where season = $1 order by position', [season]);
  const past = await t.by(admin, 'finished_season', season);
  const rows = { season, requests, purchases, funds, counted: countedCards(past.cards, stages), budgets: {} };
  return seasonNumbers(past.kept ? endedSeason(past, { ...rows, stages }) : rows);
}
await test('after the start: people changes, sponsors and what is kept', async () => {
  const { season } = await t.look(admin, 'season_plan');
  for (const x of ['The Café Group, Inc.', 'Fusion Filaments', 'AT&T (Florida)', 'Glass & Boss', 'Tech Co', 'Ford', '--']) assert.equal((await one(`select aix_season_sponsor_key('', $1) as k`, [x])).k || '', normalizeName(x), x);
  await db.query(`insert into sponsor_cards (name, stage, season, position) values ('Ford', 'received', (select value ->> 'season' from app_settings where key = 'general'), 1), ('Fiat', 'prospect', (select value ->> 'season' from app_settings where key = 'general'), 2)`);
  await t.by(admin, 'start_planned_season', season);
  assert.deepEqual(await roles(lee), ['alumni']);
  await t.does(admin, 'season_answer', { answer: 'leaving', person: 'Rob Reviewer' });
  await t.does(admin, 'season_finish_people', { note: 'x' });
  assert.ok((await t.waiting(admin))[0].facts.items.some((x) => /Rob Reviewer is taken off/.test(x)));
  await t.confirm(admin);
  // what was left over, the sum the page makes
  const old = (await one('select from_season as s from season_changes')).s, sums = async () => {
    const { funding, table } = await moneyOf(old), sql = await one('select aix_season_left($1) as x', [old]);
    return [sql.x, { received: funding.received, spent: table.total.spent, left: funding.onHand }];
  };
  assert.deepEqual(...await sums());
  // what came later, another meaning of "paid", an order deleted since, a refund
  await db.exec("select set_config('onesolar.season_fix', 'on', false)");
  await db.query("insert into finance_purchases (season, description, amount, dept_status) values ($1, 'Refund: Paid', -2.25, 'received')", [old]);
  await db.query("update sponsor_cards set stage = 'received', amount = 12 where name = 'Fiat'");
  await db.query("update season_kept set finances = jsonb_set(jsonb_set(finances, '{requests}', finances -> 'requests' || $2::jsonb), '{ledger}', '{\"steps\": [{\"key\": \"own\", \"label\": \"Own\", \"counts\": \"spent\"}]}') where season = $1", [old, JSON.stringify([{ id: '00000000-0000-4000-8000-000000000001', status: 'Ordered', total: 33.33 }, { id: '00000000-0000-4000-8000-000000000002', status: 'Approved', total: 5 }])]);
  await db.exec("select set_config('onesolar.season_fix', '', false)");
  const [ours, theirs] = await sums();
  assert.deepEqual(ours, theirs);
  assert.ok(theirs.spent >= 33.33 && theirs.received > 0, JSON.stringify(theirs));
  // each works alone too
  await t.does(admin, 'season_money', { left_over: true });
  await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  await t.does(admin, 'season_money', { done: true });
  await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  await t.does(admin, 'season_money', { left_over: true, done: true });
  assert.match(text(await t.waiting(admin)), /can't be undone any more/);
  await t.confirm(admin);
  assert.deepEqual(await one("select expected::float as e, received::float as r, season from finance_funds where name = 'Left over from ' || $1", [old]), { e: theirs.left, r: theirs.left, season });
  await t.refused(/set up the money already/, admin, 'season_money', { left_over: true });
  await db.exec("update season_plans set done = done - '6'");
  await db.query("update sponsor_cards set stage = 'prospect' where name = 'Fiat'");
  await db.query("update sponsor_cards set stage = 'prospect' where name in ('Gave', 'Gift', 'Things')");
  await t.refused(/in Finances already/, admin, 'season_money', { left_over: true });
  await t.refused(/isn't a sponsor to ask again. There are: Ford\./, admin, 'season_money', { sponsors: ['Fiat'] });
  await db.query(`insert into sponsor_cards (name, stage, season, position) select 'Zinc', stage, season, 3 from sponsor_cards where name = 'Ford'`);
  await t.does(admin, 'season_money', { sponsors: ['Ford'], note: 'x' }, { other: { sponsors: ['Zinc'] } });
  await db.query(`delete from sponsor_cards where name = 'Zinc'`);
  await db.query(`insert into season_budgets (season, budgets) values ($1, '{"amounts": {"Shell": "500"}}') on conflict (season) do update set budgets = excluded.budgets`, [(await one('select from_season as s from season_changes')).s]);
  await t.does(admin, 'season_money', { copy_budgets: true, sponsors: ['Ford'] });
  await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  await t.does(admin, 'season_money', { all_sponsors: true });
  await t.confirm(admin);
  assert.deepEqual((await all('select name from sponsor_cards where season = $1', [season])).map((x) => x.name), ['Ford']);
  assert.ok((await t.look(admin, 'season_past')).season < season);
});
await test('an app the team left out for AIs is left out here too', async () => {
  const look = () => t.look(admin, 'people_open', { person: 'Ada Admin' });
  await db.query(`insert into app_settings (key, value) values ('ai', '{"on": true, "ceiling": "admin", "apps_off": ["projects", "orders"]}') on conflict (key) do update set value = app_settings.value || '{"apps_off": ["projects", "orders"]}'`);
  const r = await look();
  assert.deepEqual([r.open_work, r.requests], [undefined, undefined]);
  await t.refused(/left this app out/, admin, 'season_plan', { show: 'orders' });
  await db.query(`update app_settings set value = value || '{"apps_off": []}' where key = 'ai'`);
  assert.ok((await look()).person);
});
await test('an icon, places from evaluations, and deleting an account', async () => {
  const listed = fs.readFileSync(new URL('../supabase/migrations/' + fs.readdirSync(new URL('../supabase/migrations/', import.meta.url)).find((f) => /_ai_people_and_events/.test(f)), import.meta.url), 'utf8');
  assert.ok(listed.includes('[' + [...SUBSYSTEM_ICONS.map(([k]) => k), 'fits_its_name'].map((k) => JSON.stringify(k)).join(',') + ']') || listed.includes('[' + [...SUBSYSTEM_ICONS.map(([k]) => k), 'fits_its_name'].map((k) => JSON.stringify(k)).join(', ') + ']'), 'the icons are those of SUBSYSTEM_ICONS');
  const subs = await all('select id, name from org_subsystems where archived_at is null order by name limit 2');
  await t.does(admin, 'people_save_place', { kind: 'subsystem', action: 'icon', which: subs[0].id, icon: 'camera', note: 'x' }, { other: { which: subs[1].id } });
  await t.confirm(admin);
  assert.equal((await one('select icon from org_subsystems where id = $1', [subs[0].id])).icon, 'camera');
  await t.does(admin, 'people_fill_places', { note: 'x' });
  assert.ok(!/\d+ evaluation/.test(text(await t.waiting(admin))));
  await t.confirm(admin);
  await t.refused(/./, mel, 'people_fill_places');
  // deleting: guests and former members, by an Admin only
  await t.refused(/is on the team/, admin, 'people_remove', { person: 'Mel Member' });
  for (const n of ['Gil Guest', 'Gia Guest']) await t.setRoles(await t.person(n, ['member'], { level: null }), ['guest']);
  await t.does(admin, 'people_remove', { person: 'Gil Guest', note: 'x' }, { other: { person: 'Gia Guest' } });
  const f = (await t.waiting(admin))[0].facts;
  assert.equal(f.twice, true);
  assert.match(text(f), /kept for one year/);
  await t.confirm(admin);
  assert.equal(await one("select id from profiles where full_name = 'Gil Guest' and deleted_at is null"), undefined);
});
await test('only for people on the team: every ability here, and every page before a yes, refuses a guest and a former member', async () => {
  const mine = [...new Set([...readFileSync(new URL('../supabase/migrations/177_ai_people_and_events.sql', import.meta.url), 'utf8').matchAll(/function public\.aix_(\w+)\(a jsonb\)/g)].map((m) => m[1]))];
  assert.ok(mine.length > 150);
  for (const who of [await t.person('Gus Guest', ['guest']), await t.person('Fay Former', ['alumni'])]) for (const name of mine) await assert.rejects(t.raw(who, name, {}), undefined, name);   // in these words, or already because it finds nothing
  assert.deepEqual((await all("select proname from pg_proc where proname = any($1) and prosrc not like '%perform ai_team_only();%'", [mine.map((x) => 'aix_' + x)])).map((x) => x.proname), []);
});
await db.close();
done();
