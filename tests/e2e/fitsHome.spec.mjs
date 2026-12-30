/**
 * Nothing cut off, squeezed or covered (tests/e2e/fits.mjs) on Home, Inbox, My account, Help, Orders, Inventory, Admin and in the
 * frame around them, from a phone to a wide screen, as an Admin, a lead and a member, with long names, big sums and many rows, and
 * with almost nothing. Fake backend only; everybody is made up. SHOTS=folder saves pictures; FITS_LOG=file writes down what's wrong
 * instead of stopping at it.
 */
import { appendFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { open, pause, signUp, sql, watch } from './helpers.mjs';
import { clipCheck, FULL, goTo, once, test, widthsOf } from './fits.mjs';

const WIDTHS = [1920, 1600, 1440, 1280, 1024, 375];
/** The short run (fits.mjs): what was once broken, at a width where it was, and the main pages. Not in the list: only with FITS=full. */
const SHORT = {
  home: [1024], inbox: [1024], account: [1024], 'side bar folded': [1280], 'create menu': [1280], search: [1280, 375],
  'orders-home': [1280, 375], requests: [1280, 375], 'request-waiting': [1024, 375], 'request-ordered': [1024], 'new-request': [1024], 'to-approve': [1280, 375], 'to-order': [1024, 375], excel: [1024],
  'set-form': [1024, 375], 'set-colors': [1024], 'set-page': [1024], 'approvals-table': [1280], 'order-table': [1024], 'several-at-once': [1280],
  shop: [1280, 1024], items: [1024, 375], part: [1024], receive: [1024, 375], place: [375], 'setup-locations': [375], 'setup-settings': [375], 'setup-import': [375], 'setup-org': [1024],
  'admin-org': [1024], 'admin-diagnostics': [1024], 'admin-notifications': [1024], 'admin-new-season-3': [1024], 'admin-roles': [375], 'lead-home': [1024], 'member-request': [1024],
};
const PASS = ['fits', 'fake', 'only', 'home'].join('-');
const LONG = 'Solar Array Lamination and Encapsulation Consumables, second batch';
const PART = 'Encapsulant film, EVA, 0.45 mm x 1000 mm x 50 m roll, UV-stabilised, fast cure';
const WHO = 'Maximiliana Featherstonehaugh-Villanueva';

/** A year of a busy team: requests in every status, a full shop, long names everywhere. */
async function busy(page) {
  await once(page, () => fillTeam(page));
}
async function fillTeam(page) {
  const q = (s, a) => sql(page, s, a);
  await signUp(page, { name: WHO, email: 'fits-home@ufl.edu', password: PASS }, ['member', 'admin']);
  await signUpQuietly(page, 'Lee Lead', ['member', 'ce']);
  await signUpQuietly(page, 'Mel Member-Of-The-Solar-Array-Team', ['member']);
  await q(`update profiles set accepted_at = now()`);
  await q(`alter table requests disable trigger user`);
  await q(`insert into org_divisions (name, sort) values ('Powertrain', 1), ('Vehicle Dynamics', 2) on conflict do nothing`);
  await q(`insert into org_subsystems (division_id, name, sort) select id, 'Solar Array Lamination and Encapsulation', 1 from org_divisions where name = 'Powertrain' on conflict do nothing`);
  await q(`insert into person_org (user_id, division_id, subsystem_id, main, leads) select p.id, s.division_id, s.id, true, p.full_name = 'Lee Lead' from profiles p, org_subsystems s where s.name like 'Solar Array%' on conflict do nothing`);
  await q(`insert into requests (request_number, title, created_by, requester, subsystem, priority, needed_by, justification, status, season, created_at, approval_plan)
    select 'SG-' || (200 + g), case when g < 12 then $1 || ' ' || g else 'Part order ' || g end, p.id, p.full_name, 'Solar Array Lamination and Encapsulation', case g % 4 when 0 then 'High' else 'Normal' end,
      current_date + (g % 30) - 6, 'For the first drive.', (array['Submitted', 'Approved', 'Ordered', 'Received', 'Changes Requested', 'Cancelled'])[g % 6 + 1], (select value ->> 'season' from app_settings where key = 'general'), now() - make_interval(days => g % 60),
      (select jsonb_build_object('type', 'people', 'rule', 'Big orders', 'people', jsonb_agg(id)) from profiles where full_name in ('Lee Lead', $2))
    from generate_series(0, 119) g join (select id, full_name, row_number() over (order by full_name) - 1 n from profiles) p on p.n = g % 3`, [LONG, WHO]);
  await q(`insert into request_items (request_id, position, item_name, vendor, part_number, quantity, unit_price, product_link, notes)
    select r.id, k, $1, 'International Photovoltaic Materials & Supply Co.', 'EVA-450-1000-50M-UVSTAB-FC-REV-C', 120, 1234.56, 'https://example.com/a/very/long/address/that/goes/on?variant=12345678901234567890', ''
    from requests r, generate_series(1, 6) k where r.title like $2 || '%'`, [PART, LONG]);
  await q(`insert into request_items (request_id, position, item_name, vendor, part_number, quantity, unit_price) select id, 1, 'Bolt', 'McMaster-Carr', '912', 2, 9.5 from requests where title like 'Part order%'`);
  await q(`insert into order_information (request_id, order_date, department_order_number, received_date) select id, current_date - 20, 'UF-MAE-2026-0001234', case status when 'Received' then current_date - 2 end from requests where status in ('Ordered', 'Received') on conflict do nothing`);
  await q(`alter table requests enable trigger user`);
  await q(`insert into inventory_categories (name) values ('Solar Array Lamination and Encapsulation')`);
  await q(`insert into inventory_locations (code, name) values ('SOLAR-ARRAY-LAMINATION-C', 'Solar Array Lamination and Encapsulation Cabinet'), ('Z1', 'Shelf 1'), ('Z2', 'Shelf 2'), ('Z3', 'Workbench by the big door')`);
  await q(`insert into inventory_items (sku, name, description, category_id, unit, default_location_id, reorder_point, unit_cost, mpn, manufacturer)
    select 'P-' || (5000 + g), case when g < 8 then $1 || ' ' || g else 'Spare part ' || g end, case when g < 4 then 'Keep it dry and out of the sun, and close the bag again.' else '' end,
      case when g < 8 then (select id from inventory_categories where name like 'Solar Array%') end, case when g < 8 then 'roll' else 'ea' end, l.id, case when g % 6 = 0 then 200 end, 1234.56, case when g < 8 then 'EVA-450-1000-50M-UVSTAB-FC-REV-C' else '' end, 'International Photovoltaic Materials'
    from generate_series(0, 59) g join (select id, row_number() over (order by code) - 1 n from inventory_locations where code like 'Z%' or code like 'SOLAR%') l on l.n = g % 4`, [PART]);
  await q(`insert into inventory_stock (item_id, location_id, qty) select id, default_location_id, case when sku like '%0' then 3 else 12345 end from inventory_items where sku like 'P-5%'`);
  await q(`insert into roles (key, label) values ('zz_long', 'Solar Array Lamination and Encapsulation Lead') on conflict do nothing`);
  await q(`insert into notification_outbox (event, recipient_id, email, channel, status, attempts, error, payload) select 'ordered', id, 'maximiliana.featherstonehaugh-villanueva@ufl.edu', 'email', 'failed', 5, '535 5.7.8 Username and Password not accepted. For more, go to https://support.example.com/mail/?p=BadCredentials', '{"request_number": "SG-200"}' from profiles`);
  await q(`insert into client_errors (user_id, app, version, kind, message, detail, path, ua, status, count) select id, 'orders', 'v', 'error', 'TypeError: Cannot read properties of undefined (reading ''solarArrayLaminationAndEncapsulation'')', 'at requestDetail.js:1234:56', '#/requests/SG-200', 'Mozilla/5.0', 'new', 123 from profiles`);
}
async function signUpQuietly(page, name, roles) {
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), $1, 'x', $2)`, [`${name.toLowerCase().replace(/\W+/g, '.')}@ufl.edu`, { full_name: name }]);
  for (const role of roles) await sql(page, `insert into profile_roles (user_id, role) select id, $2 from profiles where full_name = $1 on conflict do nothing`, [name, role]);
  await sql(page, `delete from profile_roles where role = 'guest'`);
}
/** From now on the fake backend thinks this person is signed in; the next page opened is theirs. */
async function become(page, name) {
  const [who] = await sql(page, 'select u.id, u.email from auth.users u join profiles p on p.id = u.id where p.full_name = $1', [name]);
  await page.evaluate((u) => { const s = JSON.parse(localStorage.getItem('sg-orders-fake-session')); s.user = { ...s.user, ...u }; localStorage.setItem('sg-orders-fake-session', JSON.stringify(s)); }, who);
}

/** In the page: words lying over other words, and words squeezed to a letter or two on a line. */
const wordCheck = () => {
  const list = [], out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode, e = n.parentElement;
    if (!n.textContent.trim() || e.closest('svg, script, style, option, .sr-only, .os-skip, [aria-hidden="true"]') || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    let layer = null; const clip = { l: -1e9, r: 1e9, t: -1e9, b: 1e9 };
    for (let a = e; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (!layer && (/fixed|sticky/.test(s.position) || (s.position === 'absolute' && s.zIndex !== 'auto'))) layer = a;   // a bar or a menu lies over the page on purpose
      if (s.overflow !== 'visible') { const b = a.getBoundingClientRect(); clip.l = Math.max(clip.l, b.left); clip.r = Math.min(clip.r, b.right); clip.t = Math.max(clip.t, b.top); clip.b = Math.min(clip.b, b.bottom); }
    }
    const g = document.createRange(); g.selectNodeContents(n);
    for (const r of g.getClientRects()) {
      const q = { l: Math.max(r.left, clip.l), r: Math.min(r.right, clip.r), t: Math.max(r.top, clip.t), b: Math.min(r.bottom, clip.b), e, n, layer };
      if (q.r - q.l > 3 && q.b - q.t > 5) list.push(q);
    }
  }
  list.sort((a, b) => a.t - b.t);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length && list[j].t < list[i].b - 4; j++) {
    const a = list[i], b = list[j];
    if (a.n === b.n || a.layer !== b.layer) continue;
    if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 3 && Math.min(a.b, b.b) - b.t > 4) out.push({ kind: 'words over words', what: `${a.e.tagName.toLowerCase()}.${a.e.className}`, text: `${a.n.textContent.trim().slice(0, 40)} / ${b.n.textContent.trim().slice(0, 40)}`, more: '' });
  }
  for (const e of document.querySelectorAll('.card :is(button, input, select, a.btn), .os-next :is(button, input, select, a.btn), .here-card :is(button, input, select)')) {
    const card = e.closest('.card, .os-next, .here-card, td, dialog'), a = e.getBoundingClientRect(), b = card.getBoundingClientRect();
    if (a.width > 2 && e.checkVisibility({ visibilityProperty: true }) && !/absolute|fixed/.test(getComputedStyle(e).position) && !e.closest('.head-more-pop') && getComputedStyle(card).overflowX === 'visible' && a.right > b.right + 2) out.push({ kind: 'runs out of its card', what: `${e.tagName.toLowerCase()}.${e.className}`, text: (e.innerText || e.placeholder || '').slice(0, 50), more: `${Math.round(a.right - b.right)} px` });
  }
  for (const e of new Set(list.map((q) => q.e))) {
    const lines = new Set(list.filter((q) => q.e === e).map((q) => Math.round(q.t))).size, words = e.textContent.trim().split(/\s+/).length;
    if (lines > words + 2 && lines > 3) out.push({ kind: 'squeezed: words broken in pieces', what: `${e.tagName.toLowerCase()}.${e.className}`, text: e.textContent.trim().slice(0, 50), more: `${lines} lines` });
  }
  return out;
};

/** What the check says that is fine on purpose. */
const SLIDES = /shop-places|count-shelves|list-views|ns-steps/;   // rows that slide sideways under a finger, made that way
const FINE = [
  (f) => f.what.includes('os-skip'),   // "Skip to the page" waits above the screen until Tab brings it
  (f) => SLIDES.test(f.more),
  (f) => f.kind.startsWith('shortened') && f.what.startsWith('select'),   // the browser's own list shows it whole when it is opened
  (f) => f.kind === 'something lies over it' && /^input/.test(f.what) && /^[0-9a-f-]{36}$/.test(f.text),   // several at once: a list that scrolls in its own box
  (f) => f.kind === 'its own text is cut' && /^(input|textarea)/.test(f.what),   // typing in a box slides it
  (f) => f.kind === 'a button on several lines' && /\.card|shop-place|data-use|ff-open|orgl-lead|inv-link|btn-sm/.test(f.what),   // a card, a row or a part's long name, pressed as a whole
];
async function fits(page, name, { widths = WIDTHS, menus = true, window = false } = {}) {
  const bad = [], seen = new Set();
  const look = async (at, covers = window) => {
    if (!covers) await page.evaluate(() => scrollTo(0, 0));
    // the save bar and the phone's bar at the bottom lie over whatever is there: the page scrolls on under them. Not over each other.
    const under = await page.evaluate(() => {
      const tabs = document.querySelector('.os-tabs'), bars = [...document.querySelectorAll('.sticky-actions, .rf-side')].filter((b) => b.checkVisibility());
      const top = tabs?.checkVisibility() ? tabs.getBoundingClientRect().top : innerHeight;
      const hidden = bars.filter((b) => b.getBoundingClientRect().bottom > top + 1 && b.getBoundingClientRect().top < top && getComputedStyle(b).position === 'sticky').length;
      for (const b of [tabs, ...bars]) if (b) b.style.visibility = 'hidden';
      return hidden;
    });
    if (under) bad.push(`${name} @${at}: the save bar is under the phone's tabs`);
    for (const f of [...await page.evaluate(clipCheck), ...(covers ? [] : await page.evaluate(wordCheck))]) {
      if (FINE.some((ok) => ok(f)) || (covers && f.kind === 'something lies over it')) continue;
      const said = `${f.kind}: ${f.what} "${f.text}"`;
      if (covers && !window && seen.has(said)) continue;   // the page behind the menu, said already
      seen.add(said);
      bad.push(`${name} @${at}: ${said} ${f.more}`);
    }
  };
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: w < 700 ? 812 : 900 });
    await pause(page, 300);
    await look(w);
    if (process.env.SHOTS && [1600, 1280, 1024, 375].includes(w)) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${w}.png`, fullPage: true });
    if (menus && (w === 1280 || (FULL && w === 375))) {   // every menu, opened in turn; one of each kind
      const n = await page.evaluate(() => {
        const kinds = new Map();
        for (const s of document.querySelectorAll('details:not([open]) > summary')) if (s.checkVisibility()) kinds.set(`${s.className}|${s.parentElement.className}`, s);
        window.fitsMenus = [...kinds.values()];
        return window.fitsMenus.length;
      });
      for (let i = 0; i < n; i++) {
        await page.evaluate((k) => { const s = window.fitsMenus[k]; s.scrollIntoView({ block: 'center' }); s.click(); }, i);
        await pause(page, 150);
        await look(`${w} menu ${i}`, true);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${w}-menu${i}.png` });
        await page.evaluate((k) => { const s = window.fitsMenus[k]; if (s.parentElement.open) s.click(); }, i);
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  if (process.env.FITS_LOG) { appendFileSync(process.env.FITS_LOG, [...new Set(bad)].map((l) => `${l}\n`).join('')); return; }
  expect.soft([...new Set(bad)], name).toEqual([]);
}
/** One page after another: [name, address, what is there once it is drawn, what to do first, options]. */
async function each(page, pages) {
  let from = null;
  for (const [name, path, landmark, act, options] of pages) {
    const widths = widthsOf(SHORT, name, options?.widths || WIDTHS), more = { ...options, widths };
    if (!widths.length) continue;
    try {
      await goTo(page, path, landmark, from);
      from = act ? null : path;
      await act?.();
      await fits(page, name, more);
    } catch (err) {
      if (!process.env.FITS_LOG) throw err;
      appendFileSync(process.env.FITS_LOG, `${name}: COULD NOT: ${String(err.message).slice(0, 400).replace(/\n/g, ' ')}\n`);
    }
  }
}
test.beforeEach(({ page }, { title }) => { test.skip(!FULL && title.includes('almost nothing'), 'only with FITS=full'); test.setTimeout(1_200_000); page.setDefaultTimeout(20_000); });

const EDGES = { widths: [1280, 1024, 375], menus: false };

test('the frame, Home, Inbox, My account and Help', async ({ page }) => {
  await watch(page);
  await busy(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await each(page, [
    ['home', '/', '.os-next, .home-week, .card'],
    ['inbox', '/inbox/#/inbox', '#inbox .os-row, #inbox .card, .ib-row, h1'],
    ['updates', '/inbox/#/inbox/updates', 'h1'],
    ['getting-ready', '/inbox/#/inbox/season', 'h1', null, EDGES],
    ['deleted', '/inbox/#/deleted', 'h1', null, EDGES],
    ['account', '/account/#/account', 'h1'],
    ['your-ai', '/account/#/account/ai', 'h1', null, EDGES],
    ['help', '/help/', 'h1, h2', null, EDGES],
    ['side bar folded', '/orders/#/requests', '.request-cards', () => page.evaluate(() => document.body.classList.add('os-side-mini')), { widths: [1280, 1024], menus: false }],
    ['create menu', '/orders/#/home', '.os-next', () => page.locator('.os-create-more, .os-create-btn').last().click(), { widths: [1280], menus: false, window: true }],
    ['search', '/orders/#/home', '.os-next', async () => { await page.click('[data-os-search]'); await page.keyboard.type('Solar Array'); await pause(page, 900); }, { widths: [1280, 1024, 375], menus: false, window: true }],
  ]);
});

/** What of the side bar is wholly in the window, and in front (not under something else). */
const sideState = () => {
  const seen = (e) => {
    if (!e?.checkVisibility({ visibilityProperty: true })) return false;
    const r = e.getBoundingClientRect(), top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return r.top >= 0 && r.bottom <= innerHeight + 0.5 && r.left >= 0 && (e.contains(top) || top?.contains(e));
  };
  const q = (s) => document.querySelector(`.os-side ${s}`), row = (word) => [...document.querySelectorAll('.os-foot .os-row')].find((a) => a.title === word), list = q('.os-apps');
  const said = {
    you: seen(q('.account-link')), help: seen(row('Help')), deleted: seen(row('Recently deleted')), search: seen(q('.os-search')), today: seen(q('.os-places a[title="Today"]')),
    app: !q('.os-app.open') || seen(q('.os-app.open > .os-row')), page: !q('.os-subnav a.active') || !q('.os-subnav a.active').checkVisibility() || seen(q('.os-subnav a.active')),
    sideways: list.scrollWidth <= list.clientWidth + 1,
  };
  return Object.keys(said).filter((k) => !said[k]);
};
const SIZES = FULL ? [[1280, 900], [1280, 720], [1024, 700], [1600, 1000], [1280, 500]] : [[1280, 720], [1280, 500]];

test('the side bar: only its list scrolls; your name, Help and the app you are in stay in sight', async ({ page }) => {
  await watch(page);
  await busy(page);
  const shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/side-${name}.png` });
  for (const [app, path, landmark] of [['orders', '/orders/#/requests', '.request-cards'], ['workbench', '/projects/#/projects', 'h1'], ['admin', '/admin/', 'h1'], ['evals', '/evals/', 'h1, h2'], ['home', '/', '.os-next, .card'], ['help', '/help/', 'h1, h2']].filter(([app]) => FULL || ['orders', 'evals'].includes(app))) {
    for (const mini of FULL ? [false, true] : app === 'orders' ? [true, false] : [false]) {   // (ends unfolded: the short run's next test has the same browser)
      await page.goto('about:blank');
      await open(page, path, landmark);
      await expect(page.locator('.os-side .account-link')).toHaveCount(1);
      await page.evaluate((on) => { if (document.body.classList.contains('os-side-mini') !== on) document.querySelector('[data-os-collapse]').click(); }, mini);
      for (const scheme of FULL ? ['light', 'dark'] : ['light']) {
        await page.emulateMedia({ colorScheme: scheme });
        for (const [width, height] of SIZES) {
          const at = `${app}-${mini ? 'folded' : 'open'}-${scheme}-${width}x${height}`;
          await page.setViewportSize({ width, height });
          await pause(page, 120);
          if (app === 'orders') await shot(at);
          expect.soft(await page.evaluate(sideState), at).toEqual([]);
          // the end of the list can be reached
          const last = page.locator('.os-side .os-apps .os-row').last();
          await last.scrollIntoViewIfNeeded();
          expect.soft(await last.evaluate((e) => { const r = e.getBoundingClientRect(), box = e.closest('.os-apps').getBoundingClientRect(); return r.bottom <= box.bottom + 0.5 && r.top >= box.top - 0.5; }), `${at}: last link`).toBe(true);
          // the menu opens upwards, whole
          const you = page.locator('.os-side .account-link');
          await you.click();
          const menu = await page.locator('.os-me .account-pop').evaluate((e) => {
            const r = e.getBoundingClientRect(), at = (x, y) => e.contains(document.elementFromPoint(x, y));
            return r.top >= 0 && r.left >= 0 && r.bottom <= document.querySelector('.os-side .account-link').getBoundingClientRect().top + 1 && at(r.left + 8, r.top + 8) && at(r.right - 8, r.top + 8) && at(r.right - 8, r.bottom - 8);
          });
          if (app === 'orders') await shot(`${at}-menu`);
          expect.soft(menu, `${at}: the menu under your name`).toBe(true);
          await page.keyboard.press('Escape');
          if (await page.locator('.os-me .account-pop').isVisible()) await you.click();
          await page.evaluate(() => { document.querySelector('.os-side .os-apps').scrollTop = 0; });
        }
      }
    }
  }
});

test('the side bar stays where it was on the next page', async ({ page }) => {
  await watch(page);
  await busy(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, '/orders/#/requests', '.request-cards');
  const list = page.locator('.os-side .os-apps'), top = () => list.evaluate((e) => e.scrollTop), y = (id) => page.locator(`.os-app[data-app-id="${id}"] > .os-row`).evaluate((e) => Math.round(e.getBoundingClientRect().top));
  await list.evaluate((e) => { e.scrollTop = 90; });
  expect(await top()).toBe(90);
  // another page of the same app: not moved, as the page they are on is still in sight
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForSelector('.os-next');
  await pause(page, 400);
  await list.evaluate((e) => { e.scrollTop = 20; });   // (further, and Orders itself would be out of sight: it is brought back)
  await page.reload();
  await page.waitForSelector('.os-next');
  await pause(page, 400);
  expect(await top()).toBe(20);
  // another app: the one pressed is where it was pressed
  const before = await y('events');
  await page.locator('.os-app[data-app-id="events"] > .os-row').click();
  await page.waitForSelector('.os-app.open[data-app-id="events"]');
  await pause(page, 600);
  const after = await y('events'), room = await list.evaluate((e) => e.scrollTop > 0 && e.scrollTop + e.clientHeight < e.scrollHeight - 1);
  if (room) expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
  expect(await page.evaluate(sideState)).toEqual([]);
});

test('Orders: every list, a request, a new one, several at once and the settings', async ({ page }) => {
  await watch(page);
  await busy(page);
  await each(page, [
    ['orders-home', '/orders/#/home', '.os-next'],
    ['requests', '/orders/#/requests', '.request-cards'],
    ['request-waiting', '/orders/#/requests/SG-200', '.detail-items'],
    ['request-ordered', '/orders/#/requests/SG-202', '.here-line'],
    ['copy-of-a-request', '/orders/#/requests/SG-201/again', '.items-table'],
    ['new-request', '/orders/#/new', '.items-table'],
    ['to-approve', '/orders/#/approvals', '.oj-row, .os-next'],
    ['to-order', '/orders/#/treasurer', '.oj-row, .os-next'],
    ['archive', '/orders/#/archive', 'h1', null, EDGES],
    ['excel', '/orders/#/export', '.export-summary'],
    ['set-form', '/orders/#/settings/fields', '.ff-open'],
    ['set-dropdowns', '/orders/#/settings/dropdowns', 'h1'],
    ['set-approval', '/orders/#/settings/workflow', 'h1'],
    ['set-lists', '/orders/#/settings/display/lists', 'h1'],
    ['set-page', '/orders/#/settings/display/page', '.layout-list'],
    ['set-excel', '/orders/#/settings/display/exports', 'h1'],
    ['set-colors', '/orders/#/settings/appearance', '.tone-table'],
    ['set-import', '/orders/#/settings/import', 'h1', null, EDGES],
  ]);
});

test('Inventory: the shop, a part, counting, receiving and the settings', async ({ page }) => {
  await watch(page);
  await busy(page);
  const [{ id, place }] = await sql(page, `select id, default_location_id as place from inventory_items where sku = 'P-5000'`);
  await each(page, [
    ['shop', '/inventory/#/inventory?show=all', '.shelf-row'],
    ['count-a-shelf', '/inventory/#/inventory/first-count', '.count-shelves'],
    ['more-tools', '/inventory/#/inventory/tools', 'a.card', null, EDGES],
    ['overview', '/inventory/#/inventory/overview', '.inv-low'],
    ['items', '/inventory/#/inventory/items', '.inv-items'],
    ['part', `/inventory/#/inventory/items/${id}`, '.part-now'],
    ['part-edit', `/inventory/#/inventory/items/${id}/edit`, 'form', null, EDGES],
    ['place', `/inventory/#/inventory/locations/${place}`, 'h1'],
    ['receive', '/inventory/#/inventory/receive', '.inv-receive-req'],
    ['activity', '/inventory/#/inventory/activity', 'h1', null, EDGES],
    ['counts', '/inventory/#/inventory/counts', 'h1', null, EDGES],
    ['reports', '/inventory/#/inventory/reports', 'h1', null, EDGES],
    ['labels', '/inventory/#/inventory/labels', 'h1', null, EDGES],
    ...['locations', 'categories', 'settings', 'import', 'org'].map((t) => [`setup-${t}`, `/inventory/#/inventory/setup/${t}`, '.tabs', null, EDGES]),
  ]);
});

test('the windows: several at once, the tables, receiving, using, adding, handing over', async ({ page }) => {
  await watch(page);
  await busy(page);
  const [{ id }] = await sql(page, `select id from inventory_items where sku = 'P-5000'`);
  const W = { widths: [1280, 1024, 375], menus: false, window: true };
  const press = (name) => async () => { await page.getByRole('button', { name }).filter({ visible: true }).first().click(); await pause(page, 500); };
  await each(page, [
    ['approvals-table', '/orders/#/approvals', '[data-view-switch]', press(/as a table/), { ...EDGES, widths: WIDTHS }],
    ['order-table', '/orders/#/treasurer', '[data-view-switch]', press(/as a table/), { ...EDGES, widths: WIDTHS }],
    ['several-at-once', '/orders/#/treasurer', '[data-view-switch]', press(/Bought several/), { ...EDGES, widths: WIDTHS }],
    ['window-receive-a-line', '/inventory/#/inventory/receive', '[data-receive]', () => page.locator('[data-receive]').first().click(), W],
    ['window-receive-else', '/inventory/#/inventory/receive', '[data-manual]', () => page.click('[data-manual]'), W],
    ['window-use', `/inventory/#/inventory/items/${id}`, '.part-now', press(/^(Use|Take)/), W],
    ['window-count', '/inventory/#/inventory/counts', 'h1', press(/Start a count/), W],
    ['window-hand-over', '/account/#/account', '[data-give]', () => page.locator('[data-give]').first().click(), W],
  ]);
});

test('Admin: every settings page', async ({ page }) => {
  await watch(page);
  await busy(page);
  await each(page, [
    ['admin', '/admin/#/admin', '.set-find'],
    ...['roles', 'season', 'new-season', 'new-season/3', 'org', 'notifications', 'diagnostics'].map((t) => [`admin-${t.replace('/', '-')}`, `/admin/#/admin/${t}`, '.admin-main']),
    ['admin-history', '/admin/#/admin/history', '.history-table'],
    ...['brand', 'intros', 'home', 'apps', 'text', 'sharepoint', 'ai'].map((t) => [`admin-${t}`, `/admin/#/admin/${t}`, t === 'apps' ? '.card' : '.admin-main', null, EDGES]),
  ]);
});

test('a team that has almost nothing yet', async ({ page }) => {
  await watch(page);
  await signUp(page, { name: 'Bo', email: 'fits-bo@ufl.edu', password: PASS }, ['member', 'admin']);
  await each(page, [
    ['new-home', '/', 'h1, h2', null, EDGES],
    ['new-orders', '/orders/#/home', 'h1', null, EDGES],
    ['new-requests', '/orders/#/requests', 'h1', null, EDGES],
    ['new-shop', '/inventory/#/inventory', 'h1', null, EDGES],
    ['new-items', '/inventory/#/inventory/items', 'h1', null, EDGES],
  ]);
});

test('as a lead and as a member', async ({ page }) => {
  await watch(page);
  await busy(page);
  for (const [who, tag] of [['Lee Lead', 'lead'], ['Mel Member-Of-The-Solar-Array-Team', 'member']]) {
    await become(page, who);
    await each(page, [
      [`${tag}-home`, '/', '.os-next, .home-week, .card'],
      [`${tag}-inbox`, '/inbox/#/inbox', 'h1', null, EDGES],
      [`${tag}-orders`, '/orders/#/home', '.os-next, .oj-row'],
      [`${tag}-requests`, '/orders/#/requests', '.request-cards', null, EDGES],
      [`${tag}-request`, '/orders/#/requests/SG-202', '.here-line, .detail-items', null, EDGES],
      [`${tag}-shop`, '/inventory/#/inventory?show=all', '.shelf-row', null, EDGES],
    ]);
  }
});
