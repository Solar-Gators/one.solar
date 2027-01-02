/**
 * day-12: "Is it here?" One card and one line per item on an ordered request: who sees it, pressing a circle and taking it back,
 * another day, a note, the required place, Undo, and what Inventory people have instead. Fake backend; everything is made up.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const PASS = ['is', 'it', 'here', '5252'].join('-');
const who = (name) => ({ name, email: `${name.split(' ')[0].toLowerCase()}-here@ufl.edu`, password: PASS });

/** Pictures for looking at, only when SHOTS is set: laptop, phone, dark. */
async function shot(page, name, { phone = true, dark = true } = {}) {
  if (!process.env.SHOTS) return;
  const take = async (n) => { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOTS}/${n}.png`, fullPage: true }); };
  await take(name);
  if (dark) {
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await take(`${name}-dark`);
    await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  }
  if (phone) {
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page);
    await take(`${name}-phone`);
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
  }
}
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

/** One more person on the team (or the one who is signed in). → their id */
async function person(page, name, role) {
  const [had] = await sql(page, `select id from profiles where full_name = $1`, [name]);
  if (had) return had.id;
  const id = crypto.randomUUID();
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, 'fake', jsonb_build_object('full_name', $3::text))`, [id, `${id}@ufl.edu`, name]);
  await sql(page, `delete from profile_roles where user_id = $1`, [id]);
  await sql(page, `insert into profile_roles (user_id, role) values ($1, $2)`, [id, role]);
  return id;
}

/** Days from today, in Florida: -5 is five days ago. */
const at = (n) => `(((now() at time zone 'America/New_York')::date + interval '12 hours') at time zone 'America/New_York' + interval '${Number(n)} days')`;
const on = (n) => `((now() at time zone 'America/New_York')::date + ${Number(n)})`;

/**
 * A request: { n, title, status, by: name, sub, vendor, items: [[name, quantity, price, arrived?]], sent, needed (days), priority,
 * said: [[who, decision, days, comment]], ordered (days), ticket, got (days), plan, paid, cancelled: [who, days, why] }
 */
async function request(page, x) {
  const by = await person(page, x.by, 'member');
  const [{ id }] = await sql(page, `insert into requests (request_number, title, status, season, requester, created_by, subsystem, priority, needed_by, justification, approval_plan, already_paid, paid_by, paid_on, created_at, updated_at)
    values ($1, $2, $3, (select value ->> 'season' from app_settings where key = 'general'), $4, $5, $6, $7, ${x.needed === undefined ? 'null' : on(x.needed)}, 'Needed before the first drive.', $8, $9, $10, ${x.paid ? on(x.sent) : 'null'}, ${at(x.sent)}, ${at(x.sent)}) returning id`,
  [`SG27-${x.n}`, x.title, x.status, x.by, by, x.sub || 'Battery', x.priority || 'Normal', x.plan || { type: 'any' }, !!x.paid, x.paid ? by : null]);
  for (const [i, [name, qty, price, arrived]] of (x.items || [[x.title, 1, 10]]).entries()) {
    await sql(page, `insert into request_items (request_id, position, item_name, quantity, unit_price, vendor, part_number, product_link, shipping_cost, arrived_on) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${arrived === undefined ? 'null' : on(arrived)})`, [id, i, name, qty, price, x.vendor, `9129${i}A`, 'https://example.com/part', i ? null : x.shipping || null]);
  }
  const event = async (kind, who, days, note = '') => sql(page, `insert into request_events (request_id, kind, actor_id, actor_name, note, created_at) values ($1, $2, $3, $4, $5, ${at(days)})`, [id, kind, await person(page, who, 'member'), who, note]);
  await event('submitted', x.by, x.sent);
  for (const [who, decision, days, comment = ''] of x.said || []) {
    await sql(page, `insert into approvals (request_id, approver_id, approver, decision, comment, created_at) values ($1, $2, $3, $4, $5, ${at(days)})`, [id, await person(page, who, 'ce'), who, decision, comment]);
  }
  if (x.ordered !== undefined) {
    await sql(page, `insert into order_information (request_id, order_date, department_order_number, received_date, received_notes) values ($1, ${on(x.ordered)}, $2, ${x.got === undefined ? 'null' : on(x.got)}, '')`, [id, x.ticket || '']);
    await event('ordered', 'Vic Chek', x.ordered);
    if (x.got !== undefined) await event('received', x.by, x.got);
  }
  if (x.cancelled) await event('cancelled', ...x.cancelled);
  return id;
}

const SCREWS = { by: 'Mel Member', title: 'M5 socket head screws', status: 'Ordered', vendor: 'McMaster-Carr', shipping: 8.5, items: [['M5 x 16 socket head screw, 100 pack', 2, 14.32], ['M5 nylon lock nut, 100 pack', 1, 6.85]], sent: -12, said: [['Lee Lead', 'approve', -7]], ordered: -5, ticket: 'PO-4412' };
const card = (page) => page.locator('#here-card');
const circle = (page, name) => page.getByRole('button', { name: `${name} is here` });
const line = (page, name) => page.locator('.here-line', { hasText: name });
const row = async (page, n) => (await sql(page, `select r.id, r.status, o.received_notes, to_char(o.received_date, 'YYYY-MM-DD') as day from requests r left join order_information o on o.request_id = r.id where r.request_number = $1`, [`SG27-${n}`]))[0];
const items = (page, n) => sql(page, `select to_char(i.arrived_on, 'YYYY-MM-DD') as day, i.arrived_note as note from request_items i join requests r on r.id = i.request_id where r.request_number = $1 order by i.position`, [`SG27-${n}`]);

test('day-12: whoever asked for it says what is here, line by line, then all of it', async ({ page }) => {
  test.setTimeout(300000);
  const problems = await watch(page);
  await signUp(page, who('Mel Member'), ['member']);
  await request(page, { ...SCREWS, n: 901, needed: 3 });
  await request(page, { ...SCREWS, n: 902, needed: 9 });
  await request(page, { ...SCREWS, n: 903, needed: -4, items: [['Shunt', 4, 2, -1], ...Array.from({ length: 24 }, (_, i) => [`A rather long name for part number ${i + 1} of the balance board`, i + 1, 1.5])] });
  await request(page, { ...SCREWS, n: 904, by: 'Sue Spring', needed: 1 });
  await request(page, { ...SCREWS, n: 905, status: 'Approved', ordered: undefined, needed: 1 });
  await page.reload();

  // highlighted from 3 days before, with one orange button; one line per item
  await open(page, '/orders/#/requests/SG27-901', '#here-card');
  await expect(card(page)).toHaveAttribute('data-next', '');
  await expect(page.locator('[data-here-said]')).toHaveText('0 of 2 arrived. Only some? Press their circles.');
  await expect(card(page).getByRole('button')).toHaveText(['All of it is here']);
  await expect(card(page).getByText('More')).toHaveCount(0);   // the date and the note are the Treasurer's
  await expect(page.locator('.here-items')).toHaveText('Items 2 from McMaster-Carr');
  await expect(line(page, 'socket head')).toContainText('2 ×');
  await expect(line(page, 'socket head')).toContainText('91290A');
  await expect(line(page, 'socket head')).toContainText('$28.64');
  await expect(page.locator('.here-total')).toContainText('Shipping $8.50');
  await expect(page.locator('.here-total')).toContainText('$43.99');
  await expect(page.getByRole('link', { name: 'Open the link for M5 nylon lock nut, 100 pack' })).toHaveAttribute('href', 'https://example.com/part');
  await expect(page.locator('main').getByText(/Not yet|Picked it up|Not arrived|All arrived/)).toHaveCount(0);
  await shot(page, 'day-12');

  // the place is required
  await page.getByRole('button', { name: 'All of it is here' }).click();
  await expect(page.locator('#here-errors')).toContainText('Say where it is');
  await expect(page.getByLabel('Where is it now?')).toBeFocused();
  expect((await row(page, 901)).status).toBe('Ordered');

  // a circle, with the keyboard: saved, kept in focus, the place typed so far stays; again takes it back
  await page.getByLabel('Where is it now?').fill('Shop, shelf B');
  await circle(page, 'M5 x 16 socket head screw, 100 pack').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('[data-here-said]')).toHaveText('1 of 2 arrived. Only some? Press their circles.');
  await expect(circle(page, 'M5 x 16 socket head screw, 100 pack')).toHaveAttribute('aria-pressed', 'true');
  await expect(circle(page, 'M5 x 16 socket head screw, 100 pack')).toBeFocused();
  await expect(page.getByLabel('Where is it now?')).toHaveValue('Shop, shelf B');
  await expect(line(page, 'socket head')).toContainText('Arrived');
  await shot(page, 'day-12-some');
  await page.keyboard.press('Space');
  await expect(page.locator('[data-here-said]')).toContainText('0 of 2 arrived.');
  expect((await items(page, 901)).map((i) => i.day)).toEqual([null, null]);

  // the day is today; another day, after
  await circle(page, 'M5 x 16 socket head screw, 100 pack').click();
  await page.locator('[data-came]').click();
  const [{ d }] = await sql(page, `select to_char(${on(-2)}, 'YYYY-MM-DD') as d`);
  await page.getByLabel('The day M5 x 16 socket head screw, 100 pack arrived').fill(d);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await items(page, 901))[0].day).toBe(d);
  await expect(page.locator('[data-came]')).toBeVisible();

  // both: only the place is left to say
  await circle(page, 'M5 nylon lock nut, 100 pack').click();
  await expect(page.locator('[data-here-said]')).toHaveText('2 of 2 arrived. Say where it is.');
  await expect(page.getByLabel('Where is it now?')).toBeFocused();
  await circle(page, 'M5 nylon lock nut, 100 pack').click();
  await expect(page.locator('[data-here-said]')).toContainText('1 of 2 arrived.');
  await page.getByRole('button', { name: 'All of it is here' }).click();
  await expect(page.locator('#undo-received')).toBeVisible();
  expect(await row(page, 901)).toMatchObject({ status: 'Received', received_notes: 'Shop, shelf B' });
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('.here-line.is-here')).toHaveCount(2);
  await expect(page.locator('button.here-circle')).toHaveCount(0);
  await shot(page, 'day-12-received');

  // undo: the one marked by itself stays
  await page.locator('#undo-received').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Undo received' }).click();
  await expect(page.locator('[data-here-said]')).toContainText('1 of 2 arrived.');
  expect((await items(page, 901)).map((i) => i.day)).toEqual([d, null]);

  // earlier than that: a plain card, no orange button on the page
  await open(page, '/orders/#/requests/SG27-902', '#here-card.is-plain');
  await expect(card(page)).not.toHaveAttribute('data-next', '');
  await expect(card(page).locator('.btn-primary')).toHaveCount(0);
  await shot(page, 'day-12-early');

  // a long one: 15 lines and a button; several pressed quickly are all saved
  await open(page, '/orders/#/requests/SG27-903', '#here-card');
  await expect(page.locator('.here-line:visible')).toHaveCount(15);
  await shot(page, 'day-12-long', { dark: false });
  await page.locator('#items-body').evaluate((el) => { [...el.querySelectorAll('button.here-circle')].slice(1, 4).forEach((b) => b.click()); });
  await expect(page.locator('[data-here-said]')).toContainText('4 of 25 arrived.');
  expect((await items(page, 903)).filter((i) => i.day)).toHaveLength(4);
  await page.locator('[data-show-items]').click();
  await expect(page.locator('.here-line:visible')).toHaveCount(25);

  // one that couldn't be saved goes back, and says so
  await sql(page, `update requests set status = 'Received' where request_number = 'SG27-903'`);   // somebody else said so a moment ago
  await page.locator('button.here-circle[aria-pressed="false"]').first().click();
  await expect(page.locator('#here-errors')).toContainText('not Ordered');
  await expect(page.locator('button.here-circle[aria-pressed="true"]')).toHaveCount(4);

  // somebody else's, and one that isn't ordered yet: no card, nothing to press
  await open(page, '/orders/#/requests/SG27-904', '.here-lines');
  await expect(page.locator('#here-card, button.here-circle, [data-came]')).toHaveCount(0);
  await expect(line(page, 'socket head')).toContainText('Not here yet');
  await open(page, '/orders/#/requests/SG27-905', '.detail-items');
  await expect(page.locator('#here-card, .here-lines')).toHaveCount(0);
  await page.locator('.oj-name .head-more > summary').click();
  await expect(page.getByRole('link', { name: 'Order again' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('day-12: the Treasurer has the day and a note under More, and can still cancel', async ({ page }) => {
  test.setTimeout(180000);
  const problems = await watch(page);
  await signUp(page, who('Vic Chek'), ['treasurer']);
  await sql(page, `delete from role_permissions where permission in ('inventory.receive', 'inventory.manage') and role = 'treasurer'`);
  await request(page, { ...SCREWS, n: 911, needed: 1 });
  await page.reload();
  await open(page, '/orders/#/requests/SG27-911', '#here-card');
  const [{ d }] = await sql(page, `select to_char(${on(-1)}, 'YYYY-MM-DD') as d`);
  await expect(page.getByLabel('Arrived on')).toBeHidden();
  await card(page).getByText('More').click();
  await page.getByLabel('Arrived on').fill(d);
  await page.getByLabel('Note', { exact: true }).fill('1 bag short');
  await shot(page, 'day-12-treasurer');
  await circle(page, 'M5 nylon lock nut, 100 pack').click();
  await expect(page.locator('.here-note')).toHaveText('1 bag short');
  expect((await items(page, 911))[1]).toEqual({ day: d, note: '1 bag short' });
  await expect(page.locator('#cancel-form')).toHaveCount(1);
  await page.getByText('Order fell through? Cancel it').click();
  await page.locator('#cancel-form [type="submit"]').click();
  await expect(page.locator('.os-record-side #action-errors')).toContainText("Say why it's cancelled");
  await expect(page.getByLabel('Arrived on')).toBeVisible();   // More stays open, with the day
  await page.getByLabel('Arrived on').fill(d);
  await page.getByLabel('Note', { exact: true }).fill('box is torn');
  await page.getByLabel('Where is it now?').fill('In our office');
  await page.getByLabel('Where is it now?').press('Enter');
  await expect(page.locator('#undo-received')).toBeVisible();
  expect(await row(page, 911)).toMatchObject({ status: 'Received', received_notes: 'In our office (box is torn)', day: d });
  expect(problems).toEqual([]);
});

test('day-12: people who put things in Inventory press one button and say the rest in that window', async ({ page }) => {
  test.setTimeout(180000);
  const problems = await watch(page);
  await signUp(page, who('Ada Admin'), ['admin']);
  await request(page, { ...SCREWS, n: 921, needed: 1 });
  await page.reload();
  await open(page, '/orders/#/requests/SG27-921', '#here-card');
  await expect(page.locator('button.here-circle')).toHaveCount(0);
  await expect(page.locator('[data-here-said]')).toHaveText('0 of 2 arrived. This adds it to inventory too. Only some? Untick the rest there.');
  await shot(page, 'day-12-inventory');
  await page.locator('#it-arrived').click();
  await expect(page.getByRole('dialog')).toContainText('SG27-921 arrived');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // or without inventory
  await card(page).getByText('Mark it received without adding it to inventory').click();
  await page.getByLabel('Where is it now?').fill('On my desk');
  await page.getByRole('button', { name: 'Received, not in inventory' }).click();
  await expect(page.locator('#undo-received')).toBeVisible();
  expect(await row(page, 921)).toMatchObject({ status: 'Received', received_notes: 'On my desk' });
  expect(problems).toEqual([]);
});
