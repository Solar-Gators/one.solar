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
  assert.deepEqual(c.facts.rows, [['Title', 'The battery box', 'Battery box']]);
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
  await t.does(admin, 'alumni_save_page', { intro: 'Welcome back.', big_line: 'Car 8 is on its way' });
  await t.confirm(admin);
  const words = await t.look(mel, 'alumni_page', { show: 'words' });
  assert.deepEqual([words.intro, words.big_line], ['Welcome back.', 'Car 8 is on its way']);
});

await test('cards, the directory, who wants to join', async () => {
  const c = await t.look(mel, 'alumni_my_card');
  await t.does(mel, 'alumni_save_card', { version: c.version, employer: 'Acme' });
  await t.refused(/was changed since/, mel, 'alumni_save_card', { version: c.version, employer: 'Other' });
  await t.does(mel, 'alumni_card_privacy', { listed: false, who_sees: { email: 'team' } });
  assert.match(text(await t.waiting(mel)), /"Who sees: Email","Nobody","The team"/);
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
await test('a need that ended: other words, and open again', async () => {
  const is = (id) => one('select status, title, outcome from sgaa_needs where id = $1', [id]);
  await t.does(admin, 'alumni_save_draft', { what: 'need', title: 'Old need', summary: 'It was nice.', missing: 'A thing' });
  await t.does(admin, 'alumni_publish', { what: 'need', id: 'Old need', action: 'publish' });
  await t.confirm(admin);
  const { id } = await one("select id from sgaa_needs where title = 'Old need'");
  await t.refused(/Only a need that has ended/, admin, 'alumni_publish', { what: 'need', id, action: 'reopen' });
  await t.does(admin, 'alumni_end_need', { need: id, action: 'end', how: 'bought' });
  await t.confirm(admin);
  await t.does(admin, 'alumni_publish', { what: 'need', id, action: 'publish', title: 'Older need' });
  await t.confirm(admin);
  assert.deepEqual(await is(id), { status: 'met', title: 'Older need', outcome: 'bought' });
  await t.does(admin, 'alumni_publish', { what: 'need', id, action: 'reopen' });
  assert.equal((await t.waiting(admin))[0].facts.before, 'Ended');
  await t.confirm(admin);
  assert.deepEqual(await is(id), { status: 'open', title: 'Older need', outcome: '' });
  await t.does(admin, 'alumni_publish', { what: 'need', id, action: 'take_down' });
  await t.confirm(admin);
  assert.equal((await is(id)).status, 'draft');
});
await test('every field somebody says yes to is on the page', async () => {
  const no = async (who = admin) => t.by(who, 'ai_request_decide', (await t.waiting(who))[0].id, false);
  await db.exec(`insert into org_subsystems (division_id, name) select id, 'Zeta Two' from org_divisions where name = 'Zeta'`);
  const it = [];
  for (const title of ['Pump', 'Fan']) { const m = await t.by(lee, 'pm_create_item', null, JSON.stringify({ project_id: space.id, type_id: type, title })); it.push(await one('select id, key from pm_items where id = $1', [m.id ?? m.item?.id])); }
  const ask = { title: 'A pump', summary: 'It cools.', why: 'Heat', in_the_way: 'Price', missing: 'A pump', about_cost: '250', needed_by: '2027-05-01', if_nobody_helps: 'We wait', details: 'Long', subsystem: 'Zeta One', kind: 'parts' };
  await t.does(lee, 'alumni_publish_ask', { item: it[0].key, ...ask, note: 'x' }, { other: { item: it[1].key, subsystem: 'Zeta Two', about_cost: '300' } });
  await t.confirm(lee);
  await t.does(lee, 'alumni_publish_ask', { item: it[0].key, take_down: true });
  await no(lee);
  const needs = async () => (await all(`select id, title from sgaa_needs where status = 'open' order by created_at`));
  await t.does(admin, 'alumni_save_draft', { what: 'need', title: 'Tires', summary: 'Round.', missing: 'Tires' });
  await t.does(admin, 'alumni_save_draft', { what: 'need', title: 'Rims', summary: 'Rounder.', missing: 'Rims' });
  for (const [title, person] of [['Donations', 'Lee Lead'], ['Parts', 'Mel Member']]) { await t.does(admin, 'alumni_save_contact', { title, person, about: 'Ask me', topics: ['Money'], active: true, note: 'x' }); await t.confirm(admin); }
  await t.does(admin, 'alumni_publish', { what: 'need', id: 'Tires', action: 'publish', ...ask, title: 'Four tires', quantity: '4', urgency: 'high', contact: 'Donations', note: 'x' }, { other: { id: 'Rims', subsystem: 'Zeta Two', contact: 'Parts', about_cost: '300' } });
  await t.confirm(admin);
  await t.does(admin, 'alumni_publish', { what: 'need', id: 'Rims', action: 'publish' });
  await t.confirm(admin);
  const [n1, n2] = (await needs()).slice(-2);
  await t.does(admin, 'alumni_save_draft', { what: 'update', title: 'News', text: 'Yes.' });
  await t.does(admin, 'alumni_publish', { what: 'update', id: 'News', action: 'publish', title: 'Big news', text: 'It runs.', about_need: n1.title, pinned: true }, { other: { about_need: n2.title } });
  await no();
  await t.does(admin, 'alumni_publish', { what: 'update', id: 'News', action: 'delete' });
  assert.equal((await t.waiting(admin))[0].facts.twice, true);
  await no();
  for (const title of ['Dinner', 'Lunch']) await t.does(admin, 'alumni_save_draft', { what: 'event', title, start: '2027-04-01 18:00', text: 'Food' });
  await t.does(admin, 'alumni_publish', { what: 'event', id: 'Dinner', action: 'publish', place: 'MAE', start: '2027-04-02 18:00', end: '2027-04-02 20:00', places: 20, answers_open: true }, { other: { id: 'Lunch', start: '2027-04-02 17:00', end: '2027-04-02 21:00' } });
  await no();
  await t.does(admin, 'alumni_end_need', { need: n1.id, action: 'end', how: 'helped', thanks: 'Thanks', note: 'x' }, { other: { need: n2.id } });
  await no();
  const offers = [];
  for (const name of ['Ann', 'Bo']) offers.push((await one(`insert into sgaa_offers (need_id, name, email, kind, detail, state, confirmed_at, token_hash) values ($1, $2, $2 || '@example.com', 'money', 'Some', 'new', now(), $2) returning id`, [n1.id, name])).id);
  await t.does(admin, 'alumni_answer_offer', { offer: offers[0], answer: 'question', text: 'How many?', note: 'x' }, { other: { offer: offers[1] } });
  await no();
  await t.does(mel, 'alumni_message', { contact: 'Donations', subject: 'Hi', text: 'Hello.', need: n1.id, note: 'x' }, { other: { contact: 'Parts', need: n2.id } });
  await no(mel);
  await t.does(mel, 'alumni_card_privacy', { listed: true, who_sees: Object.fromEntries(['employer', 'job_title', 'city', 'linkedin', 'mentor_topics', 'bio', 'major', 'team_roles', 'email'].map((k) => [k, 'hidden'])), note: 'x' });
  await no(mel);
  await t.does(admin, 'alumni_save_contact', { contact: 'Donations', about: 'Write me' }, { other: { contact: 'Parts' } });
  await no();
  await t.does(admin, 'alumni_save_contact', { contact: 'Donations', remove: true });
  await no();
  await t.does(admin, 'alumni_save_page', { title: 'Alumni', big_line: 'Here we go', intro: 'Hello', how_to_help: 'Give', giving_link: 'https://example.org/give', giving_button: 'Give now', note: 'x' }, { other: { giving_link: 'https://example.org/other' } });
  await no();
  for (const [i, name] of ['Pat One', 'Pat Two'].entries()) { const p = await t.person(name, ['member'], { level: null }); await t.setRoles(p, ['guest']); await db.query(`insert into sgaa_alumni (user_id, status, grad_year, requested_at) values ($1, 'pending', $2, now())`, [p, 2020 + i]); await db.query('update auth.users set email_confirmed_at = now() where id = $1', [p]); }
  await t.does(admin, 'alumni_decide', { person: 'Pat One', answer: 'decline', text: 'Sorry', note: 'x' }, { other: { person: 'Pat Two' } });
  await no();
});
await db.close();
done();
