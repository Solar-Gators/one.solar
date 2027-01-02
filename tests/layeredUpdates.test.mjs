/**
 * Functions that several updates changed keep all of it: each part here comes from another migration (115 to 119).
 *
 *   node tests/layeredUpdates.test.mjs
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


const updates = async (who, kind) => (await by(who, 'my_updates')).items.filter((x) => x.kind === kind);

await test('set_person_org: a lead given a subsystem is told about its notes (116), its other leads that they joined (118), who leads stays an Admin\'s choice (115), and they are invited (118)', async () => {
  await db.query(`insert into role_notes (season, role, sub, label, author_id, unfinished, written_at) values ('2020-2021', $1, $2, 'Battery NS lead', $3, 'Cells on order', now())`, [LEAD, battery, nadia]);
  const ev = (await by(admin, 'ev_save_event', null, { title: 'Battery day', starts_at: new Date(Date.now() + 3 * 864e5).toISOString(), invite: { subsystems: [battery] } })).id;
  await by(admin, 'set_user_roles', zara, ['member', LEAD]);
  await by(admin, 'set_person_org', zara, JSON.stringify([{ subsystem_id: battery }]));
  assert.equal((await one('select leads from person_org where user_id = $1', [zara])).leads, true);
  assert.equal((await all('select 1 from ev_invitees where event_id = $1 and user_id = $2', [ev, zara])).length, 1);
  const [role] = await updates(zara, 'role');
  assert.match(role.note, /There are notes from whoever had it before you/);
  const [joined] = [...await updates(nadia, 'joined'), ...await updates(nadia, 'person')];
  assert.match(joined.title, /Zara Newlead joined Battery NS/);
  await assert.rejects(by(mel, 'set_person_org', mel, JSON.stringify([{ subsystem_id: battery, leads: true }])), /role first/);
  for (const f of ['set_person_org_115', 'set_person_org_116']) await assert.rejects(by(admin, f, mel, '[]'), /permission denied/);
});

const items = (price) => JSON.stringify([{ item_name: 'Bolt', vendor: 'McMaster', quantity: 1, unit_price: price, product_link: 'https://x.test', part_number: '1' }]);
const send = (id, price) => by(mel, 'save_request', id, { title: 'Bolts', requester: 'Mel', subsystem: 'Electrical', priority: '', needed_by: '2027-03-01', justification: 'x' }, items(price), 'submit');

await test('an approval: the only person named left (117), the request changed while a Chief Engineer read it (119), and it is over a budget the Treasurer\'s own purchase used up, without saying the budget (125)', async () => {
  await as(admin, () => db.query(`select update_settings('workflow', $1)`, [{ rules: [{ name: 'Named', when: {}, then: { type: 'people', people: [kira] } }],
    budgets: { field: 'subsystem', amounts: { Electrical: '100' }, block: true } }]));
  const number = await send(null, 5);
  const r = () => one(`select *, updated_at::text seen from requests where request_number = $1`, [number]);
  const first = await r();
  await assert.rejects(by(ce, 'review_request_checked', first.id, 'approve', '', first.seen), /Only Kira Next can review/);
  await assert.rejects(by(ce, 'deactivate_person', kira, 'gone'), /Only an Admin can do this/);
  await by(admin, 'deactivate_person', kira, 'gone');
  await by(mel, 'withdraw_request', first.id);
  await send(first.id, 30);
  await assert.rejects(by(ce, 'review_request_checked', first.id, 'approve', '', first.seen), (e) => e.code === 'OS409' && /\$5\.00 → \$30\.00/.test(e.detail));
  await db.query(`insert into finance_purchases (season, category, amount, description) values ($1, 'Electrical', 90, 'Bought by hand')`, [FIRST]);
  const again = await r();
  await assert.rejects(by(ce, 'review_request_checked', first.id, 'approve', '', again.seen), /This would put Electrical \$20\.00 over budget/);
  await by(ce, 'review_request_checked', first.id, 'approve', 'We need it', again.seen);
  assert.equal((await r()).status, 'Approved');
});

await test('a season: someone who hands over by leaving may finish their notes (116), and a named approver leaves only on an Admin\'s word (115, 117)', async () => {
  await as(admin, () => db.query(`select update_settings('workflow', $1)`, [{ rules: [{ name: 'Named', when: {}, then: { type: 'people', people: [theo] } }] }]));
  await db.query(`insert into role_permissions (role, permission) values ('ce', 'seasons.manage') on conflict do nothing`);
  await assert.rejects(by(ce, 'answer_season', 'graduating', theo), /Only an Admin can do this/);
  await by(admin, 'answer_season', 'graduating', theo);
  await by(admin, 'save_season_step', SECOND, 3, JSON.stringify([{ role: 'treasurer', sub: null, from: theo, to: mel }]), true);
  await by(admin, 'start_planned_season', SECOND);
  assert.deepEqual((await all(`select role from profile_roles where user_id = $1 and not auto`, [mel])).map((x) => x.role).sort(), ['member', 'treasurer']);
  assert.equal((await one(`select season from role_notes where author_id = $1 and handed_at is not null`, [theo])).season, FIRST);
});

console.log(`\n${passed} passed`);
