/**
 * Migration 113: a request rejected, cancelled or arrived tells its requester, watchers and whoever owns the work waiting
 * on it; a new sponsor lead is told and watches the card; people who run the site see problem reports and failed messages.
 * Run as real users against PGlite with every migration.
 *
 *   node tests/nothingSilent.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
await db.query(`insert into app_settings (key, value) values ('notifications', '{"undoSeconds": 0}') on conflict (key) do update set value = app_settings.value || excluded.value`);   // the wait for an Undo is in undoSteps.test.mjs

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
async function rejects(promise, pattern, code) {
  try {
    await promise;
  } catch (err) {
    if (pattern) assert.match(`${err.message} ${err.detail || ''}`, pattern);
    if (code) assert.equal(err.code, code);
    return err;
  }
  throw new Error(`expected an error matching ${pattern}`);
}
const call = async (fn, ...args) =>
  (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

let n = 0;
async function person(email, name, roles = ['member']) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('n-admin@ufl.edu', 'Ada Admin', ['admin']);
const tess = await person('n-tess@ufl.edu', 'Tess Treasurer', ['treasurer']);
const cory = await person('n-cory@ufl.edu', 'Cory Coordinator', ['member', 'coordinator']);
const mia = await person('n-mia@ufl.edu', 'Mia Member');
const sam = await person('n-sam@ufl.edu', 'Sam Ortiz');
const wes = await person('n-wes@ufl.edu', 'Wes Watcher');
const lee = await person('n-lee@ufl.edu', 'Lee Lead');
const guest = await person('n-guest@ufl.edu', 'Gus Guest', ['guest']);

const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
let num = 900;
const request = async (title, status = 'Submitted', who = mia, watch = []) => {
  const r = await one(`insert into requests (request_number, title, status, season, requester, created_by, approval_plan) values ($1, $2, $3, $4, 'x', $5, '{"type":"any"}') returning id, request_number`, [`SG27-${++num}`, title, status, season, who]);
  await db.query(`insert into request_items (request_id, position, item_name, quantity) values ($1, 1, $2, 1)`, [r.id, title]);
  if (['Ordered', 'Received'].includes(status)) await db.query(`insert into order_information (request_id, order_date) values ($1, current_date)`, [r.id]);
  for (const w of watch) await db.query(`insert into request_watchers (request_id, user_id) values ($1, $2)`, [r.id, w]);
  return r;
};
const space = await by(admin, 'pm_save_project', null, { key: 'nts', name: 'Battery work' });
await db.query(`update pm_projects set visibility = 'team', lead_id = $2 where id = $1`, [space.id, lee]);
const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id])).id;
const item = async (title, owner, order) => {
  const i = await by(admin, 'pm_create_item', randomUUID(), { project_id: space.id, type_id: type, title });
  await db.query(`update pm_items set owner_id = $2 where id = $1`, [i.id, owner]);
  await db.query(`insert into pm_refs (item_id, project_id, kind, ref_id) values ($1, $2, 'order', $3)`, [i.id, space.id, order]);
  return i;
};
/** What someone's Updates say about orders and sponsors: "title | note", unread ones first. */
const news = async (who) => (await by(who, 'my_updates')).items.filter((x) => ['orders', 'sponsors'].includes(x.app) || x.kind === 'item');
const said = async (who) => (await news(who)).map((x) => `${x.title} | ${x.note}`);
const clear = () => db.query(`delete from os_notices`);
/** Someone moves a request to another status (the pages do it through several functions). */
const status = async (r, to, who = tess) => {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who]);
  await db.query(`update requests set status = $2 where id = $1`, [r.id, to]);
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
};
const cancel = (r, why, who = tess) => by(who, 'cancel_request', r.id, why);

console.log('Nothing silent (113)');

await test('rejected: the requester and the watchers are told who and why, not whoever did it, and nobody else', async () => {
  const r = await request('Nickel strip', 'Submitted', mia, [wes, admin]);
  await by(admin, 'review_request', r.id, 'reject', 'We have **30** already');
  assert.deepEqual(await said(mia), [`Your request ${r.request_number} was rejected | Nickel strip · Ada Admin: We have 30 already`]);
  assert.deepEqual(await said(wes), [`${r.request_number} was rejected | Nickel strip · Ada Admin: We have 30 already`]);
  assert.deepEqual([await said(admin), await said(sam)], [[], []]);
  const [n] = await news(mia);
  assert.deepEqual([n.app, n.kind, n.href, n.unread], ['orders', 'request', `orders/#/requests/${r.request_number}`, true]);
  await clear();
});

await test('arrived: says where it is; marking your own received tells only the watchers', async () => {
  const r = await request('Fuses', 'Ordered', mia, [wes]);
  await by(tess, 'mark_received', r.id, null, 'Shelf B');
  assert.deepEqual(await said(mia), [`Your order ${r.request_number} has arrived | Fuses · Tess Treasurer: Shelf B`]);
  await clear();
  const own = await request('Tape', 'Ordered', mia, [wes]);
  await by(mia, 'mark_received', own.id, null, 'I have it');
  assert.deepEqual([(await said(mia)).length, (await said(wes)).length], [0, 1]);
  await clear();
});

await test('undone before it is read: gone. After: one line says it was put back. Done again: still one line', async () => {
  const r = await request('Relay', 'Ordered');
  await cancel(r, 'Wrong part');
  await by(tess, 'restore_request', r.id);
  assert.deepEqual(await said(mia), [], 'never saw it');
  await cancel(r, 'Wrong part');
  await by(mia, 'my_updates_read', null);
  await by(tess, 'restore_request', r.id);
  assert.deepEqual(await said(mia), [`Your request ${r.request_number} was put back: it's Ordered | Relay · Tess Treasurer`]);
  assert.equal((await by(mia, 'my_updates')).unread, 1);
  for (let i = 0; i < 3; i++) {
    await cancel(r, 'Really');
    if (i < 2) await by(tess, 'restore_request', r.id);
  }
  assert.deepEqual(await said(mia), [`Your request ${r.request_number} was cancelled | Relay · Tess Treasurer: Really`]);
  assert.equal((await one(`select count(*)::int n from os_notices where ref_id = $1`, [r.id])).n, 1);
  await clear();
});

await test('the owner of work waiting on it is told; its lead when nobody owns it; not for finished or archived work, or when it arrives', async () => {
  const r = await request('Contactor', 'Approved', mia);
  const a = await item('Mount the contactor', sam, r.id);
  await item('Wire it', null, r.id);
  const done = await item('Old job', wes, r.id);
  await db.query(`update pm_items set category = 'done' where id = $1`, [done.id]);
  const live = async () => (({ status, detail }) => ({ status, detail }))((await by(sam, 'os_link_describe', 'order', [r.id]))[0]);
  assert.deepEqual(await live(), { status: 'Approved', detail: 'not here yet' });
  await cancel(r, 'Vendor stopped making it');
  assert.deepEqual(await said(sam), [`This part isn't coming: ${r.request_number} was cancelled | Contactor · Tess Treasurer: Vendor stopped making it · ${a.key} is waiting on it`]);
  assert.deepEqual((await news(sam)).map((x) => [x.app, x.kind, x.href]), [['projects', 'item', `projects/#/projects/item/${a.key}`]]);
  assert.match((await said(lee))[0], /^This part isn't coming/);
  assert.deepEqual(await said(wes), []);
  assert.deepEqual(await live(), { status: 'Cancelled', detail: 'Tess Treasurer: Vendor stopped making it' }, "the item's page");
  await clear();
  const imported = await request('Old fuse', 'Approved', null);
  const waits = await item('Fit the fuse', sam, imported.id);
  await cancel(imported, 'No');
  assert.deepEqual((await news(sam)).map((x) => x.href), [`projects/#/projects/item/${waits.key}`], 'also for an order that is nobody\'s');
  await clear();
  const got = await request('Busbar', 'Ordered', mia);
  await item('Fit the busbar', sam, got.id);
  await by(tess, 'mark_received', got.id, null, 'Shelf B');
  assert.deepEqual(await said(sam), []);
  await clear();
});

await test('someone who asked for it and owns the work gets one line that says both', async () => {
  const r = await request('Sensor', 'Approved', mia, [sam]);
  const i = await item('Read the sensor', mia, r.id);
  await cancel(r, 'Too dear');
  assert.deepEqual(await said(mia), [`Your request ${r.request_number} was cancelled | Sensor · Tess Treasurer: Too dear · ${i.key} is waiting on it`]);
  await clear();
});

await test('many changed in one go are one line that lists them; reading it reads them all', async () => {
  const many = [];
  for (const t of ['Bolt', 'Nut', 'Washer']) many.push(await request(t, 'Approved'));
  await as(tess, async () => {
    await db.exec('begin');
    for (const r of many) await db.query('select cancel_request($1, $2)', [r.id, 'Season over']);
    await db.exec('commit');
  });
  const lines = await news(mia);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].title, '3 orders were cancelled');
  assert.deepEqual(lines[0].list.map((x) => x.title), many.map((r, i) => `${r.request_number} · ${['Bolt', 'Nut', 'Washer'][i]}`));
  await by(mia, 'my_updates_read', [lines[0].id]);
  assert.equal((await by(mia, 'my_updates')).unread, 0);
  await clear();
});

await test('152: approved, then ordered: the requester is told each time, on one line; nobody else is', async () => {
  const r = await request('Solder', 'Submitted', mia, [wes, admin]);
  await item('Solder the pack', sam, r.id);
  await by(admin, 'review_request', r.id, 'approve', 'Get two');
  assert.deepEqual(await said(mia), [`Your request ${r.request_number} was approved | Solder · Ada Admin: Get two`]);
  assert.deepEqual([(await news(mia))[0].href, (await news(mia))[0].unread], [`orders/#/requests/${r.request_number}`, true]);
  await by(mia, 'my_updates_read', null);
  await status(r, 'Ordered');
  assert.deepEqual(await said(mia), [`Your request ${r.request_number} was ordered | Solder · Tess Treasurer`]);
  assert.equal((await by(mia, 'my_updates')).unread, 1);
  for (const p of [wes, admin, sam, tess]) assert.deepEqual(await said(p), []);
  await clear();
});

await test('152: not for what you did yourself, an import, or a request from before; undoing takes it away, or says so', async () => {
  const own = await request('My own', 'Submitted', admin);
  await status(own, 'Approved', admin);
  await request('Old one', 'Ordered');
  assert.equal((await one('select count(*)::int n from os_notices')).n, 0);
  const r = await request('Wrong button', 'Approved');
  await status(r, 'Ordered');
  await status(r, 'Approved');
  assert.deepEqual(await said(mia), [], 'never saw it, and it is not a new approval');
  await status(r, 'Ordered');
  await by(mia, 'my_updates_read', null);
  await status(r, 'Approved');
  assert.deepEqual(await said(mia), [`Your request ${r.request_number} was put back: it's Approved | Wrong button · Tess Treasurer`]);
  await status(r, 'Changes Requested');
  assert.deepEqual(await said(mia), [], 'sent back: Waiting on you says it');
  await clear();
});

await test('152: something you already paid for (149) was approved, it did not arrive; being paid back is its own line', async () => {
  const r = await request('Tape', 'Submitted', mia, [wes]);
  await db.query('update requests set already_paid = true, paid_on = os_today(), paid_by = created_by where id = $1', [r.id]);
  await db.query(`insert into request_items (request_id, item_name, quantity, unit_price) values ($1, 'Tape', 2, 5)`, [r.id]);
  await by(admin, 'review_request', r.id, 'approve', 'Fine');
  assert.equal((await one('select status from requests where id = $1', [r.id])).status, 'Received');
  assert.deepEqual(await said(mia), [`Your request ${r.request_number} was approved | Tape · Ada Admin: Fine`]);
  assert.deepEqual(await said(wes), []);
  await by(tess, 'mark_paid_back', r.id, null, null);
  const now = await said(mia);
  assert.equal(now.length, 2);
  assert.ok(now.some((x) => x.startsWith('You were paid back $')), now.join());
  await clear();
});

await test('152: each of the two can be turned off', async () => {
  await by(mia, 'update_my_notification_events', { approved: { inbox: false } });
  const r = await request('Half quiet');
  await by(admin, 'review_request', r.id, 'approve', '');
  assert.deepEqual(await said(mia), []);
  await status(r, 'Ordered');
  assert.equal((await said(mia)).length, 1);
  await by(mia, 'update_my_notification_events', {});
  await clear();
});

await test('152: blocking an item says so, with the reason', async () => {
  const mine = await by(admin, 'pm_create_item', randomUUID(), { project_id: space.id, type_id: type, title: 'Weld' });
  const says = async (p) => {
    await by(admin, 'pm_update_item', mine.id, null, p);
    return (await one(`select summary from pm_events where item_id = $1 order by id desc limit 1`, [mine.id])).summary;
  };
  assert.equal(await says({ blocked: true, blocked_reason: 'Waiting for cells.' }), 'Marked it blocked: Waiting for cells');
  assert.equal(await says({ blocked: false, due_date: '2027-03-01' }), 'Marked it not blocked any more, and changed Due Date');
  assert.equal(await says({ title: 'Weld it' }), 'Changed Title');
});

await test('My account: each one can be turned off on its own, and every choice there is kept', async () => {
  const r = await request('Loud', 'Approved', mia, [wes]);
  await item('Needs it', sam, r.id);
  await by(mia, 'update_my_notification_events', { cancelled: { inbox: false }, rejected: { email: false } });
  await by(wes, 'update_my_notification_events', { request_update: { inbox: false, email: false }, nonsense: { inbox: false } });
  await by(sam, 'pm_save_prefs', { notify: { dependency: { inapp: false } } });
  await cancel(r, 'No');
  assert.deepEqual([await said(mia), await said(wes), await said(sam)], [[], [], []]);
  assert.deepEqual((await one('select notify_events e from profiles where id = $1', [wes])).e, { request_update: { inbox: false, email: false } });
  const src = readFileSync(new URL('../orders/js/workflow.js', import.meta.url), 'utf8').split('export const EVENTS')[1].split('];')[0];
  const all = Object.fromEntries([...src.matchAll(/key: '(\w+)'/g)].filter((m) => m[1] !== 'sgaa_joined').map((m) => [m[1], { email: false }]));
  await by(mia, 'update_my_notification_events', all);
  assert.deepEqual((await one('select notify_events e from profiles where id = $1', [mia])).e, all, 'every message in the list (an alum\'s only one isn\'t theirs to choose)');
  for (const p of [mia, wes]) await by(p, 'update_my_notification_events', {});
  await by(sam, 'pm_save_prefs', { notify: {} });
  // an email turned off doesn't turn off the Inbox
  await by(mia, 'update_my_notification_events', { rejected: { email: false, teams: false } });
  const q = await request('Quiet mail');
  await by(admin, 'review_request', q.id, 'reject', 'No');
  assert.equal((await said(mia)).length, 1);
  await clear();
});

await test('someone who left, or can no longer open it, sees nothing; nobody reads or writes other people\'s', async () => {
  const r = await request('Private', 'Approved', mia, [wes, guest]);
  await cancel(r, 'No');
  assert.deepEqual((await db.query('select user_id from os_notices order by 1')).rows.map((x) => x.user_id), [mia, wes].sort());
  assert.equal((await as(sam, () => db.query('select * from os_notices'))).rows.length, 0);
  await rejects(as(mia, () => db.query(`insert into os_notices (user_id, kind, ref_id) values ($1, 'order', $2)`, [mia, r.id])), /permission denied/);
  await db.query(`update requests set status = 'Draft', created_by = $2 where id = $1`, [r.id, sam]);
  assert.deepEqual(await said(wes), []);
  await rejects(by(null, 'my_notice_updates'), /permission denied/);
  await clear();
});

await test('sponsors: the new lead is told once, watches the card, and gets the usual message; taking the lead yourself tells nobody', async () => {
  await db.query(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
  const id = await by(cory, 'save_sponsor_card', null, { name: 'Acme Volts' });
  assert.deepEqual(await said(cory), []);
  const other = await person('n-ce@ufl.edu', 'Cee Chief', ['ce']);
  await by(cory, 'save_sponsor_card', id, { owner_id: other, follow_up: '2027-02-01' });
  assert.deepEqual(await said(other), ["You're now the lead for Acme Volts | Cory Coordinator asked you to reach out to them · follow up by Feb 1"]);
  assert.equal((await one('select count(*)::int n from sponsor_watchers where card_id = $1 and user_id = $2', [id, other])).n, 1);
  assert.deepEqual((await db.query(`select payload ->> 'what' w from notification_outbox where recipient_id = $1 and event = 'sponsor_update' and channel = 'email'`, [other])).rows.map((x) => x.w), ['Cory Coordinator asked Cee Chief to reach out to them']);
  await by(cory, 'save_sponsor_card', id, { amount: '50' });
  await by(other, 'my_updates_read', null);
  await by(cory, 'save_sponsor_card', id, { owner_id: cory });
  assert.deepEqual(await said(other), [], 'not theirs any more');
  await by(cory, 'save_sponsor_card', id, { owner_id: other });
  assert.deepEqual((await news(other)).map((x) => x.unread), [false], 'straight back: not told twice');
  await by(cory, 'save_sponsor_card', id, { owner_id: '' });
  await clear();
  await by(other, 'claim_sponsor_card', id, true);
  assert.deepEqual(await said(other), []);
  // someone who can't open Sponsors doesn't start getting messages about them
  await by(cory, 'save_sponsor_card', id, { owner_id: sam });
  assert.equal((await one('select (select count(*) from os_notices where user_id = $1)::int + (select count(*) from sponsor_watchers where user_id = $1)::int n', [sam])).n, 0);
  await db.query(`update app_settings set value = value || '{"enabled": false}' where key = 'notifications'`);
});

await test('people who run the site: one line for open problem reports and failed messages, until dealt with', async () => {
  const line = async (who) => (await by(who, 'my_inbox')).filter((x) => x.app === 'admin').map((x) => [x.title, x.count, x.href]);
  await db.query('delete from notification_outbox');
  assert.deepEqual(await line(admin), []);
  await by(mia, 'log_client_error', { kind: 'error', message: 'boom' });
  assert.deepEqual(await line(admin), [], 'errors are not reports');
  await by(mia, 'log_client_error', { kind: 'report', message: 'The page is blank' });
  assert.deepEqual(await line(admin), [['1 problem report', 1, 'admin/#/admin/diagnostics']]);
  const msg = async () => (await one(`insert into notification_outbox (event, recipient_id, email, channel, payload, attempts, status) values ('approved', $1, 'a@ufl.edu', 'email', '{}', 5, 'sending') returning id`, [mia])).id;
  await db.query(`insert into notification_outbox (event, recipient_id, email, channel, payload, status) values ('approved', $1, 'a@ufl.edu', 'email', '{}', 'failed')`, [mia]);
  const [a, b] = [await msg(), await msg()];
  for (const id of [a, b]) await call('finish_notification', id, false, 'mailbox full');
  assert.deepEqual(await line(admin), [['1 problem report and 2 messages that could not be sent', 3, 'admin/#/admin/diagnostics']], 'failures from before 113 don\'t count');
  for (const p of [mia, tess, cory, guest]) assert.deepEqual(await line(p), []);
  await by(admin, 'set_client_error_status', (await one(`select id from client_errors where kind = 'report'`)).id, 'resolved');
  await by(admin, 'retry_notification', a);
  assert.deepEqual(await line(admin), [['1 message that could not be sent', 1, 'admin/#/admin/notifications']]);
  await call('finish_notification', a, true, '');
  await db.query(`update notification_outbox set failed_at = now() - interval '15 days' where id = $1`, [b]);
  assert.deepEqual(await line(admin), []);
});

console.log(`${passed} passed`);
await db.close();
