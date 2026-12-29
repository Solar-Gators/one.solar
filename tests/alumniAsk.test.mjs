/**
 * Showing alumni an idea, and "I can help" (163): who may share, what a stranger sees and may do, the limits on the form, the
 * team's answer, what is counted, and how it ends.
 *
 *   node tests/alumniAsk.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
/** Each test runs inside a transaction that is taken back, so it starts from the same team. */
async function test(name, fn) {
  await db.exec('begin');
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 14).join('\n    ')}`);
    process.exitCode = 1;
  }
  await db.exec('rollback');
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
/** As this person, or as somebody who isn't signed in (null: the "anon" role, as on the live site). */
async function as(uid, fn) {
  await db.exec('savepoint s');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(`set role ${uid ? 'authenticated' : 'anon'}`);
  try {
    return await fn();
  } catch (err) {
    await db.exec('rollback to savepoint s');
    throw err;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r);
const refused = (uid, why, fn, ...args) => assert.rejects(by(uid, fn, ...args), why, `${fn} is refused`);

let n = 0;
async function person(name, ...roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  const alum = roles.includes('alumni');
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, alum ? `${name}@alum.example` : `${name}@ufl.edu`, { full_name: `${name} Tester`, ...(alum ? { sgaa: 'alum' } : {}) }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of alum ? ['alumni'] : ['member', ...roles]) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  if (alum) await db.query(`insert into sgaa_alumni (user_id, status, grad_year) values ($1, 'alum', 2015) on conflict (user_id) do update set status = 'alum'`, [id]);
  return id;
}
await db.exec('begin');
const ada = await person('ada', 'admin');
const cleo = await person('cleo', 'ce');
const cora = await person('cora', 'coordinator');
const sol = await person('sol', 'subsystem_lead');    // leads Solar
const bo = await person('bo', 'subsystem_lead');      // leads Battery
const mia = await person('mia');
const alma = await person('alma', 'alumni');
const division = (await one(`insert into org_divisions (name) values ('Electrical') returning id`)).id;
const sub = async (name, lead) => {
  const id = (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [division, name])).id;
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, leads) values ($1, $2, $3, true)`, [lead, division, id]);
  return id;
};
const solar = await sub('Solar', sol);
const battery = await sub('Battery', bo);
const space = (await by(ada, 'pm_save_project', null, { key: 'SOL', name: 'Array work' })).id;
const other = (await by(ada, 'pm_save_project', null, { key: 'BAT', name: 'Pack work' })).id;
const secret = (await by(ada, 'pm_save_project', null, { key: 'HUSH', name: 'Secret array', visibility: 'private' })).id;
await db.query(`update pm_projects set subsystem_id = $2, visibility = 'team' where id = $1`, [space, solar]);
await db.query(`update pm_projects set subsystem_id = $2, visibility = 'team' where id = $1`, [other, battery]);
await db.query(`update pm_projects set visibility = 'private' where id = $1`, [secret]);
const newItem = async (project, title, description = '') => by(ada, 'pm_create_item', randomUUID(),
  { project_id: project, type_id: (await one(`select id from pm_types where project_id = $1 order by sort limit 1`, [project])).id, title, description });
const item = await newItem(space, 'Folding array hinge', 'It folds flat in ten seconds. Ask mia@ufl.edu, $450 so far.');
await db.exec(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
await db.exec(`update app_settings set value = value || '{"giveUrl": "https://give.example/solar"}' where key = 'sgaa'`);

const words = { title: 'A solar array that folds itself flat', summary: 'It folds in ten seconds.', missing: 'Two titanium hinges', cost: '1,250', neededBy: '2099-03-01', why: 'More sun while charging.', kind: 'parts' };
const publish = (who = sol, it = item.id, more = {}) => by(who, 'sgaa_save_ask', it, { ...words, ...more, status: 'open' });
const hub = async (who = null) => by(who, 'sgaa_hub');
const need = async (id) => one(`select * from sgaa_needs where id = $1`, [id]);
const seen = async (id, who = null) => (await hub(who)).needs.find((x) => x.id === id);
const offer = (needId, more = {}) => ({ need: needId, kind: 'part', name: 'Pat Example', email: 'pat@example.com', detail: 'Two hinges', terms: 'gift', note: 'From my shop', ...more });
const mails = (event) => all(`select email, payload from notification_outbox where event = $1 order by id`, [event]);
const tokenOf = (mail) => mail.payload.app_path.split('/').pop();
/** Someone outside the team offers, and opens the link in the email. → the offer's row */
async function confirmed(needId, more = {}) {
  const o = offer(needId, more);
  await by(null, 'sgaa_offer', o);
  await by(null, 'sgaa_offer_link', tokenOf((await mails('sgaa_confirm')).filter((m) => m.email === o.email).at(-1)), 'yes');
  return one(`select * from sgaa_offers where email = $1 order by created_at desc, id limit 1`, [o.email]);
}

await db.exec('commit');

await test('the Inbox keeps every line it had before: each step still calls the one before it', async () => {
  const chain = async (fn, seen = []) => {
    const { prosrc } = await one(`select prosrc from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [fn]);
    const before = prosrc.match(new RegExp(`\\b(${fn.replace(/_(\d+|before_\w+)$/, '')}_(?:\\d+|before_\\w+))\\(`))?.[1];
    return before ? chain(before, [...seen, before]) : seen;
  };
  const all_ = (await all(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^(my_notice_updates|my_inbox)_(\\d+|before_\\w+)$'`)).map((r) => r.proname).sort();
  assert.deepEqual([...await chain('my_notice_updates'), ...await chain('my_inbox')].sort(), all_);
  assert.ok(all_.length >= 6 && all_.includes('my_notice_updates_before_scope'));
});

// ---- sharing ---------------------------------------------------------------------------------------------------------
console.log('Who may share, and what goes');

await test('a lead of the Space, a Chief Engineer, an Admin and an editor may; a member, a lead of another Space, an alum and a stranger may not', async () => {
  for (const who of [sol, cleo, ada, cora]) assert.equal((await by(who, 'sgaa_ask_of', item.id)).may, true);
  await db.query(`insert into pm_members (project_id, user_id, role_id) select $1, $2, id from pm_roles where project_id = $1 and 'edit' = any(caps) limit 1`, [space, mia]);
  for (const who of [bo, mia, alma]) {
    assert.equal(await by(who, 'sgaa_ask_of', item.id), null, 'the menu entry isn\'t there');
    await refused(who, /can't share this/, 'sgaa_save_ask', item.id, { ...words, status: 'open' });
    await refused(who, /can't share this/, 'sgaa_share_from_projects', null, item.id, true);
    await refused(who, /can't share this/, 'sgaa_share_from_projects', null, item.id, false);
    assert.equal(await by(who, 'sgaa_shared_from_projects', space, item.id), null);
  }
  for (const [fn, ...args] of [['sgaa_ask_of', item.id], ['sgaa_save_ask', item.id, {}], ['sgaa_share_from_projects', null, item.id, true], ['sgaa_photos_unused', []], ['sgaa_inbox']])
    await refused(null, /permission denied/, fn, ...args);
  assert.ok((await by(mia, 'pm_my_caps'))[space].includes('edit'), 'being able to edit the item isn\'t enough');
});

await test('the Space\'s own lead may, whatever their role', async () => {
  await db.query(`update pm_projects set lead_id = $2 where id = $1`, [space, mia]);
  assert.equal((await by(mia, 'sgaa_ask_of', item.id)).may, true);
  await db.query(`update pm_projects set lead_id = null where id = $1`, [space]);
});

await test('sharing is always a draft, for an Admin and in a page opened earlier too; publishing is its own step', async () => {
  const id = await by(ada, 'sgaa_share_from_projects', null, item.id, true);
  assert.deepEqual([(await need(id)).status, (await need(id)).published_at], ['draft', null]);
  assert.equal(await seen(id), undefined);
  assert.equal(await by(sol, 'sgaa_save_ask', item.id, { ...words, status: 'draft' }), id, 'the same one');
  assert.equal(await seen(id), undefined);
  await publish();
  const pub = await seen(id);
  assert.equal(pub.title, words.title);
  assert.deepEqual([pub.missing, pub.cost, pub.neededBy, pub.subsystem], ['Two titanium hinges', 1250, '2099-03-01', 'Solar']);
  assert.equal((await need(id)).published_by, sol);
  const whole = await by(ada, 'sgaa_share_from_projects', space, null, true);
  assert.equal((await need(whole)).status, 'draft', 'a whole Space too');
});

await test('nothing goes public without the idea in a sentence and what would help; a stale page doesn\'t win', async () => {
  for (const [missing, why] of [['title', /title/], ['summary', /what's cool/], ['missing', /what would help/]])
    await refused(sol, why, 'sgaa_save_ask', item.id, { ...words, [missing]: ' ', status: 'open' });
  assert.equal((await all(`select 1 from sgaa_needs`)).length, 0, 'and no draft is left behind');
  await publish();
  const { need: a } = await by(sol, 'sgaa_ask_of', item.id);
  await by(cleo, 'sgaa_save_ask', item.id, { ...words, title: 'Better title', status: 'open', seen: a.seen });
  await refused(sol, /Someone else changed this/, 'sgaa_save_ask', item.id, { ...words, status: 'open', seen: a.seen });
  await refused(sol, /wasn't uploaded/, 'sgaa_save_ask', item.id, { ...words, status: 'open', photo: 'https://evil.example/x.jpg' });
});

await test('a private Space: only somebody who may edit there, and it is never named', async () => {
  const hush = await newItem(secret, 'Quiet thing');
  assert.equal(await by(cleo, 'sgaa_ask_of', hush.id), null);
  await refused(cora, /can't see it/, 'sgaa_save_ask', hush.id, { ...words, status: 'open' });
  const id = await publish(ada, hush.id);
  assert.equal((await seen(id)).project, undefined);
  assert.ok(!JSON.stringify(await hub()).includes('Secret array'));
});

await test('a stranger gets the words of the page and nothing else: no names, addresses, item, files, orders or comments', async () => {
  await by(mia, 'pm_comment', item.id, 'Comment about the hinge', []);
  const id = await publish();
  const text = JSON.stringify(await hub());
  for (const gone of ['ufl.edu', 'Tester', item.key, 'Comment about', '$450', item.id, space, sol]) assert.ok(!text.includes(gone), `"${gone}" isn't there`);
  assert.deepEqual(Object.keys(await seen(id)).sort(), ['arrivedMoney', 'arrivedOther', 'blocker', 'body', 'contactId', 'cost', 'fallback', 'id', 'kind', 'metAt', 'metNote', 'missing',
    'neededBy', 'outcome', 'photo', 'publishedAt', 'quantity', 'status', 'subsystem', 'summary', 'title', 'urgency', 'why']);
  for (const t of ['sgaa_needs', 'sgaa_updates', 'sgaa_update_images', 'sgaa_events', 'sgaa_offers']) await assert.rejects(as(null, () => all(`select * from ${t}`)), /permission denied/, t);
  assert.equal((await as(alma, () => all(`select * from sgaa_needs`))).length, 0, 'an alum reads the page, not the table');
  assert.equal((await as(mia, () => all(`select * from sgaa_needs`))).length, 1);
});

await test('an update is signed with a name or with nothing, never an email address', async () => {
  await db.query(`update profiles set full_name = '' where id = $1`, [cora]);
  const id = await by(cora, 'sgaa_save_update', null, { title: 'News', published: true });
  assert.equal((await hub()).updates[0].author, '');
  await db.query(`update sgaa_updates set author_name = 'cora@ufl.edu' where id = $1`, [id]);
  for (const who of [null, alma, ada]) assert.equal((await hub(who)).updates[0].author, '');
});

// ---- taking it down ----------------------------------------------------------------------------------------------------
console.log('Archived, deleted, and photos');

const told = async (who) => (await by(who, 'my_notice_updates')).filter((x) => x.kind === 'alumni');

await test('archiving the item (or what it is under) takes it down and tells whoever shared it', async () => {
  const id = await publish();
  await by(cleo, 'sgaa_save_ask', item.id, { ...words, status: 'open' });
  await by(ada, 'pm_archive_item', item.id, true);
  assert.equal((await need(id)).status, 'draft');
  assert.equal(await seen(id), undefined);
  const [line] = await told(sol);
  assert.match(line.title, /is off the Alumni page/);
  assert.match(line.note, /archived/);
  assert.equal(line.href, `sgaa/#/offers/${id}`);
  assert.equal((await told(mia)).length, 0);
  await refused(sol, /archived/, 'sgaa_save_ask', item.id, { ...words, status: 'open' });
  await by(ada, 'pm_archive_item', item.id, false);
  assert.equal((await need(id)).status, 'draft', 'restoring publishes nothing');
});

await test('deleting the item does too, for several in one Space, and the words are kept', async () => {
  const second = await newItem(space, 'Second');
  const [a, b] = [await publish(), await publish(sol, second.id)];
  const whole = await by(ada, 'sgaa_share_from_projects', space, null, true);
  for (const it of [item, second]) await by(ada, 'pm_delete_item', it.id, false);
  for (const id of [a, b]) assert.deepEqual([(await need(id)).status, (await need(id)).pm_item_id, (await need(id)).why], ['draft', null, words.why]);
  assert.equal((await told(sol)).length, 2);
  assert.deepEqual(await by(ada, 'sgaa_shared_from_projects', space, null), { id: whole, status: 'draft' });
  assert.equal((await hub()).needs.length, 0);
});

await test('photos: only what nothing uses is listed, and an archived need lets go of its photo', async () => {
  const [used, loose, post] = [`needs/${randomUUID()}/photo.jpg`, `needs/${randomUUID()}/photo.jpg`, `updates/${randomUUID()}/photo.jpg`];
  const id = await publish(sol, item.id, { photo: used });
  await by(cora, 'sgaa_save_update', null, { title: 'News', images: [{ path: post }] });
  assert.deepEqual(await by(sol, 'sgaa_photos_unused', [used, loose, post]), [loose]);
  for (const who of [mia, alma]) await refused(who, /Only people who share/, 'sgaa_photos_unused', [loose]);
  await by(cora, 'sgaa_delete_need', id);
  assert.deepEqual([(await need(id)).status, (await need(id)).photo_path], ['archived', '']);
  assert.deepEqual(await by(sol, 'sgaa_photos_unused', [used]), [used]);
});

// ---- the form ----------------------------------------------------------------------------------------------------------
console.log('"I can help"');

await test('signed out: nothing reaches the team until the link in the email is opened', async () => {
  const id = await publish();
  assert.deepEqual(await by(null, 'sgaa_offer', offer(id)), { sent: false, check: true });
  assert.deepEqual((await by(sol, 'sgaa_offers_of', id)).offers, []);
  assert.deepEqual(await by(sol, 'sgaa_inbox'), []);
  const [mail] = await mails('sgaa_confirm');
  assert.equal(mail.email, 'pat@example.com');
  assert.ok(!/Pat|shop|hinges/.test(JSON.stringify(mail.payload)), 'what a stranger typed isn\'t emailed to an address they chose');
  const token = tokenOf(mail);
  assert.ok(!JSON.stringify(await all(`select * from sgaa_offers`)).includes(token), 'the link isn\'t kept');
  assert.equal((await by(null, 'sgaa_offer_link', token, 'look')).offers[0].detail, 'Two hinges');
  assert.equal((await one(`select state from sgaa_offers`)).state, 'unconfirmed', 'looking isn\'t confirming');
  await by(null, 'sgaa_offer_link', token, 'yes');
  const got = (await by(sol, 'sgaa_offers_of', id)).offers;
  assert.deepEqual([got.length, got[0].email, got[0].state], [1, 'pat@example.com', 'new']);
  assert.match((await by(sol, 'my_inbox')).find((x) => x.kind === 'offer').title, /Pat Example offered to help/);
  for (const bad of ['', 'x', 'f'.repeat(64)]) assert.equal(await by(null, 'sgaa_offer_link', bad, 'yes'), null);
});

await test('one email a day to an address, however many offers; "it wasn\'t me" stops them', async () => {
  const id = await publish();
  for (let i = 0; i < 3; i++) await by(null, 'sgaa_offer', offer(id, { email: i ? ' PAT@example.com' : 'pat@example.com' }));
  const sent = await mails('sgaa_confirm');
  assert.equal(sent.length, 1);
  assert.equal((await by(null, 'sgaa_offer_link', tokenOf(sent[0]), 'look')).offers.length, 3, 'one link, all of them');
  await by(null, 'sgaa_offer_link', tokenOf(sent[0]), 'no');
  assert.deepEqual(await all(`select state, name, note from sgaa_offers`), [{ state: 'refused', name: '', note: '' }]);
  assert.deepEqual(await by(null, 'sgaa_offer', offer(id)), { sent: false, check: true }, 'and it doesn\'t say so');
  assert.equal((await all(`select 1 from sgaa_offers`)).length, 1);
  assert.equal((await mails('sgaa_confirm')).length, 1);
});

await test('limits: per address, per need, per day, and how many emails go out', async () => {
  const id = await publish();
  const second = await publish(sol, (await newItem(space, 'Second')).id);
  for (let i = 0; i < 5; i++) await by(null, 'sgaa_offer', offer(id));
  await refused(null, /a lot of offers/, 'sgaa_offer', offer(id));
  for (let i = 0; i < 15; i++) await by(null, 'sgaa_offer', offer(id, { email: `a${i}@example.com` }));
  await refused(null, /more offers than/, 'sgaa_offer', offer(id, { email: 'late@example.com' }));
  for (let i = 0; i < 20; i++) await by(null, 'sgaa_offer', offer(second, { email: `b${i}@example.com` }));
  await refused(null, /more offers than/, 'sgaa_offer', offer(second, { email: 'late@example.com' }));
  await db.query(`update sgaa_offers set link_sent_at = now() where link_sent_at is null`);
  assert.ok((await mails('sgaa_confirm')).length <= 40);
  await by(alma, 'sgaa_offer', { need: id, kind: 'advice', note: 'Call me' });   // a full form doesn't keep alumni out
  await db.query(`update sgaa_offers set created_at = now() - interval '25 hours', link_sent_at = now() - interval '25 hours'`);
  await by(null, 'sgaa_offer', offer(id));   // the next day
});

await test('junk and mistakes: the hidden box, a wrong address, no words, an unknown kind, a need that is closed', async () => {
  const id = await publish();
  assert.deepEqual(await by(null, 'sgaa_offer', offer(id, { website: 'http://spam.example' })), { sent: false, check: true });
  assert.equal((await all(`select 1 from sgaa_offers`)).length, 0);
  for (const [more, why] of [[{ email: 'nope' }, /doesn't look right/], [{ email: 'a@b.c\nBcc: x@y.z' }, /doesn't look right/], [{ name: ' ' }, /your name/], [{ detail: '', note: '' }, /few words/],
    [{ kind: 'cash' }, /how you could help/], [{ kind: 'money', amount: '-5' }, /a number/], [{ kind: 'money', amount: 'lots' }, /a number/], [{ need: randomUUID() }, /isn't looking for help/], [{ need: 'x' }, /isn't looking/]])
    await refused(null, why, 'sgaa_offer', offer(id, more));
  await by(sol, 'sgaa_save_ask', item.id, { ...words, status: 'draft' });
  await refused(null, /isn't looking for help/, 'sgaa_offer', offer(id));
  await db.exec(`update app_settings set value = value || '{"enabled": false}' where key = 'notifications'`);
  await publish();
  await refused(null, /can't send email/, 'sgaa_offer', offer(id));
  assert.equal((await hub()).mail, false);
});

await test('signed in, the account says who they are: alumni, and people still waiting to be approved', async () => {
  const id = await publish();
  assert.deepEqual(await by(alma, 'sgaa_offer', offer(id, { kind: 'money', amount: '200', detail: '' })), { sent: true, check: false });
  const [o] = (await by(sol, 'sgaa_offers_of', id)).offers;
  assert.deepEqual([o.name, o.email, o.alum, o.amount, o.state], ['alma Tester', 'alma@alum.example', true, 200, 'new'], 'not what the form said');
  const waiting = randomUUID();
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'wes@waiting.example', '{"full_name": "Wes Waiting", "sgaa": "alum"}')`, [waiting]);
  assert.equal((await hub(waiting)).viewer, 'pending');
  await by(waiting, 'sgaa_offer', { need: id, kind: 'advice', note: 'I built one' });
  await db.query(`update auth.users set email_confirmed_at = null where id = $1`, [waiting]);
  await refused(waiting, /Confirm your email/, 'sgaa_offer', { need: id, kind: 'advice', note: 'x' });
  assert.equal((await mails('sgaa_confirm')).length, 0);
});

// ---- the answer ----------------------------------------------------------------------------------------------------------
console.log('The team answers');

await test('who may read and answer: the Space\'s lead and those who see alumni messages; not a member, another lead, an alum or a stranger', async () => {
  const id = await publish();
  const o = await confirmed(id);
  for (const who of [sol, cora, ada]) assert.equal((await by(who, 'sgaa_offers_of', id)).offers.length, 1);
  for (const who of [mia, bo, alma]) {
    assert.equal(await by(who, 'sgaa_offers_of', id), null);
    assert.deepEqual((await by(who, 'sgaa_inbox')), []);
    for (const [fn, ...args] of [['sgaa_answer_offer', o.id, 'yes', '', 'new'], ['sgaa_offer_arrived', o.id, true], ['sgaa_offer_card', o.id], ['sgaa_end_need', id, 'helped', ''], ['sgaa_tell_helpers', id, 'x'.repeat(30)]])
      await refused(who, /Offers are for the leads/, fn, ...args);
    await assert.rejects(as(who, () => all(`select * from sgaa_offers`)), /permission denied/);
  }
  for (const fn of ['sgaa_offers_of', 'sgaa_offer_card']) await refused(null, /permission denied/, fn, o.id);
  assert.equal((await by(sol, 'sgaa_inbox')).length, 1);
});

await test('yes, not now, a question: emailed once, replies go to who answered, and two people don\'t answer twice', async () => {
  const id = await publish();
  const o = await confirmed(id);
  await refused(sol, /Write your question/, 'sgaa_answer_offer', o.id, 'question', ' ', 'new');
  assert.equal(await by(sol, 'sgaa_answer_offer', o.id, 'question', 'Which size?', 'new'), true);
  await refused(ada, /sol Tester answered this/, 'sgaa_answer_offer', o.id, 'yes', '', 'new');
  await by(sol, 'sgaa_answer_offer', o.id, 'yes', '', 'question');
  const sent = await mails('sgaa_answer');
  assert.deepEqual(sent.map((m) => [m.email, m.payload.reply_to, m.payload.answer]), [['pat@example.com', 'sol@ufl.edu', 'question'], ['pat@example.com', 'sol@ufl.edu', 'yes']]);
  assert.match(sent[1].payload.details, /don't ship anything yet/);
  assert.deepEqual((await by(sol, 'sgaa_inbox')).filter((x) => x.kind === 'offer'), []);
  const money = await confirmed(id, { email: 'mo@example.com', kind: 'money', amount: '500' });
  await by(sol, 'sgaa_answer_offer', money.id, 'yes', '', 'new');
  assert.match((await mails('sgaa_answer')).at(-1).payload.details, /https:\/\/give\.example\/solar/);
  const late = await confirmed(id, { email: 'lou@example.com' });
  await by(sol, 'sgaa_answer_offer', late.id, 'no', '', 'new');
  assert.match((await mails('sgaa_answer')).at(-1).payload.details, /Thank you for offering/);
  await refused(sol, /Answer yes first/, 'sgaa_offer_arrived', late.id, true);
});

await test('a sponsor card from a yes, once; only by somebody who may edit Sponsors', async () => {
  const id = await publish();
  const o = await confirmed(id, { kind: 'money', amount: '500', detail: '', note: 'Happy to' });
  await refused(cora, /Answer yes first/, 'sgaa_offer_card', o.id);
  await by(sol, 'sgaa_answer_offer', o.id, 'yes', '', 'new');
  await refused(sol, /sponsors\.edit/, 'sgaa_offer_card', o.id);
  assert.match((await by(cora, 'my_inbox')).find((x) => x.kind === 'offer_card').title, /Pat Example's offer on the Sponsors board/);
  const card = await by(cora, 'sgaa_offer_card', o.id);
  assert.equal(await by(cora, 'sgaa_offer_card', o.id), card);
  const c = await one(`select * from sponsor_cards where id = $1`, [card]);
  assert.deepEqual([c.name, c.stage, c.kind, Number(c.amount), c.contact_email, c.tags], ['Pat Example', 'committed', 'Donation', 500, 'pat@example.com', ['alumni']]);
  assert.equal((await by(cora, 'sgaa_inbox')).filter((x) => x.kind === 'offer_card').length, 0);
  const intro = await confirmed(id, { email: 'ina@example.com', kind: 'intro', detail: 'Hinge Works' });
  await by(sol, 'sgaa_answer_offer', intro.id, 'yes', '', 'new');
  const c2 = await one(`select * from sponsor_cards where id = $1`, [await by(cora, 'sgaa_offer_card', intro.id)]);
  assert.deepEqual([c2.name, c2.stage, c2.contact_name], ['Hinge Works', 'prospect', 'Pat Example']);
});

await test('the public page counts only what arrived, money apart from the rest, and never who offered', async () => {
  const id = await publish();
  const cash = await confirmed(id, { kind: 'money', amount: '500' });
  const part = await confirmed(id, { email: 'pia@example.com', name: 'Pia Parts' });
  const more = await confirmed(id, { email: 'max@example.com', kind: 'money', amount: '300' });
  const count = async () => { const x = await seen(id); return [x.arrivedMoney, x.arrivedOther]; };
  assert.deepEqual(await count(), [0, 0]);
  for (const o of [cash, part, more]) await by(sol, 'sgaa_answer_offer', o.id, 'yes', '', 'new');
  assert.deepEqual(await count(), [0, 0], 'a yes isn\'t money');
  await by(sol, 'sgaa_offer_arrived', part.id, true);
  assert.deepEqual(await count(), [0, 1]);
  const card = await by(cora, 'sgaa_offer_card', cash.id);
  assert.deepEqual(await count(), [0, 1], 'promised isn\'t arrived');
  await by(cora, 'move_sponsor_card', card, 'received', null);
  assert.deepEqual(await count(), [500, 1]);
  const text = JSON.stringify(await hub());
  for (const gone of ['Pat Example', 'Pia', 'example.com', 'From my shop']) assert.ok(!text.includes(gone));
});

// ---- endings ----------------------------------------------------------------------------------------------------------------
console.log('Endings');

await test('a finished item asks how it ended, and thanks nobody by itself', async () => {
  const id = await publish();
  await db.query(`update pm_items set category = 'done' where id = $1`, [item.id]);
  assert.deepEqual([(await seen(id)).status, (await seen(id)).outcome], ['met', '']);
  assert.match((await by(sol, 'sgaa_inbox')).find((x) => x.kind === 'offer_end').title, /Did an alum help/);
  await by(sol, 'sgaa_end_need', id, 'bought', 'This note is for alumni who helped');
  assert.deepEqual([(await seen(id)).outcome, (await seen(id)).metNote], ['bought', '']);
  assert.deepEqual(await by(sol, 'sgaa_inbox'), []);
  await refused(sol, /First say that an alum helped/, 'sgaa_tell_helpers', id, 'x'.repeat(30));
  await by(sol, 'sgaa_end_need', id, 'dropped', '');
  assert.equal(await seen(id), undefined, 'not needed after all: off the page');
  await db.query(`update pm_items set category = 'doing' where id = $1`, [item.id]);
  assert.deepEqual([(await seen(id)).status, (await seen(id)).outcome], ['open', ''], 'reopened: looking again');
});

await test('"What your help became" goes to those whose help arrived, once', async () => {
  const id = await publish();
  const [came, only] = [await confirmed(id), await confirmed(id, { email: 'oz@example.com' })];
  for (const o of [came, only]) await by(sol, 'sgaa_answer_offer', o.id, 'yes', '', 'new');
  await by(sol, 'sgaa_offer_arrived', came.id, true);
  await by(sol, 'sgaa_end_need', id, 'helped', 'Two hinges from an alum');
  await refused(sol, /few sentences/, 'sgaa_tell_helpers', id, 'Thanks');
  const text = 'The hinges are on the car, and the array folds.';
  assert.equal(await by(sol, 'sgaa_tell_helpers', id, text), 1);
  await refused(sol, /Nobody is left/, 'sgaa_tell_helpers', id, text);
  assert.deepEqual((await mails('sgaa_became')).map((m) => [m.email, m.payload.details]), [['pat@example.com', text]]);
  await by(sol, 'sgaa_offer_arrived', only.id, true);
  assert.equal(await by(sol, 'sgaa_tell_helpers', id, text), 1, 'one that arrives later gets its own');
});

await test('needs from before: a thank-you note means an alum helped; a page opened earlier still saves them', async () => {
  const id = await by(cora, 'sgaa_save_need', null, { title: 'Cells', status: 'open' });
  await by(cora, 'sgaa_save_need', id, { status: 'met', metNote: 'Thanks to a 2019 alum' });
  assert.equal((await seen(id)).outcome, 'helped');
  const quiet = await by(cora, 'sgaa_save_need', null, { title: 'Wire', status: 'met' });
  assert.equal((await seen(quiet)).outcome, '');
  await by(cora, 'sgaa_save_need', id, { status: 'open', title: 'Cells again' });
  assert.deepEqual([(await seen(id)).outcome, (await seen(id)).title], ['', 'Cells again']);
});

await test('unconfirmed offers are gone after three days, and the rest lose who they were from after a year', async () => {
  const id = await publish();
  const o = await confirmed(id);
  await by(sol, 'sgaa_answer_offer', o.id, 'yes', 'Thanks Pat', 'new');
  await by(sol, 'sgaa_offer_arrived', o.id, true);
  await by(null, 'sgaa_offer', offer(id, { email: 'quin@example.com' }));
  const token = tokenOf((await mails('sgaa_confirm')).at(-1));
  await db.query(`update sgaa_offers set created_at = now() - interval '73 hours', link_sent_at = now() - interval '73 hours' where state = 'unconfirmed'`);
  assert.equal(await by(null, 'sgaa_offer_link', token, 'yes'), null, 'too old');
  await db.query(`select person_details_expire()`);
  assert.deepEqual(await all(`select name, email from sgaa_offers`), [{ name: 'Pat Example', email: 'pat@example.com' }]);
  await db.query(`update sgaa_offers set created_at = now() - interval '1 year 1 minute'`);
  await db.query(`select person_details_expire()`);
  assert.deepEqual(await all(`select name, email, detail, note, answer from sgaa_offers`), [{ name: '', email: '', detail: '', note: '', answer: '' }]);
  assert.equal((await seen(id)).arrivedOther, 1, 'what arrived is still counted');
  await by(alma, 'sgaa_offer', { need: id, kind: 'advice', note: 'x' });
  await db.query(`delete from auth.users where id = $1`, [alma]);
  assert.equal((await one(`select email from sgaa_offers where kind = 'advice'`)).email, '', 'a deleted account takes its address along');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
