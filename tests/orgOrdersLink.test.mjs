/**
 * Orders' subsystem list and the team's divisions & subsystems are one linked list (146): the first run changes nothing,
 * a rename follows everywhere a name was kept, adding and archiving follow, Orders keeps choices of its own, and linking
 * an old choice can be undone. Who may do it stays as it was.
 *
 *   node tests/orgOrdersLink.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, MIGRATIONS_DIR } from './support/supabase-stub.mjs';

const db = await freshDb({ upTo: 145 });
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack || err.message).split('\n').slice(0, 14).join('\n    ')}`);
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
async function rejects(promise, pattern) {
  try { await promise; } catch (err) { return assert.match(`${err.message} ${err.detail || ''}`, pattern); }
  throw new Error(`expected an error matching ${pattern}`);
}
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `p${n}@ufl.edu`, { full_name: name }]);
  await db.query('delete from profile_roles where user_id = $1', [id]);
  for (const r of roles) await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, r]);
  return id;
}
const admin = await person('Ada Admin', ['admin', 'treasurer']);
const mo = await person('Mo Member', ['member']);
const lead = await person('Lea Lead', ['member', (await one(`select eval_seed_key('subsystem_lead') k`)).k]);
const gus = await person('Gus Guest', ['guest']);
const setting = async (k) => (await one('select value v from app_settings where key = $1', [k]))?.v;
const put = (k, v) => db.query('update app_settings set value = $2 where key = $1', [k, v]);
const rpc = (by, fn, args) => as(by, async () => (await db.query(`select ${fn}(${Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`, Object.values(args))).rows[0].r);
const choices = async () => (await setting('form')).subsystems;
const req = (id) => one('select subsystem, subsystem_id, data ->> \'budget_line\' line, status from requests where id = $1', [id]);
const ask = async (subsystem, by = mo) => {
  const nr = await rpc(by, 'save_request', { p_id: null, p_request: { title: 'Bolts', requester: 'Mo', subsystem, priority: 'Normal', needed_by: '2027-01-10', justification: 'x', data: {} },
    p_items: JSON.stringify([{ item_name: 'Bolt', vendor: 'A', quantity: 1, unit_price: 5, product_link: 'https://example.com', part_number: '1' }]), p_action: 'draft' });
  return (await one('select id from requests where request_number = $1', [nr])).id;
};

// Before the update: the form's own list, a rule, a "show if", a color and budgets that use the names
const form = await setting('form');
await put('form', { ...form, subsystems: ['Battery', 'Solar  array', 'Elec', 'Aero', 'Other'],
  requestFields: [...form.requestFields.map((f) => (f.key === 'budget_line' ? { ...f, hidden: false } : f)), { key: 'hv', label: 'High voltage?', type: 'yesno', showIf: { field: 'subsystem', op: 'isOneOf', value: ['Battery', 'Elec'] } }] });
await put('workflow', { ...(await setting('workflow')), rules: [{ id: 'r1', name: 'Battery', when: { field: 'subsystem', op: 'equals', value: 'Battery', minTotal: '100' }, then: { type: 'any' } }],
  budgets: { field: 'budget_line', defaultFrom: 'subsystem', amounts: { Battery: '500.00', Elec: '200.00', Powertrain: '900.00' }, parents: { Battery: 'Powertrain' }, order: ['Powertrain', 'Battery', 'Elec'] } });
await db.query(`insert into app_settings (key, value) values ('appearance', '{}') on conflict do nothing`);
await put('appearance', { ...(await setting('appearance')), optionColors: { subsystem: { Battery: 'red' } } });
const div = (await one(`insert into org_divisions (name, sort) values ('Powertrain', 10) returning id`)).id;
const mkSub = async (name, sort) => (await one('insert into org_subsystems (division_id, name, sort) values ($1, $2, $3) returning id', [div, name, sort])).id;
const battery = await mkSub('Battery', 10);
const array = await mkSub('Solar Array', 20);
const electrical = await mkSub('Electrical', 30);
const q1 = await ask('Battery'), q2 = await ask('Elec'), q3 = await ask('Solar  array'), q4 = await ask('Other');
await db.query(`insert into season_budgets (season, budgets) values ('2024-2025', '{"amounts": {"Battery": "50.00"}, "order": ["Battery"]}')`).catch(() => {});

console.log('Orders and the team share one subsystem list (146)');

await test('the first run changes no name, choice, rule or budget; a request whose name only differs in spaces gets its link', async () => {
  const before = JSON.stringify([await setting('form'), await setting('workflow'), await setting('appearance')]);
  await db.exec(readFileSync(new URL('146_people_and_org.sql', MIGRATIONS_DIR), 'utf8'));
  assert.equal(JSON.stringify([await setting('form'), await setting('workflow'), await setting('appearance')]), before);
  assert.deepEqual([(await req(q3)).subsystem, (await req(q3)).subsystem_id, (await req(q2)).subsystem_id, (await req(q4)).subsystem_id], ['Solar  array', array, null, null]);
});

await test('a rename follows at once: the choice, requests, show if, the approval rule, the color and the budget line', async () => {
  await rpc(admin, 'org_save_subsystem', { p_id: battery, p_division: div, p_name: 'HV Battery', p_sort: 10 });
  assert.deepEqual(await choices(), ['HV Battery', 'Solar  array', 'Elec', 'Aero', 'Other']);
  const r = await req(q1);
  assert.deepEqual([r.subsystem, r.subsystem_id, r.line], ['HV Battery', battery, 'HV Battery']);
  const w = await setting('workflow');
  assert.equal(w.rules[0].when.value, 'HV Battery');
  assert.deepEqual([w.budgets.amounts['HV Battery'], w.budgets.amounts.Battery, w.budgets.parents, w.budgets.order], ['500.00', undefined, { 'HV Battery': 'Powertrain' }, ['Powertrain', 'HV Battery', 'Elec']]);
  assert.deepEqual((await setting('workflow_open')).rules[0].when.value, 'HV Battery');
  assert.deepEqual((await setting('form')).requestFields.at(-1).showIf.value, ['HV Battery', 'Elec']);
  assert.deepEqual((await setting('appearance')).optionColors.subsystem, { 'HV Battery': 'red' });
  assert.deepEqual((await setting('form')).renamedSubsystems, { Battery: 'HV Battery' });
  assert.ok((await one(`select before from org_name_changes where old_name = 'Battery'`)).before.requests.length === 1, 'what it was is kept');
});

await test('a form opened before the rename still saves, under the new name and budget line', async () => {
  const id = await ask('Battery');
  assert.deepEqual([(await req(id)).subsystem, (await req(id)).subsystem_id, (await req(id)).line], ['HV Battery', battery, 'HV Battery']);
  await rejects(ask('Never heard of it'), /Unknown subsystem/);
});

await test('an earlier version of the settings put back from History uses today\'s names', async () => {
  const id = (await one(`select id from settings_history where key = 'form' and value -> 'subsystems' ? 'Battery' order by id desc limit 1`)).id;
  await rpc(admin, 'restore_settings_version', { p_id: id });
  assert.ok((await choices()).includes('HV Battery') && !(await choices()).includes('Battery'));
  assert.deepEqual((await setting('form')).requestFields.at(-1).showIf.value, ['HV Battery', 'Elec']);
});

await test('renamed twice, then back: names, rules and budgets end where they started', async () => {
  for (const name of ['HV Pack', 'Battery']) await rpc(admin, 'org_save_subsystem', { p_id: battery, p_division: div, p_name: name, p_sort: 10 });
  assert.deepEqual([(await req(q1)).subsystem, (await req(q1)).line, (await setting('workflow')).rules[0].when.value, (await setting('workflow')).budgets.amounts.Battery], ['Battery', 'Battery', 'Battery', '500.00']);
  assert.deepEqual((await setting('form')).renamedSubsystems, { 'HV Battery': 'Battery', 'HV Pack': 'Battery' });
});

await test('a finished season keeps the budget line it had, and its requests still find their subsystem', async () => {
  const old = await ask('Battery');
  const bill = `insert into finance_purchases (season, description, amount, category) values ('2024-2025', 'Old cells', 50, $1) returning id`;
  await db.exec(`select set_config('onesolar.season_fix', 'on', false)`);
  await db.query(`update requests set season = '2024-2025', status = 'Received' where id = $1`, [old]);
  const p = (await one(bill, [(await req(old)).line])).id;
  await db.exec(`select set_config('onesolar.season_fix', '', false)`);
  const was = (await req(old)).line;
  await rpc(admin, 'org_save_subsystem', { p_id: battery, p_division: div, p_name: 'Traction Pack', p_sort: 10 });
  assert.deepEqual([(await req(old)).subsystem, (await req(old)).line, (await one('select category c from finance_purchases where id = $1', [p])).c], ['Traction Pack', was, was]);
  assert.equal((await req(q1)).line, 'Traction Pack', 'this season follows');
  const r = await one('select from_name, to_name from category_renames order by id desc limit 1');
  assert.deepEqual([r.from_name, r.to_name], [was, 'Traction Pack'], 'Finances can put the two names side by side');
  await rpc(admin, 'org_save_subsystem', { p_id: battery, p_division: div, p_name: was, p_sort: 10 });
  await db.query('delete from requests where id = $1', [old]);
});

await test('added: a new choice in the team\'s order; archived: gone from new requests, old ones keep it; restored: back', async () => {
  const motor = await rpc(admin, 'org_save_subsystem', { p_id: null, p_division: div, p_name: 'Motor', p_sort: 15 });
  assert.deepEqual(await choices(), ['Battery', 'Motor', 'Solar  array', 'Elec', 'Aero', 'Other']);
  const id = await ask('Motor');
  await rpc(admin, 'org_archive_subsystem', { p_id: motor, p_archived: true });
  assert.ok(!(await choices()).includes('Motor'));
  assert.deepEqual([(await req(id)).subsystem, (await req(id)).subsystem_id], ['Motor', motor]);
  await rpc(admin, 'org_archive_subsystem', { p_id: motor, p_archived: false });
  await rpc(admin, 'org_reorder', { p_kind: 'subsystem', p_ids: [array, battery, motor, electrical] });
  assert.deepEqual(await choices(), ['Solar  array', 'Battery', 'Motor', 'Elec', 'Aero', 'Other']);
});

await test('two subsystems with one name: renaming one keeps the other\'s choice, and rules mean both', async () => {
  const other = (await one(`insert into org_divisions (name, sort) values ('Operations', 20) returning id`)).id;
  const twin = await rpc(admin, 'org_save_subsystem', { p_id: null, p_division: other, p_name: 'Battery', p_sort: 10 });
  await rpc(admin, 'org_save_subsystem', { p_id: twin, p_division: other, p_name: 'Battery Trailer', p_sort: 10 });
  assert.ok((await choices()).includes('Battery') && (await choices()).includes('Battery Trailer'));
  assert.deepEqual((await setting('workflow')).rules[0].when, { field: 'subsystem', op: 'isOneOf', value: ['Battery', 'Battery Trailer'], minTotal: '100' });
  assert.equal((await setting('workflow')).budgets.parents['Battery Trailer'], 'Battery', 'its money counts toward the same line');
  assert.equal((await req(q1)).subsystem, 'Battery');
});

await test('a choice nobody could match: linked by an Admin, and taken back', async () => {
  const [f, w] = [await setting('form'), await setting('workflow')];
  const id = await rpc(admin, 'orders_link_subsystem', { p_choice: 'Elec', p_subsystem: electrical });
  assert.ok((await choices()).includes('Electrical') && !(await choices()).includes('Elec'));
  assert.deepEqual([(await req(q2)).subsystem, (await req(q2)).subsystem_id, (await req(q2)).line], ['Electrical', electrical, 'Electrical']);
  assert.equal((await setting('workflow')).budgets.amounts.Electrical, '200.00');
  assert.equal((await rpc(admin, 'orders_subsystem_links', {}))[0].undo, true);
  await rpc(admin, 'orders_unlink_subsystem', { p_change: id });
  const strip = (x) => ({ ...x, budgets: { ...x.budgets, rev: 0 } });
  assert.deepEqual(await setting('form'), f);
  assert.deepEqual(strip(await setting('workflow')), strip(w));
  assert.deepEqual([(await req(q2)).subsystem, (await req(q2)).subsystem_id, (await req(q2)).line], ['Elec', null, 'Elec']);
  await rejects(rpc(admin, 'orders_unlink_subsystem', { p_change: id }), /undone already/);
});

await test('"Other" stays Orders\' own; settings changed since: Undo says so instead of losing them', async () => {
  await rpc(admin, 'orders_link_subsystem', { p_choice: 'Other', p_subsystem: null });
  assert.deepEqual((await setting('form')).ownSubsystems, ['Other']);
  const id = await rpc(admin, 'orders_link_subsystem', { p_choice: 'Elec', p_subsystem: electrical });
  await rpc(admin, 'update_settings', { p_key: 'form', p_value: { ...(await setting('form')), oneVendorPerRequest: false } });
  await rejects(rpc(admin, 'orders_unlink_subsystem', { p_change: id }), /changed after/);
});

await test('an approval rule can\'t be changed by a rename: refused when the new name has a rule of its own', async () => {
  const w = await setting('workflow');
  await put('workflow', { ...w, rules: [...w.rules, { id: 'r2', when: { field: 'subsystem', op: 'equals', value: 'Battery Trailer' }, then: { type: 'any' } }] });
  await rejects(rpc(admin, 'org_save_subsystem', { p_id: electrical, p_division: div, p_name: 'Battery Trailer', p_sort: 10 }), /approval rule treats it differently/);
  assert.equal((await one('select name from org_subsystems where id = $1', [electrical])).name, 'Electrical');
});

// ---- What a rename may never do: take in what wasn't the subsystem's, or do more than the person could do in Orders ----
const rename = (by, id, name) => rpc(by, 'org_save_subsystem', { p_id: id, p_division: div, p_name: name, p_sort: null });
const strip = (w) => ({ ...w, budgets: { ...w.budgets, rev: 0 } });
const orders = async () => ({ form: { ...(await setting('form')), renamedSubsystems: 0 }, workflow: strip(await setting('workflow')), look: await setting('appearance') });
const lines = async () => (await db.query(`select id, subsystem, subsystem_id, data ->> 'budget_line' line from requests order by id`)).rows;

await test('a rename to one of Orders\' own choices is refused, and nothing changes', async () => {
  const [o, l] = [await orders(), await lines()];
  assert.ok((await choices()).includes('Other'));
  for (const name of ['Other', 'OTHER', 'Aero']) await rejects(rename(admin, electrical, name), /is a choice of its own in Orders.*Pick another name/s);
  assert.equal((await one('select name from org_subsystems where id = $1', [electrical])).name, 'Electrical');
  assert.deepEqual([await orders(), await lines()], [o, l]);
});

await test('renamed and back: only the subsystem\'s own requests and money move, not others that already had the name', async () => {
  // requests and a purchase with a name that is no choice any more, and no subsystem's
  const wing = await rpc(admin, 'org_save_subsystem', { p_id: null, p_division: div, p_name: 'Wing', p_sort: 90 });
  const w = await setting('workflow');
  await put('workflow', { ...w, budgets: { ...w.budgets, amounts: { ...w.budgets.amounts, Wing: '70.00' } } });
  const [mine, stray] = [await ask('Wing'), await ask('Other')];
  await db.exec('alter table requests disable trigger user');
  await db.query(`update requests set subsystem = 'Shell', subsystem_id = null, data = data || '{"budget_line": "Shell"}' where id = $1`, [stray]);
  await db.exec('alter table requests enable trigger user');
  const bill = (c) => one(`insert into finance_purchases (season, description, amount, category) values (current_season(), 'Resin', 5, $1) returning id`, [c]);
  const [myBill, strayBill] = [(await bill('Wing')).id, (await bill('Shell')).id];
  const category = async (id) => (await one('select category c from finance_purchases where id = $1', [id])).c;
  for (const settingsChanged of [false, true]) {
    const before = [await req(mine), await req(stray)];
    await rename(admin, wing, 'Shell');
    assert.deepEqual([(await req(mine)).subsystem, (await req(mine)).line, await category(myBill)], ['Shell', 'Shell', 'Shell']);
    const since = await ask('Shell');
    if (settingsChanged) await put('form', { ...(await setting('form')), oneVendorPerRequest: true });
    await rename(admin, wing, 'Wing');
    assert.deepEqual([await req(mine), await req(stray)], before);
    assert.deepEqual([await category(myBill), await category(strayBill)], ['Wing', 'Shell']);
    assert.deepEqual([(await req(since)).subsystem, (await req(since)).line], ['Wing', 'Wing'], 'asked for in between: this subsystem\'s, so it comes along');
  }
  // on to a third name: the others still stay
  await rename(admin, wing, 'Shell');
  await rename(admin, wing, 'Skin');
  assert.deepEqual([(await req(mine)).subsystem, (await req(stray)).subsystem, (await req(stray)).line, await category(strayBill)], ['Skin', 'Shell', 'Shell', 'Shell']);
  await rename(admin, wing, 'Wing');
});

await test('renamed onto another subsystem\'s name and back: the form\'s "show if", rules, colors and budget are as they were', async () => {
  const other = (await one(`select id from org_divisions where name = 'Operations'`)).id;
  const gears = await rpc(admin, 'org_save_subsystem', { p_id: null, p_division: other, p_name: 'Gears', p_sort: 50 });
  const f = await setting('form');
  await put('form', { ...f, requestFields: f.requestFields.map((x) => (x.key === 'hv' ? { ...x, showIf: { field: 'subsystem', op: 'equals', value: 'Electrical' } } : x)) });
  const [a, b, o] = [await ask('Gears'), await ask('Electrical'), await orders()];
  await rpc(admin, 'org_save_subsystem', { p_id: gears, p_division: other, p_name: 'Electrical', p_sort: null });
  await rpc(admin, 'org_save_subsystem', { p_id: gears, p_division: other, p_name: 'Gears', p_sort: null });
  assert.deepEqual(await orders(), o);
  assert.deepEqual([(await req(a)).subsystem, (await req(b)).subsystem, (await req(b)).subsystem_id], ['Gears', 'Electrical', electrical]);
});

const kit = await person('Kit Keeper', ['member', 'inventory_manager']);
await test('an Inventory manager can still rename, add, archive, restore and reorder, and Orders stays exactly as it was', async () => {
  const [o, l] = [await orders(), await lines()];
  await rename(kit, battery, 'Kit Battery');
  assert.equal((await one('select name from org_subsystems where id = $1', [battery])).name, 'Kit Battery');
  await rpc(kit, 'org_archive_subsystem', { p_id: electrical, p_archived: true });
  await rpc(kit, 'org_archive_subsystem', { p_id: electrical, p_archived: false });
  await rpc(kit, 'org_add_subsystems', { p_division: div, p_names: ['Kit Corner', 'Shell'] });
  await rpc(kit, 'org_reorder', { p_kind: 'subsystem', p_ids: [battery, array] });
  assert.deepEqual([await orders(), await lines()], [o, l]);
  // the old name still means it, as before 146; and its own name can always come back
  assert.equal((await req(await ask('Battery'))).subsystem_id, battery);
  await rename(kit, battery, 'Battery');
  assert.deepEqual(await orders(), o);
  await rename(kit, battery, 'Kit Battery');
  await rename(admin, battery, 'Battery');   // an Admin puts it back
  assert.deepEqual(await orders(), o);
  // ... and the next rename Orders follows still takes its requests and money along
  const wing = (await one(`select id from org_subsystems where name = 'Wing'`)).id;
  const flap = await ask('Wing');
  await rename(kit, wing, 'Kit Wing');
  await rename(admin, wing, 'Wing');
  await rename(admin, wing, 'Fin');
  assert.deepEqual([(await req(flap)).subsystem, (await req(flap)).line], ['Fin', 'Fin']);
  await rename(admin, wing, 'Wing');
});

await test('an Inventory manager gives a subsystem the name of Orders\' own choice, as before 146: nobody\'s next rename or archiving takes the choice along', async () => {
  const other = await ask('Other');
  const [o, l] = [await orders(), await lines()];
  await rename(kit, electrical, 'Other');
  assert.deepEqual([await orders(), await lines()], [o, l]);
  await rpc(admin, 'org_archive_subsystem', { p_id: electrical, p_archived: true });
  await rpc(admin, 'org_archive_subsystem', { p_id: electrical, p_archived: false });
  assert.deepEqual(await orders(), o);
  await rename(admin, electrical, 'Electrical');
  assert.deepEqual(await orders(), o);
  assert.equal((await req(other)).subsystem, 'Other');
  await rename(kit, electrical, 'Other');
  await rename(admin, electrical, 'Volts');
  assert.ok((await choices()).includes('Other') && (await req(other)).subsystem === 'Other');
  await rename(admin, electrical, 'Electrical');
  assert.deepEqual(await orders(), o);
});

await test('settings.edit alone: the form follows a rename, but never an approval rule or a budget line they couldn\'t change in Orders', async () => {
  await db.query(`insert into roles (key, label) values ('form_editor', 'Form editor') on conflict do nothing`);
  await db.query(`insert into role_permissions (role, permission) values ('form_editor', 'settings.edit')`);
  const fay = await person('Fay Form', ['member', 'form_editor']);
  await rename(fay, array, 'Panels');
  assert.ok((await choices()).includes('Panels'), 'no rule and no budget names it: Orders follows');
  await rename(fay, array, 'Solar Array');
  const [o, l] = [await orders(), await lines()];
  await rename(fay, battery, 'Fay Battery');   // a rule and a budget line name it
  assert.deepEqual([await orders(), await lines()], [o, l]);
  await rename(fay, battery, 'Battery');
  const w = await setting('workflow');
  await put('workflow', { ...w, budgets: { ...w.budgets, amounts: { ...w.budgets.amounts, Aero: '1.00' } } });
  await rejects(rpc(fay, 'orders_link_subsystem', { p_choice: 'Aero', p_subsystem: battery }), /approval rule or a budget/);
});

await test('a Member, a Subsystem Lead, a Guest and someone signed out can\'t rename, link, undo or read the links', async () => {
  for (const u of [mo, lead, gus, null]) {
    await rejects(rpc(u, 'org_save_subsystem', { p_id: battery, p_division: div, p_name: 'Mine', p_sort: 1 }), /./);
    await rejects(rpc(u, 'orders_link_subsystem', { p_choice: 'Aero', p_subsystem: electrical }), /not allow|denied|signed in/i);
    await rejects(rpc(u, 'orders_unlink_subsystem', { p_change: 1 }), /not allow|denied|signed in/i);
    await rejects(rpc(u, 'orders_subsystem_links', {}), /not allow|denied|signed in/i);
    await rejects(as(u, () => db.query('select * from org_name_changes')), /denied/);
  }
});

console.log(`\n${passed} passed`);
await db.close();
