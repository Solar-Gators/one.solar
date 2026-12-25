/**
 * A decision counts only for the version the approver was looking at (119): refused when the request was changed since,
 * with what changed; never refused because another approver approved, or for a page that doesn't say what it saw.
 *
 *   node tests/approveWhatYouSee.test.mjs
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
const admin = await person('Ada Admin', ['admin']);
const ce = await person('Casey Chief', ['member', 'ce']);
const ce2 = await person('Cody Chief', ['member', 'ce']);
const treasurer = await person('Tia Treasurer', ['member', 'treasurer']);
const member = await person('Mel Member', ['member']);
const guest = await person('Gus Guest', ['guest']);
const former = await person('Fay Former', ['alumni']);

const save = (id, name, price, extra = {}, uid = member) => by(uid, 'save_request', id,
  { title: 'Bench parts', requester: 'Mel', subsystem: 'Electrical', priority: '', needed_by: '2027-03-01', justification: 'x', ...extra },
  JSON.stringify([{ item_name: name, vendor: 'McMaster', quantity: 1, unit_price: price, product_link: 'https://x.test', part_number: '1' }]), 'submit');
const submit = async (...a) => one('select * from requests where request_number = $1', [await save(null, ...a)]);
const now = (id) => one('select *, request_total(id)::float as total, updated_at::text as seen from requests where id = $1', [id]);
const review = (uid, id, seen, decision = 'approve', comment = '') => by(uid, 'review_request_checked', id, decision, comment, seen);
const refused = async (promise) => { try { await promise; } catch (e) { return e; } throw new Error('it was accepted'); };
const change = async (id, ...a) => { await by(member, 'withdraw_request', id); await save(id, ...a); };

await test('withdrawn, changed from $50 to $5,000 and sent again: the old page can\'t approve it, and is told what changed', async () => {
  const { id } = await submit('Bolts', 50);
  const { seen } = await now(id);
  await change(id, 'Oscilloscope', 5000);
  for (const [decision, why] of [['approve', ''], ['request_changes', 'Why?'], ['reject', 'No']]) {
    const e = await refused(review(ce, id, seen, decision, why));
    assert.equal(e.code, 'OS409');
    assert.match(e.message, /changed after you opened it/);
    assert.match(e.detail, /^Total: \$50\.00 → \$5,000\.00\n/);
    assert.match(e.detail, /Bolts → Oscilloscope/);
  }
  assert.equal((await now(id)).status, 'Submitted');
  assert.equal((await one('select count(*)::int n from approvals where request_id = $1', [id])).n, 0, 'no decision was recorded');
  await review(ce, id, (await now(id)).seen);   // the new version, seen: accepted
  assert.equal((await now(id)).status, 'Approved');
});

await test('changed twice: compared with the version that was on the screen, not the one in between', async () => {
  const { id } = await submit('Bolts', 50);
  const { seen } = await now(id);
  await change(id, 'Bolts', 70);
  await change(id, 'Bolts', 90);
  assert.match((await refused(review(ce, id, seen))).detail, /^Total: \$50\.00 → \$90\.00/);
});

await test('sent again with nothing changed still asks again; a browser\'s milliseconds are enough', async () => {
  const { id } = await submit('Bolts', 50);
  const seen = (await now(id)).updated_at;   // a Date: milliseconds only
  await change(id, 'Bolts', 50);
  assert.match((await refused(review(ce, id, seen.toISOString()))).detail, /withdrawn and submitted again/);
  await review(ce, id, new Date((await now(id)).updated_at).toISOString());
  assert.equal((await now(id)).status, 'Approved');
});

await test('approved by someone else, then the Treasurer raised it and it needs approval again: the old page is told the new total (126)', async () => {
  const { used } = await one(`select sum(request_total(id))::float as used from requests where status = 'Approved'`);
  await db.query(`update app_settings set value = value || $1 where key = 'workflow'`, [{ budgets: { field: 'subsystem', amounts: { Electrical: String(used + 1000) }, block: true } }]);
  const { id } = await submit('Bolts', 50);
  const { seen } = await now(id);
  await by(ce2, 'review_request', id, 'approve', '');
  const item = await one('select id from request_items where request_id = $1', [id]);
  await by(treasurer, 'edit_request_items', id, JSON.stringify([{ id: item.id, item_name: 'Bolts', quantity: 1, unit_price: 5000, product_link: 'https://x.test', part_number: '1' }]), 'Wrong price');
  assert.equal((await now(id)).status, 'Submitted');
  const e = await refused(review(ce, id, seen, 'approve', 'Fine'));
  assert.equal(e.code, 'OS409');
  assert.match(e.detail, /unit price \$50\.00 → \$5,000\.00/);
  assert.match(e.detail, /Total \$50\.00 → \$5,000\.00/);
  await review(ce, id, (await now(id)).seen, 'approve', 'Fine');   // the new version, seen: accepted
  assert.equal((await now(id)).status, 'Approved');
  await db.query(`update app_settings set value = jsonb_set(value, '{budgets,block}', 'false') where key = 'workflow'`);
});

await test('moved to another budget line while the approver was reading: asked again', async () => {
  await by(treasurer, 'set_budgets', { field: 'budget_line', amounts: { Travel: '900' } });
  const { id } = await submit('Bolts', 50);
  const { seen } = await now(id);
  await by(treasurer, 'set_request_budget_line', id, 'Travel', '');
  assert.match((await refused(review(ce, id, seen))).detail, /Budget line: .* → Travel/);
});

await test('an item reworded by someone else counts; your own change doesn\'t', async () => {
  const { id } = await submit('Bolts', 50);
  const item = await one('select id from request_items where request_id = $1', [id]);
  const { seen } = await now(id);
  await by(member, 'fix_request_wording', id, {}, JSON.stringify([{ id: item.id, item_name: 'Oscilloscope' }]));
  assert.match((await refused(review(ce, id, seen))).detail, /Bolts.*Oscilloscope/);
  const second = (await now(id)).seen;
  await by(ce, 'fix_request_wording', id, { title: 'Bench scope' }, '[]');
  await review(ce, id, second);
  assert.equal((await now(id)).status, 'Approved');
});

await test('"all of" rules: the first approver\'s approval doesn\'t get in the second one\'s way', async () => {
  const { id } = await submit('Bolts', 50);
  await db.query(`update requests set approval_plan = approval_plan || jsonb_build_object('type', 'people', 'people', $2::jsonb, 'needAll', true) where id = $1`, [id, JSON.stringify([ce, ce2])]);
  const { seen } = await now(id);
  await review(ce, id, seen);
  assert.equal((await now(id)).status, 'Submitted');
  await review(ce2, id, seen);
  assert.equal((await now(id)).status, 'Approved');
});

await test('a page that doesn\'t say what it saw, and pages from before this, work as they did', async () => {
  const a = await submit('Bolts', 50);
  await review(ce, a.id, null);
  const b = await submit('Bolts', 50);
  await by(ce, 'review_request', b.id, 'approve', '');
  for (const r of [a, b]) assert.equal((await now(r.id)).status, 'Approved');
});

await test('already decided: the usual message, not "it changed"', async () => {
  const { id } = await submit('Bolts', 50);
  const { seen } = await now(id);
  await by(ce2, 'review_request', id, 'approve', '');
  assert.match((await refused(review(ce, id, seen))).message, /is "Approved", not Submitted/);
});

await test('nobody can decide who couldn\'t before, and people outside the team aren\'t told what changed', async () => {
  const { id } = await submit('Bolts', 50);
  const old = (await now(id)).seen;
  await change(id, 'Oscilloscope', 5000);
  const { seen } = await now(id);
  for (const who of [member, treasurer, guest, former, null]) assert.match((await refused(review(who, id, seen))).message, /does not allow|permission denied/);
  for (const who of [guest, former, null]) assert.doesNotMatch(String((await refused(review(who, id, old))).detail), /Oscilloscope/);
  for (const who of [admin, member, null]) assert.match((await refused(by(who, 'request_changes_since', id, old))).message, /permission denied/);
  await review(admin, id, seen);
});

console.log(`${passed} passed`);
process.exit(process.exitCode || 0);
