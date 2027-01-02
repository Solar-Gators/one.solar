/**
 * "Sign out" when the sign-in server is down, or never answers (shared/sign-out.js). The practice copy's own sign-in can't fail
 * like that, so here the pages use the real Supabase library, with a server made up by the test.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { watch } from './helpers.mjs';
import { demoProject } from '../support/gatorwire-demo.mjs';

const file = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const ID = '11111111-1111-4111-8111-111111111111', CAR = '22222222-2222-4222-8222-222222222222', SERVER = 'https://stub.example.test';
const user = { id: ID, aud: 'authenticated', role: 'authenticated', email: 'sam@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: {}, user_metadata: {} };
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const TABLES = {
  profiles: [{ id: ID, full_name: 'Sam Sample', email: user.email, accepted_at: '2026-01-02T00:00:00Z' }],
  profile_roles: [{ user_id: ID, role: 'member' }], roles: [{ key: 'member', label: 'Member', sort: 1 }],
  gw_home: { member: true, me: { id: ID, name: 'Sam Sample' }, cars: [{ id: CAR, name: 'Demo Car 5', version: 1, main: true }], divisions: [] },
  gw_open: { version: 1, text: JSON.stringify(demoProject()), saved: '2026-01-03T00:00:00Z', by: 'Sam Sample' }, gw_look: { version: 1 },
  role_permissions: [{ role: 'member', permission: 'projects.view' }],
};

test.use({ bypassCSP: true });   // the pages may only talk to the real server, and never do in a test
/** Sam, signed in, with a server made up here. From `stop(how, which)` on, the addresses that match `which` are in trouble. */
async function signedIn(page, context) {
  await watch(page, { leave: ['stub.example.test'] });
  let broken = null, trouble;
  await context.route('**/orders/js/supabase.js', (route) => route.fulfill({ contentType: 'text/javascript', body: file('orders/js/supabase.js') }));
  await context.route('**/shared/config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: file('shared/config.js').replace(/https:\/\/\w+\.supabase\.co/, SERVER) }));
  await context.route(`${SERVER}/**`, (route) => {
    if (broken?.test(route.request().url())) return trouble(route);
    const url = new URL(route.request().url()), rows = TABLES[url.pathname.split('/').pop()] || [];
    if (!Array.isArray(rows)) return route.fulfill({ json: rows, headers: { 'access-control-allow-origin': '*' } });
    const one = /pgrst\.object/.test(route.request().headers().accept || '');
    return route.fulfill({ json: one ? rows[0] ?? null : rows, headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', 'content-range': `0-${rows.length}/${rows.length}` } });
  });
  await page.goto('/shared/assets/favicon.png');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  await page.evaluate(async ([session, uid]) => {
    localStorage.setItem('sb-stub-auth-token', JSON.stringify(session));
    localStorage.setItem('onesolar-push', JSON.stringify({ who: uid, at: 'https://push.example.test/1', looked: Date.now() }));
    await (await caches.open('onesolar-push')).put('/who', new Response(uid));
  }, [{ access_token: `${part({ alg: 'HS256' })}.${part({ sub: ID, exp })}.c2ln`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r', user }, ID]);
  return (how, which = /./) => { broken = which; trouble = how; };
}

for (const [how, trouble] of [['is down', (route) => route.fulfill({ status: 503, json: { message: 'gone' } })], ['never answers', () => {}]]) {
  test(`the server ${how}: this browser is signed out all the same, in every tab`, async ({ page, context }) => {
    const stop = await signedIn(page, context);
    const orders = await context.newPage();
    await orders.goto('/orders/');
    const wiring = await context.newPage();
    await wiring.goto('/gatorwire/');
    await expect(wiring.locator('.studio-shell')).toBeVisible();
    await expect.poll(() => wiring.evaluate(() => localStorage.getItem('gatorwire:team'))).toContain('Sam Sample');
    await page.goto('/');
    for (const p of [page, orders]) await expect(p.locator('body')).toContainText('Sam Sample');

    stop(trouble);
    await page.evaluate(() => document.querySelector('[data-sign-out]').click());
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => /auth-token|^onesolar:person$|^onesolar-push$/.test(k))), { timeout: 4000 }).toEqual([]);
    for (const p of [page, orders, wiring]) {
      await expect(p.locator('.os-lock h1')).toHaveText('You signed out', { timeout: 4000 });
      await expect(p.locator('body')).not.toContainText('Sam Sample');
    }
    expect(await page.evaluate(() => localStorage.getItem('gatorwire:team'))).toBeNull();
    expect(await page.evaluate(async () => !!(await (await caches.open('onesolar-push')).match('/who')))).toBe(false);   // what sw.js shows a message's words by
  });
}

test('the sign-in server never answers, and GatorWire is opened again meanwhile: cleared too, and nothing of the car stays', async ({ page, context }) => {
  const stop = await signedIn(page, context);
  const wiring = await context.newPage();
  await wiring.goto('/gatorwire/');
  await expect(wiring.locator('.gwt-car')).toContainText('Demo Car 5');
  await page.goto('/');
  await expect(page.locator('body')).toContainText('Sam Sample');
  stop(() => {}, /\/auth\//);
  await page.evaluate(() => document.querySelector('[data-sign-out]').click());
  await expect(wiring.locator('.os-lock h1')).toHaveText('You signed out');
  expect(await page.evaluate(() => !!localStorage.getItem('sb-stub-auth-token')), 'the server is still being told').toBe(true);
  await wiring.goto('/gatorwire/');
  await expect(wiring.locator('.os-lock h1')).toHaveText('You signed out', { timeout: 6000 });
  await wiring.waitForTimeout(1000);
  await expect(wiring.locator('.studio-shell')).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /auth-token|^gatorwire:|^onesolar:person$/.test(k)))).toEqual([]);
});
