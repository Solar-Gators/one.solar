/**
 * Pictures in the texts of Orders, Sponsors, Finances, Events, Inventory, role notes and the Help page (migration 164): for each, who can
 * open one and who can't, asked the way Supabase Storage asks; one that isn't saved yet; and that receipts and file lists never see them.
 *
 *   node tests/picturesEverywhere.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  await db.exec('begin');
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').slice(0, 9).join('\n    ')}`);
    process.exitCode = 1;
  }
  await db.exec('rollback');
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function as(uid, fn, claims = '') {
  await db.exec('savepoint s');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid || '', claims]);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } catch (err) {
    await db.exec('rollback to savepoint s');
    throw err;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r);
let n = 0;
async function person(name, ...roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `tp-${n}@ufl.edu`, { full_name: `${name} Tester` }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2) on conflict do nothing`, [id, r]);
  return id;
}
const ada = await person('Ada', 'member', 'admin'), lea = await person('Lea', 'member'), mel = await person('Mel', 'member');
const gus = await person('Gus', 'guest'), alma = await person('Alma', 'alumni');
const tia = await person('Tia', 'treasurer'), cee = await person('Cee', 'ce');
const everyone = { ada, tia, cee, lea, mel, gus, alma, nobody: null };

// Supabase's file list, with the site's own rules on it.
await db.exec(`create schema if not exists storage; create table storage.objects (bucket_id text, name text, metadata jsonb, unique (bucket_id, name));
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  alter table storage.objects enable row level security; grant usage on schema storage to authenticated, anon; grant select, insert, delete on storage.objects to authenticated, anon;`);
for (const tag of ['storage', 'ai']) await db.exec(readFileSync(new URL('../supabase/restore/post_restore.sql', import.meta.url), 'utf8').match(new RegExp(`do \\$${tag}\\$[\\s\\S]*?\\$${tag}\\$;`))[0]);


const mark = (id, alt = '', size = ' 320x200') => `![${alt}](picture:${id}${size})`;
/** As the page does it: the file first, then its line. It waits as theirs until a text with it is saved. */
async function put(uid, { pic = randomUUID(), mime = 'image/png', says = mime, path = `mine/${uid}/${pic}.png` } = {}) {
  await as(uid, () => db.query(`insert into storage.objects values ('attachments', $1, $2)`, [path, { mimetype: mime }]));
  await by(uid, 'os_add_picture', pic, path, 'Photo.png', 1234, says);
  return pic;
}
/** A change to a record, made by somebody (the functions that may do it have their own tests). */
async function saved(uid, sql, params = []) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  const r = await one(sql, params);
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  return r;
}
/** Who storage hands the file to. The page's own question has to say the same. */
async function opens(pic, claims = '') {
  const can = [];
  const paths = [...await all(`select path from os_text_pictures where picture = $1`, [pic]), ...await all(`select path from attachments where picture = $1`, [pic])].map((r) => r.path);
  for (const [name, uid] of Object.entries(everyone)) {
    const files = await as(uid, () => all(`select 1 from storage.objects where name = any($1)`, [paths]), claims);
    const said = await as(uid, () => all(`select * from os_picture_paths($1)`, [[pic]]), claims).catch(() => []);
    assert.equal(!!files.length, !!said.length, `${name}: the page and the file agree`);
    if (files.length) can.push(name);
  }
  return can.join(' ');
}
const TEAM = 'ada tia cee lea mel';
const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
const order = async (uid, status, extra = {}) => (await saved(uid, `insert into requests (request_number, title, status, season, requester, created_by, justification, data) values ($1, 'Bearings', $2, $3, 'Someone', $4, $5, $6) returning id`,
  [`T-${randomUUID().slice(0, 6)}`, status, season, uid, extra.justification || '', extra.data || {}])).id;

console.log('Pictures in the other apps\' texts');
await test('one that isn\'t saved yet: only whoever added it, and only a real picture in their own place', async () => {
  const pic = await put(mel);
  assert.equal(await opens(pic), 'mel', 'not even an Admin');
  await by(mel, 'os_add_picture', pic, `mine/${mel}/${pic}.png`, 'Photo.png', 1234, 'image/png');   // sent twice is one
  assert.equal((await all(`select 1 from os_text_pictures`)).length, 1);
  const a = randomUUID();
  await assert.rejects(as(lea, () => db.query(`insert into storage.objects values ('attachments', $1, '{}')`, [`mine/${mel}/${a}.png`])), /row-level security/);
  await assert.rejects(by(lea, 'os_add_picture', pic, `mine/${mel}/${pic}.png`, '', 1, 'image/png'), /wrong place/);
  await assert.rejects(by(mel, 'os_add_picture', a, `mine/${mel}/${a}.png`, '', 1, 'image/png'), /didn't arrive/);
  await assert.rejects(put(mel, { mime: 'image/svg+xml', says: 'image/png' }), /isn't a picture/);
  for (const uid of [gus, alma, null]) await assert.rejects(put(uid || randomUUID()), /row-level security|add pictures|permission/, 'not on the team');
});
await test('an order: a draft\'s for those who see drafts; sent, for the team. Never guests, alumni or visitors', async () => {
  const pic = await put(mel);
  const id = await order(mel, 'Draft', { justification: `For the hub ${mark(pic)}` });
  assert.equal(await opens(pic), 'ada tia cee mel');
  await saved(mel, `update requests set status = 'Submitted' where id = $1`, [id]);
  assert.equal(await opens(pic), TEAM);
  assert.deepEqual(await all(`select kind, ref from os_text_pictures`), [{ kind: 'request', ref: id }], 'it no longer waits');
  await saved(mel, `update requests set justification = 'No picture' where id = $1`, [id]);
  assert.equal(await opens(pic), '', 'taken out of the text, nobody opens it');
  await saved(mel, `update requests set justification = $2 where id = $1`, [id, mark(pic)]);
  assert.equal(await opens(pic), TEAM, 'and put back it is there again');
  await db.query(`delete from profile_roles where user_id = $1`, [mel]);
  assert.equal(await opens(pic), 'ada tia cee lea', 'off the team, though Mel added it');
});
await test('an order\'s field for leads only: leads and whoever made it, until Admin shows it to everyone', async () => {
  const layout = (v) => saved(ada, `insert into app_settings (key, value) values ('layout', $1) on conflict (key) do update set value = excluded.value`, [v]);
  await layout({ leadOnly: ['request:c_talks'] });
  const [secret, plain] = [await put(mel), await put(mel)];
  const id = await order(mel, 'Submitted', { justification: mark(plain), data: { c_talks: `Offer ${mark(secret)}` } });
  assert.equal(await opens(secret), 'ada tia cee mel');
  assert.equal(await opens(plain), TEAM);
  // the mark of it, copied to a field or a comment everyone reads by someone who can't open it
  await by(lea, 'os_add_comment', 'request', id, `Look ${mark(secret)}`);
  assert.equal(await opens(secret), 'ada tia cee mel');
  await db.query(`delete from os_comments`);
  await layout({ leadOnly: [] });
  assert.equal(await opens(secret), TEAM);
  await layout({ leadOnly: ['request:c_talks', 'request:justification'] });
  assert.equal(await opens(secret), 'ada tia cee mel');
  assert.equal(await opens(plain), 'ada tia cee mel');
});
await test('an order\'s real form: saved, sent again and compared; its history and its receipts know nothing of the picture', async () => {
  const pic = await put(mel);
  const items = [{ item_name: 'Bearing', vendor: 'Shop', product_link: 'https://example.com', part_number: '1', quantity: 1, unit_price: 5, shipping_cost: 0, notes: '', data: {} }];
  const id = await by(mel, 'save_request', null, JSON.stringify({ title: 'Bearings', requester: 'Mel Tester', subsystem: 'Aero', priority: 'Normal', needed_by: null, justification: `Like this ${mark(pic, 'The hub')}`, data: {} }), JSON.stringify(items), 'draft');
  const rid = (await one(`select id from requests where id::text = $1 or request_number = $1`, [id])).id;
  assert.equal(await opens(pic), 'ada tia cee mel');
  assert.equal(await by(mel, 'has_receipt', rid, null).catch(async () => (await one(`select has_receipt($1) r`, [rid])).r), false, 'a picture in a text is no receipt');
  assert.deepEqual(await as(mel, () => all(`select 1 from attachments where request_id = $1`, [rid])), []);
  const form = (await one(`select value v from app_settings where key = 'form'`)).v;
  const said = (await one(`select describe_request_changes($1, $2, $3) t`, [{ request: { justification: 'Old' } }, { request: { justification: `New ${mark(pic, 'The hub')}` } }, form])).t;
  assert.match(said.join(), /Old → New \[picture: The hub\]/);
  await saved(mel, `insert into request_events (request_id, kind, actor_id, actor_name, changes) values ($1, 'edited', $2, 'Mel', $3)`, [rid, mel, [`Reason: "${mark(pic)}" → "${`x ${mark(pic)}`.slice(0, 30)}"`]]);
  assert.deepEqual((await one(`select changes from request_events where kind = 'edited' and request_id = $1`, [rid])).changes, ['Reason: "[picture]" → "x [picture]"']);
});
await test('a comment: on an order, a part and an event; deleted, its picture can\'t be opened', async () => {
  const id = await order(mel, 'Submitted');
  const pic = await put(lea);
  const c = await by(lea, 'os_add_comment', 'request', id, `Here ${mark(pic)}`);
  assert.equal(await opens(pic), TEAM);
  await by(lea, 'os_delete_comment', c);
  assert.equal(await opens(pic), '');
  const part = (await saved(ada, `insert into inventory_items (sku, name) values ('P-1', 'Bolt') returning id`)).id;
  const p2 = await put(lea);
  await by(lea, 'os_add_comment', 'part', part, mark(p2));
  assert.equal(await opens(p2), TEAM);
});
await test('a sponsor: only who may see Sponsors; the card\'s texts and its notes', async () => {
  const card = (await saved(tia, `insert into sponsor_cards (name, stage, season) values ('Example Co', (select value -> 'stages' -> 0 ->> 'key' from app_settings where key = 'sponsors'), $1) returning id`, [season])).id;
  const [a, b] = [await put(tia), await put(ada)];
  await saved(tia, `update sponsor_cards set playbook = $2 where id = $1`, [card, mark(a)]);
  await by(ada, 'add_sponsor_comment', card, `They sent ${mark(b, 'Their logo')}`);
  const readers = [];
  for (const [n, uid] of Object.entries(everyone)) if (uid && (await as(uid, () => all(`select 1 from sponsor_cards`))).length) readers.push(n);
  assert.ok(readers.length && !readers.includes('mel') && !readers.includes('gus'), readers.join());
  assert.equal(await opens(a), readers.join(' '));
  assert.equal(await opens(b), readers.join(' '));
  assert.ok((await all(`select payload::text t from notification_outbox`)).every((r) => !/picture:[0-9a-f]/.test(r.t)));
});
await test('Finances\' notes for a season: only who may see Finances', async () => {
  const pic = await put(tia);
  await saved(tia, `insert into finance_seasons (season, notes) values ('EX', $1)`, [`Plan ${mark(pic)}`]);
  const readers = [];
  for (const [n, uid] of Object.entries(everyone)) if (uid && (await as(uid, () => all(`select 1 from finance_seasons where season = 'EX'`))).length) readers.push(n);
  assert.ok(readers.includes('tia') && !readers.includes('mel'), readers.join());
  assert.equal(await opens(pic), readers.join(' '));
});
await test('an event: who it\'s for, also someone who came in with its link; its lesson, comments, schedule, shifts and poll', async () => {
  const seesAll = [];
  for (const [n, uid] of Object.entries(everyone)) if (uid && (await as(uid, async () => (await one(`select ev_sees_all() r`)).r).catch(() => false))) seesAll.push(n);
  const people = (...more) => Object.keys(everyone).filter((n) => seesAll.includes(n) || more.includes(n)).join(' ');
  const [notes, lesson, said, sched, shift, poll] = [await put(lea), await put(lea), await put(lea), await put(lea), await put(lea), await put(lea)];
  const ev = (await saved(lea, `insert into ev_events (title, starts_at, notes, host_id, created_by, invite, questions) values ('Build day', now(), $1, $2, $2, '{}', '[]') returning id`, [mark(notes), lea])).id;
  assert.equal(await opens(notes), people('lea'));
  await db.query(`insert into ev_invitees (event_id, user_id) values ($1, $2)`, [ev, mel]);   // what joining with the link does too
  await saved(lea, `update ev_events set lesson = $2 where id = $1`, [ev, mark(lesson)]);
  await by(lea, 'os_add_comment', 'event', ev, mark(said));
  for (const p of [notes, lesson, said]) assert.equal(await opens(p), people('lea', 'mel'));
  const s = (await saved(lea, `insert into ev_schedules (title, notes, host_id, created_by, status) values ('Shop hours', $1, $2, $2, 'draft') returning id`, [mark(sched), lea])).id;
  await db.query(`insert into ev_schedule_invitees (schedule_id, user_id) values ($1, $2)`, [s, mel]);
  await saved(lea, `insert into ev_events (kind, schedule_id, title, starts_at, ends_at, notes, host_id, created_by, invite, questions) values ('shift', $1, 'Shift', now(), now() + interval '1 hour', $2, $3, $3, '{}', '[]') returning id`, [s, mark(shift), lea]);
  assert.equal(await opens(sched), people('lea'), 'a draft schedule');
  assert.equal(await opens(shift), people('lea'));
  await db.query(`update ev_schedules set status = 'published' where id = $1`, [s]);
  assert.equal(await opens(sched), people('lea', 'mel'));
  assert.equal(await opens(shift), people('lea', 'mel'));
  const p = (await saved(lea, `insert into ev_polls (title, notes, host_id, created_by, dates) values ('When?', $1, $2, $2, array[current_date + 1]) returning id`, [mark(poll), lea])).id;
  assert.equal(await opens(poll), people('lea'));
  await db.query(`insert into ev_poll_invitees (poll_id, user_id) values ($1, $2)`, [p, mel]);
  assert.equal(await opens(poll), people('lea', 'mel'));
  // deleted, nobody; put back, as before
  await by(lea, 'ev_delete_event', ev);
  assert.equal(await opens(notes), '');
  await by(lea, 'restore_deleted_record', (await one(`select id from deleted_records order by id desc limit 1`)).id);
  assert.equal(await opens(notes), people('lea', 'mel'));
  assert.equal(await opens(said), people('lea', 'mel'));
});
await test('notes for a role: whoever wrote them, whoever has the role, Admins', async () => {
  const [a, b] = [await put(tia), await put(tia)];
  const note = JSON.stringify({ unfinished: `The quote ${mark(a)}`, contacts: mark(b) });
  await by(tia, 'save_role_note', 'treasurer', null, note, null);
  assert.equal(await opens(a), 'ada tia');
  assert.equal(await opens(b), 'ada tia');
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'treasurer')`, [lea]);
  assert.equal(await opens(a), 'ada tia lea');
  await db.query(`update profile_roles set role = 'member' where user_id = $1 and not auto`, [tia]);
  assert.equal(await opens(a), 'ada tia lea', 'the writer keeps their own');
});
await test('the Help page: everyone signed in, never someone signed out', async () => {
  const pic = await put(ada);
  await saved(ada, `insert into app_settings (key, value) values ('appearance', $1) on conflict (key) do update set value = excluded.value`, [{ helpText: `Start here ${mark(pic)}`, signInMessage: mark(pic) }]);
  assert.equal(await opens(pic), 'ada tia cee lea mel gus alma');
});
await test('someone else\'s picture gives nobody anything; one I can open may be used again, also from and to Workbench', async () => {
  const card = (await saved(tia, `insert into sponsor_cards (name, stage, season, description) values ('Example Co', 'x', $1, '') returning id`, [season]).catch(() => null))?.id
    ?? (await saved(tia, `insert into sponsor_cards (name, stage, season) values ('Example Co', (select value -> 'stages' -> 0 ->> 'key' from app_settings where key = 'sponsors'), $1) returning id`, [season])).id;
  const pic = await put(tia);
  await saved(tia, `update sponsor_cards set description = $2 where id = $1`, [card, mark(pic)]);
  const before = await opens(pic);
  const id = await order(mel, 'Submitted', { justification: `Stolen ${mark(pic)}` });
  assert.equal(await opens(pic), before);
  await saved(tia, `update requests set justification = $2 where id = $1`, [id, `Stolen ${mark(pic)} and a word`]);
  assert.equal(await opens(pic), before, 'nor when someone who can open it changes other words');
  await order(tia, 'Submitted', { justification: mark(pic) });
  assert.equal(await opens(pic), TEAM);
  // to a Workbench item, and from one
  const project = (await by(ada, 'pm_save_project', null, { key: 'TPX', name: 'Example Space' })).id;
  const type = (await one(`select id from pm_types where project_id = $1 and archived_at is null order by (level = 1) desc, sort limit 1`, [project])).id;
  const make = async (uid, description) => (await by(uid, 'pm_create_item', randomUUID(), { project_id: project, type_id: type, title: 'A thing', description })).id;
  const item = await make(ada, mark(pic));
  assert.equal((await one(`select count(*)::int n from attachments where pm_item_id = $1 and picture = $2`, [item, pic])).n, 1);
  const own = randomUUID(), path = `picture/${item}/${own}.png`;
  await as(ada, () => db.query(`insert into storage.objects values ('attachments', $1, '{"mimetype": "image/png"}')`, [path]));
  await by(ada, 'pm_add_picture', 'item', item, own, path, 'a.png', 1, 'image/png');
  await order(ada, 'Draft', { justification: mark(own) });
  assert.equal((await one(`select path from os_text_pictures where picture = $1`, [own])).path, path, 'the file once');
  assert.equal((await all(`select 1 from attachments where picture = $1`, [own])).length, 1, 'Workbench\'s own line stays');
});
await test('a picture that was never saved is cleared after 30 days, by whoever added it; one a deleted event still has isn\'t', async () => {
  const [never, fresh, out, kept] = [await put(lea), await put(lea), await put(lea), await put(lea)];
  const id = await order(lea, 'Submitted', { justification: mark(out) });
  await saved(lea, `update requests set justification = '' where id = $1`, [id]);
  const ev = (await saved(lea, `insert into ev_events (title, starts_at, notes, host_id, created_by, invite, questions) values ('Old day', now(), $1, $2, $2, '{}', '[]') returning id`, [mark(kept), lea])).id;
  await by(lea, 'ev_delete_event', ev);
  await db.query(`update os_text_pictures set created_at = now() - interval '31 days' where picture <> $1`, [fresh]);
  assert.deepEqual(await by(mel, 'os_unused_pictures'), []);
  const paths = await by(lea, 'os_unused_pictures');
  assert.deepEqual([...paths].sort(), [never, out].map((p) => `mine/${lea}/${p}.png`).sort());
  for (const p of paths) await as(lea, () => db.query(`delete from storage.objects where name = $1`, [p]));
  await as(lea, () => db.query(`delete from storage.objects where name = $1`, [`mine/${lea}/${fresh}.png`]));
  assert.equal((await all(`select 1 from storage.objects`)).length, 2, 'one that is listed stays, whoever asks');
});

await test('someone\'s connected AI opens no picture, also one its person can; it reads what it shows', async () => {
  const pic = await put(mel);
  const id = await order(mel, 'Submitted', { justification: `Like ${mark(pic, 'The hub')}` });
  const files = (claims) => as(mel, () => all(`select 1 from storage.objects`), claims);
  assert.equal((await files('')).length, 1);
  assert.equal((await files(JSON.stringify({ sub: mel, client_id: 'example-ai' }))).length, 0);
  assert.equal((await one(`select os_picture_words(justification) w from requests where id = $1`, [id])).w, 'Like [picture: The hub]');
  assert.match((await one(`select pg_get_functiondef('public.ai_run(text, jsonb)'::regprocedure) d`)).d, /os_picture_words\(v::text\)/, 'everything it reads goes through that');
});

// ---- what was there before ------------------------------------------------------------------------------------------
await test('Build requests from before keep every picture, caption, size and order; only the question moves to the description', async () => {
  const old = await freshDb({ upTo: 163 });
  const q = async (sql, p = []) => (await old.query(sql, p)).rows;
  await old.exec(`select set_config('request.jwt.claim.sub', '${ada}', false)`);
  await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'old@ufl.edu', '{"full_name": "Ada Tester"}')`, [ada]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'admin') on conflict do nothing`, [ada]);
  const call = async (fn, ...a) => (await q(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) r`, a))[0].r;
  const S = (await call('pm_save_project', null, { key: 'MAKE', name: 'Build', template_id: (await q(`select id from pm_templates where name = 'Build (3D prints)'`))[0].id })).id;
  const print = (await q(`select id from pm_types where project_id = $1 and name = '3D print'`, [S]))[0].id;
  const jet = (await call('pm_add_process', S, { name: 'Example process', copy_from: print })).id;
  // one of them needs its pictures, and asks for no description
  await q(`update pm_layouts set sections = '[{"title": "", "fields": [{"key": "cf.how_many_2"}, {"key": "cf.pictures_2", "required": true}, {"key": "cf.color_2"}]}]' where type_id = $1 and kind = 'create'`, [jet]);
  const id = (await call('pm_create_item', randomUUID(), { project_id: S, type_id: print, title: 'Bracket', due_date: '2027-02-01', description: 'Holds a sensor', custom: { how_many: 1, material: 'PLA' } })).id;
  for (const [name, width] of [['a.png', 240], ['b.png', null]]) await call('pm_add_file', id, 'pictures', `item/${id}/${name}`, name, 10, 'image/png', `Caption ${name}`, width);
  const inText = randomUUID();
  await call('pm_add_picture', 'item', id, inText, `picture/${id}/${inText}.png`, 'c.png', 1, 'image/png');
  const now = async () => ({ files: await q(`select * from attachments order by id`), items: await q(`select * from pm_items order by id`), fields: await q(`select * from pm_fields order by id`),
    others: await q(`select * from pm_layouts where kind <> 'create' or type_id not in ($1, $2) order by id`, [print, jet]) });
  const before = await now();
  const layout = async (t) => (await q(`select sections from pm_layouts where type_id = $1 and kind = 'create'`, [t]))[0].sections[0].fields;
  const [was, wasJet] = [await layout(print), await layout(jet)];
  await old.exec(readFileSync(new URL('../supabase/migrations/164_pictures_everywhere.sql', import.meta.url), 'utf8'));
  assert.deepEqual(await now(), before, 'nothing else changed');
  assert.deepEqual(await layout(print), was.filter((f) => f.key !== 'cf.pictures').map((f) => (f.key === 'description' ? { ...f, picture: 'optional' } : f)));
  assert.deepEqual(await layout(jet), wasJet.map((f) => (f.key === 'cf.pictures_2' ? { key: 'description', label: 'Description', hint: '', picture: 'required' } : f)));
  await assert.rejects(call('pm_create_item', randomUUID(), { project_id: S, type_id: jet, title: 'x' }), /needs a picture: paste one into "Description"/);
  assert.deepEqual(await q(`select 1 from os_text_pictures`), [], 'no picture moved');
  await old.close();
});

await db.close();
console.log(`${passed} passed`);
