/**
 * Shared by the browser tests (tests/e2e/*.spec.mjs). Everything runs on the fake backend: accounts made
 * here exist only in that browser's in-page database.
 */
import { expect } from '@playwright/test';

/** Console messages that are expected and harmless. Keep this list short, with a reason for each. */
export const IGNORED_CONSOLE = [
  /favicon\.ico/, // the dev server has no favicon at the site root
];

/** Watch a page: collect errors, and block (and record) any request to the real Supabase. */
export async function watch(page) {
  const problems = [];
  await stayHome(page.context());
  if (process.env.LIKE_GITHUB) await likeGitHub(page);
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !IGNORED_CONSOLE.some((re) => re.test(msg.text()))) problems.push(`console error: ${msg.text()}`);
  });
  await page.route(/^https:\/\/[^/]*\.supabase\.co\//, (route) => {
    problems.push(`request to the real Supabase: ${route.request().url()}`);
    return route.abort();
  });
  return problems;
}

/**
 * Another site being down must not fail our tests, so nothing outside this computer is asked while a page is open:
 *   - the weather is made up;
 *   - code libraries (exact versions) and letters are fetched once and handed out from memory. Letters that can't be had are
 *     left out; a library is tried three times, because the pages can't be tested without it;
 *   - everything else gets an empty answer.
 * A test's own page.route() still goes first.
 */
export const stayHome = (context) => context.route((url) => /^https?:$/.test(url.protocol) && !['localhost', '127.0.0.1'].includes(url.hostname), async (route) => {
  const url = new URL(route.request().url());
  const headers = { 'access-control-allow-origin': '*' };
  if (url.hostname === 'api.weather.gov') return route.fulfill({ headers, json: { properties: { textDescription: 'Clear', cloudLayers: [], presentWeather: [] } } });
  const letters = /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!letters && url.hostname !== 'cdn.jsdelivr.net') return route.fulfill({ status: 204, headers });
  if (!fetched.has(url.href)) fetched.set(url.href, fromOutside(url.href, letters ? 1 : 3, route.request().headers()['user-agent']));
  const file = await fetched.get(url.href);
  if (file) return route.fulfill({ headers: { ...headers, 'content-type': file.type }, body: file.body });
  fetched.delete(url.href);
  return letters ? route.fulfill({ headers: { ...headers, 'content-type': 'text/css' }, body: '' }) : route.abort();
});
const fetched = new Map();
async function fromOutside(url, tries, agent) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': agent }, signal: AbortSignal.timeout(10_000) });
      if (res.ok) return { type: res.headers.get('content-type') || 'application/octet-stream', body: Buffer.from(await res.arrayBuffer()) };
    } catch { /* try again */ }
    if (i < tries) await new Promise((ok) => setTimeout(ok, 1000 * i));
  }
  return null;
}

/** npm run test:like-github (playwright.like-github.config.mjs): letters a little wider, and the processor slower. */
async function likeGitHub(page) {
  await page.addInitScript(() => {
    const wider = new CSSStyleSheet();   // not a <style>: the pages' own security policy may refuse that
    wider.replaceSync('* { letter-spacing: 0.03em; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, wider];
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.SLOW) || 2 });
}

/** Open a page, wait for its landmark, then give late scripts a moment to throw. */
export async function open(page, path, landmark) {
  await page.goto(path);
  await expect(page.locator(landmark).first()).toBeVisible();
  await page.waitForTimeout(500);
}

/*
 * Tests on a slow computer. A wait of so many milliseconds is right on one computer and too short on another, so wait for the
 * thing itself (expect, expect.poll), or use one of these.
 */

/** A wait by the page's own clock: whatever the page had planned to do by then is done, however busy it is, and drawn. */
export const pause = (page, ms) => page.evaluate((t) => new Promise((ok) => { setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => ok())), t); }), ms);

/** Wait until something on the page stands still, and return it: `read` runs in the page and gives numbers or text (a list, or one). */
export async function still(page, read, arg) {
  const now = async () => [await page.evaluate(read, arg)].flat(3);
  let was = await now();
  for (let same = 0, i = 0; same < 6; i++) {
    if (i > 400) throw new Error(`It never stood still: ${JSON.stringify(was).slice(0, 200)}`);
    await pause(page, 30);
    const is = await now();
    same = is.length === was.length && is.every((x, k) => x === was[k] || Math.abs(x - was[k]) < 0.002) ? same + 1 : 0;
    was = is;
  }
  return was;
}

/** Clicks or taps that belong together (a double click): no time passes for the page in between, however late the second one comes. */
export async function atOnce(page, act) {
  await page.clock.install();
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 60_000);
  await act();
  await page.clock.resume();
}

/** Notices with Undo stay until they are used (normally 9 seconds, which a slow computer can need to get there). Call it before the first page. */
export const undoStays = (page) => page.route('**/shared/toast.js*', async (route) => {
  const res = await route.fetch(), code = await res.text(), long = code.replace('Math.max(9000, long)', '3_600_000');
  if (long === code) throw new Error('undoStays: shared/toast.js counts its seconds differently now');
  await route.fulfill({ response: res, body: long });
});

/** Up to the top, and wait until the page has heard of it: scrolling closes menus, so one opened too soon would close again. */
export const toTop = (page) => page.evaluate(() => new Promise((ok) => {
  if (!scrollY) return ok();
  addEventListener('scrollend', () => requestAnimationFrame(() => ok()), { once: true });
  scrollTo(0, 0);
}));

/**
 * Sign up on the one.solar sign-in page (a Guest), coming back to Orders, then give the account roles directly in the
 * fake database.
 */
export async function signUp(page, { name, email, password }, roles = []) {
  await open(page, '/orders/', '#auth-form');   // signed out: Orders sends you to sign-in/?next=/orders/
  await expect(page).toHaveURL(/\/sign-in\//);   // (it keeps ?next= aside, then tidies the address)
  await page.locator('[data-mode="signup"]').first().click();
  await page.fill('#l-name', name);
  await page.fill('#l-email', email);
  await page.fill('#l-pass', password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  // …and back on Orders (the fake backend's fakeSql is there once its page has loaded).
  await page.waitForFunction(() => location.pathname.startsWith('/orders/') && typeof window.fakeSql === 'function');
  for (const role of roles) {
    await page.evaluate(([e, r]) => window.fakeSql(
      `insert into profile_roles (user_id, role) select id, $2 from profiles where email = $1 on conflict do nothing`, [e, r]), [email, role]);
  }
  if (roles.length) await page.reload(); // the page read the roles at sign-in
}

/** Sign out from the account menu. Retries if the menu closes before the click lands (the page can re-draw just after
    loading, which closed the menu in CI and left "Sign out" hidden). */
export async function signOut(page) {
  await open(page, '/orders/#/home', '#account-btn');
  // Home has everything it asked for: signing out in the middle is its own case (tests/signedOutReads.test.mjs).
  await expect(page.locator('#app .first-load, #app .sk-page, body.is-loading')).toHaveCount(0);
  await expect(async () => {
    if (!(await page.locator('#menu-sign-out').isVisible())) await page.click('#account-btn');
    await page.click('#menu-sign-out', { timeout: 2000 });
  }).toPass({ timeout: 30000 });
  await expect(page.locator('#auth-form')).toBeVisible();
}

/** "+ Create" or "+ New" in the top bar (shared/frame.js), then the item whose link ends with `hrefEnd` (e.g. '#/events/new'). */
export async function createFromMenu(page, hrefEnd) {
  // a page's own button may be in its place; the arrow beside it opens the menu then (shared/main-action.js)
  const more = page.locator('.os-create-more');
  await page.locator('.os-create-btn').waitFor();
  await (await more.isVisible() ? more : page.locator('.os-create-btn')).click();
  const entry = page.locator(`.os-create-pop a[href$="${hrefEnd}"]`);
  const others = page.locator('[data-os-create-others]');   // "+ New": what other apps make is one step further
  if (!(await entry.isVisible()) && await others.isVisible()) await others.click();
  if (await entry.isVisible()) return entry.click();
  await page.keyboard.press('Escape');   // left out of the menu: the orange button itself does it here
  await page.click('.os-create-btn');
}

/** Answer the next one.solar question (shared/ask.js) and return what it said. Call it after what opens the question, or keep the promise from before. */
export async function answer(page, yes = true) {
  const box = page.locator('.ask-dialog');
  await expect(box).toBeVisible();
  const said = await box.innerText();
  await box.locator(yes ? '[data-ask-ok]' : '[data-ask-cancel]').click();
  await expect(box).toHaveCount(0);
  return said;
}

/** Run SQL as the database owner (fake mode only). */
export async function sql(page, query, params = []) {
  // Right after signing in, the sign-in page is still sending you back to the app: wait until it has loaded.
  await page.waitForFunction(() => !location.pathname.startsWith('/sign-in/') && typeof window.fakeSql === 'function');
  return page.evaluate(([q, p]) => window.fakeSql(q, p), [query, params]);
}
