/**
 * The Alumni page through a person's AI: drafts are saved, everything the public or somebody outside the team would see waits for the
 * person's own press, with the page's warnings about the words.
 *
 *   node tests/aiAlumni.test.mjs
 */
import assert from 'node:assert/strict';
import { flagsIn, nameRule } from '../sgaa/idea.js';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one, all, admin } = t;
const { test, done } = tests('Alumni page, through an AI');
await db.exec(`insert into org_divisions (name, sort) values ('Zeta', 91); insert into org_subsystems (division_id, name) select id, 'Zeta One' from org_divisions where name = 'Zeta'`);
const z = await one(`select id as sub, division_id as div from org_subsystems where name = 'Zeta One'`);
const mel = await t.person('Mel Member', ['member'], { places: [z] });
const lee = await t.person('Lee Lead', ['subsystem_lead', 'member'], { places: [{ ...z, leads: true }] });
const alum = await t.person('Alma Nac', ['member'], { level: null });
const text = (x) => JSON.stringify(x);
const space = await one(`select id, key from pm_projects where subsystem_id = $1 and archived_at is null`, [z.sub]) ?? await (async () => {
  const id = await t.by(admin, 'pm_save_project', null, JSON.stringify({ name: 'Zeta', key: 'ZET', subsystem_id: z.sub }));
  return one('select id, key from pm_projects where id = $1', [id]);
})();
const type = (await one('select id from pm_types where project_id = $1 and archived_at is null order by sort limit 1', [space.id])).id;
const made = await t.by(lee, 'pm_create_item', null, JSON.stringify({ project_id: space.id, type_id: type, title: 'Battery box' }));
const item = await one('select id, key from pm_items where id = $1', [made.id ?? made.item?.id]);

await test('the warnings are the page\'s', async () => {
  const names = nameRule((await all('select full_name from profiles')).map((p) => p.full_name));
  for (const s of ['Costs $1,200.50 or 300 dollars, 12k USD', 'Ask Mel at mel@ufl.edu or 352-555-0199, (352) 555 0199', 'See https://x.org/a and www.b.com. Files a-b.step, c.PDF', 'Lee Lead leads. Melon is no name, lee neither.', 'Plain words, nothing in them, 100 cells', '$5 and $5 again and $50', '']) {
    const page = flagsIn({ Words: s }, names).map((f) => `"${f.word}" ${f.why} (${f.field})`);
    assert.deepEqual((await one('select aix_public_flags($1) as f', [{ Words: s }])).f, page, s);
  }
});

await test('the ask of a work item: a draft, then public with the warnings', async () => {
  await t.refused(/can't put|Nothing|no item|There is/, mel, 'alumni_ask', { item: item.key });
  assert.equal((await t.look(lee, 'alumni_ask', { item: item.key })).ask, null);
  const d = await t.does(lee, 'alumni_save_ask', { item: item.key, title: 'A battery box', summary: 'It carries 400 cells.', missing: 'Aluminum sheet', about_cost: '250', why: 'Mel Member needs it.' });
  assert.match(text(d.look_at_before_it_goes_public), /Mel Member/);
  assert.equal((await one('select status from sgaa_needs where pm_item_id = $1', [item.id])).status, 'draft');
  await t.refused(/Read it with alumni_ask/, lee, 'alumni_save_ask', { item: item.key, title: 'x' });
  const w = await t.does(lee, 'alumni_save_ask', { item: item.key, version: d.version, title: 'The battery box' });
  assert.equal(w.was.title, 'A battery box');
  await t.refused(/changed this/, lee, 'alumni_save_ask', { item: item.key, version: d.version, title: 'x' });
  await t.does(lee, 'alumni_publish_ask', { item: item.key, details: 'Long words. '.repeat(120) });
  const [r] = await t.waiting(lee);
  assert.match(r.facts.warning, /Anyone on the internet.*Mel Member/);
  assert.equal(r.facts.rows.filter((x) => /^More about it/.test(x[0])).map((x) => x[1]).join('').replace(/\s/g, '').length, 'Longwords.'.length * 120, 'all of the words are on the page');
  await t.confirm(lee);
  assert.equal((await one('select status from sgaa_needs where pm_item_id = $1', [item.id])).status, 'open');
  await t.refused(/public page already/, lee, 'alumni_save_ask', { item: item.key, title: 'x' });
  await t.does(lee, 'alumni_publish_ask', { item: item.key, title: 'Battery box' });
  const [c] = await t.waiting(lee);
  assert.deepEqual(c.facts.rows, [['Title', 'The battery box → Battery box']]);
  await t.confirm(lee);
});

await test('offers: read by who may, answered on the website', async () => {
  const need = (await one('select id from sgaa_needs where pm_item_id = $1', [item.id])).id;
  const offer = (await one(`insert into sgaa_offers (need_id, name, email, kind, amount, detail, state, confirmed_at, token_hash) values ($1, 'Olga Out', 'olga@example.com', 'money', 100, 'A check', 'new', now(), 'x') returning id`, [need])).id;
  assert.ok(!text(await t.use(mel, 'alumni_offers', { need })).includes('olga'));
  await t.refused(/no offer with that id/, mel, 'alumni_answer_offer', { offer, answer: 'yes' });
  assert.equal((await t.look(lee, 'alumni_offers', { need })).offers[0].email, 'olga@example.com');
  assert.equal((await t.look(lee, 'alumni_offers')).needs_with_offers[0].to_answer, 1);
  await t.refused(/Answer yes first/, lee, 'alumni_offer_arrived', { offer });
  await t.does(lee, 'alumni_answer_offer', { offer, answer: 'yes', text: 'Great!' });
  assert.match(text(await t.waiting(lee)), /olga@example.com.*Great!/);
  await db.query(`update sgaa_offers set detail = 'Two checks' where id = $1`, [offer]);
  await assert.rejects(t.confirm(lee));
  await t.does(lee, 'alumni_answer_offer', { offer, answer: 'yes', text: 'Great!' });
  await t.confirm(lee);
  assert.equal((await one('select state from sgaa_offers where id = $1', [offer])).state, 'yes');
  await t.does(lee, 'alumni_offer_arrived', { offer });
  await t.refused(/./, lee, 'alumni_offer_card', { offer });
  await t.does(admin, 'alumni_offer_card', { offer });
  assert.equal((await all('select 1 from sponsor_cards')).length, 1);
  await t.refused(/isn't used with bought/, lee, 'alumni_end_need', { need, action: 'end', how: 'bought', thanks: 'x' });
  await t.does(lee, 'alumni_end_need', { need, action: 'end', how: 'helped', thanks: 'Thank you!' });
  await t.confirm(lee);
  await t.refused(/email is turned off/, lee, 'alumni_end_need', { need, action: 'tell_helpers', text: 'Your money bought the sheet, and the box is on the car.' });
  await db.query(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
  await t.does(lee, 'alumni_end_need', { need, action: 'tell_helpers', text: 'Your money bought the sheet, and the box is on the car.' });
  assert.match(text(await t.waiting(lee)), /Olga Out, olga@example.com/);
});

await test('editors: drafts, publishing, contacts, the page\'s words', async () => {
  await t.refused(/./, mel, 'alumni_save_draft', { what: 'update', title: 'x' });
  await t.refused(/Drafts are for people who edit/, mel, 'alumni_page', { show: 'updates', drafts: true });
  const d = await t.does(admin, 'alumni_save_draft', { what: 'update', title: 'First lap', text: 'It drove.' });
  assert.equal((await one('select published from sgaa_updates where id = $1', [d.id])).published, false);
  await t.refused(/has no "place"/, admin, 'alumni_save_draft', { what: 'update', title: 'x', place: 'MAE' });
  await t.does(admin, 'alumni_publish', { what: 'update', id: d.id, action: 'publish', text: 'It drove far.' });
  await t.confirm(admin);
  assert.deepEqual(await one('select published, body from sgaa_updates where id = $1', [d.id]), { published: true, body: 'It drove far.' });
  await t.refused(/public page already/, admin, 'alumni_save_draft', { what: 'update', id: d.id, text: 'x' });
  const e = await t.does(admin, 'alumni_save_draft', { what: 'event', title: 'Alumni night', start: '2027-04-01 18:00', places: 10 });
  await t.does(admin, 'alumni_publish', { what: 'event', id: e.id, action: 'publish' });
  await t.confirm(admin);
  await t.does(mel, 'alumni_rsvp', { event: 'Alumni night', going: true, guests: 2 });
  const ev = (await t.look(admin, 'alumni_page', { show: 'events', id: e.id })).events[0];
  assert.deepEqual([ev.going, ev.who.length], [3, 1]);
  assert.equal((await t.look(mel, 'alumni_page', { show: 'events', id: e.id })).events[0].who, undefined);
  await t.does(admin, 'alumni_save_contact', { person: 'Lee Lead', title: 'Coordinator', topics: ['Giving'] });
  await t.confirm(admin);
  await t.does(mel, 'alumni_message', { contact: 'Coordinator', subject: 'Hi', text: 'Hello there.' });
  assert.match(text(await t.waiting(mel)), /Hello there\./);
  await t.confirm(mel);
  assert.equal((await t.look(lee, 'alumni_messages')).messages[0].text, 'Hello there.');
  assert.equal((await t.look(admin, 'alumni_messages')).messages.length, 1);
  await t.refused(/https:/, admin, 'alumni_save_page', { giving_link: 'http://x.org' });
  await t.does(admin, 'alumni_save_page', { intro: 'Welcome back.' });
  await t.confirm(admin);
  assert.equal((await t.look(mel, 'alumni_page', { show: 'words' })).intro, 'Welcome back.');
});

await test('cards, the directory, who wants to join', async () => {
  const c = await t.look(mel, 'alumni_my_card');
  await t.does(mel, 'alumni_save_card', { version: c.version, employer: 'Acme' });
  await t.refused(/was changed since/, mel, 'alumni_save_card', { version: c.version, employer: 'Other' });
  await t.does(mel, 'alumni_card_privacy', { listed: false, who_sees: { email: 'team' } });
  assert.match(text(await t.waiting(mel)), /Who sees: Email.*Nobody → The team/);
  await t.confirm(mel);
  assert.equal((await one('select listed from sgaa_alumni where user_id = $1', [mel])).listed, false);
  await db.query(`insert into sgaa_alumni (user_id, status, employer, city, listed, visibility) values ($1, 'alum', 'Rocket Co', 'Tampa', true, '{"city": "hidden"}')`, [alum]);
  await t.setRoles(alum, ['alumni']);
  await db.query(`update profiles set deactivated_at = now() where id = $1`, [alum]).catch(() => {});
  const f = await t.look(mel, 'alumni_find', { q: 'rocket' });
  assert.ok(!text(f).includes('Tampa'));
  const pend = await t.person('Pen Ding', ['member'], { level: null });
  await t.setRoles(pend, ['guest']);
  await db.query(`insert into sgaa_alumni (user_id, status, grad_year, requested_at) values ($1, 'pending', 2020, now())`, [pend]);
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [pend]);
  await t.refused(/./, mel, 'alumni_waiting');
  assert.equal((await t.look(admin, 'alumni_waiting')).waiting[0].name, 'Pen Ding');
  await t.does(admin, 'alumni_decide', { person: 'Pen Ding', answer: 'accept' });
  await t.confirm(admin);
  assert.equal((await one('select status from sgaa_alumni where user_id = $1', [pend])).status, 'alum');
});
await db.close();
done();
