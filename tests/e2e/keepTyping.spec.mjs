/**
 * What you're typing isn't lost: to the page being drawn again after a save (Sponsors, Workbench), or to a sign-in that
 * expired (event form, sponsor note, work description). One double click saves one note.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, answer } from './helpers.mjs';

const password = 'fake-only-typing-pass-1';
const rows = async (page, q, p) => { const r = await sql(page, q, p); return r.rows || r; };
/** The sign-in ends by itself (nobody pressed "Sign out"), as when it expires. */
const expire = (page) => page.evaluate(async () => { (await import('/orders/js/supabase.js')).supabase.auth.signOut(); });
const signIn = async (page, email) => {
  await expect(page).toHaveURL(/\/sign-in\//);
  await page.fill('#l-email', email);
  await page.fill('#l-pass', password);
  await page.locator('#auth-form [type="submit"]').click();
};
const kept = (page) => page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('onesolar:draft:')));
const mark = (page) => page.evaluate(() => document.querySelector('#app').firstElementChild.setAttribute('data-old', ''));
const redrawn = (page) => expect(page.locator('[data-old]')).toHaveCount(0);

async function sponsor(page) {
  await signUp(page, { name: 'Bea Coordinator', email: 'bea@ufl.edu', password }, ['member', 'coordinator']);
  const [{ id }] = await rows(page, `insert into sponsor_cards (name, stage, season, contact_name, contact_email) values ('Ford', 'contacted', current_season(), 'Jamie', 'old@example.com') returning id`);
  await open(page, `/sponsors/#/sponsors/${id}`, '.sp-page');
  return id;
}
async function item(page) {
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password }, ['member', 'admin']);
  await open(page, '/projects/', '#app h1');
  const key = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'TYP', name: 'Typing' } });
    const [{ id: type }] = await window.fakeSql(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id]);
    const it = await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: type, title: 'Cut the mould' } });
    return it.key;
  });
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/item/${key}`, '[data-open-card="checklist"]');
  await page.locator('[data-open-card="checklist"]').click();   // an empty checklist is a button until it's opened
  return key;
}

test('Sponsors: the next box keeps every letter while the last one saves; a double click saves one note', async ({ page }) => {
  const problems = await watch(page);
  const id = await sponsor(page);
  const field = (k) => page.locator(`[data-field="${k}"]`);
  await field('contact_name').getByRole('button').click();
  await field('contact_name').locator('input').fill('Dana Reyes');
  await mark(page);
  await page.keyboard.press('Enter');
  await field('contact_email').getByRole('button').click();
  await page.keyboard.type('dana.reyes@example.com', { delay: 60 });
  await redrawn(page);
  await expect(field('contact_email').locator('input')).toBeFocused();
  await expect(field('contact_email').locator('input')).toHaveValue('dana.reyes@example.com');
  await expect(field('contact_name')).toContainText('Dana Reyes');
  await expect(page.locator('#contact-form')).toBeHidden();   // it wasn't open before the redraw
  await page.keyboard.press('Enter');
  await expect(field('contact_email').getByRole('link')).toHaveText('dana.reyes@example.com');
  expect((await rows(page, `select contact_name n, contact_email e from sponsor_cards`))[0]).toEqual({ n: 'Dana Reyes', e: 'dana.reyes@example.com' });

  // a note begun while a detail saves, cursor in the middle of it
  await field('contact_name').getByRole('button').click();
  await field('contact_name').locator('input').fill('Dana R');
  await mark(page);
  await page.keyboard.press('Enter');
  await page.locator('#comment-form .rt-area').click();
  await page.keyboard.type('She said yes, and wants the packet', { delay: 50 });
  await redrawn(page);
  await expect(page.locator('#comment')).toHaveValue('She said yes, and wants the packet');
  await page.locator('#comment-form [type="submit"]').dblclick();
  await expect(page.locator('.sponsor-timeline')).toContainText('wants the packet');
  await expect(page.locator('#comment')).toHaveValue('');

  // a logged contact: also once, and half of one asks before leaving
  await page.click('#log-contact');
  await page.fill('#contact-note', 'Called Dana');
  await page.locator('#contact-form [type="submit"]').dblclick();
  await expect(page.locator('.sponsor-timeline')).toContainText('Called Dana');
  await expect(page.locator('#contact-form')).toBeHidden();
  await page.waitForTimeout(500);
  expect((await rows(page, `select count(*)::int n from sponsor_activity where body like '%wants the packet%' or body like '%Called Dana%'`))[0].n).toBe(2);
  await page.click('#log-contact');
  await page.fill('#contact-note', 'Half a note');
  await page.evaluate(() => (location.hash = '#/sponsors'));
  expect(await answer(page, false)).toContain('Leave this page without saving?');
  await expect(page.locator('#contact-note')).toHaveValue('Half a note');
  await page.evaluate(() => (location.hash = '#/sponsors'));
  await answer(page, true);
  await expect(page.locator('.sp-page')).toHaveCount(0);
  expect(await kept(page)).toEqual([]);   // left without saving: forgotten
  await page.evaluate((x) => (location.hash = `#/sponsors/${x}`), id);
  await expect(page.locator('#contact-form')).toBeHidden();
  expect(problems).toEqual([]);
});

test('Workbench: a description, a comment and a title typed while something else saves keep every letter', async ({ page }) => {
  test.setTimeout(240_000);   // typed at a person's speed, with a save in between each time
  const problems = await watch(page);
  await item(page);
  const saveOther = async () => {   // "Watch": saves, then draws the page again
    await mark(page);
    await page.click('button[data-watch]');
  };
  await saveOther();
  await page.locator('[data-edit-desc]').first().click();
  await page.keyboard.type('Use the new mould, and check it twice', { delay: 60 });
  await redrawn(page);
  await expect(page.locator('.pm-desc-form textarea')).toHaveValue('Use the new mould, and check it twice');
  await mark(page);
  await page.keyboard.press('Control+Enter');
  await redrawn(page);
  await expect(page.locator('.pm-desc-form')).toHaveCount(0);
  await expect(page.locator('[data-desc]')).toContainText('check it twice');

  await saveOther();
  await page.locator('[data-check-add] input').click();
  await page.keyboard.type('Sand the edges', { delay: 60 });
  await redrawn(page);
  await expect(page.locator('[data-check-add] input')).toHaveValue('Sand the edges');
  await page.keyboard.press('Enter');
  await expect(page.locator('.pm-checklist')).toContainText('Sand the edges');

  await saveOther();
  await page.locator('[data-comment] .rt-area').click();
  await page.keyboard.type('I measured it twice', { delay: 70 });
  await redrawn(page);
  await expect(page.locator('[data-comment] textarea')).toHaveValue('I measured it twice');
  // typing something else saves; the comment that isn't sent yet stays
  await saveOther();
  await page.locator('[data-rename-title]').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Cut the front mould', { delay: 70 });
  await redrawn(page);
  await expect(page.locator('.pm-title-input')).toHaveValue('Cut the front mould');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-comment] textarea')).toHaveValue('I measured it twice');
  await page.locator('[data-comment] [type="submit"]').click();
  await expect(page.locator('[data-feed]')).toContainText('I measured it twice');
  await expect(page.locator('[data-comment] textarea')).toHaveValue('');
  await expect.poll(async () => (await rows(page, `select title t from pm_items where description like '%check it twice%'`))[0].t).toBe('Cut the front mould');
  expect(await kept(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('A sign-in that expires: the description, sponsor note and event form are back after signing in again', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const key = await item(page);
  await page.locator('[data-edit-desc]').first().click();
  await page.keyboard.type('Half a description');
  await expire(page);
  await signIn(page, 'ada@ufl.edu');
  await expect(page).toHaveURL(new RegExp(`/projects/#/projects/item/${key}`));
  await expect(page.locator('.pm-desc-form .rt-area')).toHaveText('Half a description');
  await expect(page.locator('.pm-desc-form')).toContainText('What you were writing is back, not saved yet');
  await page.locator('.pm-desc-form [type="submit"]').click();
  await expect(page.locator('.pm-desc-form')).toHaveCount(0);
  expect(await kept(page)).toEqual([]);

  const [{ id }] = await rows(page, `insert into sponsor_cards (name, stage, season) values ('Ford', 'contacted', current_season()) returning id`);
  await open(page, `/sponsors/#/sponsors/${id}`, '.sp-page');
  await page.locator('#comment-form .rt-area').click();
  await page.keyboard.type('Half a note');
  await expire(page);
  await signIn(page, 'ada@ufl.edu');
  await expect(page.locator('#comment-form .rt-area')).toHaveText('Half a note');
  await page.locator('[data-typing-back] button').click();
  await expect(page.locator('#comment')).toHaveValue('');
  expect(await kept(page)).toEqual([]);

  await open(page, '/events/#/events/new', '#ev-title');
  await page.fill('#ev-title', 'Testing day');
  await page.fill('#ev-start', '2027-02-10T18:30');
  await page.locator('[name=mode][value=some]').check();
  await page.locator('[name=role][value=treasurer]').check();
  await page.locator('[data-q-add]').click();
  await page.keyboard.type('What did you test?');
  await expire(page);
  await signIn(page, 'ada@ufl.edu');
  await expect(page.locator('[data-draft]')).toContainText('What you filled in before is back');
  await expect(page.locator('#ev-title')).toHaveValue('Testing day');
  await expect(page.locator('#ev-start')).toHaveValue('2027-02-10T18:30');
  await expect(page.locator('[name=role][value=treasurer]')).toBeChecked();
  await expect(page.locator('.ev-q-label')).toHaveValue('What did you test?');
  await page.click('[data-submit]');
  await expect(page.locator('#app h1')).toContainText('Testing day');
  expect(await kept(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('A shared computer: signing out yourself, in this tab or another, or someone else signing in, forgets it', async ({ page, context }) => {
  test.setTimeout(240_000);
  const id = await sponsor(page);
  const write = async () => {
    await open(page, `/sponsors/#/sponsors/${id}`, '.sp-page');
    await page.locator('#comment-form .rt-area').click();
    await page.keyboard.type('Private words');
    expect((await kept(page)).length).toBe(1);
  };
  await write();
  await page.click('#account-btn');
  await page.click('#menu-sign-out');
  expect(await answer(page, false)).toContain('Leave this page without saving?');   // still signed in, still there
  await expect(page.locator('#comment')).toHaveValue('Private words');
  await page.click('#account-btn');
  await page.click('#menu-sign-out');
  await answer(page, true);
  await expect(page.locator('.os-lock h1')).toHaveText('You signed out');
  await page.locator('.os-lock a').click();
  await expect(page).toHaveURL(/\/sign-in\//);
  expect(await kept(page)).toEqual([]);

  await signIn(page, 'bea@ufl.edu');
  await expect(page).not.toHaveURL(/\/sign-in\//);
  await write();
  const other = await context.newPage();   // "Sign out" in another tab reaches this one
  await other.goto('/shared/version.js');
  await other.evaluate(async () => (await import('/shared/drafts.js')).forgetDrafts());
  await expect.poll(() => kept(page)).toEqual([]);
  await other.close();
  await page.keyboard.type(' more');   // before this tab has left the page
  expect(await kept(page)).toEqual([]);

  await page.evaluate(async () => { const d = await import('/shared/drafts.js'); d.draftsFor(d.draftOwner()); });   // signed in again
  await page.keyboard.type(' again');
  await page.evaluate(() => { const k = Object.keys(sessionStorage).find((x) => x.startsWith('onesolar:draft:')); sessionStorage.setItem('onesolar:draft:someone-else:sponsor:x', sessionStorage.getItem(k)); });
  await page.evaluate(async () => (await import('/shared/drafts.js')).draftsFor('a-third-person'));   // what signing in does
  expect(await kept(page)).toEqual([]);
});

test('A page that can\'t put its text back stays open when the sign-in expires, and is as it was after signing in again', async ({ page }) => {
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password }, ['member', 'admin']);
  await open(page, '/orders/', '#app h1');
  await page.evaluate(async () => {
    const { guardLeaving } = await import('/orders/js/leaveGuard.js');
    const box = document.createElement('input');
    box.id = 'unsaved-box';
    box.value = 'typed';
    document.querySelector('#app').firstElementChild.append(box);
    guardLeaving(box, () => true);
  });
  await expire(page);
  await expect(page.locator('#signed-out-note')).toContainText('sign in again in another tab');
  await expect(page.locator('#unsaved-box')).toHaveValue('typed');
  await expect(page.locator('.ask-dialog')).toHaveCount(0);
  // signed in again: the page is as it was, and the line goes
  await page.evaluate(async ([email, pass]) => (await import('/orders/js/supabase.js')).supabase.auth.signInWithPassword({ email, password: pass }), ['ada@ufl.edu', password]);
  await expect(page.locator('#signed-out-note')).toHaveCount(0);
  await expect(page.locator('#unsaved-box')).toHaveValue('typed');
});

/** Make some database calls slow, so the page is drawn again in the middle of others: { function name: ms }. */
const slow = (page, ms) => page.evaluate(async (wait) => {
  const { supabase } = await import('/orders/js/supabase.js');
  const rpc = supabase.rpc.bind(supabase);
  supabase.rpc = (fn, args) => (wait[fn] ? new Promise((r) => setTimeout(r, wait[fn])).then(() => rpc(fn, args)) : rpc(fn, args));
}, ms);

test('Someone else signed in while the page is open sees nothing of what was being typed', async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, { name: 'Cam Other', email: 'cam@ufl.edu', password }, ['member', 'admin']);
  await signOut(page);
  const key = await item(page);
  const [{ id }] = await rows(page, `insert into sponsor_cards (name, stage, season) values ('Ford', 'contacted', current_season()) returning id`);
  const become = async (email) => {
    await page.evaluate(async ([e, p]) => (await import('/orders/js/supabase.js')).supabase.auth.signInWithPassword({ email: e, password: p }), [email, password]);
  };
  for (const [path, box, value] of [[`/sponsors/#/sponsors/${id}`, '#comment-form .rt-area', '#comment'], [`/projects/#/projects/item/${key}`, '[data-comment] .rt-area', '[data-comment] textarea'],
    ['/events/#/events/new', '#ev-title', '#ev-title']]) {
    await page.goto('about:blank');
    await open(page, path, box);
    await page.locator(box).click();
    await page.keyboard.type('Private words');
    await become('cam@ufl.edu');   // the page is cleared and locked (shared/person-lock.js)
    await expect(page.locator('.os-lock')).toBeVisible();
    await expect.poll(() => kept(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.outerHTML)).not.toContain('Private words');
    await page.click('.os-lock button');   // Reload the page
    await expect(page.locator('.account-name').first()).toHaveText('Cam Other');
    await expect(page.locator(value)).toHaveValue('');
    expect(await kept(page)).toEqual([]);
    await become('ada@ufl.edu');
    await expect(page.locator('.os-lock')).toBeVisible();
  }
});

test('Sponsors: what is typed in a write-up while it saves stays, and can be saved next', async ({ page }) => {
  const id = await sponsor(page);
  await slow(page, { save_sponsor_card_checked: 2500 });
  await page.getByRole('button', { name: 'Edit About this sponsor' }).click();
  const area = page.locator('[data-write="description"] .rt-area');
  await area.click();
  await page.keyboard.type('First part');
  await mark(page);
  await page.locator('[data-write="description"] [type="submit"]').click();
  await area.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(', second part');
  await redrawn(page);
  await expect(area).toHaveText('First part, second part');
  await mark(page);
  await page.locator('[data-write="description"] [type="submit"]').click();
  await redrawn(page);
  await expect(page.locator('[data-write="description"] form')).toHaveCount(0);
  await expect(page.locator('#card-errors')).toBeEmpty();
  expect((await rows(page, 'select description d from sponsor_cards where id = $1', [id]))[0].d).toBe('First part, second part');
  expect(await kept(page)).toEqual([]);
});

test('Sponsors: a note sent while the page is drawn again leaves the box, and is posted once', async ({ page }) => {
  await sponsor(page);
  await slow(page, { save_sponsor_card_checked: 1800, os_save_once: 3500 });
  await page.locator('[data-field="contact_name"]').getByRole('button').click();
  await page.locator('[data-field="contact_name"] input').fill('Dana');
  await mark(page);
  await page.keyboard.press('Enter');
  await page.locator('#comment-form .rt-area').click();
  await page.keyboard.type('She said yes');
  await page.locator('#comment-form [type="submit"]').click();
  await redrawn(page);   // the detail is saved; the note isn't yet
  await page.locator('#comment-form [type="submit"]').click();
  await expect(page.locator('.sponsor-timeline')).toContainText('She said yes');
  await expect(page.locator('#comment')).toHaveValue('');
  await expect(page.locator('#comment-form [type="submit"]')).toBeEnabled();
  await page.locator('#comment-form [type="submit"]').click();
  await page.waitForTimeout(4000);
  expect((await rows(page, `select count(*)::int n from sponsor_activity where body = 'She said yes'`))[0].n).toBe(1);
  expect(await kept(page)).toEqual([]);
});

test('Workbench: what is typed in a description after Ctrl+Enter stays', async ({ page }) => {
  await item(page);
  await slow(page, { pm_update_item: 2500 });
  await page.locator('[data-edit-desc]').first().click();
  await page.keyboard.type('First part');
  await mark(page);
  await page.keyboard.press('Control+Enter');
  await page.keyboard.type(', second part');
  await redrawn(page);
  await expect(page.locator('.pm-desc-form .rt-area')).toHaveText('First part, second part');
  await mark(page);
  await page.keyboard.press('Control+Enter');
  await redrawn(page);
  await expect(page.locator('.pm-desc-form')).toHaveCount(0);
  await expect(page.locator('[data-desc]')).toContainText('First part, second part');
  expect(await kept(page)).toEqual([]);
});
