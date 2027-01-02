/**
 * What people buy at a competition (172): the Treasurer opens one, somebody adds what they bought with a phone (without signal too),
 * one that waits is approved in the usual place, everything of a person is paid back at once, and the receipts go in one file.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { watch, open, signUp, sql, undoStays, answer } from './helpers.mjs';

const TIA = { name: 'Tia Treasurer', email: 'tia-trip@ufl.edu', password: 'fake-only-trip-pass-1' };
const PEOPLE = [['Mel Rivera', 'member'], ['Casey Lee', 'ce'], ['Jonah Park', 'member'], ['Priya Shah', 'member']]
  .map(([name, role], i) => ({ name, role, id: `00000000-0000-4000-8000-0000000017${i}0`, email: `trip-${i}@ufl.edu` }));
const [mel, casey] = PEOPLE;
const PHONE = { width: 375, height: 812 };
const LAPTOP = { width: 1280, height: 900 };
/** SHOTS=folder: pictures of the whole page, in a window as high as it is (the bars at the top and bottom would stand in the middle of it). */
const shot = async (page, name) => {
  if (!process.env.SHOTS) return;
  const was = page.viewportSize();
  await page.evaluate(() => scrollTo(0, 0));
  await page.setViewportSize({ width: was.width, height: Math.max(was.height, await page.evaluate(() => document.documentElement.scrollHeight)) });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  await page.setViewportSize(was);
};

/** A made-up receipt, drawn by the browser. */
const receipt = (page, lines) => page.evaluate((words) => {
  const c = Object.assign(document.createElement('canvas'), { width: 900, height: 1300 }), x = c.getContext('2d');
  x.fillStyle = '#c9b79c'; x.fillRect(0, 0, 900, 1300);
  x.fillStyle = '#fdfcf8'; x.fillRect(150, 60, 600, 1180);
  x.fillStyle = '#222'; x.font = '34px monospace';
  words.forEach((w, i) => x.fillText(w, 190, 150 + i * 62));
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
}, lines).then((b) => Buffer.from(b, 'base64'));
const photo = async (page, name, lines) => ({ name: `${name}.jpg`, mimeType: 'image/jpeg', buffer: await receipt(page, lines) });
const as = async (page, who) => {
  await page.evaluate((u) => { const s = JSON.parse(localStorage.getItem('sg-orders-fake-session')); s.user = { ...s.user, ...u }; localStorage.setItem('sg-orders-fake-session', JSON.stringify(s)); localStorage.removeItem('onesolar:trips'); }, { id: who.id, email: who.email });
  await page.goto('about:blank');   // the next page starts as them (a new # alone wouldn't)
};
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const pick = (page, name) => page.locator('.tb-chip', { hasText: name }).click();
/** Adds one with the form that's open. */
async function add(page, { amount, what, kind, card, shop, file }) {
  if (file) await page.setInputFiles('[data-camera]', file);
  if (file) await expect(page.locator('.tb-shot img')).toBeVisible();
  if (amount) await page.fill('#tb-amount', amount);
  if (what) await page.fill('#tb-what', what);
  if (kind) await pick(page, kind);
  await pick(page, card ? 'Team card' : 'My own money');
  if (shop) {
    await page.locator('.tb-more').evaluate((d) => { d.open = true; });
    await page.fill('#tb-shop', shop);
  }
  await page.locator('.tb-go').click();
  await expect(page.locator('#tb-amount')).toHaveValue('');
}

test('a competition: opened, bought at, approved, paid back, and the receipts in one file', async ({ page }) => {
  test.setTimeout(420000);
  const problems = await watch(page);
  await undoStays(page);
  await page.setViewportSize(LAPTOP);
  await signUp(page, TIA, ['treasurer']);
  const tia = (await sql(page, 'select id from profiles where email = $1', [TIA.email]))[0].id;
  for (const p of PEOPLE) {
    await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, 'x', $3)`, [p.id, p.email, JSON.stringify({ full_name: p.name })]);
    await sql(page, 'delete from profile_roles where user_id = $1', [p.id]);
    for (const r of new Set(['member', p.role])) await sql(page, 'insert into profile_roles (user_id, role) values ($1, $2) on conflict do nothing', [p.id, r]);
  }
  await sql(page, `update app_settings set value = value || $1::jsonb where key = 'workflow'`,
    [JSON.stringify({ budgets: { field: 'budget_line', amounts: { Competition: '2400', Food: '600', Mechanical: '3000' }, parents: { Food: 'Competition', Gas: 'Competition' } } })]);

  // nothing about it anywhere until one is open
  await open(page, '/', '#hello');
  await expect(page.locator('#trip-line')).toBeHidden();
  await expect(page.locator('[data-os-trip]')).toHaveCount(0);

  // ---- the Treasurer opens one ----
  await open(page, '/finances/#/finances/trips', '.os-empty');
  await expect(page.locator('.os-create-btn')).toHaveText('New competition');
  await expect(page.locator('main [data-new-trip]')).toHaveCount(0);   // once
  await open(page, '/finances/#/finances/purchases', '.fin-tabs');
  await page.locator('.os-create-more').click();   // the list beside Add a purchase
  await page.locator('.os-create-pop a', { hasText: 'Open a competition' }).click();
  const dialog = page.locator('.ft-dialog');
  // no trip before this one: the budget has to be picked, from those that exist
  await expect(dialog.locator('#ft-cat')).toHaveValue('');
  expect((await dialog.locator('#ft-cat option:not([disabled])').allTextContents()).sort()).toEqual(['Competition', 'Food', 'Mechanical']);
  await dialog.locator('#ft-cat').selectOption('Competition');
  await expect(dialog.locator('.ft-kind')).toHaveCount(4);
  await expect(dialog.locator('.ft-kind').nth(1).locator('select')).toHaveValue('Food');   // the category under it with the same name
  await expect(dialog.locator('.ft-kind').nth(3).locator('select')).toHaveValue('Competition');
  const today = await page.evaluate(() => new Date().toLocaleDateString('en-CA'));
  const soon = await page.evaluate(() => new Date(Date.now() + 5 * 864e5).toLocaleDateString('en-CA'));
  await dialog.locator('#ft-name').fill('Competition 2027');
  await dialog.locator('#ft-from').fill(today);
  await dialog.locator('#ft-to').fill(soon);
  await dialog.locator('#ft-free').fill('500');
  await shot(page, 'opening-a-trip');
  await dialog.getByRole('button', { name: 'Open it' }).click();
  await expect(page.locator('.ft-title h2')).toContainText('Competition 2027');
  await expect(page.locator('.ft-head')).toContainText(/Still free without approval\s*\$500\.00/);

  // ---- a member, with a phone ----
  await as(page, mel);
  await page.setViewportSize(PHONE);
  await open(page, '/', '#trip-line:visible');
  await fits(page);
  expect((await page.locator('#trip-line .os-tile').boundingBox()).width).toBe(32);   // as large as the other lines' icons
  await shot(page, 'home-during-the-trip');
  if (process.env.SHOTS) {
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await shot(page, 'home-during-the-trip-dark');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  }
  await page.locator('#trip-line a').click();
  await expect(page.locator('.tb-go')).toBeVisible();
  await fits(page);
  for (const chip of await page.locator('.tb-chip, .tb-go, .tb-camera').all()) expect((await chip.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await expect(page.locator('main .btn-primary')).toHaveCount(1);
  await page.locator('.tb-go').click();
  await expect(page.locator('[data-form-errors]')).toContainText('Take a photo of the receipt, or say how much it was.');
  await page.fill('#tb-amount', 'ten');
  await page.locator('.tb-go').click();
  await expect(page.locator('[data-form-errors]')).toContainText('"ten" isn\'t an amount');

  // what's typed and the photo survive a reload
  await page.setInputFiles('[data-camera]', await photo(page, 'hardware', ['HARDWARE SHOP', '', 'M6 BOLTS     12.40', 'ZIP TIES     11.95', '', 'TOTAL        24.35']));
  await page.fill('#tb-amount', '24.35');
  await page.fill('#tb-what', 'Bolts and zip ties');
  await pick(page, 'Car parts');
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator('#tb-what')).toHaveValue('Bolts and zip ties');
  await expect(page.locator('.tb-shot img')).toBeVisible();
  await shot(page, 'phone-form');
  await page.locator('.tb-go').dblclick();   // twice: still one
  const mineRow = (name) => page.locator('.tb-row', { hasText: name });
  await expect(mineRow('Bolts and zip ties')).toContainText('$24.35');
  await expect(page.locator('.tb-row')).toHaveCount(1);
  await expect(page.locator('.tb-mine-head')).toContainText('$24.35 owed to you');
  expect((await sql(page, 'select count(*)::int n from requests where trip_id is not null'))[0].n).toBe(1);

  // ---- no signal: it stays on the phone, says so, and goes by itself ----
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    window.realRpc = supabase.rpc;
    supabase.rpc = (fn, ...a) => (fn === 'trip_add' ? Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch', details: '' } }) : window.realRpc.call(supabase, fn, ...a));
  });
  await add(page, { amount: '38', what: 'Gas for the trailer', kind: 'Gas', file: await photo(page, 'gas', ['GAS STATION', '', 'REGULAR', 'TOTAL        38.00']) });
  await expect(page.locator('[data-unsent]')).toContainText('Not sent yet');
  await expect(page.locator('.tb-mine')).toContainText('kept on this device');
  await shot(page, 'phone-no-signal');
  await fits(page);
  await open(page, '/', '#trip-line:visible');
  await expect(page.locator('#trip-line')).toContainText('1 purchase on this device isn\'t sent yet');
  await open(page, '/orders/#/bought', '.tb-go');   // opening the page again sends it
  await expect(page.locator('[data-unsent]')).toHaveCount(0);
  await expect(mineRow('Gas for the trailer')).toContainText('$38.00');
  expect((await sql(page, `select count(*)::int n from requests where title = 'Gas for the trailer'`))[0].n).toBe(1);
  expect((await sql(page, `select count(*)::int n from attachments a join requests r on r.id = a.request_id where r.title = 'Gas for the trailer'`))[0].n).toBe(1);

  // only a photo: no amount yet
  await page.setInputFiles('[data-camera]', await photo(page, 'food', ['TAQUERIA', '', '6 TACOS', 'TOTAL        31.20']));
  await expect(page.locator('.tb-go')).toHaveText('Save the photo');
  await expect(page.locator('[data-later]')).toContainText('isn\'t counted');
  await page.locator('.tb-go').click();
  await expect(page.locator('.tb-row', { hasText: 'How much?' })).toHaveCount(1);
  await page.locator('.tb-row', { hasText: 'How much?' }).locator('a').click();
  await expect(page.locator('h1')).toHaveText('Change what you bought');
  await expect(page.locator('.tb-has img')).toBeVisible();
  await fits(page);
  await page.fill('#tb-amount', '31.20');
  await page.fill('#tb-what', 'Lunch for six');
  await pick(page, 'Food');
  await page.locator('.tb-go').click();
  await expect(mineRow('Lunch for six')).toContainText('$31.20');

  // one without a receipt, one with the team card, one that has to wait
  await add(page, { amount: '14.50', what: 'Ice', kind: 'Camping' });
  await expect(mineRow('Ice')).toContainText('No receipt yet');
  await add(page, { amount: '62', what: 'Brake fluid', kind: 'Car parts', card: true, shop: 'Parts store', file: await photo(page, 'parts', ['PARTS STORE', '', 'BRAKE FLUID', 'TOTAL        62.00']) });
  await expect(mineRow('Brake fluid')).toContainText('Team card');
  await add(page, { amount: '412.80', what: 'Spare wheel', kind: 'Car parts', shop: 'Bike shop', file: await photo(page, 'wheel', ['BIKE SHOP', '', 'WHEEL 26IN', 'TOTAL       412.80']) });
  await expect(mineRow('Spare wheel')).toContainText('Waiting for approval');
  await expect(page.locator('main')).not.toContainText('500');   // never why in numbers
  await expect(page.locator('main')).not.toContainText('2,400');
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.locator('.tb-mine-head')).toContainText('$108.05 owed to you');
  await fits(page);
  await shot(page, 'phone-what-you-bought');

  // delete, and Undo
  await mineRow('Ice').locator('a').click();
  await page.locator('[data-delete]').click();
  await answer(page);
  await expect(mineRow('Gas for the trailer')).toBeVisible();
  await expect(mineRow('Ice')).toHaveCount(0);
  await page.locator('.os-toast button, .toast button').filter({ hasText: 'Undo' }).click();
  await expect(mineRow('Ice')).toBeVisible();

  await page.setViewportSize(LAPTOP);
  await open(page, '/orders/#/bought', '.tb-row');
  await shot(page, 'laptop-members-own-view');
  await open(page, '/finances/', 'h1');
  await expect(page.locator('main')).not.toContainText('Competition 2027');

  // others' purchases, straight into the database
  for (const [i, [who, amount, what, kind, card]] of [[2, '86.40', 'Cable lugs', 'Car parts'], [2, '45.10', 'Gas for the lead car', 'Gas'], [3, '57.75', 'Breakfast', 'Food'], [3, '22', 'Tent pegs', 'Camping']].entries()) {
    await as(page, PEOPLE[who]);
    await open(page, '/orders/#/bought', '.tb-go');
    await add(page, { amount, what, kind, card, file: i === 3 ? null : await photo(page, `r${i}`, ['A SHOP', '', what.toUpperCase(), `TOTAL        ${amount}`]) });
    await expect(page.locator('.tb-rows.card')).toContainText(what);   // the site has it
    await expect(mineRow(what)).toBeVisible();
    await expect(page.locator('.tb-mine')).not.toContainText('Bolts and zip ties');   // nobody else's
  }

  // ---- a Chief Engineer approves it where everything else is approved ----
  await as(page, casey);
  await open(page, '/orders/#/approvals', 'h1');
  await expect(page.locator('main')).toContainText('Spare wheel');
  await shot(page, 'waiting-for-approval-chief-engineer');
  const wheel = (await sql(page, `select request_number n from requests where title = 'Spare wheel'`))[0].n;
  await open(page, `/orders/#/requests/${wheel}`, 'h1');
  await expect(page.locator('main')).toContainText('Mel Rivera');
  await expect(page.locator('main')).toContainText('Competition 2027');
  await shot(page, 'waiting-for-approval-request');

  // ---- the Treasurer's page ----
  await as(page, { id: tia, email: TIA.email });
  await open(page, '/finances/#/finances/purchases', '.ft-line');
  await page.locator('.ft-line a').click();
  await expect(page.locator('[data-stat="Spent here"]')).toContainText(/\$381\.30.*of \$2,400\.00 set aside/s);
  await expect(page.locator('.ft-free')).toContainText('1 purchase ($412.80) is waiting');
  await expect(page.locator('main .btn-primary')).toHaveCount(0);   // the orange one is in the top bar
  await expect(page.locator('.os-create-btn')).toContainText('I bought something');
  if (process.env.SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot(page, 'finances-light');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await shot(page, 'finances-dark');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  }
  for (const width of [1280, 1024]) (await page.setViewportSize({ width, height: 900 }), await fits(page));
  await page.setViewportSize(LAPTOP);

  // everything of one person in one go; what has no receipt stays
  const owes = (name) => page.locator('.ft-owed .ft-row', { hasText: name });
  await expect(owes('Mel Rivera')).toContainText('$93.55');
  await expect(owes('Mel Rivera').locator('.ft-what')).toContainText('3 purchases');   // what can be paid back now, like the amount and the window
  await expect(owes('Mel Rivera')).toContainText('1 more without a receipt, $14.50');
  await owes('Mel Rivera').getByRole('button', { name: /paid back/ }).click();
  const pay = page.locator('dialog[open]');
  await expect(pay).toContainText('$93.55 for 3 purchases');
  await shot(page, 'mark-paid-back');
  await pay.getByRole('button', { name: 'Mark paid back' }).click();
  await expect(owes('Mel Rivera')).toContainText('1 purchase without a receipt, $14.50');
  await expect(owes('Mel Rivera')).toContainText('Nothing to pay back yet');
  await expect(owes('Mel Rivera').getByRole('button')).toHaveCount(0);
  await expect(page.locator('.ft-owed')).toContainText('$93.55 paid back so far, for 3 purchases');
  expect((await sql(page, 'select sum(paid_back_amount)::float n from requests where paid_back_on is not null'))[0].n).toBe(93.55);
  await page.locator('.os-toast button, .toast button').filter({ hasText: 'Undo' }).click();
  await expect(owes('Mel Rivera')).toContainText('$93.55');

  // the file
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-receipts]').click()]);
  expect(file.suggestedFilename()).toBe('Competition-2027-receipts.pdf');
  const pdf = readFileSync(await file.path());
  expect(pdf.subarray(0, 8).toString()).toBe('%PDF-1.4');
  expect(pdf.toString('latin1').match(/\/DCTDecode/g)).toHaveLength(7);
  if (process.env.SHOTS) await file.saveAs(`${process.env.SHOTS}/all-receipts.pdf`);

  // the same money in the other places of Finances
  await open(page, '/finances/#/finances/purchases', '#ledger-body [data-line]');
  await expect(page.locator('#ledger-body [data-line]', { hasText: 'To be paid back' }).first()).toBeVisible();
  await expect(page.locator('#ledger-body [data-line]', { hasText: 'Brake fluid' })).toContainText('Team card');
  await open(page, '/finances/#/finances/budget/Competition', '.fin-cat');
  await expect(page.locator('.fin-cat')).toContainText('Spent$381');

  // closed: gone from Home and the list, what's there stays
  await open(page, '/finances/#/finances/trips', '.ft-rows [data-go-trip]');
  await page.locator('.ft-rows [data-go-trip]').first().click();
  await page.locator('.ft-title summary').first().click();
  await page.locator('[data-close-trip]').click();
  await expect(page.locator('.ft-title h2')).toContainText('Closed');
  await as(page, mel);
  await open(page, '/', '#hello');
  await expect(page.locator('#trip-line')).toBeHidden();
  await open(page, '/orders/#/bought', '.tb-row');
  await expect(page.locator('main')).toContainText('No competition is on right now');
  expect(problems).toEqual([]);
});

test('what isn\'t sent yet: tried again, each photo with its own purchase, and signing out asks first', async ({ page }) => {
  test.setTimeout(180000);
  const problems = await watch(page);
  await page.setViewportSize(LAPTOP);
  await signUp(page, { ...TIA, email: 'tia-unsent@ufl.edu' }, ['treasurer']);
  const today = await page.evaluate(() => new Date().toLocaleDateString('en-CA'));
  await page.evaluate(async (d) => {
    const { api } = await import('/orders/js/api.js');
    await api.saveTrip(null, { name: 'Track day', starts_on: d, ends_on: d, category: 'Competition', free_limit: '500', kinds: [{ name: 'Car parts' }] });
  }, today);
  await open(page, '/orders/#/bought', '.tb-go');
  const fail = (fn, error) => page.evaluate(async ([name, e]) => {
    const { supabase } = await import('/orders/js/supabase.js');
    window.realRpc ||= supabase.rpc;
    supabase.rpc = (f, ...a) => (f === name ? Promise.resolve({ data: null, error: e }) : window.realRpc.call(supabase, f, ...a));
  }, [fn, error]);

  // "Add it" while the photo is still being made smaller: it waits, and the photo is that purchase's, not the next one's
  await page.evaluate(() => { const real = window.createImageBitmap; window.createImageBitmap = async (...a) => { await new Promise((ok) => setTimeout(ok, 1500)); return real.apply(window, a); }; });
  await page.fill('#tb-amount', '12');
  await page.fill('#tb-what', 'Tape');
  await page.setInputFiles('[data-camera]', await photo(page, 'tape', ['TAPE 12.00']));
  await page.locator('.tb-go').click();
  await expect(page.locator('.tb-go')).toHaveText('Getting the photo ready…');
  await expect(page.locator('.tb-rows.card .tb-row', { hasText: 'Tape' })).toBeVisible();
  await page.waitForTimeout(1800);
  await expect(page.locator('.tb-shot')).toHaveCount(0);
  await expect.poll(async () => (await sql(page, `select count(*)::int n from attachments a join requests r on r.id = a.request_id where r.title = 'Tape'`))[0].n).toBe(1);

  // the purchase arrives and its photo doesn't: "Try again" is there, and sends it
  await fail('trip_add_receipt', { message: 'The file is too large for this request.', code: 'P0001' });
  await page.setInputFiles('[data-camera]', await photo(page, 'glue', ['GLUE 7.00']));
  await page.fill('#tb-amount', '7');
  await page.fill('#tb-what', 'Glue');
  await page.locator('.tb-go').click();
  const unsent = page.locator('[data-unsent]');
  await expect(unsent).toContainText('Its photo isn\'t sent yet');
  await page.evaluate(async () => { (await import('/orders/js/supabase.js')).supabase.rpc = window.realRpc; });
  await unsent.locator('[data-again]').click();
  await expect(unsent).toHaveCount(0);

  // the server is broken for a moment: kept, not refused
  await fail('trip_add', { message: 'JWT expired', code: 'PGRST301' });
  for (const [amount, what] of [['3', 'Rags'], ['4', 'Tacks']]) {
    await page.fill('#tb-amount', amount);
    await page.fill('#tb-what', what);
    await page.locator('.tb-go').click();
    await expect(unsent.filter({ hasText: what })).toContainText('Not sent yet');
    await expect(unsent.filter({ hasText: what }).locator('.tb-said')).not.toBeEmpty();   // why
    await expect(unsent.filter({ hasText: what }).locator('[data-again]')).toBeVisible();
    await expect(page.locator('#tb-amount')).toHaveValue('');
  }
  await page.fill('#tb-what', 'Half typed');
  await page.waitForTimeout(500);

  // signing out asks first, in Orders and in the menu every other app has
  await page.click('#account-btn');
  await page.click('#menu-sign-out');
  const asks = page.locator('.ask-dialog');
  await expect(asks).toContainText('2 purchases aren\'t sent yet');
  await expect(asks).toContainText('If you sign out they\'re lost.');
  await expect(asks.getByRole('button', { name: 'Stay signed in' })).toBeFocused();
  await expect(asks.locator('.btn-primary')).toHaveText('Stay signed in');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/signing-out-with-unsent.png` });
  await page.keyboard.press('Escape');
  await expect(unsent).toHaveCount(2);
  await open(page, '/', '#hello');
  // an app with something unsaved (Solar Evals) says "stay": nothing this browser keeps for them is cleared
  await page.evaluate(async () => {
    const { renderAccount } = await import('/shared/account-menu.js');
    const box = document.body.appendChild(document.createElement('div'));
    renderAccount(box, { user: { email: 'x' }, beforeSignOut: async () => false, onSignOut: () => { window.signedOut = true; } });
    box.querySelector('[data-sign-out]').click();
    await new Promise((ok) => setTimeout(ok, 300));
    box.remove();
  });
  expect(await page.evaluate(() => [window.signedOut || false, !!localStorage.getItem('onesolar:person'), !!localStorage.getItem('onesolar:bought-unsent')])).toEqual([false, true, true]);
  await page.locator('.account-link').click();
  await page.locator('[data-sign-out]').click();
  await expect(asks).toContainText('2 purchases aren\'t sent yet');
  await asks.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('[data-sign-out]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => new Promise((ok, no) => {
    const o = indexedDB.open('onesolar-bought', 1);
    o.onerror = no;
    o.onsuccess = () => { const all = o.result.transaction('bought').objectStore('bought').getAll(); all.onsuccess = () => ok(all.result.length); };
  }))).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('onesolar:bought-unsent'))).toBeNull();
  expect(problems).toEqual([]);
});
