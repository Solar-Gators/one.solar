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

/** "+ Create" in the top bar (shared/frame.js), then the item whose link ends with `hrefEnd` (e.g. '#/events/new'). */
export async function createFromMenu(page, hrefEnd) {
  const more = page.locator('.os-create-more');   // Workbench: the arrow beside its own button
  await page.locator('.os-create-btn').waitFor();
  await ((await more.isVisible()) ? more : page.locator('.os-create-btn')).click();
  await page.click(`.os-create-pop a[href$="${hrefEnd}"]`);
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
