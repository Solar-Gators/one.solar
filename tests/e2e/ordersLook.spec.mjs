/**
 * The Orders pages as pictures: the way a request goes, Home, To approve, To buy, the Requests list, the first visit and the
 * New request form. Fake backend only; the people and requests are made up. The words are in tests/journey.test.mjs.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const PASS = ['orders', 'look', 'fake', 'only', '5268'].join('-');
const MEL = { name: 'Mel Member', email: 'mel-look@ufl.edu', password: PASS };
const LEE = { name: 'Lee Lead', email: 'lee-look@ufl.edu', password: PASS };
const VIC = { name: 'Vic Chek', email: 'vic-look@ufl.edu', password: PASS };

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
    await sql(page, `insert into request_items (request_id, position, item_name, quantity, unit_price, vendor, arrived_on) values ($1, $2, $3, $4, $5, $6, ${arrived === undefined ? 'null' : on(arrived)})`, [id, i, name, qty, price, x.vendor]);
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

/** Mel's own requests, one in every state, and other people's. Lee approves, Vic buys. */
async function everything(page) {
  await person(page, 'Lee Lead', 'ce');
  await person(page, 'Vic Chek', 'treasurer');
  const mel = { by: 'Mel Member', sub: 'Battery' };
  const all = [
    { ...mel, n: 801, title: 'M5 socket head screws', status: 'Ordered', vendor: 'McMaster-Carr', items: [['M5 x 16 socket head screw, 100 pack', 2, 14.32], ['M5 nylon lock nut, 100 pack', 1, 6.85]], sent: -12, needed: 4, said: [['Lee Lead', 'approve', -7]], ordered: -5, ticket: 'PO-4412' },
    { ...mel, n: 802, title: 'Copper bar for busbars', status: 'Changes Requested', vendor: 'OnlineMetals', items: [['Copper bar, 3 mm', 4, 33.33]], sent: -4, needed: 3, priority: 'High', said: [['Lee Lead', 'request_changes', -1, 'We need 3 mm, this links to the 6 mm bar. Fix the link and send it again.']] },
    { ...mel, n: 803, title: 'Isolation tester leads', status: 'Submitted', vendor: 'Digi-Key', items: [['Test lead set, 1000 V rated', 2, 42.75]], sent: -2, needed: 6 },
    { ...mel, n: 804, title: 'Kapton tape and gloves', status: 'Received', vendor: 'Amazon', items: [['Kapton tape', 3, 12.5, -8], ['Gloves', 2, 18.98, -8]], sent: -20, needed: -5, said: [['Lee Lead', 'approve', -18]], ordered: -15, got: -8, ticket: 'PO-4390' },
    { ...mel, n: 805, title: 'Fancy cable', status: 'Rejected', vendor: 'Mouser', sent: -9, needed: 5, said: [['Lee Lead', 'reject', -8, 'We have a full spool on shelf B.']] },
    { ...mel, n: 806, title: 'Heat shrink', status: 'Cancelled', vendor: 'Digi-Key', sent: -9, needed: 5, said: [['Lee Lead', 'approve', -8]], cancelled: ['Vic Chek', -6, 'Found some in the shop.'] },
    { ...mel, n: 807, title: 'Balance board parts', status: 'Ordered', vendor: 'Mouser', items: [['Shunt', 4, 2, -1], ['Fuse', 10, 1.5], ['Relay', 2, 9]], sent: -30, needed: -2, priority: 'Urgent', said: [['Lee Lead', 'approve', -28]], ordered: -20, ticket: 'PO-4300' },
    { ...mel, n: 808, title: 'Shop rags', status: 'Received', vendor: 'Hardware shop', items: [['Rags', 2, 21.25]], sent: -3, paid: true, said: [['Lee Lead', 'approve', -1]] },
    { by: 'Cole Watts', sub: 'Electronics', n: 811, title: 'Current sensors for the balance board', status: 'Submitted', vendor: 'Digi-Key', items: [['Hall current sensor', 4, 28], ['Connector kit', 1, 25]], sent: -5, needed: -1, priority: 'High' },
    { by: 'Sue Spring', sub: 'Mechanical', n: 812, title: 'Brake pads', status: 'Submitted', vendor: 'Wilwood', items: [['Brake pad set', 2, 51]], sent: -1, needed: 15 },
    { by: 'Sue Spring', sub: 'Mechanical', n: 813, title: 'Bearings for the uprights', status: 'Approved', vendor: 'McMaster-Carr', items: [['Deep groove bearing', 8, 12.46]], sent: -5, needed: 8, said: [['Lee Lead', 'approve', -3]] },
    { by: 'Sunny Fields', sub: 'Solar', n: 814, title: 'Solar cell tabbing wire', status: 'Approved', vendor: 'Digi-Key', items: [['Roll of tabbing wire', 3, 24.83]], sent: -6, needed: 2, priority: 'High', said: [['Lee Lead', 'approve', -4]] },
    { by: 'Sam Beam', sub: 'Mechanical', n: 815, title: 'Aluminum tube for the frame', status: 'Ordered', vendor: 'OnlineMetals', items: [['Aluminum tube 1 in', 6, 41.58]], sent: -14, needed: -2, said: [['Lee Lead', 'approve', -12]], ordered: -9, ticket: 'PO-4415' },
  ];
  for (const x of all) await request(page, x);
}
const way = (page) => page.locator('[data-way]');
const stepsOf = (page) => way(page).locator('.os-step-name').allTextContents();

test('day-02: a request shows its way, who did what and when, and what comes next', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, MEL, ['member']);
  await everything(page);
  await page.reload();

  // on its way
  await open(page, '/orders/#/requests/SG27-801', '[data-way]');
  await expect.poll(() => stepsOf(page)).toEqual(['Sent', 'Approved', 'Ordered', 'On the way']);
  await expect(way(page).locator('[aria-current="step"]')).toContainText('5 days so far');
  await expect(way(page).locator('.os-avatar')).toHaveCount(3);   // Mel, Lee, Vic
  await expect(page.locator('.oj-what')).toContainText('McMaster-Carr');
  await expect(page.locator('.oj-what')).toContainText('$35.49');
  await expect(page.locator('.oj-what .os-date')).toHaveText('In 4 days');
  await expect(page.locator('[data-next-words]')).toContainText('Next: it comes to the receiving room.');
  await expect(page.locator('.os-record-meta')).not.toContainText('Normal');
  for (const gone of ['Vendor', 'Total', 'Season', 'Ordered']) await expect(page.locator('.os-record-props dt', { hasText: new RegExp(`^${gone}$`) })).toHaveCount(0);
  await expect(page.locator('.os-record-props')).toContainText('PO-4412');
  await shot(page, 'day-02-on-the-way');

  // sent back: the first step again, in amber, with the words of the person who sent it back
  await open(page, '/orders/#/requests/SG27-802', '[data-way].is-back');
  await expect(way(page).locator('[aria-current="step"]')).toContainText('Sent back');
  await expect(page.locator('[data-next-words]')).toContainText('Lee Lead: “We need 3 mm, this links to the 6 mm bar.');
  await expect(page.locator('[data-next-words]')).toContainText('fix it and send it again');
  await expect(page.locator('.os-record-meta')).toContainText('High');
  await shot(page, 'day-02-sent-back');

  // waiting: the one person who approves is named
  await open(page, '/orders/#/requests/SG27-803', '[data-way]');
  await expect(way(page).locator('[aria-current="step"]')).toHaveText(/^Approval\s*LL\s*Lee$/);
  await expect(page.locator('[data-next-words]')).toContainText('Next: Lee approves it, or asks for a fix. Then the Treasurer buys it.');

  await open(page, '/orders/#/requests/SG27-804', '[data-way] .is-finished');
  await expect.poll(() => stepsOf(page)).toEqual(['Sent', 'Approved', 'Ordered', 'Arrived']);
  await expect(page.locator('[data-next-words]')).toHaveCount(0);   // nothing comes next
  await expect(page.locator('.oj-what .os-date')).toHaveCount(0);   // and it isn't late any more

  // the ones that stopped say where, and why
  await open(page, '/orders/#/requests/SG27-805', '[data-way]');
  await expect.poll(() => stepsOf(page)).toEqual(['Sent', 'Rejected']);
  await expect(page.locator('[data-next-words]')).toContainText('We have a full spool on shelf B.');
  await shot(page, 'day-02-rejected', { dark: false });
  await open(page, '/orders/#/requests/SG27-806', '[data-way]');
  await expect.poll(() => stepsOf(page)).toEqual(['Sent', 'Approved', 'Cancelled']);
  await expect(page.locator('[data-next-words]')).toContainText('Vic Chek: “Found some in the shop.”');

  // some of it came, and it's late
  await open(page, '/orders/#/requests/SG27-807', '[data-way]');
  await expect(way(page).locator('[aria-current="step"]')).toContainText('Partly here');
  await expect(way(page).locator('[aria-current="step"]')).toContainText('1 of 3 items');
  await expect(way(page).locator('.late-text')).toHaveText('20 days so far');
  await expect(page.locator('.oj-what .os-date')).toHaveText('2 days late');
  await expect(page.locator('.os-record-meta')).toContainText('Urgent');
  await shot(page, 'day-02-partly');

  // paid by themself: the last step is Paid back
  await open(page, '/orders/#/requests/SG27-808', '[data-way]');
  await expect.poll(() => stepsOf(page)).toEqual(['Sent', 'Approved', 'Paid back']);
  await expect(page.locator('[data-next-words]')).toContainText('gets the department to pay you back. The department takes a while. You have nothing else to do.');
  await shot(page, 'day-02-paid', { dark: false });
  await sql(page, `update requests set paid_back_on = current_date where request_number = 'SG27-808'`);
  await page.reload();
  await expect(page.locator('[data-way] .is-finished')).toBeVisible();

  // two people have to say yes: a step each. Several who may: the role, not a name.
  const lee = await person(page, 'Lee Lead', 'ce'), kim = await person(page, 'Kim Chief', 'ce');
  await request(page, { by: 'Mel Member', n: 820, title: 'Motor controller', status: 'Submitted', vendor: 'Mitsuba', sent: -3, needed: 9, plan: { type: 'people', needAll: true, people: [kim, lee], submitted_at: '2026-01-01T00:00:00Z' }, said: [['Lee Lead', 'approve', -1]] });
  await page.reload();
  await open(page, '/orders/#/requests/SG27-820', '[data-way]');
  await expect.poll(() => stepsOf(page)).toEqual(['Sent', 'Approved', 'Approval', 'Ordered', 'Arrived']);
  await expect(way(page).locator('[aria-current="step"]')).toContainText('Kim');
  await shot(page, 'day-02-two', { dark: false });
  await open(page, '/orders/#/requests/SG27-803', '[data-way]');
  await expect(way(page).locator('[aria-current="step"]')).toContainText('Chief Engineer');
  await expect(page.locator('[data-next-words]')).toContainText('Next: a Chief Engineer approves it');
  expect(problems).toEqual([]);
});

const line = (page, title) => page.locator('.oj-row', { hasText: title });
const card = (page) => page.locator('[data-next]');

test('day-03: Orders home starts with what to fix, then what is moving and who has it', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, MEL, ['member']);
  await everything(page);
  await request(page, { by: 'Mel Member', n: 821, title: 'Zip ties', status: 'Changes Requested', vendor: 'Amazon', sent: -9, needed: 20, said: [['Lee Lead', 'request_changes', -8, 'How many? '.repeat(60)]] });
  await page.reload();
  await open(page, '/orders/#/home', '[data-next]');

  await expect(card(page)).toHaveCount(1);   // only the first of the two
  await expect(card(page)).toContainText('Waiting on you');
  await expect(card(page)).toContainText('Copper bar for busbars');
  await expect(card(page)).toContainText('High');
  await expect(card(page)).toContainText('Lee Lead: “We need 3 mm, this links to the 6 mm bar.');
  await expect(card(page).locator('.os-date')).toHaveText('In 3 days');
  await expect(line(page, 'Zip ties')).toContainText('How many?');
  expect((await line(page, 'Zip ties').boundingBox()).height).toBeLessThan(110);   // a long comment is cut after two lines

  const moving = page.locator('.on-the-way');
  await expect(moving.getByRole('heading')).toHaveText('Moving along 4');
  await expect(line(page, 'Isolation tester leads')).toContainText('Lee is approving it');
  await expect(line(page, 'M5 socket head screws')).toContainText('On the way, 5 days so far');
  await expect(line(page, 'M5 socket head screws').getByRole('link', { name: 'Mark SG27-801 as received' })).toBeVisible();
  await expect(line(page, 'Balance board parts')).toContainText('1 of 3 here');
  await expect(line(page, 'Balance board parts')).toContainText('Urgent');
  await expect(line(page, 'Shop rags')).toContainText('To be paid back');
  await expect(moving).not.toContainText('Aluminum tube');   // somebody else's, and not Mel's to receive
  await expect(page.locator('.home-approve')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('approved request');   // the queues are for who works them

  const lately = page.locator('.home-lately');
  await expect(lately.getByRole('heading')).toHaveText('Finished lately');
  await expect(lately).toContainText('Here since');
  await expect(lately).toContainText('Rejected');
  await expect(lately.getByRole('link', { name: 'Again SG27-804' })).toHaveAttribute('href', '#/requests/SG27-804/again');
  await expect(page.getByRole('link', { name: 'All requests' })).toHaveCount(1);
  expect(await page.locator('main .btn-primary').count()).toBe(1);
  await shot(page, 'day-03-member');

  // the whole row opens the request; the button does its own thing
  await line(page, 'Isolation tester leads').click({ position: { x: 400, y: 12 } });
  await expect(page).toHaveURL(/requests\/SG27-803$/);
  await open(page, '/orders/#/home', '[data-next]');
  await card(page).getByRole('link', { name: 'Fix and send again' }).click();
  await expect(page).toHaveURL(/requests\/SG27-802\/edit$/);
  expect(problems).toEqual([]);
});

test('day-03: who approves and buys sees that first, with what it leaves in the budget', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, LEE, ['ce', 'treasurer']);
  await everything(page);
  await sql(page, `update app_settings set value = value || jsonb_build_object('budgets', '{"field": "subsystem", "amounts": {"Electronics": "2000", "Battery": "60"}}'::jsonb) where key = 'workflow'`);
  await page.reload();
  await open(page, '/orders/#/home', '.home-approve');
  await expect(page.locator('.home-approve h2').first()).toHaveText('Needs your approval 3');
  await expect(card(page)).toContainText('Current sensors for the balance board');   // it is late
  await expect(card(page)).toContainText('4 × Hall current sensor and 1 more item');
  await expect(card(page)).toContainText('waiting 5 days');
  await expect(card(page)).toContainText(/\$1,863 left after it\s*Electronics/);
  await expect(line(page, 'Isolation tester leads')).toContainText(/over after it\s*Battery/);
  await expect(page.locator('.home-also')).toContainText('2 requests to buy');
  await expect(line(page, 'Aluminum tube')).toContainText('Sam Beam');   // the Treasurer receives everybody's
  await shot(page, 'day-03-lead');
  await line(page, 'Brake pads').getByRole('link', { name: 'Review SG27-812' }).click();
  await expect(page).toHaveURL(/requests\/SG27-812$/);
  expect(problems).toEqual([]);
});

test('day-09: the first visit says what the page is for, and is gone after the first request', async ({ page }) => {
  test.setTimeout(120000);
  const problems = await watch(page);
  await signUp(page, MEL, ['member']);
  await open(page, '/orders/#/home', '.os-empty');
  await expect(page.locator('.os-empty')).toContainText('Need a part?');
  await expect(page.locator('.os-empty .os-step-name')).toHaveText(['You ask', 'A Chief Engineer approves', 'The Treasurer buys', 'It arrives']);
  await expect(page.locator('main')).not.toContainText('caught up');
  await expect(page.locator('main .btn')).toHaveCount(1);
  await shot(page, 'day-09');
  await page.locator('.os-empty .btn-primary').click();
  await expect(page.locator('#f-title')).toBeVisible();
  await request(page, { by: 'Mel Member', n: 830, title: 'First one', status: 'Submitted', vendor: 'Amazon', sent: 0, needed: 9 });
  await open(page, '/orders/#/home', '.on-the-way');
  await expect(page.locator('.os-empty')).toHaveCount(0);
  await expect(page.locator('.home-steps summary')).toHaveText('How ordering works');
  await shot(page, 'day-03-one', { dark: false });

  // a lead without requests of their own, with something to approve: that, not the welcome
  await sql(page, `delete from requests`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'ce' from profiles where full_name = 'Mel Member'`);
  await request(page, { by: 'Cole Watts', n: 831, title: 'Fuses', status: 'Submitted', vendor: 'Mouser', sent: -1, needed: 9 });
  await page.goto('/orders/#/requests');
  await page.reload();
  await open(page, '/orders/#/home', '.home-approve');
  await expect(page.locator('.os-empty')).toHaveCount(0);
  expect(problems).toEqual([]);
});

const titles = (page, box) => page.locator(`${box} .oj-link`).allTextContents();

test('day-04: To approve starts with the late one; Review opens it beside the list; the table is one press away', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, LEE, ['ce']);
  await open(page, '/orders/#/approvals', '#queue .empty');
  await expect(page.locator('main')).not.toContainText('$0.00');
  await expect(page.locator('[data-view-switch]')).toHaveCount(0);   // nothing to switch
  await everything(page);
  const kim = await person(page, 'Kim Chief', 'ce');
  await request(page, { by: 'Cole Watts', n: 822, title: 'Steering rack', status: 'Submitted', vendor: 'Mouser', sent: -3, needed: 1, plan: { type: 'people', people: [kim], submitted_at: '2026-01-01T00:00:00Z' } });
  await page.reload();
  await open(page, '/orders/#/approvals', '#queue .oj-row');

  await expect(page.locator('.subtitle')).toHaveText('3 waiting on you, $324.50 together');
  await expect(card(page)).toContainText('Start here');
  await expect(card(page)).toContainText('Current sensors for the balance board');
  await expect(card(page)).toContainText('High');
  await expect(card(page).locator('.os-date')).toHaveText('1 day late');
  await expect(card(page)).toContainText('4 × Hall current sensor and 1 more item');
  await expect(card(page)).toContainText('Cole Watts');
  await expect(card(page)).toContainText('waiting 5 days');
  expect(await titles(page, '#queue')).toEqual(['Isolation tester leads', 'Brake pads']);   // soonest first
  await expect(line(page, 'Brake pads')).toContainText('2 × Brake pad set from Wilwood');
  await expect(line(page, 'Brake pads')).toContainText('Sue Spring');
  await expect(page.locator('#queue-others')).toContainText('Kim is approving it');
  await expect(page.locator('#queue-others [data-next]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^approve/i })).toHaveCount(0);   // decided with the items in view, not here
  expect(await page.locator('main .btn-primary').count()).toBe(1);
  await shot(page, 'day-04');

  // one menu sorts; the late one stays the card
  await page.locator('[data-sort-select]').selectOption('total:desc');
  expect(await titles(page, '#queue')).toEqual(['Brake pads', 'Isolation tester leads']);
  await expect(card(page)).toContainText('Current sensors');

  // beside the list, by mouse and by keyboard, and on to the next one
  const peek = page.locator('aside.peek');
  await card(page).getByRole('link', { name: 'Review SG27-811' }).click();
  await expect(peek.locator('#review-form')).toBeVisible();
  await expect(page).toHaveURL(/#\/approvals$/);
  await page.keyboard.press('ArrowDown');
  await expect(peek.locator('[data-peek-full]')).toHaveAttribute('href', '#/requests/SG27-812');
  await expect(peek.locator('#review-form')).toBeVisible();
  await shot(page, 'day-04-beside', { phone: false, dark: false });
  // the same order everywhere: the decision with the reason and the items, the items, the facts, what happened. Tab goes that way too
  const parts = ['.os-record-head h1', '.os-decide #details-card', '.os-decide .decide-items', '#r-comment', '[data-decision="request_changes"]', '[data-decision="reject"]', '[data-decision="approve"]', '#items-card', '.os-record-props', '#watch-panel', '#activity'];
  const inOrder = (root) => root.evaluate((el, parts) => {
    const at = parts.map((p) => el.querySelector(p));
    return at.slice(1).every((n, i) => at[i].compareDocumentPosition(n) & 4 && at[i].getBoundingClientRect().top <= n.getBoundingClientRect().top + 1);
  }, parts);
  await expect.poll(() => inOrder(peek)).toBe(true);
  await expect(peek.locator('.os-record-props')).toContainText('(you)');
  await peek.locator('#r-comment').fill('Two lines\nof words');
  expect((await peek.locator('#r-comment').boundingBox()).height).toBeGreaterThan(45);   // it grows with what's typed
  await peek.locator('#r-comment').fill('');
  await peek.locator('[data-decision="approve"]').click();
  await expect(line(page, 'Brake pads')).toHaveCount(0);   // gone from the list behind it
  await expect(page.locator('.subtitle')).toHaveText('2 waiting on you, $222.50 together');
  await peek.locator('[data-peek-close]').click();
  await line(page, 'Isolation tester leads').getByRole('link', { name: 'Review SG27-803' }).focus();
  await page.keyboard.press('Enter');
  await expect(peek).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);

  // the table, with the columns chosen in Settings; remembered
  await sql(page, `insert into app_settings (key, value) values ('lists', '{"approvals": {"columns": ["title", "vendors", "total"]}}') on conflict (key) do update set value = excluded.value`);
  await page.reload();
  await page.getByRole('button', { name: 'Show as a table' }).click();
  await expect(page.locator('#queue thead th')).toHaveText([/Title/i, /Vendor/, /Total/]);
  await expect(page.getByRole('button', { name: 'Show as a list' })).toBeFocused();
  await expect(card(page)).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#queue tr[data-href]')).toHaveCount(2);
  await shot(page, 'day-04-table', { dark: false, phone: false });
  await page.getByRole('button', { name: 'Show as a list' }).click();
  await expect(card(page)).toBeVisible();
  expect(problems).toEqual([]);
});

test('day-05: To buy and On the way read like a shopping list; the step is changed right there', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, VIC, ['treasurer']);
  await everything(page);
  await request(page, { by: 'Tess Volt', sub: 'Electronics', n: 823, title: 'Telemetry antennas', status: 'Approved', vendor: 'Mouser', items: [['Whip antenna', 2, 21.5]], sent: -5, needed: 20, said: [['Lee Lead', 'approve', -3]] });
  await page.reload();
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');

  await expect(page.locator('main h2').first()).toContainText('To buy 3, $217.17');
  await expect(page.locator('#awaiting')).toContainText('On the way 3, $325.97');
  await expect(card(page)).toContainText('Buy first');
  await expect(card(page)).toContainText('Solar cell tabbing wire');
  await expect(card(page)).toContainText('3 × Roll of tabbing wire from Digi-Key');
  await expect(card(page)).toContainText('High');
  expect(await titles(page, '#to-order')).toEqual(['Bearings for the uprights', 'Telemetry antennas']);
  const tube = line(page, 'Aluminum tube');
  await expect(tube).toContainText('OnlineMetals · PO-4415 · ordered 9 days ago');
  await expect(tube.locator('.os-date')).toHaveText('2 days late');
  await expect(line(page, 'Balance board parts').locator('.late-text')).toHaveText('ordered 20 days ago');
  await expect(line(page, 'Balance board parts')).toContainText('1 of 3 here');
  await shot(page, 'day-05');

  // the step, in the card and in a row
  for (const box of [card(page), line(page, 'Bearings')]) await box.locator('[data-step-for]').selectOption({ index: 1 });
  await expect.poll(async () => (await sql(page, `select count(*)::int n from finance_purchases where dept_status <> 'to_submit' and request_id in (select id from requests where status = 'Approved')`))[0].n).toBe(2);
  // a note is a small mark here, and is written on the request or in the table
  await sql(page, `update finance_purchases set notes = 'Quote 8812' where request_id = (select id from requests where request_number = 'SG27-813')`);
  await page.reload();
  await expect(line(page, 'Bearings').getByRole('img', { name: 'Note: Quote 8812' })).toBeVisible();
  await expect(line(page, 'Telemetry').locator('.oj-note')).toHaveCount(0);

  const several = page.getByRole('button', { name: 'Bought several in one checkout?' });
  await expect(page.locator('#batch')).toBeHidden();
  await several.click();
  await expect(page.locator('#batch')).toBeVisible();
  await expect(several).toHaveAttribute('aria-expanded', 'true');
  await shot(page, 'day-05-several', { dark: false });
  await several.click();

  await card(page).getByRole('link', { name: 'Open to order SG27-814' }).click();
  await expect(page.locator('aside.peek #order-form')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Show as a table' }).click();
  await expect(page.locator('#to-order tr[data-href]')).toHaveCount(3);
  await expect(page.locator('#to-order')).toContainText('Quote 8812');
  await expect(page.locator('#soon-only')).toBeVisible();
  await page.getByRole('button', { name: 'Show as a list' }).click();
  await sql(page, `delete from requests`);
  await page.reload();
  await expect(page.locator('#to-order')).toContainText('No approved requests are waiting to be ordered.');
  await expect(page.locator('#in-transit')).toContainText('Nothing is on order right now.');
  await shot(page, 'day-05-empty', { dark: false });
  expect(problems).toEqual([]);
});

test('day-05: somebody who may only look gets no card, no step to change and no order form', async ({ page }) => {
  test.setTimeout(120000);
  const problems = await watch(page);
  await signUp(page, LEE, ['ce']);
  await everything(page);
  await page.reload();
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('#to-order .oj-row')).toHaveCount(2);
  for (const gone of ['[data-step-for]', '#batch-open', '#batch', '.oj-note']) await expect(page.locator(gone)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('day-08: the Requests list says what waits on you, from whom it is, and whose turn it is', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, MEL, ['member']);
  await everything(page);
  await page.reload();
  await open(page, '/orders/#/requests?status=', '#results tr[data-href]');
  await expect(card(page)).toContainText('Copper bar for busbars');
  await expect(card(page)).toContainText('Lee asked for changes: “We need 3 mm');
  await expect(card(page).getByRole('link', { name: 'Fix it SG27-802' })).toHaveAttribute('href', '#/requests/SG27-802/edit');
  const group = (name) => page.locator('tr.list-group', { hasText: name });
  await expect(group('Submitted')).toContainText('Lee is approving these');
  await expect(group('Changes requested')).toContainText('Back with the person who asked');
  await expect(group('Approved')).toContainText('Vic is buying these');
  await expect(group('Ordered')).toContainText('On the way');
  const wire = page.locator('#results tr[data-href]', { hasText: 'Solar cell tabbing wire' });
  await expect(wire.locator('.os-tile')).toHaveAttribute('aria-label', 'Digi-Key');
  await expect(wire.locator('.os-date')).toHaveText('In 2 days');
  await expect(wire).toContainText('High');
  await expect(page.locator('.subtitle')).toHaveCount(0);
  await shot(page, 'day-08');
  // not grouped by status: the status is in its column again
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-list-group]').first().selectOption('');
  await expect(wire.locator('[data-status="Approved"]')).toBeVisible();
  // two who could approve: the role
  await person(page, 'Kim Chief', 'ce');
  await page.reload();
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-list-group]').first().selectOption('status');
  await expect(group('Submitted')).toContainText('Chief Engineers approve these');
  expect(problems).toEqual([]);
});

test('day-10: a new request shows its total and who gets it while you type', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 1400, height: 900 });
  await signUp(page, MEL, ['member']);
  const lee = await person(page, 'Lee Lead', 'ce');
  await person(page, 'Vic Chek', 'treasurer');
  const pat = await person(page, 'Pat Professor', 'member');
  await sql(page, `update app_settings set value = value || $1::jsonb where key = 'workflow'`, [{ rules: [
    { name: 'Off', disabled: true, when: null, then: { type: 'people', people: [lee] } },
    { name: 'Small, subsystem said', when: { field: 'subsystem', op: 'isFilled', maxTotal: 20 }, then: { type: 'auto' } },
    { name: 'Big', when: { minTotal: 500 }, then: { type: 'people', people: [pat, lee], needAll: true } }] }]);
  await page.reload();
  await open(page, '/orders/#/new', '[data-side]');
  const side = page.locator('.rf-side');
  await expect(side).toContainText('No vendor yet');
  await expect(side).toContainText('Lee Lead approves it');
  await expect(side).toContainText('Vic Chek buys it');
  await expect(page.locator('[data-submit="submit"]')).toHaveCount(1);
  await expect(page.locator('main')).not.toContainText('Tick one to type it once');
  await expect(page.locator('#two-vendors')).toBeHidden();

  await page.fill('#f-title', 'Balance board connectors');
  await page.fill('#f-vendor', 'Digi-Key');
  const box = (key) => page.locator(`tr[data-index="0"] [data-ifield="${key}"]`);
  await box('item_name').fill('JST connector kit');
  await box('quantity').fill('2');
  await expect(side).toContainText('1 price missing');
  await box('unit_price').fill('23.50');
  await expect(side.locator('[data-side-total]')).toHaveText('$47.00');
  await expect(side).toContainText('Digi-Key');
  await shot(page, 'day-10', { phone: false });
  // it stays in view on the way down
  await page.locator('[data-submit="draft"]').scrollIntoViewIfNeeded();
  await expect(side.locator('[data-side-total]')).toBeInViewport();

  // the rules decide who: by the amount, and by an answer
  await box('unit_price').fill('400');
  await expect(side).toContainText('2 people approve it');
  await box('unit_price').fill('5');
  await expect(side).toContainText('Lee Lead approves it');
  await page.selectOption('#f-subsystem', { index: 1 });
  await expect(side).toContainText('approved by itself');
  await page.fill('#f-vendor', 'Digi-Key and Mouser');
  await expect(page.locator('#two-vendors')).toBeVisible();
  await page.fill('#f-vendor', 'Digi-Key, Inc.');
  await expect(page.locator('#two-vendors')).toBeHidden();

  // paid already: said there too
  await page.getByRole('button', { name: 'Ask to be paid back' }).click();
  await expect(side).toContainText('gets the department to pay you back');
  await expect(side).not.toContainText('buys it');
  await page.locator('[data-paid=""]').click();

  // a phone: one line at the bottom, above the tabs, and nothing is cut off
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => scrollTo(0, 0));
  await fits(page);
  await expect(page.locator('[data-submit="submit"]')).toBeInViewport();
  expect((await side.boundingBox()).height).toBeLessThan(80);
  if (process.env.SHOTS) { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOTS}/day-10-phone.png` }); }
  // a long list needs the width: one line there too
  await page.setViewportSize({ width: 1400, height: 900 });
  const wide = (await side.boundingBox()).width;
  for (let i = 0; i < 16; i++) await page.click('[data-action="add-item"]');
  await expect.poll(async () => (await side.boundingBox()).width).toBeGreaterThan(wide * 2);
  if (process.env.SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOTS}/day-10-long.png` }); }
  expect(problems).toEqual([]);
});
