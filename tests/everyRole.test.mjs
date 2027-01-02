/**
 * Every role, against the whole database: new tables and functions are picked up by themselves, so a check that was
 * forgotten shows up here.
 *
 *   node tests/everyRole.test.mjs
 *
 * If a new function fails "people outside the team get nothing": add its check (is_member(), require_permission()), or,
 * if they are meant to have it, add it to FOR_EVERYONE with the reason.
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

let db = await freshDb();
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
const rows = async (q, p = []) => (await db.query(q, p)).rows;
let n = 0;
async function person(name, roles = []) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.toLowerCase()}@ufl.edu`, { full_name: name }]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2) on conflict do nothing`, [id, r]);
  return id;
}
/** Runs fn as this person inside a transaction that is always taken back. */
async function as(uid, fn) {
  await db.exec('begin');
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || '']);
  await db.exec(uid ? 'set local role authenticated' : 'set local role anon');
  try {
    return await fn();
  } finally {
    await db.exec('rollback');
  }
}

const admin = await person('Admin', ['admin']);
const guest = await person('Guest');
const former = await person('Former', ['alumni']);
const roles = (await rows('select key from roles order by sort')).map((r) => r.key);
const inRole = {};
for (const r of roles) inRole[r] = r === 'guest' ? guest : r === 'alumni' ? former : await person(`Role${r.replace(/\W/g, '')}`, [...new Set(['member', r])]);

const tables = await rows(`select c.relname as name, c.relrowsecurity as rls from pg_class c where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') order by 1`);
const functions = await rows(`select p.oid::regprocedure::text as sig, p.proname as name, p.prosecdef as definer, p.provolatile as volatile, p.prosrc as body,
    has_function_privilege('anon', p.oid, 'execute') as signed_out, has_function_privilege('authenticated', p.oid, 'execute') as signed_in,
    array(select format_type(t, null) from unnest(p.proargtypes) with ordinality x(t, i) order by i) as args
  from pg_proc p where pronamespace = 'public'::regnamespace and prokind = 'f' and prorettype <> 'trigger'::regtype order by 1`);

await test('every table has row level security, and nobody changes one except through a function', async () => {
  assert.deepEqual(tables.filter((t) => !t.rls).map((t) => t.name), [], 'without row level security');
  const open = await rows(`select g.table_name || ': ' || g.grantee || ' may ' || lower(g.privilege_type) as x from information_schema.role_table_grants g
    where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated', 'PUBLIC') and g.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE') order by 1`);
  assert.deepEqual(open.map((r) => r.x), []);
});

/** Callable without signing in: the alumni page and its "I can help", error reports, the file sync (its own key), and helpers the rules use. */
const SIGNED_OUT = ['ai_check_request', 'ai_client', 'attachment_kind', 'attachment_owner', 'log_client_error', 'sgaa_hub', 'sgaa_offer', 'sgaa_offer_link',
  'sharepoint_sync_record', 'sharepoint_sync_record_many', 'sharepoint_sync_sweep'];
/** Functions that answer people outside the team too, and why that's fine. */
const FOR_EVERYONE = new Set([
  'sgaa_hub', 'sgaa_my_profile',                                              // the public alumni page, and their own alumni details
  'my_today', 'request_steps', 'season_undo_problem',                         // an empty list, or "you can't"
  'eval_default_questions', 'eval_questions_for', 'old_pages_still_open',     // standard texts, nothing about anyone
  'ai_begin', 'ai_run', 'ai_end', 'ai_spending',                              // "not connected", or an empty table
  'ai_season',                                                                // the season, from the public settings
  'order_line_total',                                                         // a quantity times a price, rounded
  'order_waits_for',                                                          // one word for a step, by the list of steps it is given
  'role_gives',                                                               // the rule by itself: a yes or no about the permission's name it is given
  'ai_around', 'ai_cut', 'ai_line_field', 'ai_shows', 'ai_url',               // the same: a text, a yes or no, the site's address
  'ai_may',                                                                   // the caller's own rights against the description it is given: an empty one asks for nothing
  'aix_gw_done', 'aix_gw_top',                                                // what they are given, with the site's address
  'aix_ev_invited', 'aix_ev_poll_says', 'aix_ev_standing', 'aix_places_say', 'aix_role_names', 'aix_public_warning',    // put what they are given into words, names only as far as the caller may read them
  'aix_eval_kind_words', 'aix_eval_rule', 'aix_eval_problems', 'aix_eval_state', 'aix_eval_opens_own',                   // the same for an evaluation or its settings, handed over by the caller; none is looked up
  'aix_eval_semester', 'aix_lead_role', 'aix_on', 'aix_told',                 // the semester of today, the key of the lead role, and what the settings the caller may read say
  'ai_has', 'ai_link', 'ai_plain_key', 'ai_words', 'ai_same_vendor', 'ai_vendor_key', 'os_plain_text', 'os_picture_words', 'os_pictures_back', 'attachment_kind',   // only change the text they are given
]);

/**
 * Only changes what it is given (a price as text, a wire as a line): runs with the caller's rights, says it depends on nothing but its input, and
 * its text names no table, no signed-in person and no function that isn't of this kind. Such a one has nothing to give away.
 */
const plain = (() => {
  const named = (f, names) => (f.body.replace(/--.*$|'(?:[^']|'')*'/gm, ' ').match(/[a-z_][a-z0-9_]*/gi) || []).filter((w) => names.has(w.toLowerCase()));
  const tableNames = new Set(tables.map((t) => t.name)), all = new Set(functions.map((f) => f.name));
  let ok = functions.filter((f) => /^aix?_/.test(f.name) && !f.definer && f.volatile === 'i' && !/\bauth\s*\.|\bexecute\b|current_setting/i.test(f.body) && !named(f, tableNames).length);
  for (let before = -1; before !== ok.length;) {   // (one that calls another is only as good as that one)
    before = ok.length;
    const names = new Set(ok.map((f) => f.name));
    ok = ok.filter((f) => named(f, all).every((n) => names.has(n) || FOR_EVERYONE.has(n)));
  }
  return new Set(ok.map((f) => f.sig));
})();

await test('signed out: only the functions the public pages need', async () => {
  assert.deepEqual(functions.filter((f) => f.signed_out).map((f) => f.name).sort(), SIGNED_OUT);
});

/** Tables with rows people outside the team can read: the public settings and the public alumni page. Adding one makes it public. */
const READ_OUTSIDE = {
  app_settings: ['guest', 'former', 'signed out'],      // only PUBLIC_SETTINGS
  profiles: ['guest', 'former'], profile_roles: ['guest', 'former'],   // only their own
  roles: ['guest', 'former'], permissions: ['guest', 'former'], role_permissions: ['guest', 'former'], os_link_types: ['guest', 'former'],   // what exists, nothing about anyone
};
const PUBLIC_SETTINGS = ['appearance', 'general', 'onesolar'];


const SOMEONE = '00000000-0000-4000-8000-00000000dead';
const value = (type, made) => (!made ? null : type === 'uuid' ? SOMEONE : type === 'uuid[]' ? [SOMEONE] : type === 'jsonb' ? '{}' : type === 'text' ? 'x'
  : type === 'text[]' ? ['x'] : type === 'boolean' ? true : /int|numeric|double/.test(type) ? 1 : type === 'date' ? '2026-01-01' : null);
const empty = (v) => v === null || v === undefined || v === '' || v === false || v === 0 || v === '0' || (Array.isArray(v) ? v.every(empty) : typeof v === 'object' && Object.values(v).every(empty));

/** The test database gives up ("stack depth limit exceeded") after some 3000 refusals, so the many tries below run on a copy, and on a new one after each 500 functions. */
const first = db;
async function newCopy() {
  if (db !== first) await db.close();
  db = await first.clone();
}

for (const [who, id] of [['a guest', guest], ['a former member', former]]) {
  await test(`${who} gets nothing from any function (${functions.filter((f) => f.signed_in).length} tried)`, async () => {
    const gave = [];
    const tried = functions.filter((x) => x.signed_in && !FOR_EVERYONE.has(x.name) && !plain.has(x.sig));
    for (const [i, f] of tried.entries()) {
      if (i % 500 === 0) await newCopy();
      for (const made of [true, false]) {
        if (!f.args.length && !made) continue;
        const got = await as(id, async () => {
          try {
            return (await db.query(`select * from public.${f.name}(${f.args.map((t, i) => `$${i + 1}::${t}`).join(', ')})`, f.args.map((t) => value(t, made)))).rows;
          } catch { return null; }   // refused
        });
        if (got && !empty(got)) gave.push(`${f.sig}: ${JSON.stringify(got).slice(0, 90)}`);
      }
    }
    assert.deepEqual([...new Set(gave)], []);
  });
}
await db.close();
db = first;

await test('no role but Admin can make itself, or anyone, an Admin, or change what roles may do', async () => {
  const may = async (role, permission) => (await rows('select 1 from role_permissions where role = $1 and permission = $2', [role, permission])).length > 0;
  for (const r of roles.filter((x) => x !== 'admin')) {
    const id = inRole[r];
    const tries = [['set_user_roles($1, $2)', [id, ['admin']]], ['set_user_roles($1, $2)', [guest, ['member', 'admin']]], ['set_user_roles($1, $2)', [admin, ['member']]],
      ['hand_over_role_now($1, null, $2)', ['admin', id]]];
    if (!await may(r, 'roles.edit')) tries.push(['set_role_permissions($1, $2)', ['member', ['site.admin']]], ['set_permission_matrix($1)', ['{"member":["site.admin"]}']]);
    for (const [call, args] of tries) await assert.rejects(as(id, () => db.query(`select public.${call}`, args)), undefined, `${r}: ${call}`);
  }
});

await test('the settings with budgets and the error list open only for whoever may see them', async () => {
  await db.query(`insert into client_errors (kind, message) values ('error', 'x')`);
  for (const r of roles) {
    const perms = new Set((await rows('select permission from role_permissions where role = $1', [r])).map((x) => x.permission));
    const sees = async (q) => as(inRole[r], async () => (await db.query(q)).rows.length > 0);
    const money = r === 'admin' || perms.has('finances.view') || perms.has('finances.edit');
    await db.exec(`update schema_migrations set applied_at = now() - interval '3 days'`);
    assert.equal(await sees(`select 1 from app_settings where key = 'workflow'`), money, `${r}: budgets`);
    assert.equal(await sees('select 1 from client_errors'), r === 'admin' || perms.has('site.admin'), `${r}: the error list`);
  }
});

// ---- a team with something in it: a making Space, an event, a sponsor card, a subsystem ---------------------------------
const one = async (q, p = []) => (await rows(q, p))[0];
/** Like as(), but what they do is kept. */
async function keep(uid, call, args = []) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try {
    return (await db.query(`select public.${call} as r`, args)).rows[0].r;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const space = (await keep(admin, 'pm_save_project($1, $2)', [null, { key: 'MAKE', name: 'Build', template_id: (await one(`select id from pm_templates where name = 'Build (3D prints)'`)).id }])).id;
const print = (await one(`select id from pm_types where project_id = $1 and name = '3D print'`, [space])).id;
await keep(admin, 'pm_set_builder($1, $2, true)', [print, admin]);
const item = (await keep(admin, 'pm_create_item(gen_random_uuid(), $1)', [{ project_id: space, type_id: print, title: 'Bracket', due_date: '2027-02-01', custom: { how_many: 1, material: 'Not sure' } }])).id;
const event = (await keep(admin, 'ev_save_event(null, $1)', [{ title: 'Build day', starts_at: new Date(Date.now() + 864e5).toISOString(), ends_at: new Date(Date.now() + 9e7).toISOString(), invite: { all: true } }])).id;
const card = (await one(`insert into sponsor_cards (name, stage) values ('Example Co', (select value -> 'stages' -> 0 ->> 'key' from app_settings where key = 'sponsors')) returning id`)).id;
const division = (await one(`insert into org_divisions (name) values ('Example division') returning id`)).id;
const subsystem = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Example subsystem') returning id`, [division])).id;
await db.exec(`update schema_migrations set applied_at = now() - interval '3 days'`);
const permissions = Object.fromEntries(await Promise.all(roles.map(async (r) => [r, new Set((await rows('select permission from role_permissions where role = $1', [r])).map((x) => x.permission))])));
const may = (role, permission) => role === 'admin' || permissions[role].has(permission);
const OUTSIDE = ['guest', 'alumni'];
const team = roles.filter((r) => !OUTSIDE.includes(r));
/** Who gets through: the roles this call isn't refused for. */
async function whoCan(call, args) {
  const can = [];
  for (const r of roles) {
    try { await as(inRole[r], () => db.query(`select public.${call}`, typeof args === 'function' ? args(inRole[r]) : args)); can.push(r); } catch { /* refused */ }
  }
  return can;
}

await test('people outside the team read no rows, whatever is in the tables', async () => {
  const seen = {};
  for (const [who, id] of [['guest', guest], ['former', former], ['signed out', null]]) {
    for (const t of tables) {
      const n = await as(id, async () => { try { return (await db.query(`select 1 from public.${t.name}`)).rows.length; } catch { return 0; } });
      if (n) (seen[t.name] ||= []).push(who);
    }
  }
  assert.deepEqual(seen, READ_OUTSIDE);
  for (const id of [guest, former]) await as(id, async () => {
    assert.deepEqual((await rows('select id from profiles')).map((r) => r.id), [id], 'only their own profile');
    assert.deepEqual([...new Set((await rows('select user_id from profile_roles')).map((r) => r.user_id))], [id], 'only their own roles');
  });
  for (const id of [guest, former, null]) await as(id, async () => assert.deepEqual((await rows('select key from app_settings')).map((r) => r.key).filter((k) => !PUBLIC_SETTINGS.includes(k)), []));
});

await test('145: saving once asks what the save itself asks, for every kind of save', async () => {
  const kinds = [...(await one(`select pg_get_functiondef('public.os_save_once(uuid, text, jsonb)'::regprocedure) d`)).d.matchAll(/p_what = '(\w+)'/g)].map((m) => m[1]);
  const WHAT = {   // what is sent, and who may
    purchase: [{ fields: { description: 'Tape', amount: 5, spent_on: '2026-01-05' } }, team.filter((r) => may(r, 'finances.edit'))],
    comment: [{ kind: 'event', id: event, body: 'Hello' }, team],
    item_comment: [{ item, body: 'Hello' }, team],
    sponsor_note: [{ id: card, body: 'Hello' }, team.filter((r) => may(r, 'sponsors.view'))],
    sponsor_contact: [{ id: card, date: '2026-01-05', note: 'Hello' }, team.filter((r) => may(r, 'sponsors.edit'))],
  };
  assert.deepEqual(kinds.sort(), Object.keys(WHAT).sort(), 'a new kind of save: add it here, with who may');
  for (const [what, [sent, can]] of Object.entries(WHAT)) assert.deepEqual(await whoCan('os_save_once(gen_random_uuid(), $1, $2)', [what, sent]), can, what);
  // the same id sent by somebody else is their own save: never the first person's answer
  const once = '00000000-0000-4000-8000-0000000000aa';
  await keep(admin, 'os_save_once($1, $2, $3)', [once, 'item_comment', { item, body: 'Mine' }]);
  const theirs = await as(inRole.member, async () => (await db.query('select public.os_save_once($1, $2, $3) as r', [once, 'item_comment', { item, body: 'Theirs' }])).rows[0].r);
  assert.equal(theirs.again, false);
  for (const id of [guest, former]) await assert.rejects(as(id, () => db.query('select public.os_save_once($1, $2, $3)', [once, 'item_comment', { item, body: 'Mine' }])));
});

await test('146: leads, roles and the list of subsystems change only for whoever may; Orders\' choices need its own right', async () => {
  const people = roles.filter((r) => may(r, 'users.manage'));
  assert.ok(people.includes('admin') && !people.includes('member'));
  const lead = await whoCan('org_choose_leads($1, $2)', [subsystem, [inRole.member]]);
  assert.deepEqual(lead.filter((r) => !people.includes(r)), []);
  assert.ok(lead.includes('admin'));
  assert.deepEqual(await whoCan('person_save($1, $2, null)', [inRole.member, ['member', 'admin']]), ['admin']);
  // for themselves too
  assert.deepEqual(await whoCan('person_save($1, $2, null)', (id) => [id, ['member', 'admin']]), (await whoCan('set_user_roles($1, $2)', (id) => [id, ['member', 'admin']])));
  assert.deepEqual(await whoCan('org_reorder($1, $2)', ['subsystem', [subsystem]]), roles.filter((r) => may(r, 'inventory.manage') || may(r, 'settings.edit')));
  assert.deepEqual(await whoCan('orders_link_subsystem($1, $2)', ['Aero', subsystem]), roles.filter((r) => may(r, 'settings.edit')));
});

await test('148: builders, processes and their questions are for the Space\'s own people; a builder\'s move is for builders', async () => {
  // Nobody here was added to the Space, so only an Admin runs it.
  assert.deepEqual(await whoCan('pm_set_builder($1, $2, true)', (id) => [print, id]), ['admin'], 'nobody makes themselves a builder');
  assert.deepEqual(await whoCan('pm_add_process($1, $2)', [space, { name: 'Another', copy_from: print }]), ['admin']);
  const { seen } = await one(`select updated_at::text seen from pm_layouts where type_id = $1 and kind = 'create'`, [print]);
  assert.deepEqual(await whoCan('pm_save_questions($1, $2)', [print, { seen, questions: [{ name: 'Example question', kind: 'text', need: 'optional' }] }]), ['admin']);
  const move = (await one(`select t.id from pm_transitions t where t.project_id = $1 and t.name = 'Review'`, [space])).id;
  assert.deepEqual(await whoCan('pm_transition($1, $2, $3)', [item, move, {}]), ['admin']);
  for (const id of [guest, former, null]) {
    for (const t of ['pm_builders', 'pm_items', 'pm_attachments']) assert.equal(await as(id, async () => { try { return (await db.query(`select 1 from ${t}`)).rows.length; } catch { return 0; } }), 0, t);
  }
});

await test('149: paying back is for whoever may edit Finances; what is owed is told to who paid and who sees Finances', async () => {
  await db.exec('set session_replication_role = replica');
  const paid = (await one(`insert into requests (request_number, title, status, season, requester, already_paid, paid_on, paid_by, paid_by_name)
    values ('SG00-900', 'Tape', 'Received', (select value ->> 'season' from app_settings where key = 'general'), 'Rolemember', true, '2026-01-05', $1, 'Rolemember') returning id`, [inRole.member])).id;
  await db.query(`insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) values ($1, 0, 'Tape', 'Shop', 1, 5)`, [paid]);
  await db.exec('set session_replication_role = origin');
  const money = roles.filter((r) => may(r, 'finances.edit'));
  assert.ok(money.includes('admin') && !money.includes('member'));
  assert.deepEqual(await whoCan('mark_paid_back($1, $2, $3)', [paid, '2026-01-06', 5]), money);
  await keep(admin, 'mark_paid_back($1, $2, $3)', [paid, '2026-01-06', 5]);
  assert.deepEqual(await whoCan('undo_paid_back($1)', [paid]), money);
  const told = [];
  for (const r of roles) if (await as(inRole[r], async () => (await db.query('select public.owed_back($1) as r', [paid])).rows[0].r) !== null) told.push(r);
  assert.deepEqual(told, roles.filter((r) => r === 'member' || team.includes(r) && (may(r, 'finances.view') || may(r, 'finances.edit'))));
});

await test('150: handing over someone\'s work is for them, whoever manages people, and whoever runs what they hold; Undo for who did it', async () => {
  const leaver = await person('Leaver', ['member']);
  const plain = (await keep(admin, 'pm_save_project($1, $2)', [null, { key: 'PLN', name: 'Plain' }])).id;
  const task = (await one(`select id from pm_types where project_id = $1 and level = 1 and not is_milestone order by sort limit 1`, [plain])).id;
  const held = (await keep(admin, 'pm_create_item(gen_random_uuid(), $1)', [{ project_id: plain, type_id: task, title: 'Held', owner_id: leaver }])).id;
  const lists = await whoCan('hand_over_list($1)', [leaver]), managers = roles.filter((r) => may(r, 'users.manage'));
  assert.deepEqual(lists, managers, 'nobody else runs this Space');
  assert.deepEqual(await whoCan('hand_over_list($1)', (id) => [id]), team, 'their own, always');
  const lines = JSON.stringify([{ kind: 'item', id: held, to: inRole.member }]);
  const saves = await whoCan('hand_over_save(gen_random_uuid(), $1, $2)', [leaver, lines]);
  assert.ok(saves.includes('admin'));
  assert.deepEqual(saves.filter((r) => !managers.includes(r)), []);
  const id = '00000000-0000-4000-8000-0000000000bb';
  await keep(inRole.admin, 'hand_over_save($1, $2, $3)', [id, leaver, lines]);
  // only for the one who did it, not for another Admin
  await assert.rejects(as(admin, () => db.query('select public.hand_over_undo($1)', [id])), /Only the person who handed it over/);
  assert.deepEqual(await whoCan('hand_over_undo($1)', [id]), ['admin']);
  // the same id sent by somebody else gives them nothing
  assert.deepEqual(await whoCan('hand_over_save($1, $2, $3)', [id, leaver, lines]), ['admin']);
});

await test('151: Start, Done and Undo make only moves the person could make on the item\'s page', async () => {
  const theirs = (await keep(admin, 'pm_save_project($1, $2)', [null, { key: 'HID', name: 'Hidden', visibility: 'private' }])).id;
  const type = (await one(`select id from pm_types where project_id = $1 and level = 1 and not is_milestone order by sort limit 1`, [theirs])).id;
  const job = (await keep(admin, 'pm_create_item(gen_random_uuid(), $1)', [{ project_id: theirs, type_id: type, title: 'Hidden job', owner_id: admin }])).id;
  assert.deepEqual(await whoCan('pm_quick_move($1, $2, $3)', [job, 'doing', {}]), ['admin'], 'a private Space');
  assert.deepEqual(await whoCan('pm_quick_move($1, $2, $3)', [item, 'doing', {}]), [], 'a process moves only by its builders\' own moves');
  for (const r of roles.filter((x) => x !== 'admin')) await as(inRole[r], async () => {
    const got = await db.query('select * from public.pm_easy_moves($1, $2)', [[job], ['HID-1']]).then((x) => x.rows, () => []);
    assert.ok(empty(got) || !JSON.stringify(got).includes('HID-1'), r);
  });
  await keep(inRole.admin, 'pm_quick_move($1, $2, $3)', [job, 'doing', {}]);
  await assert.rejects(as(admin, () => db.query('select public.pm_undo_move($1)', [job])), /can't be undone/, 'another Admin didn\'t make that move');
  assert.deepEqual(await whoCan('pm_undo_move($1)', [job]), ['admin']);
});

await test('153: a Teams link is set by whoever runs the event, and read by nobody outside; who was reminded is told to nobody', async () => {
  const link = 'https://teams.microsoft.com/meet/123?p=abc';
  await keep(admin, 'ev_save_event($1, $2)', [event, { teams_link: link, remind_hour: true }]);
  assert.deepEqual(await whoCan('ev_save_event($1, $2)', [event, { teams_link: '' }]), roles.filter((r) => r === 'admin'));
  for (const bad of ['https://example.com/meet/1', 'javascript:alert(1)']) assert.deepEqual(await whoCan('ev_save_event($1, $2)', [event, { teams_link: bad }]), [], bad);
  await db.query('insert into ev_reminders (event_id, user_id, starts_at) select id, $2, starts_at from ev_events where id = $1', [event, inRole.member]);
  for (const r of roles) await assert.rejects(as(inRole[r], () => db.query('select 1 from ev_reminders')), /permission denied/, r);
  for (const id of [guest, former, null]) assert.equal(await as(id, () => db.query('select teams_link from ev_events').then((x) => x.rows.length, () => 0)), 0);
  // the only place the link goes besides the event is the sender's, and nobody signed in can ask for that
  assert.deepEqual(await whoCan('claim_notifications(1)', []), []);
});

await test('154 and 155: a rename needs the right to rename; nobody can run the yearly clearing or its parts', async () => {
  const renames = await whoCan('org_save_subsystem(p_id => $1, p_division => $2, p_name => $3, p_sort => null)', [subsystem, division, 'New name']);
  assert.deepEqual(renames, roles.filter((r) => may(r, 'inventory.manage') || may(r, 'settings.edit')));
  for (const [call, args] of [['person_details_expire()', []], [`person_email_expired(null, 'x@ufl.edu', now())`, []], ['org_is_chief_engineer()', []], ['evx_remind_hour()', []]]) {
    assert.deepEqual(await whoCan(call, args), [], call);
  }
});

console.log(`${passed} passed`);
