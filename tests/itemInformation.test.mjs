/**
 * What people write in a work item can be found again, only by people who may see it (migration 134): search in descriptions, comments,
 * steps, files and paths; comments kept at the top; folder paths; names for files; the counts on a card.
 *
 *   node tests/itemInformation.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack || err.message).split('\n').slice(0, 12).join('\n    ')}`);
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
  }
}
const call = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const all = async (sql, params = []) => (await db.query(sql, params)).rows;
const refused = (re, uid, fn, ...args) => assert.rejects(by(uid, fn, ...args), re);

let n = 0;
async function person(email, name, roles = ['member']) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const ana = await person('ii-ana@ufl.edu', 'Ana Li');
const ben = await person('ii-ben@ufl.edu', 'Ben Ortiz');
const out = await person('ii-out@ufl.edu', 'Oscar Out');
const guest = await person('ii-guest@ufl.edu', 'Gus Guest', ['guest']);
const admin = await person('ii-admin@ufl.edu', 'Ada Admin', ['member', 'admin']);
const gone = await person('ii-gone@ufl.edu', 'Gia Gone', []);

const div = (await one(`insert into org_divisions (name) values ('Mechanical') returning id`)).id;
const space = async (name, who) => {
  const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [div, name])).id;
  for (const u of who) await db.query(`insert into person_org (user_id, division_id, subsystem_id) values ($1, $2, $3)`, [u, div, sub]);
  return { sub, ...(await one(`select id, key from pm_projects where subsystem_id = $1`, [sub])) };
};
const open = await space('Chassis', [ana, ben]);
const hid = await space('Secretwork', [ana]);
await db.query(`update pm_projects set visibility = 'private' where id = $1`, [hid.id]);
const task = async (s) => (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [s.id])).id;
const make = async (s, title, extra = {}) => by(ana, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await task(s), title, ...extra });
const comment = async (item, body) => {
  await by(ana, 'pm_comment', item.id, body, []);
  return (await one(`select id from pm_comments where item_id = $1 order by created_at desc, id desc limit 1`, [item.id])).id;
};
const file = (item, name, label = '') => by(ana, 'add_attachment', 'item', item.id, `item/${item.id}/x-${name}`, null, name, 10, 'image/png', label);

/** The same words everywhere, in an open Space and in a private one. */
const fill = async (s) => {
  const item = await make(s, 'Plain title', { description: 'A **zdesc** word', acceptance: 'It is zdone', checklist: ['Do the zstep', 'Second'] });
  await comment(item, 'Measured 52.4 C, zcomment');
  await by(ana, 'pm_update_item', item.id, null, { blocked: true, blocked_reason: 'Alex until Friday zwait' });
  await file(item, 'zphoto.png', 'A picture');
  await by(ana, 'pm_add_path', item.id, 'C:\\Team\\Car Five\\Zpath', '');
  await by(ana, 'pm_add_resource', { item_id: item.id, url: 'https://example.com/zlink', title: 'A shop' });
  return item;
};
const a = await fill(open);
const b = await fill(hid);
const WORDS = { zdesc: 'the description', zdone: '"done means"', zstep: 'the checklist', zcomment: 'a comment', zwait: 'what it\'s waiting on', zphoto: 'a file', zpath: 'a folder path', zlink: 'a link' };
const keys = (r) => r.items.map((i) => i.key).sort();

await test('search finds what is written in every part of an item, and says where', async () => {
  for (const [w, place] of Object.entries(WORDS)) {
    const r = await by(ben, 'pm_search', { q: w });
    assert.deepEqual([r.total, ...keys(r)], [1, a.key], w);
    assert.equal(r.items[0].found.in, place, w);
    assert.ok(r.items[0].found.text.toLowerCase().includes(w), w);
    const top = (await by(ben, 'search_everything', w, 5)).filter((x) => x.kind === 'item');
    assert.deepEqual(top.map((x) => x.id), [a.key], w);
    assert.ok(top[0].sub.startsWith(`In ${place}: `), top[0].sub);
  }
  assert.deepEqual(keys(await by(ana, 'pm_search', { q: 'zcomment' })), [a.key, b.key].sort());
  const title = await by(ben, 'pm_search', { q: 'plain TITLE' });
  assert.equal(title.items[0].found, null);
  assert.equal((await by(ben, 'pm_search', { q: 'zdesc' })).items[0].found.text, 'A zdesc word');   // no ** in it
});

await test('someone who can\'t open a Space gets no hit, no count and no words from it, in either search or the function itself', async () => {
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [open.id]);
  for (const uid of [out, guest, gone]) for (const w of [...Object.keys(WORDS), 'plain title', hid.key]) {
    if (uid === out) assert.deepEqual(await by(uid, 'pm_search', { q: w }), { total: 0, items: [] }, w);
    else await assert.rejects(by(uid, 'pm_search', { q: w }));
    assert.deepEqual((await by(uid, 'search_everything', w, 20)).filter((x) => x.kind !== 'person'), [], w);
    assert.equal((await as(uid, () => all(`select * from pm_find_text($1, null)`, [w]))).length, 0, w);
    assert.equal((await as(uid, () => all(`select * from pm_find_text($1, $2)`, [w, hid.id]))).length, 0, w);
  }
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [open.id]);
  for (const w of Object.keys(WORDS)) {
    assert.deepEqual(keys(await by(ben, 'pm_search', { q: w })), [a.key], w);
    assert.equal((await by(ben, 'pm_search', { q: w, project: hid.id })).total, 0, w);
    assert.equal((await as(ben, () => all(`select * from pm_find_text($1, null)`, [w]))).length, 1, w);
  }
  await assert.rejects(as(null, () => all(`select * from pm_find_text('zcomment', null)`)));
  assert.equal((await by(admin, 'pm_search', { q: 'zcomment' })).total, 2);
});

await test('a removed comment, step, file or link is not found, nor an old "waiting on"', async () => {
  const x = await make(open, 'Things that go');
  const c = await comment(x, 'gonecomment here');
  await by(ana, 'pm_keep_comment', c, true);
  assert.equal((await by(ben, 'pm_search', { q: 'gonecomment' })).items[0].found.in, 'Results & decisions');
  await by(ana, 'pm_edit_comment', c, 'changed to othercomment');
  assert.equal((await by(ben, 'pm_search', { q: 'gonecomment' })).total, 0);
  await by(ana, 'pm_edit_comment', c, null);
  assert.equal((await by(ben, 'pm_search', { q: 'othercomment' })).total, 0);
  const f = await file(x, 'gonefile.png');
  await by(ana, 'delete_attachment', f);
  assert.equal((await by(ben, 'pm_search', { q: 'gonefile' })).total, 0);
  const r = await by(ana, 'pm_add_resource', { item_id: x.id, url: 'https://example.com/gonelink', title: 'Shop' });
  await by(ana, 'pm_remove_resource_link', (await one(`select id from pm_resource_links where resource_id = $1`, [r.id])).id);
  assert.equal((await by(ben, 'pm_search', { q: 'gonelink' })).total, 0);
  await by(ana, 'pm_update_item', x.id, null, { blocked: true, blocked_reason: 'gonewait' });
  await by(ana, 'pm_update_item', x.id, null, { blocked: false, blocked_reason: '' });
  assert.equal((await by(ben, 'pm_search', { q: 'gonewait' })).total, 0);
});

await test('an item that moves to a private Space takes its words along', async () => {
  const x = await make(open, 'Moves away');
  await comment(x, 'movingword');
  assert.equal((await by(ben, 'pm_search', { q: 'movingword' })).total, 1);
  await by(ana, 'pm_move_item', x.id, { project_id: hid.id, type_id: await task(hid) });
  assert.equal((await by(ben, 'pm_search', { q: 'movingword' })).total, 0);
  assert.equal((await by(ben, 'search_everything', 'movingword', 5)).length, 0);
  assert.equal((await by(ana, 'pm_search', { q: 'movingword' })).total, 1);
});

await test('% _ and \\ are ordinary characters, one letter only looks in titles, and a filter still applies', async () => {
  const x = await make(open, 'Odd signs');
  await comment(x, 'torque 50%_max');
  assert.deepEqual(keys(await by(ben, 'pm_search', { q: '50%_' })), [x.key]);
  assert.equal((await by(ben, 'pm_search', { q: '5%m' })).total, 0);
  assert.equal((await by(ben, 'pm_search', { q: 'Car Five\\' })).total, 1);
  assert.equal((await by(ben, 'pm_search', { q: '%' })).total, 0);
  assert.equal((await by(ben, 'pm_search', { q: '50%_', filter: { f: 'category', v: 'done' } })).total, 0);
  assert.deepEqual((await by(ben, 'pm_search', { q: 'nothing like this' })), { total: 0, items: [] });
  assert.equal((await as(ben, () => all(`select words from pm_find_text('zlast', null)`))).length, 0);
  const long = await make(open, 'Long one');
  await comment(long, `${'before '.repeat(40)}needleword ${'after '.repeat(60)}`);
  const text = (await by(ben, 'pm_search', { q: 'needleword' })).items[0].found.text;
  assert.ok(text.includes('needleword') && text.length < 120 && text.startsWith('…') && text.endsWith('…'), text);
});

await test('a text field\'s value is found under its name; people\'s ids aren\'t', async () => {
  await db.query(`insert into pm_fields (project_id, key, name, type) values ($1, 'mass', 'Mass note', 'text'), ($1, 'who', 'Checked by', 'user')`, [open.id]);
  const x = await make(open, 'Has fields');
  await by(ana, 'pm_update_item', x.id, null, { custom: { mass: 'zfieldvalue', who: ben } });
  assert.equal((await by(ben, 'pm_search', { q: 'zfieldvalue' })).items[0].found.in, 'Mass note');
  assert.equal((await by(ben, 'pm_search', { q: ben })).total, 0);
});

await test('each item has its number of steps and comments, without removed ones', async () => {
  const x = await make(open, 'Counted', { checklist: ['One', 'Two', 'Three'] });
  const step = (await one(`select id from pm_checklist where item_id = $1 order by sort limit 1`, [x.id])).id;
  await by(ana, 'pm_tick_check', x.id, step, true);
  await comment(x, 'first');
  await by(ana, 'pm_edit_comment', await comment(x, 'second'), null);
  const i = (await by(ben, 'pm_search', { q: 'Counted' })).items[0];
  assert.deepEqual([i.steps, i.steps_done, i.comments, i.children, i.found], [3, 1, 1, 0, null]);
});

await test('keeping a comment: people who can change the item; not outsiders, guests, or on removed comments and archived items', async () => {
  const x = await make(open, 'Kept');
  const c = await comment(x, 'We use nickel');
  await refused(/Only people who can change/, out, 'pm_keep_comment', c, true);
  await assert.rejects(by(guest, 'pm_keep_comment', c, true));
  await assert.rejects(by(null, 'pm_keep_comment', c, true));
  const s = await comment(b, 'secret');
  await refused(/doesn't exist/, ben, 'pm_keep_comment', s, true);
  await by(ben, 'pm_keep_comment', c, true);
  await by(ben, 'pm_keep_comment', c, true);   // twice is once
  assert.equal((await one(`select kept_by from pm_comments where id = $1`, [c])).kept_by, ben);
  assert.equal((await all(`select 1 from pm_events where item_id = $1 and summary = 'Kept a comment at the top'`, [x.id])).length, 1);
  await by(ana, 'pm_edit_comment', c, 'We use nickel strip');   // changing it keeps it
  assert.ok((await one(`select kept_at from pm_comments where id = $1`, [c])).kept_at);
  await by(ana, 'pm_keep_comment', c, false);
  assert.equal((await one(`select kept_at from pm_comments where id = $1`, [c])).kept_at, null);
  const r = await comment(x, 'removed');
  await by(ana, 'pm_edit_comment', r, null);
  await refused(/doesn't exist/, ana, 'pm_keep_comment', r, true);
  await db.query(`update pm_items set archived_at = now() where id = $1`, [x.id]);
  await refused(/archived|Only people/, ana, 'pm_keep_comment', c, true);
  await assert.rejects(as(ana, () => db.query(`update pm_comments set kept_at = now() where id = $1`, [c])));
});

await test('a folder path is saved as text, once; anything else, and anyone who can\'t change the item, is refused', async () => {
  const x = await make(open, 'Paths');
  const good = ['C:\\SolarGators\\Car Five\\Battery Pack', 'd:/CAD/pack', '\\\\files\\team\\Car Five', '/Users/ana/CAD', '~/cad/pack', "C:\\Ana's & Ben\\#1 (new)"];
  for (const p of good) {
    const id = await by(ana, 'pm_add_path', x.id, ` ${p} `, '');
    assert.equal(await by(ana, 'pm_add_path', x.id, p, ''), id);
    const row = await one(`select folder, url, path, file_name from attachments where id = $1`, [id]);
    assert.deepEqual([row.folder, row.url, row.path], [p, null, null]);
    assert.ok(row.file_name && !/[\\/]/.test(row.file_name), row.file_name);
  }
  for (const p of ['', 'Battery Pack', 'javascript:alert(1)', 'https://example.com/a', 'file:///C:/x', 'data:text/html,x', 'C:', 'C:\\a<b>', 'C:\\a\nb', `C:\\${'x'.repeat(600)}`, '/etc/passwd'])
    await refused(/path/, ana, 'pm_add_path', x.id, p, '');
  for (const uid of [out, guest, null]) await assert.rejects(by(uid, 'pm_add_path', x.id, 'C:\\x', ''));
  await assert.rejects(by(ben, 'pm_add_path', b.id, 'C:\\x', ''));
  assert.equal((await as(ben, () => all(`select 1 from attachments where pm_item_id = $1`, [b.id]))).length, 0);
  await assert.rejects(db.query(`insert into attachments (pm_item_id, folder, url) values ($1, 'C:\\x', 'https://x.org')`, [x.id]));
  await assert.rejects(db.query(`insert into attachments (pm_item_id) values ($1)`, [x.id]));
  const id = await by(ana, 'pm_add_path', x.id, good[0], '');
  assert.equal(await by(ana, 'delete_attachment', id), null);
});

await test('a file can be named by whoever may change the item, and only on items', async () => {
  const x = await make(open, 'Names');
  const f = await file(x, 'IMG_2231.png');
  await by(ben, 'pm_name_file', f, 'Busbar after the test');
  assert.equal((await by(out, 'pm_search', { q: 'busbar after' })).items[0].found.in, 'a file');
  await refused(/can't change/, out, 'pm_name_file', f, 'Mine');
  await refused(/doesn't exist/, ben, 'pm_name_file', (await one(`select id from attachments where pm_item_id = $1 limit 1`, [b.id])).id, 'Mine');
  await by(ben, 'pm_name_file', f, '');
  assert.equal((await one(`select label from attachments where id = $1`, [f])).label, '');
});

await test('deleting an item and putting it back keeps its kept comments and paths', async () => {
  const x = await make(open, 'Comes back');
  await by(ana, 'pm_keep_comment', await comment(x, 'backword'), true);
  await by(ana, 'pm_add_path', x.id, 'C:\\Back', '');
  await by(admin, 'pm_delete_item', x.id, false);
  assert.equal((await by(ana, 'pm_search', { q: 'backword' })).total, 0);
  const d = (await one(`select id from deleted_records order by deleted_at desc limit 1`)).id;
  await by(admin, 'restore_deleted_record', d);
  assert.equal((await by(ana, 'pm_search', { q: 'backword' })).items[0].found.in, 'Results & decisions');
  assert.equal((await one(`select folder from attachments where pm_item_id = (select id from pm_items where title = 'Comes back')`)).folder, 'C:\\Back');
});

await test('it stays quick with 5,000 comments', async () => {
  const items = [];
  for (let k = 0; k < 40; k++) items.push((await make(open, `Bulk ${k}`)).id);
  await db.query(`insert into pm_comments (item_id, project_id, body) select ($1::uuid[])[1 + g % 40], $2, 'Comment ' || g || ' ' || repeat('the quick busbar was measured again ', 6) || case when g % 500 = 0 then 'rareword' else '' end
    from generate_series(1, 5000) g`, [items, open.id]);
  await db.exec('analyze pm_comments');
  for (const w of ['rareword', 'busbar', 'nowhereword']) {
    const t = performance.now();
    await by(ben, 'pm_search', { q: w });
    const mid = performance.now();
    await by(ben, 'search_everything', w, 5);
    const end = performance.now();
    console.log(`    ${w}: lists ${Math.round(mid - t)} ms, top search ${Math.round(end - mid)} ms`);
    assert.ok(end - t < 5000);   // (a busy computer; about 50 ms each on a quiet one)
  }
});

console.log(`${passed} passed`);
await db.close?.();
