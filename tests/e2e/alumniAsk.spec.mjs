/**
 * From a work item to an alum's help (163): a lead shows it to alumni from the item's ⋯ menu, a stranger offers help without an account and
 * confirms by email, the lead answers and says how it ended. Also what a member and a lead of another Space don't see. Fake backend only.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const made = (name, email, n) => ({ name, email, password: ['ask', 'fake', 'e2e', n].join('-') });
const LEAD = made('Lena Lead', 'ask-lead@ufl.edu', 1), OTHER = made('Otto Other', 'ask-other@ufl.edu', 2), MEMBER = made('Mel Member', 'ask-member@ufl.edu', 3), ADMIN = made('Ada Admin', 'ask-admin@ufl.edu', 4);

/** out: somebody is signed in and signs out first. */
async function signIn(page, who, { out = true } = {}) {
  if (out) await signOut(page);
  else await open(page, '/orders/', '#auth-form');
  await page.fill('#l-email', who.email);
  await page.fill('#l-pass', who.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
}
/** A picture with a comment hidden in it, as cameras write where they were. */
const hidden = (page) => page.evaluate(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
  c.getContext('2d').fillRect(0, 0, 40, 30);
  const bytes = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, 'image/jpeg'))).arrayBuffer());
  const note = new TextEncoder().encode('SECRET-PLACE');
  return [0xff, 0xd8, 0xff, 0xfe, 0, note.length + 2, ...note, ...bytes.slice(2)];
});

test('an idea from Workbench to an alum\'s help and back', async ({ page }) => {
  test.setTimeout(360000);
  const problems = await watch(page);
  let key, id;

  await test.step('a team, a Space and an item', async () => {
    await signUp(page, ADMIN, ['member', 'admin']);
    for (const [who, role] of [[LEAD, 'subsystem_lead'], [OTHER, 'subsystem_lead'], [MEMBER, null]]) {
      await signOut(page);
      await signUp(page, who, ['member', role].filter(Boolean));
    }
    await sql(page, 'update profiles set accepted_at = now()');
    await signIn(page, ADMIN);
    await open(page, '/projects/#/projects', '#app h1');
    ({ key, id } = await page.evaluate(async ([lead, other]) => {
      const { supabase } = await import('/orders/js/supabase.js');
      const call = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
      const q = (s, p) => window.fakeSql(s, p);
      const [div] = await q(`insert into org_divisions (name) values ('Ask division') returning id`);
      const subs = {};
      for (const [name, email] of [['Ask Array', lead], ['Ask Brakes', other]]) {
        [subs[name]] = await q('insert into org_subsystems (division_id, name) values ($1, $2) returning id', [div.id, name]);
        await q('delete from person_org where user_id = (select id from profiles where email = $1)', [email]);
        await q('insert into person_org (user_id, division_id, subsystem_id, leads) select id, $2, $3, true from profiles where email = $1', [email, div.id, subs[name].id]);
      }
      const space = await call('pm_save_project', { p_id: null, p: { key: 'ASK', name: 'Array work' } });
      await q(`update pm_projects set visibility = 'team', subsystem_id = $2 where id = $1`, [space.id, subs['Ask Array'].id]);
      await q(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
      const [type] = await q('select id from pm_types where project_id = $1 order by sort limit 1', [space.id]);
      return call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: type.id, title: 'Folding array hinge', description: 'It folds flat in ten seconds. Lena has the $450 quote. It weighs half as much.' } });
    }, [LEAD.email, OTHER.email]));
  });

  await test.step('a member and a lead of another Space don\'t see it, nor can they open its page', async () => {
    for (const who of [MEMBER, OTHER]) {
      await signIn(page, who);
      await open(page, `/projects/#/projects/item/${key}`, '.pm-item');
      await page.locator('.pm-more > summary').click();
      await expect(page.locator('.pm-more [data-copy-link]')).toBeVisible();
      await expect(page.locator('[data-share-alumni]')).toHaveCount(0);
      await open(page, `/sgaa/?fake#/show/${id}`, '.empty');
      await expect(page.locator('main')).toContainText('for the leads of its Space');
    }
  });

  await test.step('the lead opens it from the ⋯ menu: a draft from the item, with a preview', async () => {
    await signIn(page, LEAD);
    await open(page, `/projects/#/projects/item/${key}`, '.pm-item');
    await expect(page.locator('[data-share-alumni]')).toBeHidden();
    await page.locator('.pm-more > summary').click();
    await page.click('[data-share-alumni]');
    await expect(page.locator('#s-title')).toHaveValue('Folding array hinge');
    await expect(page.locator('#s-summary')).toHaveValue('It folds flat in ten seconds.');
    await expect(page.locator('[data-left]')).toContainText('1 sentence');
    await expect(page.locator('.stay-inside')).toContainText('Comments');
    const preview = page.locator('[data-preview]');
    await expect(preview).toContainText('It folds flat in ten seconds.');
    await expect(preview).not.toContainText('Lena');
    expect(await sql(page, 'select 1 from sgaa_needs')).toEqual([]);   // looking shares nothing

    await page.fill('#s-why', 'More sun while charging. Ask Lena or call 352-555-0101.');
    await expect(preview).toContainText('call 352-555-0101');
    await expect(page.locator('[data-flags]')).toContainText('352-555-0101');
    await expect(page.locator('[data-flags]')).toContainText('“Lena” in Why it matters is a teammate\'s name');
    await page.locator('.flag', { hasText: 'Lena' }).locator('[data-out]').click();
    await expect(page.locator('#s-why')).toHaveValue('More sun while charging.');
    await expect(page.locator('[data-flags]')).toBeHidden();
    await page.fill('#s-missing', 'Two titanium hinges');
    await page.fill('#s-cost', '1,250');
    await page.fill('#s-by', '2099-03-01');
    await expect(preview).toContainText('About $1,250, by Mar 1, 2099');
  });

  let need;
  await test.step('the picture is drawn again before it goes up, and publishing is a press of its own', async () => {
    await page.setInputFiles('[data-own-pic]', { name: 'Lena at home.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await hidden(page)) });
    await expect(page.locator('[data-preview] img')).toBeVisible();
    await page.click('[data-draft]');
    await expect(page.locator('.alert-success')).toContainText('Saved as a draft');
    [need] = await sql(page, 'select id, status, photo_path from sgaa_needs');
    expect(need.status).toBe('draft');
    expect(need.photo_path).toMatch(/^needs\/[0-9a-f-]{36}\/photo\.jpg$/);
    const [before, after] = await page.evaluate(async (bytes) => {
      const { cleanPicture } = await import('/sgaa/picture.js');
      const from = new File([new Uint8Array(bytes)], 'Lena at home.jpg', { type: 'image/jpeg' });
      const made = await cleanPicture(from);
      const words = async (f) => f.name + new TextDecoder('latin1').decode(await f.arrayBuffer());
      return [await words(from), await words(made)];
    }, await hidden(page));
    expect(before).toContain('SECRET-PLACE');
    expect(after).toMatch(/^photo\.jpg/);
    expect(after.length).toBeGreaterThan(100);
    expect(after).not.toMatch(/SECRET-PLACE|Lena/);
    await page.click('form[data-form="ask"] [type=submit]');
    await expect(page).toHaveURL(new RegExp(`#/need/${need.id}$`));
    await expect(page.locator('.alert-success')).toContainText('on the Alumni page');
  });

  const link = async (email) => (await sql(page, `select payload ->> 'app_path' as path from notification_outbox where event = 'sgaa_confirm' and email = $1 order by id desc limit 1`, [email]))[0].path;
  const send = async (name, email, note, kind = 'part') => {
    await page.goto('about:blank');   // a new visit
    await open(page, `/sgaa/?fake#/offer/${need.id}`, 'form[data-form="offer"]');
    await page.check(`[name=kind][value=${kind}]`);
    if (kind === 'money') await page.fill('#o-amount', '200');
    else await page.fill('#o-detail', 'Two hinges from my shop');
    await page.fill('#o-note', note);
    await page.fill('#o-name', name);
    await page.fill('#o-email', email);
    await page.click('form[data-form="offer"] [type=submit]');
    await expect(page.locator('main h1')).toHaveText('Check your email');
  };

  await test.step('a stranger sees the idea and offers help without an account', async () => {
    await signOut(page);
    await open(page, '/sgaa/?fake', '.need-card');
    await page.click('.need-card h3 a');
    await expect(page.locator('main')).not.toContainText('Lena');
    await expect(page.locator('.need-side')).toContainText('No account needed');
    await page.click('.idea-help a');
    await expect(page.locator('#o-amount')).toBeHidden();
    await page.click('form[data-form="offer"] [type=submit]');
    await expect(page.locator('.form-error')).toBeVisible();   // no name or address yet
    await send('Pat Example', 'pta@example.com', 'They are spare.');
    await page.click('[data-act=offer-again]');   // a slip in the address: the form is back as it was filled in
    await expect(page.locator('#o-note')).toHaveValue('They are spare.');
    await expect(page.locator('#o-email')).toBeFocused();
    await page.fill('#o-email', 'pat@example.com');
    await page.click('form[data-form="offer"] [type=submit]');
    await expect(page.locator('main')).toContainText('We sent a link to pat@example.com');
    expect(await sql(page, 'select confirmed_at from sgaa_offers')).toEqual([{ confirmed_at: null }, { confirmed_at: null }]);
    await open(page, `/${(await link('pat@example.com')).replace('sgaa/', 'sgaa/?fake')}`, '.offer-list');
    await expect(page.locator('.offer-list')).toContainText('Two hinges from my shop');
    await page.click('[data-do=yes]');
    await expect(page.locator('main h1')).toHaveText('Thank you!');
    await expect(page).not.toHaveURL(/confirm/);
    await send('Junk Sender', 'junk@example.com', 'Buy now');   // never confirmed
    await send('Quinn Example', 'quinn@example.com', 'For the hinges', 'money');
    await open(page, `/${(await link('quinn@example.com')).replace('sgaa/', 'sgaa/?fake')}`, '.offer-list');
    await page.click('[data-do=no]');
    await expect(page.locator('main h1')).toHaveText('Sorry about that');
  });

  await test.step('a member doesn\'t get to read offers; the lead answers from the Inbox', async () => {
    await signIn(page, MEMBER, { out: false });
    await open(page, `/sgaa/?fake#/offers/${need.id}`, '.empty');
    await expect(page.locator('main')).not.toContainText('Pat');
    await signIn(page, LEAD);
    await open(page, `/projects/#/projects/item/${key}`, '[data-alumni-card]');
    await expect(page.locator('[data-alumni-card]')).toContainText('1 offer to help, 1 to answer');
    await open(page, '/inbox/#/inbox', '[role=option]');
    await page.locator('[role=option]', { hasText: 'Folding array hinge' }).click();
    await page.locator('.os-inbox-preview a', { hasText: 'Read the offers' }).click();
    await expect(page.locator('.offer')).toHaveCount(1);
    await expect(page.locator('.offer')).toContainText('Pat Example');
    await page.click('[data-act=offer-yes]');
    await page.fill('#ask-text', 'Please bring them on Saturday.');
    await page.click('[data-ask-ok]');
    await expect(page.locator('.alert-success')).toContainText('You said yes');
    const [mail] = await sql(page, `select email, payload from notification_outbox where event = 'sgaa_answer'`);
    expect(mail.email).toBe('pat@example.com');
    expect(mail.payload.details).toContain('Please bring them on Saturday.');
    await page.click('[data-act=offer-arrived]');
    await expect(page.locator('.offer')).toContainText('Arrived');
    await expect(page.locator('[data-act=offer-card]')).toHaveCount(0);   // a sponsor card needs the Sponsors permission
  });

  await test.step('it ends: thanks, and one email with what it became', async () => {
    await page.click('[data-act=need-end][data-do=helped]');
    await page.fill('#ask-text', 'An alum brought two hinges.');
    await page.click('[data-ask-ok]');
    await page.fill('#t-text', 'It folds in eight seconds now.');
    await page.click('form[data-form="tell"] [type=submit]');
    await page.click('[data-ask-ok]');
    await expect(page.locator('.alert-success')).toContainText('Sent to one person');
    await expect(page.locator('#t-text')).toHaveCount(0);
    expect(await sql(page, `select email from notification_outbox where event = 'sgaa_became'`)).toEqual([{ email: 'pat@example.com' }]);
    await signIn(page, ADMIN);
    await open(page, `/sgaa/?fake#/offers/${need.id}`, '.offer');
    await page.click('[data-act=offer-card]');
    await expect(page.locator('.offer a', { hasText: 'Open the sponsor card' })).toBeVisible();
    await signOut(page);
    await open(page, '/sgaa/?fake', '.thanks-row');
    await expect(page.locator('.thanks-row')).toContainText('An alum brought two hinges.');
    await expect(page.locator('.need-card')).toHaveCount(0);
    await page.click('.thanks-row a');
    await expect(page.locator('main')).toContainText('Thank you! An alum helped');
    await expect(page.locator('main')).toContainText('An alum brought two hinges.');
    await expect(page.locator('main')).not.toContainText('Pat');
    await expect(page.locator('main')).not.toContainText('I can help');
  });

  await test.step('archiving the item takes it down, and whoever put it up hears', async () => {
    await signIn(page, ADMIN, { out: false });
    await open(page, '/projects/#/projects', '#app h1');
    await page.evaluate(async (i) => { const { supabase } = await import('/orders/js/supabase.js'); const { error } = await supabase.rpc('pm_archive_item', { p_id: i, p_archived: true }); if (error) throw new Error(error.message); }, id);
    await expect.poll(async () => (await sql(page, 'select status from sgaa_needs'))[0].status).toBe('draft');
    await signIn(page, LEAD);
    await open(page, '/inbox/#/inbox/updates', '[role=option]');
    await expect(page.getByRole('listbox', { name: 'Items' })).toContainText('"Folding array hinge" is off the Alumni page');
  });
  expect(problems).toEqual([]);
});

test('on a phone: "I can help" stays in reach, and nothing is wider than the screen', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['member', 'admin']);
  const [{ id }] = await sql(page, `insert into sgaa_needs (title, summary, missing, cost_estimate, status, body, why) values ('A very light wheel mount', 'It weighs half as much.', 'One bar', 400, 'open', '', 'Less to push.') returning id`);
  await signOut(page);
  await page.setViewportSize({ width: 375, height: 740 });
  for (const at of ['', `#/need/${id}`, `#/offer/${id}`]) {
    await open(page, `/sgaa/?fake${at}`, 'main h1');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), at).toBeLessThanOrEqual(0);
    if (at.includes('need')) await expect(page.locator('.help-bar .btn')).toBeInViewport();
  }
  await page.setViewportSize({ width: 1280, height: 800 });   // the account menu is somewhere else on a phone
  await signIn(page, ADMIN, { out: false });
  await page.setViewportSize({ width: 375, height: 740 });
  await open(page, `/sgaa/?fake#/offers/${id}`, 'main h1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});
