/**
 * Pictures in Workbench's texts (migration 156): who can open one, asked the way Supabase Storage asks (its own rules, taken from
 * supabase/restore/post_restore.sql), and that a picture reads as words wherever it can't show.
 *
 *   node tests/textPictures.test.mjs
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
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const ada = await person('Ada', 'member', 'admin'), lea = await person('Lea', 'member'), mel = await person('Mel', 'member'), out = await person('Otto', 'member');
const gus = await person('Gus', 'guest'), alma = await person('Alma', 'alumni'), fay = await person('Fay', 'member');
const everyone = { ada, lea, mel, out, gus, alma, fay, nobody: null };

// Supabase's file list, with the site's own rules on it.
await db.exec(`create schema if not exists storage; create table storage.objects (bucket_id text, name text, metadata jsonb, unique (bucket_id, name));
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  alter table storage.objects enable row level security; grant usage on schema storage to authenticated, anon; grant select, insert, delete on storage.objects to authenticated, anon;`);
await db.exec(readFileSync(new URL('../supabase/restore/post_restore.sql', import.meta.url), 'utf8').match(/do \$storage\$[\s\S]*?\$storage\$;/)[0]);

const space = async (key, extra = {}) => {
  const id = (await by(ada, 'pm_save_project', null, { key, name: `Space ${key}` })).id;
  await by(ada, 'pm_save_project', id, { lead_id: lea, ...extra });
  return id;
};
await db.exec('begin');
const [open, secret] = [await space('TPO'), await space('TPS')];
await db.exec('commit');
await db.exec('begin');
await by(ada, 'pm_save_project', secret, { visibility: 'private' });
const roleOf = async (project, key) => (await one(`select id from pm_roles where project_id = $1 and key = $2`, [project, key])).id;
await db.query(`insert into pm_members (project_id, user_id, role_id) values ($1, $2, $3), ($1, $4, $3), ($1, $5, $3)`, [secret, mel, await roleOf(secret, 'contributor'), fay, lea]);
await db.query(`update pm_projects set team_role_id = $2 where id = $1`, [open, await roleOf(open, 'contributor')]);
await db.exec('commit');

const mark = (id, alt = '', size = ' 320x200') => `![${alt}](picture:${id}${size})`;
const makeItem = async (uid, project, extra = {}) => (await by(uid, 'pm_create_item', randomUUID(), { project_id: project, title: 'A thing to do',
  type_id: (await one(`select id from pm_types where project_id = $1 and archived_at is null order by (level = 1) desc, sort limit 1`, [project])).id, ...extra })).id;
/** As the page does it: the file first, then its row. */
async function put(uid, kind, owner, { pic = randomUUID(), mime = 'image/png', says = mime, path = `${kind === 'item' ? 'picture' : 'space'}/${owner}/${pic}.png` } = {}) {
  await as(uid, () => db.query(`insert into storage.objects values ('attachments', $1, $2)`, [path, { mimetype: mime }]));
  await by(uid, 'pm_add_picture', kind, owner, pic, path, 'Photo.png', 1234, says);
  return pic;
}
const edit = async (uid, id, p) => by(uid, 'pm_update_item', id, (await one(`select version from pm_items where id = $1`, [id])).version, p);
/** Whose files storage would hand over for this picture, looked for by its file. */
async function opens(pic) {
  const paths = (await all(`select distinct path from attachments where picture = $1`, [pic])).map((r) => r.path);
  const can = [];
  for (const [name, uid] of Object.entries(everyone)) {
    const files = await as(uid, () => all(`select 1 from storage.objects where name = any($1)`, [paths])).catch(() => []);
    const rows = await as(uid, () => all(`select 1 from attachments where picture = $1`, [pic])).catch(() => []);
    assert.equal(!!files.length, !!rows.length, `${name}: the list and the file agree`);
    if (files.length) can.push(name);
  }
  return can.join(' ');
}

console.log('Pictures in texts');
await test('in an open Space: people on the team open it; guests, alumni and visitors never', async () => {
  const id = await makeItem(mel, open);
  const pic = await put(mel, 'item', id);
  await by(mel, 'pm_comment', id, `Look ${mark(pic)}`, []);
  assert.equal(await opens(pic), 'ada lea mel out fay');
});
await test('in a private Space: only its people, and no longer once they left', async () => {
  const id = await makeItem(mel, secret);
  const pic = await put(fay, 'item', id);
  await edit(lea, id, { description: mark(pic, 'The pack') });
  assert.equal(await opens(pic), 'ada lea mel fay');
  await db.query(`delete from pm_members where user_id = $1 and project_id = $2`, [mel, secret]);
  await db.query(`delete from profile_roles where user_id = $1`, [fay]);
  assert.equal(await opens(pic), 'ada lea', 'taken off the Space, and off the team, though Fay added it');
});
await test('someone else\'s picture pasted into my item gives nobody anything', async () => {
  const pic = await put(mel, 'item', await makeItem(mel, secret));
  const mine = await makeItem(out, open, { description: `Stolen ${mark(pic)}` });
  await by(out, 'pm_comment', mine, mark(pic), []);
  assert.equal((await all(`select 1 from attachments where pm_item_id = $1`, [mine])).length, 0);
  assert.equal(await opens(pic), 'ada lea mel fay');
  // and somebody who may see it, changing other words of that item later, doesn't hand it over either
  await edit(lea, mine, { description: `Stolen ${mark(pic)} indeed` });
  assert.equal(await opens(pic), 'ada lea mel fay');
});
await test('a copy by someone who can open it has the picture too: the file once, and each item keeps its own', async () => {
  const first = await makeItem(mel, open);
  const pic = await put(mel, 'item', first);
  const text = `As built ${mark(pic)}`;
  await edit(mel, first, { description: text });
  const copy = await makeItem(out, open, { description: text });
  assert.equal((await all(`select 1 from attachments where picture = $1`, [pic])).length, 2);
  await by(ada, 'pm_delete_item', first, false);
  assert.equal((await one(`select count(*)::int n from attachments where pm_item_id = $1`, [copy])).n, 1);
  assert.equal(await opens(pic), 'ada lea mel out fay');
});
await test('an item moved to a private Space takes its pictures with it', async () => {
  const id = await makeItem(lea, open);
  const pic = await put(lea, 'item', id);
  const early = await put(lea, 'space', open);   // added in the New item window
  await edit(lea, id, { description: mark(pic), acceptance: mark(early) });
  assert.equal(await opens(early), 'ada lea mel out fay');
  await by(ada, 'pm_move_item', id, { project_id: secret, type_id: (await one(`select id from pm_types where project_id = $1 and archived_at is null order by (level = 1) desc, sort limit 1`, [secret])).id });
  assert.equal(await opens(pic), 'ada lea mel fay');
  assert.equal(await opens(early), 'ada lea mel fay', 'nothing of it stays behind in the old Space');
});
await test('a Space\'s own texts and the starting text of a kind of work', async () => {
  const pic = await put(lea, 'space', open);
  const type = (await one(`select id, name from pm_types where project_id = $1 and archived_at is null order by (level = 1) desc, sort limit 1`, [open]));
  await by(lea, 'pm_save_type', open, type.id, { name: type.name, defaults: { description: `Like this: ${mark(pic)}` } });
  const id = await makeItem(lea, open, { description: `Like this: ${mark(pic)}` });
  assert.deepEqual((await all(`select pm_item_id, pm_project_id from attachments where picture = $1 order by pm_item_id nulls first`, [pic])), [{ pm_item_id: null, pm_project_id: open }, { pm_item_id: id, pm_project_id: null }]);
  await by(lea, 'pm_post_space_update', open, 'on_track', `Done ${mark(pic)}`);
  await by(lea, 'pm_save_project', open, { description: `About ${mark(await put(lea, 'space', open))}` });
  await assert.rejects(put(gus, 'space', open), /row-level security/);
});
await test('who may add one: whoever may comment, not on an archived item, and only a real picture', async () => {
  const id = await makeItem(lea, open);
  await db.query(`update pm_projects set team_role_id = null where id = $1`, [open]);
  await assert.rejects(put(out, 'item', id), /row-level security/, 'only looking');
  await db.query(`update pm_projects set team_role_id = $2 where id = $1`, [open, (await one(`insert into pm_roles (project_id, key, name, caps) values ($1, 'talker', 'Talker', '{view,comment}') returning id`, [open])).id]);
  const pic = await put(out, 'item', id);
  await assert.rejects(by(out, 'add_attachment', 'item', id, null, 'https://example.com', '', null, '', ''), /can't add files/, 'still not a file of the item');
  assert.equal(await by(out, 'pm_add_picture', 'item', id, pic, `picture/${id}/${pic}.png`, 'Photo.png', 1234, 'image/png'), (await one(`select id from attachments where picture = $1`, [pic])).id, 'sent twice is one');
  await assert.rejects(by(mel, 'pm_add_picture', 'item', id, pic, `picture/${id}/${pic}.png`, 'x', 1, 'image/png'), /already there/);
  await assert.rejects(put(out, 'item', id, { mime: 'image/svg+xml', says: 'image/png' }), /isn't a picture/, 'storage says what it is');
  await assert.rejects(by(out, 'pm_add_picture', 'item', id, randomUUID(), `picture/${id}/${pic}.png`, 'x', 1, 'image/png'), /wrong place/);
  const none = randomUUID();
  await assert.rejects(by(out, 'pm_add_picture', 'item', id, none, `picture/${id}/${none}.png`, 'x', 1, 'image/png'), /didn't arrive/);
  await db.query(`update pm_items set archived_at = now() where id = $1`, [id]);
  await assert.rejects(put(out, 'item', id), /row-level security/);
  assert.equal(await opens(pic), 'ada lea mel out fay', 'an archived item still shows it');
});
await test('Recently deleted: put back, the item has its pictures; meanwhile nobody can open or delete the file', async () => {
  const id = await makeItem(lea, open);
  const pic = await put(lea, 'item', id);
  const path = `picture/${id}/${pic}.png`;
  await edit(lea, id, { description: mark(pic) });
  await by(ada, 'pm_delete_item', id, false);
  for (const uid of [ada, lea, mel]) {
    assert.equal((await as(uid, () => all(`select 1 from storage.objects`))).length, 0);
    await as(uid, () => db.query(`delete from storage.objects where name = $1`, [path]));
  }
  await by(ada, 'restore_deleted_record', (await one(`select id from deleted_records order by id desc limit 1`)).id);
  assert.equal(await opens(pic), 'ada lea mel out fay');
});
await test('taking one out of the text keeps it (Undo works); removing it for good asks first whether it is used', async () => {
  const id = await makeItem(lea, open);
  const pic = await put(lea, 'item', id);
  const row = (await one(`select id from attachments where picture = $1`, [pic])).id;
  await by(lea, 'pm_comment', id, mark(pic), []);
  const comment = (await one(`select id from pm_comments where item_id = $1`, [id])).id;
  await assert.rejects(by(lea, 'pm_remove_picture', row), /in the text again/);
  await by(lea, 'pm_edit_comment', comment, 'No picture');
  assert.equal(await opens(pic), 'ada lea mel out fay');
  await by(lea, 'pm_edit_comment', comment, mark(pic));
  await by(lea, 'pm_edit_comment', comment, null);
  await assert.rejects(by(ada, 'pm_remove_picture', row), /last day/, 'somebody else may still be writing with it');
  await assert.rejects(by(gus, 'pm_remove_picture', row), /doesn't exist/);
  const path = await by(lea, 'pm_remove_picture', row);
  assert.equal(path, `picture/${id}/${pic}.png`);
  await as(lea, () => db.query(`delete from storage.objects where name = $1`, [path]));
  assert.equal((await all(`select 1 from storage.objects`)).length, 0);
});

await test('as words: notices, emails, search, mentions and an AI, which keeps the pictures it reads', async () => {
  const id = await makeItem(lea, open, { owner_id: lea });
  const [a, b] = [await put(mel, 'item', id), await put(mel, 'item', id)];
  await edit(lea, id, { description: `Weld here ${mark(a, 'Left bracket')} then ${mark(b)}` });
  await by(mel, 'pm_comment', id, `${'x'.repeat(280)} ${mark(a, 'Left bracket')}`, []);   // the notice cuts it off in the middle
  await by(mel, 'pm_comment', id, mark(b), []);
  const said = await all(`select body as t from pm_notifications union all select payload::text from notification_outbox`);
  assert.ok(said.length && said.every((r) => !/picture:[0-9a-f]/.test(r.t)), JSON.stringify(said));
  assert.ok(said.some((r) => /\[picture\]/.test(r.t)));
  const found = async (q) => (await as(lea, () => all(`select place, words from pm_find_text($1, null)`, [q])));
  assert.deepEqual(await found('left brack'), [{ place: 'the description', words: 'Weld here [picture: Left bracket] then [picture]' }]);
  assert.deepEqual(await found(a.slice(0, 8)), []);
  const words = async (t) => (await one(`select os_plain_text($1) t`, [t])).t;
  assert.equal(await words(`**A** ${mark(a, 'B')}${mark(b)} [c](https://x.y) ![d](https://e.f/g.png)`), 'A [picture: B][picture] c !d');
  assert.equal(await words(`A ${mark(a, 'B').slice(0, 25)}`), 'A [picture]');
  assert.equal(await words('No ![ picture] here'), 'No ![ picture] here');
  // an AI writes back the text it read
  const back = async (now, was) => (await one(`select os_pictures_back($1, $2) t`, [now, was])).t;
  const was = `One ${mark(a)} two ${mark(b)} three ${mark(a, 'B')}`;
  assert.equal(await back('1 [picture] 2 [picture] 3 [picture: B]', was), was.replace('One', '1').replace('two', '2').replace('three', '3'));
  assert.equal(await back('Only [picture: B]', was), `Only ${mark(a, 'B')}`);
  assert.equal(await back('[picture: other]', was), '[picture: other]');
});

await db.close();
console.log(`${passed} passed`);
