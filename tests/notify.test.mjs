/**
 * Message rendering for the send-notifications Edge Function (email + Teams).
 * Node runs the TypeScript file directly (type stripping, Node 22.18+).
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fill, render, requestSteps, emailHtml, emailText, flowPayload, placeholders, caller, plainEmail, ownLogoUrl, noteSchedule } from '../supabase/functions/send-notifications/index.ts';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    process.exitCode = 1;
  }
}

const payload = {
  request_number: 'SG26-014', title: 'Steering hardware', requester: 'Austin Stang', total: 1234.5,
  vendor: 'McMaster-Carr', comment: '', approver: 'Griffin York', ticket: '', recipient_name: 'Mia Member', status: 'Approved',
};
const settings = {
  siteUrl: 'https://solar-gators.github.io/Orders-Form/',
  templates: { approved: { subject: '{request_number} was approved', body: 'Hi {first_name}, "{title}" was approved by {approver}.\nComment: {comment}' } },
};

console.log('Notifications');

test('placeholders: money, first name, link to the request', () => {
  const v = placeholders(payload, 'https://solar-gators.github.io/Orders-Form');
  assert.equal(v.total, '$1,234.50');
  assert.equal(v.first_name, 'Mia');
  assert.equal(v.link, 'https://solar-gators.github.io/Orders-Form/#/requests/SG26-014');
  assert.equal(placeholders({}, '').link, '');
});

test('lines whose placeholders are all empty are dropped; unknown ones are left alone', () => {
  const v = placeholders(payload, '');
  assert.equal(fill('A {title}\nComment: {comment}\n{nope}', v), 'A Steering hardware\n{nope}');
  assert.equal(fill('Ticket {ticket}, total {total}', v), 'Ticket , total $1,234.50'); // one filled → kept
});

test('render uses the saved template, falling back to the built-in one', () => {
  const m = render({ event: 'approved', payload }, settings);
  assert.equal(m.subject, 'SG26-014 was approved');
  assert.deepEqual(m.lines, ['Hi Mia, "Steering hardware" was approved by Griffin York.']);
  assert.equal(m.linkLabel, 'See your request');
  assert.deepEqual([m.facts, m.request.title, m.request.amount, m.request.about], [[], 'Steering hardware', '$1,234.50', 'McMaster-Carr · SG26-014']);
  const fallback = render({ event: 'ordered', payload: { ...payload, ticket: 'PO-9' } }, {});
  assert.equal(fallback.subject, 'Ordered: Steering hardware');
  assert.match(fallback.lines.join('\n'), /PO-9/);
  assert.equal(render({ event: 'test', payload: { recipient_name: 'Ada Admin' } }, {}).facts.length, 0);
});

test('179: cancelled by whoever asked for it: the button goes by the person who gets it, not by the names typed', () => {
  const m = (more) => render({ event: 'cancelled', payload: { ...payload, status: 'Cancelled', ...more } }, settings);
  assert.equal(m({ yours: false }).linkLabel, 'See the request');
  assert.match(m({ yours: false }).request.about, /from Austin Stang$/);
  assert.equal(m({ yours: true, approver: payload.requester }).linkLabel, 'See your request');
  assert.equal(m({}).linkLabel, 'See your request');   // queued before 179
});

test('email HTML escapes what people typed', () => {
  const m = render({ event: 'approved', payload: { ...payload, title: '<script>x</script> & bolts' } }, settings);
  const html = emailHtml(m);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt; &amp; bolts/);
  assert.match(html, /href="https:\/\/solar-gators\.github\.io\/Orders-Form\/#\/requests\/SG26-014"/);
  assert.match(emailText(m), /See your request: https:/);
});

test('167: a message about a request shows its steps above the text, in the email, its plain words and the Teams card', () => {
  const steps = (...a) => requestSteps(...a).map((s) => `${s.label}:${s.look}`).join(' ');
  assert.equal(steps('ordered', 'Ordered'), 'Sent:done Approved:done Ordered:now Here:todo');
  assert.equal(steps('request_update', 'Received'), 'Sent:done Approved:done Ordered:done Here:now');
  assert.equal(steps('changes_requested', 'Changes Requested'), 'Sent back:back Approved:todo Ordered:todo Here:todo');
  assert.equal(steps('approved', 'To be paid back', true), 'Sent:done Approved:now Paid back:todo');
  assert.equal(steps('submitted', 'Submitted', true), 'Sent:now Approved:todo Paid back:todo');
  assert.deepEqual([steps('rejected', 'Rejected'), steps('request_update', 'Cancelled'), steps('request_update', 'Something new')], ['', '', '']);

  const m = render({ event: 'ordered', payload: { ...payload, ticket: 'PO-9', status: 'Ordered' } }, { siteUrl: settings.siteUrl });
  const html = emailHtml(m);
  assert.match(html, /<strong>It&#39;s on the way\.<\/strong> We tell you when it arrives\./);
  assert.match(html, /aria-label="Sent \(done\), Approved \(done\), Ordered \(now\), Here \(not yet\)"/);
  assert.equal([...html.matchAll(/bgcolor="#0b2341"/g)].length, 3);
  assert.doesNotMatch(html, /Requester|\*\*/);
  assert.match(emailText(m), /^Steering hardware, \$1,234\.50\nMcMaster-Carr · SG26-014\nSent > Approved > \[Ordered\] > \(Here\)\n\nIt's on the way\./);
  const card = flowPayload({ email: 'member@ufl.edu', channel: 'teams' }, m).attachments[0].content.body;
  assert.deepEqual(card[2].columns.map((c) => [c.style, c.items[0].text]), [['accent', '✓ Sent'], ['accent', '✓ Approved'], ['accent', 'Ordered'], ['emphasis', 'Here']]);
  assert.equal(card[0].columns[0].items[0].text, 'Ordered: Steering hardware');
  // whoever didn't ask for it also reads who did
  assert.match(render({ event: 'submitted', payload: { ...payload, status: 'Submitted' } }, {}).request.about, /from Austin Stang$/);
  // a request without a name goes by its number
  assert.equal(render({ event: 'ordered', payload: { ...payload, title: '' } }, {}).subject, 'Ordered: SG26-014');
});

test('167: every other message looks the way it did', () => {
  for (const [event, more] of [['sponsor_update', { sponsor: 'Acme', what: 'moved' }], ['eval_update', { what: 'x', details: 'y **z**' }], ['project_update', { what: 'x', details: 'y' }], ['event_invite', { what: 'x', details: 'y' }], ['test', {}]]) {
    const m = render({ event, payload: { recipient_name: 'Mia', ...more } }, settings);
    assert.equal(m.request, undefined, event);
    assert.doesNotMatch(emailHtml(m), /bgcolor|<strong>|#c84e0b/, event);
  }
});

test('Power Automate payload: recipient, channel and an adaptive card', () => {
  const body = flowPayload({ email: 'member@ufl.edu', channel: 'teams' }, render({ event: 'approved', payload }, settings));
  assert.equal(body.recipient, 'member@ufl.edu');
  assert.equal(body.channel, 'teams');
  assert.equal(body.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
  const card = body.attachments[0].content;
  assert.equal(card.type, 'AdaptiveCard');
  assert.equal(card.actions[0].url, 'https://solar-gators.github.io/Orders-Form/#/requests/SG26-014');
  assert.deepEqual(JSON.parse(body.card), card);
});

test('Sponsors board messages link to the card and list sponsor facts', () => {
  const m = render(
    { event: 'sponsor_update', payload: { sponsor: 'Acme Aerospace', stage: 'Committed', what: 'moved from In talks to Committed', actor: 'Cora Coordinator', kind: 'Sponsorship', amount: 2500, path: '/sponsors/abc-123' } },
    settings
  );
  assert.equal(m.subject, 'Acme Aerospace: moved from In talks to Committed');
  assert.equal(m.link, 'https://solar-gators.github.io/Orders-Form/#/sponsors/abc-123');
  assert.equal(m.linkLabel, 'Open on the Sponsors board');
  assert.deepEqual(m.facts, [['Sponsor', 'Acme Aerospace'], ['Stage', 'Committed'], ['Type', 'Sponsorship'], ['Amount', '$2,500.00']]);
});

test('Solar Evals messages link to the Solar Evals page on the same site', () => {
  const m = render(
    { event: 'eval_update', payload: { what: 'Eval meeting: Tuesday, April 20 at 5:00 PM', details: 'Elle CE scheduled your eval meeting for Tuesday, April 20 at 5:00 PM.', member: 'Kit Member', semester: 'Spring 2027', app_path: '/Custom-Apps/solarevals#/evals/abc', recipient_name: 'Kit Member' } },
    settings
  );
  assert.equal(m.subject, 'Solar Evals: Eval meeting: Tuesday, April 20 at 5:00 PM');
  assert.deepEqual(m.lines, ['Hi Kit, Elle CE scheduled your eval meeting for Tuesday, April 20 at 5:00 PM.']);
  assert.equal(m.link, 'https://solar-gators.github.io/Custom-Apps/solarevals#/evals/abc');
  assert.equal(m.linkLabel, 'Open Solar Evals');
  assert.deepEqual(m.facts, [['Member', 'Kit Member'], ['Semester', 'Spring 2027']]);
});

test('Projects messages say what happened and link to the item in Projects', () => {
  const m = render(
    { event: 'project_update', payload: { what: 'BAT-24: Assigned to you: Bracket calculations', details: 'Pat Manager gave you BAT-24 "Bracket calculations".', actor: 'Pat Manager', app_path: 'projects/#/projects/item/BAT-24', recipient_name: 'Mia Member' } },
    { ...settings, siteUrl: 'https://solar-gators.github.io/one.solar/orders/' }
  );
  assert.equal(m.subject, 'BAT-24: Assigned to you: Bracket calculations');
  assert.deepEqual(m.lines, ['Hi Mia, Pat Manager gave you BAT-24 "Bracket calculations".']);
  assert.equal(m.link, 'https://solar-gators.github.io/one.solar/projects/#/projects/item/BAT-24');
  assert.equal(m.linkLabel, 'Open in Workbench');
  assert.deepEqual(m.facts, []);
});

test('with the one.solar address (…/one.solar/orders/), Solar Evals links go to evals/ next to it', () => {
  const site = { ...settings, siteUrl: 'https://solar-gators.github.io/one.solar/orders/' };
  const ev = (app_path) => render({ event: 'eval_update', payload: { what: 'x', app_path, recipient_name: 'Kit' } }, site).link;
  assert.equal(ev('/Custom-Apps/solarevals#/evals/abc'), 'https://solar-gators.github.io/one.solar/evals/#/evals/abc');
  assert.equal(ev('evals/#/evals'), 'https://solar-gators.github.io/one.solar/evals/#/evals');
  const r = render({ event: 'submitted', payload: { request_number: 'SG-001', recipient_name: 'Kit' } }, site);
  assert.equal(r.link, 'https://solar-gators.github.io/one.solar/orders/#/requests/SG-001');
  const sp = render({ event: 'sponsor_update', payload: { sponsor: 'Acme', path: '/sponsors/abc', recipient_name: 'Kit' } }, site);
  assert.equal(sp.link, 'https://solar-gators.github.io/one.solar/sponsors/#/sponsors/abc');
});

test('163: emails to someone who offered help: their own words and button, no list of facts, replies to the lead', () => {
  const at = { siteUrl: 'https://one.ufsolargators.org/orders/' };
  const c = render({ event: 'sgaa_confirm', payload: { what: 'Folding hinge', app_path: 'sgaa/#/confirm/abc' } }, at);
  assert.equal(c.link, 'https://one.ufsolargators.org/sgaa/#/confirm/abc');
  assert.equal(c.linkLabel, 'Yes, that\'s from me');
  assert.deepEqual([c.facts, c.replyTo, c.fromName], [[], undefined, undefined]);
  assert.match(c.lines.join(' '), /"Folding hinge".*three days.*Wasn't you/);
  assert.doesNotMatch(emailHtml(c), /My account|you're a contact/);
  const a = render({ event: 'sgaa_answer', payload: { recipient_name: 'Alex Alum', from_name: 'Robin Lead', reply_to: 'robin@example.org', what: 'Folding hinge', answer: 'yes', details: 'Yes please.\nCall me.', app_path: 'sgaa/#/' } }, at);
  assert.deepEqual(a.lines, ['Hi Alex,', 'Yes please.', 'Call me.', 'Reply to this email to write to Robin Lead.']);
  assert.equal(a.replyTo, 'robin@example.org');
  const b = render({ event: 'sgaa_became', payload: { recipient_name: 'Alex Alum', from_name: 'Robin Lead', reply_to: 'robin@example.org', what: 'Folding hinge', details: 'It folds.', app_path: 'sgaa/#/' } }, at);
  assert.equal(b.subject, 'What your help became: Folding hinge');
  assert.ok(b.lines.includes('It folds.'));
  // let in as an alum (198): once, so there is nothing to turn off
  const j = render({ event: 'sgaa_joined', payload: { recipient_name: 'Alex Alum', app_path: 'sgaa/#/' } }, at);
  assert.deepEqual([j.subject, j.lines, j.link, j.linkLabel, j.facts, j.replyTo], ['You\'re in: the Solar Gators Alumni page', ['Hi Alex, you can now message the team, sign up for events and find other alumni.'],
    'https://one.ufsolargators.org/sgaa/#/', 'Open the Alumni page', [], undefined]);
  assert.match(emailHtml(j), /You get this once, because you asked to join/);
  assert.doesNotMatch(emailHtml(j), /My account|I can help/);
});

test('alumni hub messages: replies go to the alum, the sender name says who, the link opens Messages', () => {
  const row = { event: 'sgaa_message', payload: { recipient_name: 'Cory Coordinator', from_name: 'Alex Alum', from_kind: 'an alum',
    reply_to: 'alex.alum@gmail.com', what: 'Carbon fiber prepreg', need: 'Carbon fiber prepreg', details: 'I can help.\nCall me.', app_path: 'sgaa/#/messages' } };
  const m = render(row, { siteUrl: 'https://one.ufsolargators.org/orders/' });
  assert.equal(m.subject, 'Alumni page: Carbon fiber prepreg');
  assert.deepEqual(m.lines, ['Hi Cory, Alex Alum (an alum) sent you a message on the Alumni page.', 'About: Carbon fiber prepreg', 'I can help.', 'Call me.',
    'Reply to this email to answer Alex Alum directly.']);
  assert.equal(m.link, 'https://one.ufsolargators.org/sgaa/#/messages');
  assert.equal(m.replyTo, 'alex.alum@gmail.com');
  assert.equal(m.fromName, 'Alex Alum via one.solar');
  assert.match(emailHtml(m), /contact on the Solar Gators Alumni page/);
  assert.equal(flowPayload({ email: 'x@ufl.edu', channel: 'email' }, m).replyTo, 'alex.alum@gmail.com');
  // No need: the "About" line drops out. Other events get no Reply-To.
  const general = render({ event: 'sgaa_message', payload: { ...row.payload, need: '' } }, {});
  assert.ok(!general.lines.some((l) => l.startsWith('About')));
  assert.equal(render({ event: 'approved', payload }, settings).replyTo, undefined);
});

test('a Reply-To is only ever one plain address (no header injection, no names)', () => {
  assert.equal(plainEmail('alex@gmail.com'), 'alex@gmail.com');
  for (const bad of ['alex@gmail.com\r\nBcc: x@y.z', 'Alex <alex@gmail.com>', 'a@b', '', null, 'a,b@c.d']) assert.equal(plainEmail(bad), '', String(bad));
  const m = render({ event: 'sgaa_message', payload: { from_name: 'Evil "Name" <x>\r\n', reply_to: 'x@y.z\nBcc: z@z.z' } }, {});
  assert.equal(m.replyTo, undefined);
  assert.equal(m.fromName, 'Evil Name x via one.solar');
});

test('the team logo sits under the email and the Teams card (when the website address is set)', () => {
  const m = render({ event: 'approved', payload }, settings);
  const logo = 'https://solar-gators.github.io/Orders-Form/shared/assets/solar-gators-logo.png';
  assert.equal(m.logo, logo);
  assert.match(emailHtml(m), new RegExp(`<img src="${logo}"`));
  const card = flowPayload({ email: 'member@ufl.edu', channel: 'teams' }, m).attachments[0].content;
  assert.deepEqual(card.body.at(-1), { type: 'Image', url: logo, altText: 'Solar Gators', width: '120px', spacing: 'Large' });
  // the address saved in Admin is the Orders app's; the file has to be where the site really keeps it
  const live = render({ event: 'approved', payload }, { ...settings, siteUrl: 'https://one.ufsolargators.org/orders/' }).logo;
  assert.equal(live, 'https://one.ufsolargators.org/shared/assets/solar-gators-logo.png');
  assert.ok(existsSync(new URL(`..${new URL(live).pathname}`, import.meta.url)), 'the site has no such file');
  // the team's own, from Logo & accent: only ever a file of ours (191)
  const own = ownLogoUrl('https://db.example.test', '11111111-2222-3333-4444-555555555555.png');
  assert.equal(own, 'https://db.example.test/storage/v1/object/public/site-pictures/11111111-2222-3333-4444-555555555555.png');
  assert.equal(render({ event: 'approved', payload }, { ...settings, ownLogo: own }).logo, own);
  for (const bad of ['', null, '../x.png', 'https://evil.test/a.png', '11111111-2222-3333-4444-555555555555.jpg']) assert.equal(ownLogoUrl('https://db.example.test', bad), '');
  const bare = render({ event: 'approved', payload }, { templates: settings.templates }); // no website address yet
  assert.equal(bare.logo, '');
  assert.doesNotMatch(emailHtml(bare), /<img/);
});

// Who may run the function (S-7): a team member's sign-in, or the scheduled job's secret. Nothing else.
{
  const USER = '11111111-2222-3333-4444-555555555555';
  const env = (k) => ({ SUPABASE_URL: 'https://p.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'service', CRON_SECRET: 'cron-secret-123' })[k];
  const req = (headers) => new Request('https://p.supabase.test/functions/v1/send-notifications', { method: 'POST', headers });
  /** A pretend Supabase: which tokens are signed in, and who has a team role. */
  const fakeFetch = (tokens, members) => async (url, init) => {
    if (url.endsWith('/auth/v1/user')) {
      const id = tokens[init.headers.Authorization.replace('Bearer ', '')];
      return id ? new Response(JSON.stringify({ id })) : new Response('{}', { status: 401 });
    }
    const id = url.match(/user_id=eq\.([^&]+)/)[1];
    return new Response(JSON.stringify(members.includes(id) ? [{ role: 'member' }] : []));
  };
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const site = `h.${part({ sub: USER, name: 'Zoë ÿÿÿ' })}.s`, ai = `h.${part({ sub: USER, client_id: 'practice-ai', name: 'Zoë ÿÿÿ' })}.s`;
  const checks = [
    ['a team member\'s real-looking website token', { authorization: `Bearer ${site}` }, { [site]: USER }, [USER], 'member'],
    ['the AI a team member connected', { authorization: `Bearer ${ai}` }, { [ai]: USER }, [USER], ''],
    ['a team member\'s sign-in', { authorization: 'Bearer aaa.bbb.ccc' }, { 'aaa.bbb.ccc': USER }, [USER], 'member'],
    ['a Guest or former member (no team role)', { authorization: 'Bearer aaa.bbb.ccc' }, { 'aaa.bbb.ccc': USER }, [], ''],
    ['an expired or made-up token', { authorization: 'Bearer xxx.yyy.zzz' }, {}, [USER], ''],
    ['the public key alone', { authorization: 'Bearer sb_publishable_abc' }, {}, [], ''],
    ['nothing at all', {}, {}, [], ''],
    ['the scheduled job with the right secret', { 'x-cron-secret': 'cron-secret-123' }, {}, [], 'cron'],
    ['a wrong secret', { 'x-cron-secret': 'cron-secret-124' }, {}, [], ''],
  ];
  for (const [what, headers, tokens, members, expected] of checks) {
    try {
      assert.equal(await caller(req(headers), env, fakeFetch(tokens, members)), expected, what);
      passed++;
      console.log(`  ✓ caller check: ${what} → ${expected || 'refused'}`);
    } catch (err) {
      console.error(`  ✗ caller check: ${what}\n    ${err.message}`);
      process.exitCode = 1;
    }
  }
  // Without CRON_SECRET set, no header value works (an empty secret never matches).
  const noCron = (k) => (k === 'CRON_SECRET' ? undefined : env(k));
  assert.equal(await caller(req({ 'x-cron-secret': '' }), noCron, fakeFetch({}, [])), '');
  passed++;
  // Only the schedule's own run counts as "the schedule came by", and a database that doesn't know it yet stops nothing.
  const said = [];
  for (const who of ['cron', 'member', '']) await noteSchedule(async (path) => { said.push([who, path]); throw new Error('404'); }, who);
  assert.deepEqual(said, [['cron', 'rpc/os_schedule_ran']]);
  passed++;
}

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
