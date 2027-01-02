/** Nothing in Finances and Sponsors is cut off, off the page or covered (fits.mjs looks, and says what FITS=full adds). PICS=folder saves pictures. */
import { expect } from '@playwright/test';
import { watch, open, signUp, sql, stayHome } from './helpers.mjs';
import { clipCheck, FULL, once, test } from './fits.mjs';

const password = 'fake-only-fits-1';
const LONG = 'Solar Array Lamination and Encapsulation';
const PICS = process.env.PICS;
/** `all` in the full run, `short` in the short one. */
const pick = (all, short) => (FULL ? all : short);
const STEPS = [['to_submit', 'To submit', 'pipeline'], ['sent', 'Request sent to MAE', 'pipeline'], ['dept_approved', 'Approved by the department and waiting for a purchase order', 'pipeline'], ['ordered', 'Ordered', 'spent'], ['received', 'Received', 'spent'], ['cancelled', 'Cancelled', 'spent']];

/** Purchases, budgets, funding and sponsors as long and big as the real ones. */
async function fill(page) {
  await sql(page, `update app_settings set value = value || $1::jsonb where key = 'workflow'`, [JSON.stringify({
    budgets: { field: 'budget_line', defaultFrom: 'subsystem', block: false, order: [], parents: { Batteries: 'Electrical' }, amounts: { Electrical: '118400.55', Batteries: '52345.67', 'Aero-Structures': '92650', [LONG]: '68600', Travel: '13800', Outreach: '1500', Tools: '900', Food: '20' } } })]);
  await sql(page, `insert into app_settings (key, value) values ('ledger', $1::jsonb) on conflict (key) do update set value = app_settings.value || excluded.value`,
    [JSON.stringify({ steps: STEPS.map(([key, label, counts]) => ({ key, label, tone: 'blue', hint: '', counts })) })]);
  const c = [LONG, 'Electrical', 'Aero-Structures', 'Travel', 'Outreach', 'Batteries', ''];
  for (let i = 0; i < 40; i += 1) {
    await sql(page, `insert into finance_purchases (season, description, vendor, amount, category, dept_status, purchased_on) values (current_season(), $1, $2, $3, $4, $5, current_date - $6::int)`,
      [i % 4 ? `Busbar ribbon ${i}` : `Nomex honeycomb core 1/2 inch, 48 by 96 inch sheet, number ${i}`, i % 3 ? 'DigiKey' : 'Aircraft Spruce and Specialty Company', i % 5 ? 47.5 * i : 12345.67, c[i % 7], ['to_submit', 'sent', 'dept_approved', 'ordered', 'received'][i % 5], i * 3]);
  }
}
/** Fine on purpose: the hidden "Skip to the page"; what is scrolled under the phone's bar; a card you can press; what is scrolled under the bar of what's picked; a board and a phone's tabs, which scroll sideways; a long text in a field you can edit; this file's 60 letters on a button. */
const FINE = [/os-skip/, /under (span|a|svg|path|button\.os-tab.*)$/, /fin-several/, /^something lies over it: .*under (strong|button\.btn\.btn-sm)$/, /sp-kanban/, /div\.page-tabs/, /^a button on several lines: (button\.(fp-step|fin-month|budget-pick)|.*"Mark (all \d+ )?"Approved by the)/, /^its own text is cut: input/];
/** In the page: a table wider than its card, words that run out of their cell and over the next one, and a first column squeezed to nothing. clipCheck doesn't look for those. */
const cells = () => [...document.querySelectorAll('td, th, table')].flatMap((c) => {
  if (c.matches('table')) {
    const card = c.closest('.card, .table-wrap');
    return card && c.checkVisibility() && c.getBoundingClientRect().right > card.getBoundingClientRect().right + 1 ? [`a table wider than its card: ${c.className}`] : [];
  }
  const box = c.getBoundingClientRect();
  if (!c.checkVisibility({ visibilityProperty: true }) || !box.width || c.closest('.sr-only')) return [];
  if (c.matches('td:first-child:not([colspan]), .fp-name') && !c.querySelector('input[type=checkbox], .icon-btn') && c.textContent.trim() && box.width < 90) return [`squeezed: ${c.textContent.trim().slice(0, 40)}`];
  if (getComputedStyle(c).overflowX !== 'visible' || c.querySelector('.sr-only')) return [];
  const range = document.createRange();
  range.selectNodeContents(c);
  const right = Math.max(...[...range.getClientRects()].map((q) => q.right));
  return right > box.right + 2 ? [`runs out of its cell: ${c.textContent.trim().slice(0, 40)}`] : [];
});
/** What clipCheck finds at each width, by the page's name; pictures too when PICS says where. */
async function look(page, name, widths = pick([1920, 1600, 1440, 1280, 1024, 375], [1280, 1024])) {
  const found = {};
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: w < 500 ? 812 : 900 });
    await page.waitForTimeout(150);
    const bad = await page.evaluate(clipCheck);
    if (PICS) await page.screenshot({ path: `${PICS}/${name}-${w}.jpg`, type: 'jpeg', quality: 80 });
    const says = [...new Set(bad.map((b) => `${b.kind}: ${b.what} "${b.text}" ${b.more}`))].filter((x) => !FINE.some((f) => f.test(x)));
    says.push(...await page.evaluate(cells));
    if (says.length) found[`${name} ${w}`] = says;
  }
  return found;
}

const tia = (page) => signUp(page, { name: 'Tia Treasurer', email: 'tia-fits@ufl.edu', password }, ['member', 'admin', 'treasurer']);
/** Signed in as the Treasurer of a team with a whole season in it. */
const treasurer = (page) => once(page, async () => { await tia(page); await fill(page); await fillMore(page); await page.reload(); await page.waitForTimeout(500); });

test('Purchases and the Queue: every step can be read and its button pressed, whatever the step is called', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await stayHome(page.context());
  await treasurer(page);
  await open(page, '/finances/#/finances/purchases', '.fp-steps');
  const card = page.locator('.fp-card');
  const inside = async (w) => {
    await page.waitForTimeout(200);   // (a size is only true once the page is drawn at it)
    const [box, over, name] = await card.evaluate((c) => [c.getBoundingClientRect().right, Math.max(c.querySelector('table').getBoundingClientRect().right - 1, ...[...c.querySelectorAll('.step-chip')].map((b) => b.getBoundingClientRect().right)), c.querySelector('[data-line] .fp-name').getBoundingClientRect().width]);
    expect(over, `the steps are inside the card at ${w}`).toBeLessThanOrEqual(box);
    expect(name, `the purchase's name has room at ${w}`).toBeGreaterThan(110);
  };
  const found = {};
  for (const [i, sort] of ['newest', 'cost'].entries()) {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.locator('.list-bar .view-menu > summary').click();
    await page.locator('#ledger-sort').selectOption(sort);
    Object.assign(found, await look(page, `purchases-${sort}`));
    for (const w of pick([2200, 1600, 1500, 1440, 1360, 1300, 1280, 1260, 1241, 1225, 1150, 1100, 1040, 1001, 960, 900, 830, 780], [1600, 1241, 1150, 900])) { await page.setViewportSize({ width: w, height: 900 }); await inside(w); }
    if (!i) {   // the side bar folded, so the card is wider than at the same window with it open
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.locator('[data-os-collapse]').click();
      for (const w of pick([1600, 1280, 1160, 1100, 1024], [1024])) { await page.setViewportSize({ width: w, height: 900 }); await inside(w); }
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.locator('[data-os-collapse]').click();
    }
    if (i || !FULL) continue;
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.locator('#ledger-body [data-open]').first().click();
    Object.assign(found, await look(page, 'purchases-panel', [1600, 1280]));
    await page.locator('[data-panel-close]').click();
  }
  // the Queue: the buttons stay in their lists, and the name has room
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, '/orders/#/treasurer', '#to-order [data-step]');
  await expect(page.locator('[data-step]', { hasText: 'Request sent to MAE' }).first()).toBeVisible();
  Object.assign(found, await look(page, 'queue'));
  for (const w of pick([1600, 1366, 1280, 1241, 1150, 1040, 1001, 900, 780, 390], [1366, 1150, 390])) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(200);
    const bad = await page.evaluate(() => [...document.querySelectorAll('#to-order .oj-row')].flatMap((r) => {
      const [b, m, i, n] = ['.btn', '.oj-money', null, '.oj-main'].map((q) => (q ? r.querySelector(q) : r).getBoundingClientRect());
      const beside = b.top < m.bottom && m.top < b.bottom;
      const wrong = [b.right > i.right + 1 && 'button past the edge', b.left < i.left && 'button before the edge', beside && b.left < m.right - 1 && 'button over the amount', n.width < 110 && 'no room for the name'].filter(Boolean);
      return wrong.length ? [`${wrong}: ${r.querySelector('.oj-link').textContent}`] : [];
    }));
    expect(bad, `rows of the Queue at ${w}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, '/finances/#/finances/purchases', '.fp-steps');
  // the three steps on top: "8 on the way" stays on one line in a small window
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.waitForTimeout(200);
  expect(await page.locator('.fp-step-sum > span').evaluateAll((x) => Math.max(...x.map((e) => e.getBoundingClientRect().height)))).toBeLessThan(28);
  // a category's page has the same table
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, `/finances/#/finances/budget/${encodeURIComponent(LONG)}`, '.fin-cat');
  Object.assign(found, await look(page, 'category'));
  expect(found).toEqual({});
  expect(problems).toEqual([]);
});

/** Opens each window or menu from `where` at a computer's and a phone's width, looks, and closes it. openers: [name, selector, what shows it]. */
async function windows(page, where, openers, widths = pick([1280, 375], [1280])) {
  const found = {};
  for (const w of widths) for (const [name, sel, shows = 'dialog[open]'] of openers) {
    await page.setViewportSize({ width: w, height: w < 500 ? 812 : 900 });
    if (name === 'edit-source') await page.locator('.fs-acts summary, .fs-acts .btn[aria-haspopup]').first().click();   // (it's in the row's menu)
    const b = page.locator(sel).locator('visible=true').first();
    if (!(await b.count())) { found[`${where} ${name} ${w}`] = ['its button is not there']; continue; }
    await b.click();
    if (sel === '.os-tab-create') await page.locator('.os-create-pop').getByText(/purchase/i).first().click();
    await expect(page.locator(shows).locator('visible=true').first(), `${where}: ${name} at ${w}`).toBeVisible();
    // (what's behind the window is covered, of course: only the window's own controls count)
    for (const [k, v] of Object.entries(await look(page, `${where}-${name}`, [w]))) { const own = v.filter((x) => !x.startsWith('something lies over it')); if (own.length) found[k] = own; }
    const [l, r, t] = await page.locator(shows).locator('visible=true').first().evaluate((x) => { const q = x.getBoundingClientRect(); return [q.left, q.right - innerWidth, q.top]; });
    if (l < -1 || r > 1 || t < -1) found[`${where}-${name} ${w} leaves the screen`] = [String([l, r, t].map(Math.round))];
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    if (await page.locator('dialog[open]').count()) await page.locator('dialog[open]').getByRole('button', { name: /^(Cancel|Close)/ }).first().click();
  }
  return found;
}
const folded = async (page, name) => {
  if (!FULL) return {};
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.keyboard.press('[');
  const found = await look(page, `${name}-folded`, [1280]);
  await page.keyboard.press('[');
  return found;
};
/** At 1024 a long name has room: it takes at most `most` lines. (Squeezed names are not cut off, so clipCheck doesn't see them.) */
async function roomy(page, sel, most) {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.waitForTimeout(150);
  const lines = await page.locator(sel).evaluateAll((all) => all.map((e) => { const g = document.createRange(); g.selectNodeContents(e); return [new Set([...g.getClientRects()].map((q) => Math.round(q.top))).size, e.textContent.trim().slice(0, 40)]; }));
  expect(lines.length, sel).toBeGreaterThan(0);
  expect(lines.filter(([n]) => n > most), `${sel}: names on more than ${most} lines at 1024`).toEqual([]);
}
/** Sources, sponsors and last season, as long and big as the real ones. */
async function fillMore(page) {
  await sql(page, `insert into finance_funds (season, name, kind, expected, received, expected_on, notes) values
    (current_season(), 'Student Government travel and equipment allocation, fall and spring', 'University allocation', 123456.78, 45678.9, current_date - 9, 'Ask before the allocation meeting; they want three quotes for everything over $1,000.'),
    (current_season(), 'Mechanical and Aerospace Engineering', 'Department', 12345.67, null, current_date - 100, ''), (current_season(), 'Alumni', 'Donation', 900, 100, current_date + 20, ''),
    (current_season(), 'Carbon fiber', 'In-kind (parts or services)', 7000, 7000, null, ''), (current_season(), 'Sponsors', 'Sponsorship', 20000, null, null, '')`);
  await sql(page, `insert into sponsor_cards (name, stage, season, kind, amount, owner_id, contact_name, contact_email, contact_phone, website, tags, description, follow_up, position)
    select x.name, x.stage, current_season(), x.kind, x.amount, case when x.i % 2 = 0 then (select id from profiles order by created_at limit 1) end, 'Wilhelmina Featherstonehaugh', 'wilhelmina.featherstonehaugh@example.com', '352-555-0100',
      'https://www.example.com/a/long/address/of/a/sponsors/page/for/student/teams', '{"Composites and tooling","Local"}', 'They give prepreg, and want their name on the car and two posts.', current_date - 5 + x.i, x.i
    from (values (1, 'International Composite Materials and Tooling Corporation of Florida', 'prospect', 'In-kind (parts or services)', 12345.67), (2, 'Ford', 'contacted', 'Sponsorship', 10000), (3, 'Molicel', 'received', 'In-kind (parts or services)', 98765.43),
      (4, 'Altium', 'contacted', 'Sponsorship', null), (5, 'Lakeside Metals', 'received', 'Sponsorship', 1000)) x(i, name, stage, kind, amount)`);
  await sql(page, `insert into sponsor_promises (card_id, what, due_on) select id, 'Logo on both sides of the car, at least 30 centimeters wide, before the first race of the season', current_date - 3 from sponsor_cards where position in (1, 3)`);
  await sql(page, `insert into sponsor_activity (card_id, kind, body, actor_name) select id, 'comment', 'Called, and they asked for https://www.example.com/a/very/long/link/that/does/not/break/anywhere/at/all/because/it/is/one/word', 'Tia Treasurer' from sponsor_cards`);
}

test('Funding and Budget: every page and window', async ({ page }) => {
  test.setTimeout(500_000);
  const problems = await watch(page);
  await stayHome(page.context());
  if (FULL) await tia(page); else await treasurer(page);
  const found = {}, to = async (path, mark) => { await page.setViewportSize({ width: 1280, height: 900 }); await open(page, `/finances/#/finances/${path}`, mark); };
  for (const tab of pick(['funding', 'budget', 'purchases'], [])) { await to(tab, '.fin-tabs'); Object.assign(found, await look(page, `empty-${tab}`, [1440, 1024, 375])); }
  if (FULL) { await fill(page); await fillMore(page); await page.reload(); }
  // [address, what only that page has, its windows]
  for (const [path, mark, openers] of [
    ['funding', '.flow-art', []], ['sources', '.fs-table', [['add-source', '[data-add-fund]'], ...pick([['edit-source', '[data-edit-fund]']], []), ['money-in', '[data-money-in]']]],
    ['budget', '.fin-pie', []], ['edit-budgets', '#budget-panel, [data-add-several]', pick([['several', '[data-add-several]'], ['move', '[data-move-money]']], [])], 
    ...pick([['compare', '.fin-compare', []], ['budget/Electrical', '.fin-cat', [['edit', '[data-edit-budget]'], ['move', '[data-move-money]']]]], [])]) {
    const name = path.replace(/\W+/g, '-');
    await to(path, mark);
    Object.assign(found, await look(page, name), await folded(page, name), await windows(page, name, openers));
  }
  await to('funding', '.flow-art');
  const source = page.locator('a[href*="/finances/funding/"]').first();
  if (await source.count()) { await source.click(); await expect(page.locator('.fin-source')).toBeVisible(); Object.assign(found, await look(page, 'source')); }
  else found.source = ['no link to a source'];
  expect(found).toEqual({});
  expect(problems).toEqual([]);
});

test('Finances: adding a purchase, several picked at once, and dark', async ({ page }) => {
  test.skip(!FULL, 'only with FITS=full');
  test.setTimeout(240_000);
  const problems = await watch(page);
  await stayHome(page.context());
  await treasurer(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/finances/#/finances/purchases', '.fp-steps');
  const found = {};
  Object.assign(found, await windows(page, 'purchases', [['add', '.os-create button']], [1280]), await windows(page, 'purchases', [['add', '.os-tab-create']], [375]));
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const i of [0, 1, 2]) await page.locator('[data-tick]').nth(i).check();
  Object.assign(found, await look(page, 'several'));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  Object.assign(found, await look(page, 'several-dark', [1280]));
  expect(found).toEqual({});
  expect(problems).toEqual([]);
});

test('Sponsors: the board, the list, a sponsor\'s page and their windows', async ({ page }) => {
  test.setTimeout(400_000);
  const problems = await watch(page);
  await stayHome(page.context());
  if (FULL) await tia(page); else await treasurer(page);
  const found = {};
  await open(page, '/sponsors/', '#app h1');
  if (FULL) Object.assign(found, await look(page, 'sponsors-empty', [1440, 1024, 375]));
  if (FULL) { await fillMore(page); await page.reload(); }
  await expect(page.locator('.sp-kanban')).toBeVisible();
  Object.assign(found, await look(page, 'sponsors-board'), await folded(page, 'sponsors-board'));
  await roomy(page, '.sp-now-name', 2);
  const [title, more] = await page.locator('.page-header').evaluate((h) => [h.querySelector('h1'), h.querySelector('.head-more')].map((e) => e.getBoundingClientRect()).map((q) => [q.top, q.bottom]));
  expect(more[0], 'the … menu stands beside the title, not under it').toBeLessThan(title[1]);
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const mode of pick(['list', 'sponsors', 'again', 'promises'], ['list', 'sponsors'])) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(`.page-tabs [data-mode="${mode}"]`).click();
    await expect(page.locator(`.page-tabs [data-mode="${mode}"]`)).toHaveAttribute('aria-selected', 'true');
    await page.waitForTimeout(400);
    Object.assign(found, await look(page, `sponsors-${mode}`), await folded(page, `sponsors-${mode}`));
    if (mode === 'list') await roomy(page, '.sponsor-list td:first-child a', 4);
  }
  for (const i of pick([1, 2], [1])) {
    const [{ id }] = await sql(page, 'select id from sponsor_cards where position = $1', [i]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, `/sponsors/#/sponsors/${id}`, '.sp-page');
    Object.assign(found, await look(page, `sponsor-${i}`), await folded(page, `sponsor-${i}`));
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  if (FULL) Object.assign(found, await look(page, 'sponsor-dark', [1280]));
  expect(found).toEqual({});
  expect(problems).toEqual([]);
});

test('A competition: its page, opening one, and the form of whoever bought something, with long names (172)', async ({ page }) => {
  test.setTimeout(300_000);
  const problems = await watch(page);
  await stayHome(page.context());
  await treasurer(page);
  const [{ id: trip }] = await sql(page, `insert into finance_trips (season, name, starts_on, ends_on, category, kinds, free_limit)
    values (current_season(), 'Competition in Topeka and the qualifying days before it, 2027', os_today() - 1, os_today() + 5, $1, $2, 5000) returning id`,
    [LONG, JSON.stringify([{ name: 'Car parts', line: LONG }, { name: 'Accommodation and camping', line: LONG }, { name: 'Food', line: LONG }, { name: 'Gas', line: LONG }])]);
  await sql(page, `do $d$ declare who uuid; i int; begin
    for i in 1..12 loop
      select id into who from profiles order by email offset (i % 5) limit 1;
      perform set_config('request.jwt.claim.sub', who::text, true), set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
      if public.is_member() then perform public.trip_add(gen_random_uuid(), '${trip}', jsonb_build_object('amount', case when i = 3 then '' else (i * 311.07)::text end,
        'what', case when i % 2 = 0 then 'Ice' else 'Replacement tire and tube set for the front left wheel, bought on Sunday' end, 'kind', 'Accommodation and camping', 'shop', 'Topeka Bicycle and Hardware Company', 'team_card', i % 4 = 0)); end if;
    end loop; end $d$`);
  const found = {};
  await open(page, `/finances/#/finances/trips/${trip}`, '.ft-head');
  Object.assign(found, await look(page, 'competition', pick([1920, 1600, 1440, 1280, 1024, 375], [1280, 1024, 375])));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('.ft-title summary').first().click();
  await page.locator('[data-edit-trip]').click();
  await expect(page.locator('.ft-dialog')).toBeVisible();
  for (const [k, v] of Object.entries(await look(page, 'competition-change', pick([1280, 1024, 375], [1024, 375])))) {
    const own = v.filter((x) => !x.startsWith('something lies over it'));   // the window itself, over the page
    if (own.length) found[k] = own;
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('about:blank');
  await open(page, '/orders/#/bought', '.tb-go');
  Object.assign(found, await look(page, 'bought', pick([1440, 1280, 1024, 375, 320], [1024, 375])));
  await sql(page, 'delete from requests where trip_id is not null');
  await sql(page, 'delete from finance_trips');
  expect(found).toEqual({});
  expect(problems).toEqual([]);
});

test('A lead and a member see it whole too, and so is a season that ended', async ({ page }) => {
  test.setTimeout(400_000);
  const problems = await watch(page);
  await stayHome(page.context());
  await treasurer(page);
  const roles = async (...now) => { await sql(page, 'delete from profile_roles'); await sql(page, `insert into profile_roles (user_id, role) select p.id, r from profiles p, unnest($1::text[]) r`, [now]); };
  await sql(page, 'alter table finance_purchases disable trigger user');   // (a season that ended refuses new ones)
  await sql(page, `insert into finance_purchases (season, description, vendor, amount, category, dept_status, purchased_on)
    select (left(current_season(), 4)::int - 1) || '-' || left(current_season(), 4), 'Nomex honeycomb core 1/2 inch, 48 by 96 inch sheet, number ' || i, 'Aircraft Spruce and Specialty Company', 12345.67 * i, (array[$1, 'Electrical', 'Travel'])[1 + i % 3], 'received', make_date(left(current_season(), 4)::int - 1, 9, 10) from generate_series(1, 9) i`, [LONG]);
  await sql(page, 'alter table finance_purchases enable trigger user');
  const [{ s: season }] = await sql(page, 'select current_season() s');
  const last = `${Number(season.slice(0, 4)) - 1}-${season.slice(0, 4)}`;
  const found = {}, sizes = pick([1600, 1280, 1024, 375], [1024]);
  for (const who of ['lead', 'treasurer', 'member']) {
    await roles(...{ lead: ['member', 'ce'], treasurer: ['member', 'ce', 'treasurer'], member: ['member'] }[who]);
    await page.reload();
    const pages = who === 'treasurer' ? [['compare', '.fin-compare'], [`${last}/budget`, '.fin-pie'], [`${last}/purchases`, '.fp-table']]
      : [['funding', '#app h1, .fin-tabs'], ['budget', '#app h1, .fin-tabs'], ['purchases', '#app h1, .fin-tabs']];
    for (const [path, mark] of pick(pages, pages.filter(([p]) => p === { lead: 'purchases', treasurer: 'compare', member: 'budget' }[who]))) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await open(page, `/finances/#/finances/${path}`, mark);
      await page.waitForTimeout(pick(2500, 1000));   // (what a lead or a member sees there differs, so there's no one thing to wait for)
      Object.assign(found, await look(page, `${who}-${path.replace(/\W+/g, '-')}`, sizes));
    }
    if (who === 'treasurer' || !FULL) continue;
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, '/sponsors/', '#app h1');
    await page.waitForTimeout(pick(2500, 1000));
    Object.assign(found, await look(page, `${who}-sponsors`, sizes));
  }
  await roles('member', 'admin', 'treasurer');
  expect(found).toEqual({});
  expect(problems).toEqual([]);
});

test('What opens from a button or a menu, in Finances and in Sponsors', async ({ page }) => {
  test.setTimeout(480_000);
  const problems = await watch(page);
  await stayHome(page.context());
  await treasurer(page);
  const [{ id }] = await sql(page, 'select id from sponsor_cards where position = 1');
  const [{ s: season }] = await sql(page, 'select current_season() s');
  const last = `${Number(season.slice(0, 4)) - 1}-${season.slice(0, 4)}`;
  const found = {}, menu = '.page-header .head-more > summary';
  // the short run: what was broken, where it was
  const SHORT_OPEN = { steps: [375], filter: [1024], 'board-settings': [375], tags: [375] };
  // [name, address, what the page has, what to press, one after the other]
  for (const [name, path, mark, ...press] of [
    ['season-menu', '/finances/#/finances/purchases', '.fp-steps', '.season-btn'],
    ['finances-menu', '/finances/#/finances/purchases', '.fp-steps', menu],
    ['steps', '/finances/#/finances/purchases', '.fp-steps', menu, '#edit-steps'],
    ['late-money', `/finances/#/finances/${last}/purchases`, '.os-create-btn:has-text("Late money or refund")', '.os-create-btn'],
    ['filter', '/finances/#/finances/purchases', '.fp-steps', '.fin-tools summary, .list-bar summary'],
    ['panel', '/finances/#/finances/purchases', '.fp-steps', '#ledger-body [data-open]'],
    ['other-step', '/finances/#/finances/purchases', '.fp-steps', '#ledger-body [data-open]', '[data-other-step]'],
    ['several-category', '/finances/#/finances/purchases', '.fp-steps', '[data-tick]', '[data-several="category"]'],
    ['several-for', '/finances/#/finances/purchases', '.fp-steps', '[data-tick-group]', '[data-several="org"]'],
    ['source-menu', '/finances/#/finances/sources', '.fs-table', '.fs-acts summary'],
    ['source-payments', '/finances/#/finances/sources', '.fs-table', '[data-pays]'],
    ['budget-picked', '/finances/#/finances/edit-budgets', '.budget-ledger', '.budget-pick'],
    ['budget-row-menu', '/finances/#/finances/edit-budgets', '.budget-ledger', '[data-row-menu]'],
    ['budget-new-row', '/finances/#/finances/edit-budgets', '.budget-ledger', '[data-add-top]'],
    ['new-sponsor', '/sponsors/#/sponsors', '.sp-kanban', '.os-create-btn, #new-card'],
    ['sponsors-filter', '/sponsors/#/sponsors', '.sp-kanban', '.list-bar summary, .filters summary'],
    ['board-settings', '/sponsors/#/sponsors', '.sp-kanban', menu, '#board-settings'],
    ['import', '/sponsors/#/sponsors', '.sp-kanban', menu, '#sp-import'],
    ['tags', '/sponsors/#/sponsors', '.sp-kanban', menu, '#sp-tags'],
    ['log-contact', `/sponsors/#/sponsors/${id}`, '.sp-page', '#log-contact, .sp-next [data-log]'],
    ['sponsor-menu', `/sponsors/#/sponsors/${id}`, '.sp-page', menu],
    ['add-promise', `/sponsors/#/sponsors/${id}`, '.sp-page', '[data-promise-add], .sp-page [name="what"]'],
  ]) {
    for (const w of pick(['steps', 'tags', 'board-settings'].includes(name) ? [1280, 1024, 375] : [1280, 1024], SHORT_OPEN[name] || [])) {
      await page.setViewportSize({ width: w, height: w < 500 ? 812 : 900 });
      await page.goto('about:blank');
      await open(page, path, mark);
      try {
        for (const sel of press) await page.locator(sel).locator('visible=true').first().click({ timeout: 6000 });
      } catch (err) {
        found[`${name} ${w}`] = [`could not press: ${String(err.message).split('\n')[0].slice(0, 90)}`];
        continue;
      }
      await page.waitForTimeout(300);
      for (const [k, v] of Object.entries(await look(page, `open-${name}`, [w]))) { const own = v.filter((x) => !x.startsWith('something lies over it')); if (own.length) found[k] = own; }
      const off = await page.evaluate(() => [...document.querySelectorAll('dialog[open], [role=menu], .head-more[open] > .head-more-pop, .season-menu, details[open] > div')].filter((x) => x.checkVisibility()).map((x) => [x.className || x.tagName, x.getBoundingClientRect()]).filter(([, q]) => q.width && (q.left < -1 || q.right > innerWidth + 1 || q.top < -1)).map(([n, q]) => `leaves the screen: ${n} ${Math.round(q.left)} to ${Math.round(q.right)}`));
      if (off.length) (found[`${name} ${w}`] ||= []).push(...off);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/finances/#/finances/purchases', '.fp-steps');
  await page.locator(menu).click();
  await page.locator('#edit-steps').click();
  const low = await page.getByRole('button', { name: 'Save steps' }).evaluate((b) => b.closest('dialog').getBoundingClientRect().bottom - b.getBoundingClientRect().bottom);
  expect(low, 'Save steps is in sight without scrolling').toBeGreaterThan(0);
  expect(found).toEqual({});
  expect(problems).toEqual([]);
});
