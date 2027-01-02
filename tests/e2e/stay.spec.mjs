/**
 * Doing something doesn't mean you're finished: after an approval, a save or a tick the page stays where it was, with
 * the same scroll, open sections, filters and half-typed text; Back returns to the same place in a list. (The Workbench's
 * own pages have their own tests.)
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, answer } from './helpers.mjs';

const password = 'fake-only-stay-pass-1';
const PHONE = { width: 390, height: 844 };
const SEASON = `(select value ->> 'season' from app_settings where key = 'general')`;
const y = (page) => page.evaluate(() => Math.round(window.scrollY));
/** The page has come to rest: drawn, nothing loading or moving, and not scrolled for a while. */
const settled = (page) => page.evaluate(() => new Promise((done) => {
  let at = scrollY, height = document.body.scrollHeight, since = performance.now();
  const look = () => {
    const busy = document.body.classList.contains('is-loading') || document.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
    if (busy || scrollY !== at || document.body.scrollHeight !== height) [at, height, since] = [scrollY, document.body.scrollHeight, performance.now()];
    if (performance.now() - since > 700) done();
    else requestAnimationFrame(look);
  };
  look();
}));
/** Still at `was` once the page has settled (give or take a few pixels). */
const stays = async (page, was) => {
  await settled(page);
  expect(Math.abs(await y(page) - was), `scrolled from ${was} to ${await y(page)}`).toBeLessThan(40);
};
const request = (page, no, title, status = 'Submitted') => sql(page, `with r as (insert into requests (request_number, title, status, season, requester)
  values ($1::text, $2::text, $3::text, ${SEASON}, 'Rae Requester') returning id) insert into request_items (request_id, item_name, quantity, unit_price) select id, 'Bolt M5', 2, 3 from r`, [no, title, status]);
/** Made-up people: "Sam Number 11" … with addresses like sam11@ufl.edu. */
const people = (page, name, from, to) => sql(page, `insert into auth.users (id, email, password, raw_user_meta_data, email_confirmed_at)
  select gen_random_uuid(), $1 || n || '@ufl.edu', 'fake', jsonb_build_object('full_name', $2::text || ' ' || n), now() from generate_series($3::int, $4::int) n`, [name.split(' ')[0].toLowerCase(), name, from, to]);
/** Scroll until this is near the top, below the site's own bar. */
const bring = async (page, target) => {
  await target.evaluate((t) => window.scrollBy(0, t.getBoundingClientRect().top - 180));
  await settled(page);
  return y(page);
};

/** The page as it is now goes; true once a new copy of `part` is there. */
const mark = (page, part) => page.locator(part).evaluate((n) => n.setAttribute('data-old', ''));
const redrawn = async (page, part) => {
  await expect(page.locator(`${part}:not([data-old])`)).toBeVisible();
  await expect(page.locator('[data-old]')).toHaveCount(0);
  await settled(page);
};

test('Requests on a phone: Back returns to the same place in the list, with "Show more" still open', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize(PHONE);
  await signUp(page, { name: 'Lee Lead', email: 'stay-list@ufl.edu', password }, ['admin', 'treasurer']);
  await sql(page, `insert into requests (request_number, title, status, season, requester)
    select 'SG27-' || (400 + n), 'Order number ' || n, 'Submitted', ${SEASON}, 'Rae Requester' from generate_series(1, 130) n`);
  await open(page, '/orders/#/requests', 'tr[data-href]');
  await page.click('#more');
  await expect(page.locator('#results tr[data-href]')).toHaveCount(130);
  const row = page.locator('#results tr[data-href]').nth(115);
  await row.scrollIntoViewIfNeeded();
  await settled(page);
  const was = await y(page);
  expect(was).toBeGreaterThan(1000);
  await row.locator('a').first().click();
  await expect(page.locator('#activity')).toBeVisible();
  await stays(page, 0);   // another page starts at its top
  await page.goBack();
  await expect(page.locator('#results tr[data-href]')).toHaveCount(130);
  await stays(page, was);
  await page.goForward();
  await expect(page.locator('#activity')).toBeVisible();
  await stays(page, 0);
  // opening the list from its own link is a new visit: from the top
  await page.evaluate(() => { location.hash = '#/requests'; });
  await expect(page.locator('#results tr[data-href]').first()).toBeVisible();
  await stays(page, 0);
  expect(problems).toEqual([]);
});

for (const [size, viewport] of [['laptop', { width: 1280, height: 620 }], ['phone', PHONE]]) {
  test(`A request on a ${size}: approving and changing it keeps the place, the open sections and what's half typed`, async ({ page }) => {
    const problems = await watch(page);
    await page.setViewportSize(viewport);
    await signUp(page, { name: 'Lee Lead', email: 'stay-request@ufl.edu', password }, ['admin', 'treasurer', 'ce']);
    await request(page, 'SG27-701', 'Bolts');
    await open(page, '/orders/#/requests/SG27-701', '[data-comment-form]');
    let was = await bring(page, page.locator('[data-decision="approve"]'));
    expect(was).toBeGreaterThan(50);
    await page.click('[data-decision="approve"]');
    await expect(page.locator('#order-form')).toBeVisible();
    await expect(page.locator('.os-toast').first()).toContainText('approved');
    await stays(page, was);

    // the Treasurer has the order half filled in, then gives the request its right owner
    await page.fill('#o-number', '6046');
    await page.fill('#o-notes', 'Ships in two weeks');
    await page.locator('.cancel-order > summary').click();
    await page.locator('.owner-card summary').click();
    await page.selectOption('#owner-select', { index: 1 });
    was = await bring(page, page.locator('#owner-save'));
    await page.evaluate(() => document.querySelector('#order-form').setAttribute('data-old', ''));
    await page.click('#owner-save');
    await expect(page.locator('[data-old]')).toHaveCount(0);
    await stays(page, was);
    await expect(page.locator('#o-number')).toHaveValue('6046');
    await expect(page.locator('#o-notes')).toHaveValue('Ships in two weeks');
    await expect(page.locator('.cancel-order')).toHaveAttribute('open', '');
    await expect(page.locator('.owner-card details')).toHaveAttribute('open', '');

    // ordered: what was saved doesn't come back
    await page.click('#order-form [type="submit"]');
    await expect(page.locator('#order-form')).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('onesolar:draft:')))).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('The panel beside a list: Esc leaves the box, not the panel; approving moves neither the list nor the panel', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 620 });
  await signUp(page, { name: 'Lee Lead', email: 'stay-peek@ufl.edu', password }, ['admin', 'treasurer', 'ce']);
  for (let n = 1; n <= 30; n++) await request(page, `SG27-${800 + n}`, `Order ${n}`);
  await open(page, '/orders/#/requests', 'tr[data-href]');
  const row = page.locator('#results tr[data-href]').nth(22);
  await row.scrollIntoViewIfNeeded();
  await settled(page);
  await row.locator('td').nth(1).click();
  const peek = page.locator('aside.peek');
  await expect(peek.locator('[data-comment-form]')).toBeVisible();
  const was = await y(page);
  expect(was).toBeGreaterThan(200);
  await peek.locator('#r-comment').click();
  await page.keyboard.type('Zinc ones, please');
  await page.keyboard.press('Escape');
  await expect(peek).toBeVisible();
  await expect(peek.locator('#r-comment')).toHaveValue('Zinc ones, please');
  await peek.locator('[data-decision="approve"]').click();
  await expect(peek.locator('#order-form')).toBeVisible();
  await stays(page, was);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  await stays(page, was);
  expect(problems).toEqual([]);
});

test('An event on a phone: checking people in one after another keeps "Not here", the search and the place', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize(PHONE);
  await signUp(page, { name: 'Eve Lead', email: 'stay-event@ufl.edu', password }, ['admin']);
  await people(page, 'Sam Number', 11, 40);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles on conflict do nothing`);
  const [{ id }] = await sql(page, `insert into ev_events (title, starts_at, host_id, created_by) select 'Shop day', now() - interval '10 minutes', id, id from profiles where email = 'stay-event@ufl.edu' returning id`);
  await sql(page, `insert into ev_invitees (event_id, user_id) select $1, id from profiles on conflict do nothing`, [id]);
  await open(page, `/events/#/events/e/${id}`, '[data-row]');
  await page.click('[data-filter="not"]');
  await page.fill('[data-find]', 'sam');
  for (const n of [25, 26]) {
    const row = page.locator('[data-row]').filter({ hasText: `Sam Number ${n}` });
    await row.locator('[data-act="in"]').scrollIntoViewIfNeeded();
    await settled(page);
    const was = await y(page);
    await row.locator('[data-act="in"]').click();
    await expect(row).toHaveCount(0);   // here now, so off the "Not here" list
    await settled(page);
    expect(await y(page)).toBeGreaterThan(was - 400);
    await expect(page.locator('[data-filter="not"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-find]')).toHaveValue('sam');
  }
  expect(problems).toEqual([]);
});

test('The alumni hub: approving alumni one after another keeps the place on the page', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize(PHONE);
  await signUp(page, { name: 'Ada Admin', email: 'stay-alum@ufl.edu', password }, ['admin']);
  await people(page, 'Al Alum', 11, 30);
  await sql(page, `insert into sgaa_alumni (user_id, status, requested_at, grad_year) select id, 'pending', now(), 2015 from profiles where email like 'al%'`);
  await open(page, '/sgaa/?fake#/manage/alumni', '[data-act="alum-decline"]');
  const row = page.locator('[data-act="alum-decline"]').nth(12);
  await row.scrollIntoViewIfNeeded();
  await settled(page);
  const was = await y(page);
  expect(was).toBeGreaterThan(400);
  await row.click();
  await answer(page);
  await expect(page.locator('[data-act="alum-decline"]')).toHaveCount(19);
  await stays(page, was);
  await expect(page.locator('body')).toContainText(/Declined Al Alum/);
  expect(problems).toEqual([]);
});

test('The inventory shelf keeps the search after an item is changed', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ina Inventory', email: 'stay-shelf@ufl.edu', password }, ['admin']);
  await sql(page, `insert into inventory_items (sku, name) select 'ST-' || n, case n when 9 then 'Wire red' else 'Bolt M' || n end from generate_series(3, 9) n`);
  await open(page, '/inventory/#/inventory', '[data-q]');
  await page.fill('[data-q]', 'wire');
  await expect(page.locator('[data-edit]:visible')).toHaveCount(1);
  await page.locator('[data-edit]:visible').click();
  await page.fill('dialog[open] #x-name', 'Wire blue');
  await page.locator('dialog[open]').getByRole('button', { name: 'Office' }).click();
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('body')).toContainText('Saved: Wire blue');
  await expect(page.locator('[data-q]')).toHaveValue('wire');
  await expect(page.locator('[data-edit]:visible')).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('Ordering several at once: the ones that worked are unticked when one could not be ordered', async ({ page }) => {
  await signUp(page, { name: 'Tia Treasurer', email: 'stay-batch@ufl.edu', password }, ['treasurer']);
  await request(page, 'SG27-711', 'Bolts', 'Approved');
  await request(page, 'SG27-712', 'Nuts', 'Approved');
  await open(page, '/orders/#/treasurer', '#to-order .head-more > summary');
  await page.click('#to-order .head-more > summary');
  await page.click('#batch-open');
  const pick = (no) => page.locator(`[name="pick"][data-number="${no}"]`);
  await pick('SG27-711').check();
  await pick('SG27-712').check();
  await page.fill('#b-number', '6046');
  await sql(page, `update requests set status = 'Cancelled' where request_number = 'SG27-712'`);   // someone else, meanwhile
  await page.click('#batch-go');
  await expect(page.locator('#batch-errors')).toContainText('SG27-712');
  await expect(pick('SG27-711')).not.toBeChecked();
  await expect(pick('SG27-712')).toBeChecked();
  await expect(page.locator('#batch-go')).toHaveText('Mark 1 as ordered');
  await expect(page.locator('#b-number')).toHaveValue('6046');
});

test('Ordering several at once: the vendor\'s box ticks only theirs, the total adds up, and ticking alone orders nothing', async ({ page }) => {
  await signUp(page, { name: 'Tia Treasurer', email: 'batch-vendor@ufl.edu', password }, ['treasurer']);
  for (const [no, title, vendor, price] of [['SG27-721', 'Brake pads', 'Vendor A', 84], ['SG27-722', 'Bolts', 'Vendor A', 22.4], ['SG27-723', 'Epoxy', 'Vendor B', 61.2], ['SG27-724', 'Tape', '', 3], ['SG27-725', 'Glue', '', 4]]) {
    await request(page, no, title, 'Approved');
    await sql(page, `delete from request_items where request_id = (select id from requests where request_number = '${no}')`);
    await sql(page, `insert into request_items (request_id, item_name, vendor, quantity, unit_price) select id, '${title}', '${vendor}', 1, ${price} from requests where request_number = '${no}'`);
  }
  await open(page, '/orders/#/treasurer', '#to-order .head-more > summary');
  await page.click('#to-order .head-more > summary');
  await page.click('#batch-open');
  const group = (name) => page.locator('#batch fieldset', { hasText: name });
  const total = page.locator('#batch-total');
  await expect(page.locator('#batch input:checked')).toHaveCount(0);
  await expect(total).toBeEmpty();
  await expect(page.locator('#batch [data-vendor]')).toHaveCount(1);   // one order, or no vendor named: nothing to tick together
  await group('Vendor A').locator('[data-vendor]').check();
  await expect(total).toHaveText('2 picked, $106.40');
  await expect(page.locator('#batch-go')).toHaveText('Mark 2 as ordered');
  if (process.env.SHOTS) await page.locator('#batch').screenshot({ path: `${process.env.SHOTS}/13-vendor-laptop.png` });
  await group('Vendor A').locator('[name="pick"]').first().uncheck();
  expect(await group('Vendor A').locator('[data-vendor]').evaluate((b) => [b.checked, b.indeterminate])).toEqual([false, true]);
  await group('Vendor A').locator('[data-vendor]').check();
  await group('Vendor B').locator('[name="pick"]').check();
  await expect(total).toHaveText('3 picked, $167.60');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(800);
  if (process.env.SHOTS) await page.locator('#batch').screenshot({ path: `${process.env.SHOTS}/13-vendor-phone.png` });
  expect(await sql(page, `select distinct status from requests`)).toEqual([{ status: 'Approved' }]);
  await group('Vendor B').locator('[name="pick"]').uncheck();
  await page.fill('#b-number', '6047');
  await page.click('#batch-go');
  await expect.poll(() => sql(page, `select request_number n from requests where status = 'Ordered' order by 1`)).toEqual([{ n: 'SG27-721' }, { n: 'SG27-722' }]);
});

/** Writes in the comment box, as typing does. */
const comment = async (page, words) => {
  await page.locator('[data-comment-form] .rt-area').click();
  await page.keyboard.type(words);
};
const written = (page) => page.locator('[data-comment-form] textarea');
test('A half-written comment stays when something else is saved: a request, an event and an inventory item', async ({ page }) => {
  test.setTimeout(180000);
  const problems = await watch(page);
  await signUp(page, { name: 'Lee Lead', email: 'stay-comment@ufl.edu', password }, ['admin', 'treasurer', 'ce']);

  // a request: approved while a comment is half written; it isn't sent, and the next one goes in the same box
  await request(page, 'SG27-901', 'Bolts');
  await request(page, 'SG27-902', 'Nuts');
  await open(page, '/orders/#/requests/SG27-901', '[data-comment-form] .rt-area');
  await comment(page, 'Rae, which length');
  await mark(page, '#activity');
  await page.click('[data-decision="approve"]');
  await expect(page.locator('#order-form')).toBeVisible();
  await redrawn(page, '#activity');
  await expect(written(page)).toHaveValue('Rae, which length');
  await expect(page.locator('.os-comment')).toHaveCount(0);

  // also after looking at another request, whose own box is empty
  await page.evaluate(() => { location.hash = '#/requests/SG27-902'; });
  await expect(page.locator('h1')).toContainText('Nuts');
  await expect(page.locator('[data-comment-form] .rt-area')).toBeVisible();
  await expect(written(page)).toHaveValue('');
  await page.goBack();
  await expect(page.locator('h1')).toContainText('Bolts');
  await expect(written(page)).toHaveValue('Rae, which length');
  await settled(page);

  // the page drawn again while they're typing: they just type on
  await comment(page, ' did');
  await mark(page, '#activity');
  await page.evaluate(() => { document.querySelector('.owner-card details').open = true; });
  await page.selectOption('#owner-select', { index: 1 });
  await page.evaluate(() => { document.querySelector('[data-comment-form] .rt-area').focus(); document.querySelector('#owner-save').click(); });
  await redrawn(page, '#activity');
  await page.keyboard.type(' you');
  await expect.poll(async () => (await written(page).inputValue()).length).toBe('Rae, which length did you'.length);

  // sent: the box is empty, and stays empty when the page is drawn again
  await page.locator('[data-comment-form] [type="submit"]').click();
  await expect(page.locator('.os-comment')).toHaveCount(1);
  await expect(written(page)).toHaveValue('');
  await page.reload();
  await expect(page.locator('.os-comment')).toHaveCount(1);
  await expect(written(page)).toHaveValue('');

  // an event: someone is checked in meanwhile
  await people(page, 'Sam Number', 11, 12);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles on conflict do nothing`);
  const [{ id }] = await sql(page, `insert into ev_events (title, starts_at, host_id, created_by) select 'Shop day', now() - interval '10 minutes', id, id from profiles where email = 'stay-comment@ufl.edu' returning id`);
  await sql(page, `insert into ev_invitees (event_id, user_id) select $1, id from profiles on conflict do nothing`, [id]);
  await open(page, `/events/#/events/e/${id}`, '[data-comment-form] .rt-area');
  await comment(page, 'Bring gloves');
  await mark(page, '[data-event-comments]');
  await page.locator('[data-row]').filter({ hasText: 'Sam Number 11' }).locator('[data-act="in"]').click();
  await redrawn(page, '[data-event-comments]');
  await expect(written(page)).toHaveValue('Bring gloves');

  // an item in Inventory: its page is drawn again
  await sql(page, `insert into inventory_items (sku, name) values ('ST-1', 'Wire red')`);
  const [item] = await sql(page, `select id from inventory_items where sku = 'ST-1'`);
  await open(page, `/inventory/#/inventory/items/${item.id}`, '[data-comment-form] .rt-area');
  await comment(page, 'Nearly out');
  await mark(page, '[data-part-comments]');
  await page.evaluate(() => dispatchEvent(new HashChangeEvent('hashchange', { oldURL: location.href, newURL: location.href })));
  await redrawn(page, '[data-part-comments]');
  await expect(written(page)).toHaveValue('Nearly out');
  expect(problems).toEqual([]);
});

test('A comment is posted once and its words are never lost: a reload while it is sent, a refusal, no answer, a list that fails', async ({ page }) => {
  test.setTimeout(180000);
  await signUp(page, { name: 'Lee Lead', email: 'stay-sent@ufl.edu', password }, ['admin']);
  await request(page, 'SG27-911', 'Bolts');
  const said = page.locator('.os-comment'), error = page.locator('.os-comment-error');
  const show = () => open(page, '/orders/#/requests/SG27-911', '[data-comment-form] .rt-area');
  /** What the next comment gets back. `arrives`: the database has it, whatever the page is told. */
  const next = (arrives, answer) => page.evaluate(async ([real, says]) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const rpc = supabase.rpc.bind(supabase);
    supabase.rpc = async (fn, args) => {
      if (fn !== 'os_save_once') return rpc(fn, args);
      supabase.rpc = rpc;
      if (real) await rpc(fn, args);
      return says || new Promise(() => {});
    };
  }, [arrives, answer]);
  const lost = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } };
  const inDatabase = async () => (await sql(page, 'select count(*)::int n from os_comments'))[0].n;
  const reload = async () => {
    await page.reload();
    await expect(page.locator('[data-comment-form] .rt-area')).toBeVisible();
    await settled(page);
  };

  // posted, and the page is loaded again before the answer
  await show();
  await next(true, null);
  await comment(page, 'One');
  await page.keyboard.press('Enter');
  await expect.poll(inDatabase).toBe(1);
  await reload();
  await expect(said).toHaveCount(1);
  await expect(written(page)).toHaveValue('One');
  await page.locator('[data-comment-form] [type="submit"]').click();   // sent again: it is the same comment
  await expect(written(page)).toHaveValue('');
  await expect(said).toHaveCount(1);
  expect(await inDatabase()).toBe(1);

  // refused: the words are back, also after a reload
  await next(false, { data: null, error: { message: 'Not allowed here.', code: '42501' } });
  await comment(page, 'Two');
  await page.keyboard.press('Enter');
  await expect(error).toHaveText('Not allowed here.');
  await expect(written(page)).toHaveValue('Two');
  await reload();
  await expect(written(page)).toHaveValue('Two');

  // no answer, but it arrived: it can't be told, and sending it again posts nothing more
  await next(true, lost);
  await page.locator('[data-comment-form] [type="submit"]').click();
  await expect(error).toContainText("it won't be saved twice");
  await expect(written(page)).toHaveValue('Two');
  await page.locator('[data-comment-form] [type="submit"]').click();
  await expect(written(page)).toHaveValue('');
  await expect(said).toHaveCount(2);
  expect(await inDatabase()).toBe(2);

  // no answer and not there: the words stay, also after a reload
  await next(false, lost);
  await comment(page, 'Three');
  await page.keyboard.press('Enter');
  await expect(error).toContainText("it won't be saved twice");
  await expect(written(page)).toHaveValue('Three');
  await reload();
  await expect(written(page)).toHaveValue('Three');
  expect(await inDatabase()).toBe(2);

  // the page is loaded again while it's being sent, and it never arrived: the words are there, and the next try posts them
  await next(false, null);
  await page.locator('[data-comment-form] [type="submit"]').click();
  await reload();
  await expect(written(page)).toHaveValue('Three');
  await page.locator('[data-comment-form] [type="submit"]').click();
  await expect(said).toHaveCount(3);
  await expect(written(page)).toHaveValue('');
  await expect(error).toHaveText('');

  // posted, but the list can't be read again: it says it was posted
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const { from } = supabase;
    supabase.from = function (table) {
      if (table !== 'os_comments') return from.call(supabase, table);
      const no = { select: () => no, eq: () => no, order: async () => (supabase.from = from, { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }) };
      return no;
    };
  });
  await comment(page, 'Four');
  await page.keyboard.press('Enter');
  await expect(error).toContainText('Your comment is posted');
  await expect(written(page)).toHaveValue('');
  expect(await inDatabase()).toBe(4);
});

test('A comment refused after someone else signed in on the same page stays out of their box', async ({ page }) => {
  test.setTimeout(180000);
  const next = { name: 'Ben Second', email: 'stay-ben@ufl.edu', password };
  await signUp(page, next, ['admin']);
  await signOut(page);
  await signUp(page, { name: 'Ana First', email: 'stay-ana@ufl.edu', password }, ['admin']);
  await request(page, 'SG27-921', 'Bolts');
  await open(page, '/orders/#/requests/SG27-921', '[data-comment-form] .rt-area');
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const rpc = supabase.rpc.bind(supabase);
    supabase.rpc = (fn, args) => (fn === 'os_save_once' ? new Promise((done) => (window.refuse = () => done({ data: null, error: { message: 'Not allowed here.', code: '42501' } }))) : rpc(fn, args));
  });
  await comment(page, 'Only for Ana');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.refuse);
  await mark(page, '[data-comment-form]');
  await page.evaluate(async ([email, pass]) => (await import('/orders/js/auth.js')).auth.signIn(email, pass), [next.email, password]);
  await redrawn(page, '[data-comment-form]');
  await expect(page.locator('#account-btn')).toContainText('Ben');
  await page.evaluate(() => window.refuse());
  await settled(page);
  await expect(written(page)).toHaveValue('');
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain('Only for Ana');
});

test('Saved with the keyboard: it goes back to the same button, never to another one', async ({ page }) => {
  await signUp(page, { name: 'Lee Lead', email: 'stay-keys@ufl.edu', password }, ['admin', 'treasurer', 'ce']);
  await open(page, '/orders/#/home', '#app h1');
  // the page drawn again, as the router does it: from these buttons, with this one pressed, to those
  const after = (from, press, to) => page.evaluate(async ([a, n, b]) => {
    const { keepSections } = await import('/orders/js/keepPlace.js');
    const app = document.getElementById('app');
    const [old, fresh] = [a, b].map((html) => Object.assign(document.createElement('div'), { innerHTML: html }));
    app.replaceChildren(old);
    old.querySelectorAll('button')[n].focus();
    const stayOn = keepSections(app, fresh, true);
    app.replaceChildren(fresh);
    stayOn();
    return document.activeElement === document.body ? null : document.activeElement.textContent;
  }, [from, press, to]);
  const b = (...names) => names.map((n) => `<button type="button">${n}</button>`).join('');
  expect(await after(b('Print', 'Mark as Ordered'), 1, b('Print', 'All arrived'))).toBe(null);
  expect(await after(b('Remove', 'Remove', 'Remove'), 1, b('Remove', 'Remove'))).toBe(null);
  expect(await after(b('Print', 'Show 12 more'), 1, b('New', 'Print', 'Show 8 more'))).toBe('Show 8 more');

  // and on the page itself: a request marked as ordered
  await request(page, 'SG27-931', 'Bolts', 'Approved');
  await open(page, '/orders/#/requests/SG27-931', '#order-form');
  await page.fill('#o-number', '6046');
  await page.locator('#order-form [type="submit"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#order-form')).toHaveCount(0);
  await settled(page);
  expect(await page.evaluate(() => document.activeElement.closest('button')?.textContent || null)).toBe(null);
});

test('Requests opened one after another don\'t pile up in memory', async ({ page }) => {
  await signUp(page, { name: 'Lee Lead', email: 'stay-memory@ufl.edu', password }, ['admin']);
  await page.evaluate(() => (window.pages = []));
  for (let n = 941; n < 947; n++) await request(page, `SG27-${n}`, `Bolts ${n}`);
  await open(page, '/orders/#/home', '#app h1');
  await page.evaluate(() => (window.pages = []));
  for (let n = 941; n < 947; n++) {
    await page.evaluate((no) => (location.hash = `#/requests/SG27-${no}`), n);
    await expect(page.locator('#app h1')).toContainText(`Bolts ${n}`);
    await expect(page.locator('[data-comment-form]')).toBeVisible();
    await page.evaluate(() => { window.pages.push(new WeakRef(document.querySelector('#activity'))); });
  }
  await settled(page);
  await comment(page, 'On it');   // (the toolbars of boxes that are gone let go once the cursor moves)
  const cdp = await page.context().newCDPSession(page);
  await expect.poll(async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => window.pages.filter((r) => r.deref()).length);
  }, { timeout: 30000 }).toBeLessThanOrEqual(3);   // the one on screen, and the last one or two
});

test('Solar Evals: an evaluation opens at its top, and Back returns to the same place in the list', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 620 });
  await signUp(page, { name: 'Lee Lead', email: 'stay-evals@ufl.edu', password }, ['member', 'ce', 'admin']);
  await sql(page, `insert into evals (template_id, template_label, rubric, member_name, semester, evaluator_id, status, kind, type_id, type_settings)
    select t.id, 'Member eval', t.rubric, 'Person ' || n, 'Fall 2026', (select id from profiles where email = 'stay-evals@ufl.edu'), 'draft', 'ce', 'member', s.settings
    from (select id, rubric from eval_templates where track_id = 'master' order by created_at desc limit 1) t, (select settings from eval_types where id = 'member') s, generate_series(10, 50) n`);
  await open(page, '/evals/?fake#/evals', 'tr[data-act="openEval"]');
  await page.fill('#fQ', 'person');
  const row = page.locator('tr[data-act="openEval"]').nth(30);
  await row.scrollIntoViewIfNeeded();
  await settled(page);
  const was = await y(page);
  expect(was).toBeGreaterThan(500);
  await row.locator('.ev-who').click();
  await expect(page.locator('.ev-write h2')).toContainText('Person');
  await stays(page, 0);
  // a rating is saved as it's given, right where it is
  const rate = page.locator('td.lv button').nth(30);
  await rate.scrollIntoViewIfNeeded();
  await settled(page);
  const at = await y(page);
  await rate.click();
  await expect(rate).toHaveAttribute('aria-pressed', 'true');
  await stays(page, at);
  await page.goBack();
  await expect(page.locator('#fQ')).toHaveValue('person');
  await stays(page, was);
  await page.goForward();
  await expect(page.locator('.ev-write h2')).toContainText('Person');
  await stays(page, at);
  await page.locator('#tabs a[data-tab="evals"]').click();
  await expect(page.locator('#fQ')).toBeVisible();
  await stays(page, 0);
  expect(problems).toEqual([]);
});

test('Finances: a budget setting saves where it is, with its section open; Back returns to the same purchase', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 620 });
  await signUp(page, { name: 'Tia Treasurer', email: 'stay-money@ufl.edu', password }, ['member', 'treasurer']);
  await sql(page, `insert into finance_purchases (season, description, amount, category, dept_status, purchased_on)
    select ${SEASON}, 'Thing ' || n, 10, 'Cat ' || (n % 25), 'to_submit', current_date - n from generate_series(1, 40) n`);
  await sql(page, `update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', order: [], parents: {}, amounts: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`Cat ${i}`, '100'])) })]);
  await open(page, '/finances/#/finances/edit-budgets', '[data-budget]');
  const settings = page.locator('details:has(> div #budget-block)');
  await settings.locator('summary').click();
  let was = await bring(page, settings);
  expect(was).toBeGreaterThan(300);
  await mark(page, '#fin-tab');
  await page.click('#budget-block');
  await redrawn(page, '#fin-tab');
  await expect(settings).toHaveAttribute('open', '');
  await expect(page.locator('#budget-block')).toBeChecked();
  await stays(page, was);

  await open(page, '/finances/#/finances/purchases', '#ledger-body tr[data-line]');
  const row = page.locator('#ledger-body tr[data-line]', { hasText: 'Thing 30' });
  await row.scrollIntoViewIfNeeded();
  await settled(page);
  was = await y(page);
  expect(was).toBeGreaterThan(500);
  await page.evaluate(() => document.querySelector('[data-tab="budget"]').click());
  await expect(page.locator('[data-tab="budget"]')).toHaveAttribute('aria-current', 'page');
  await stays(page, 0);
  await page.goBack();
  await expect(row).toBeVisible();
  await stays(page, was);

  // Funding: its chart comes in after the page, above the list
  await sql(page, `insert into finance_funds (season, name, kind, expected, received, notes, position) select ${SEASON}, 'Source ' || n, 'grant', 500, 100, '', n from generate_series(1, 25) n`);
  await open(page, '/finances/#/finances/funding', 'a[data-go-source]');
  const source = page.locator('a[data-go-source="Source 20"]').first();
  await source.scrollIntoViewIfNeeded();
  await settled(page);
  was = await y(page);
  expect(was).toBeGreaterThan(300);
  await source.dispatchEvent('click');
  await expect(page.locator('h2', { hasText: 'Source 20' })).toBeVisible();
  await stays(page, 0);
  await page.goBack();
  await expect(source).toBeAttached();
  await stays(page, was);
  expect(problems).toEqual([]);
});

test('Today on a phone: Back returns to the same place', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize(PHONE);
  await signUp(page, { name: 'Lee Lead', email: 'stay-today@ufl.edu', password }, ['admin']);
  await people(page, 'Gus Guest', 11, 20);
  await open(page, '/', '[data-accept]');
  const card = page.locator('#apps a[href*="inventory"]').first();
  await page.evaluate(() => scrollTo(0, 500));   // the apps are near the top; the people to accept come after them
  await settled(page);
  const was = await y(page);
  expect(was).toBeGreaterThan(400);
  await card.click();
  await expect(page.locator('#app h1')).toBeVisible();
  await settled(page);
  await page.goBack();
  await expect(page.locator('[data-accept]').first()).toBeAttached();
  await stays(page, was);
  expect(problems).toEqual([]);
});
