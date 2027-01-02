/**
 * Push notifications and getting the app (189), with a pretend device: the browser's push is played here, the database is real.
 * What a message says and who gets it: tests/push.test.mjs. SHOTS=<folder> also saves pictures.
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const PASS = 'practice-only-1';
const KEY = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: false }); };

/** A browser with push whose owner answers `say`. What it did is kept over page loads. */
function pretendDevice(say) {
  const bytes = (n, first) => new Uint8Array(n).fill(7).fill(first, 0, 1).buffer;
  const get = () => JSON.parse(localStorage.getItem('pretend') || 'null');
  const set = (v) => localStorage.setItem('pretend', JSON.stringify(v));
  const sub = () => get() && { endpoint: get().endpoint, options: {}, getKey: (k) => (k === 'auth' ? bytes(16, 7) : bytes(65, 4)), unsubscribe: async () => { localStorage.removeItem('pretend'); return true; } };
  const pushManager = { getSubscription: async () => sub(), subscribe: async (o) => { set({ endpoint: 'https://fcm.googleapis.com/fcm/send/pretend', key: o.applicationServerKey.length }); return sub(); } };
  const reg = { pushManager };
  Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve(reg), getRegistration: async () => reg, register: async () => reg, addEventListener() {} } });
  window.PushManager = function PushManager() {};
  const was = () => localStorage.getItem('pretend-said') || 'default';
  window.Notification = { get permission() { return was(); }, requestPermission: async () => { localStorage.setItem('pretend-said', say); return say; } };
}

test.describe.serial('push notifications', () => {
  let page, problems, eventId;
  const device = () => sql(page, 'select p.email, d.name from push_devices d join profiles p on p.id = d.user_id');
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = await watch(page);
    await page.addInitScript(pretendDevice, 'granted');
    await signUp(page, { name: 'Ada Admin', email: 'pn-ada@ufl.edu', password: PASS }, ['admin']);
    await sql(page, `update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
  });
  test.afterAll(() => page.close());
  /** As if they had never been asked. */
  const again = async () => {
    await sql(page, `update profiles set push_asked = false where email = 'pn-mia@ufl.edu'`);
    await page.evaluate(() => localStorage.removeItem('onesolar-push-shown'));
  };

  test('on from the start; pressed before the sender has made its key: it says so, and turns on by itself once there is one', async () => {
    await open(page, '/account/#/account', '#notify-table table');
    const box = page.locator('#push-devices');
    await expect(box).not.toContainText('Only Admins see this');
    await box.locator('[data-push-on]').click();
    await expect(box.locator('[role="status"]')).toContainText('still being set up', { timeout: 15_000 });
    expect(await device()).toEqual([]);
    await page.reload();
    await expect(box.locator('[data-push-on]')).toBeVisible();
    expect(await device()).toEqual([]);
    await sql(page, `insert into push_keys (public_key, private_key) values ($1, '{"pretend": true}') on conflict do nothing`, [KEY]);
    await page.reload();
    await expect.poll(async () => (await device()).length).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem('onesolar-push-wanted'))).toBe(null);
    await page.reload();
    await box.locator('[data-push-off]').click();
    await box.locator('[data-push-on]').click();
    await expect(box).toContainText('Chrome on Windows, since');
    await expect(box.locator('[role="status"]')).toContainText('On.');
    expect(await device()).toEqual([{ email: 'pn-ada@ufl.edu', name: 'Chrome on Windows' }]);
    await page.locator('[data-spot="notify-table"]').scrollIntoViewIfNeeded();
    await shot(page, 'account-laptop');
  });

  test('Admin: the switch, a box for every kind, and texts that only take their own words', async () => {
    await open(page, '/admin/#/admin/notifications', '#events tr[data-ev]');
    await expect(page.locator('#n-push')).toBeChecked();
    await page.locator('#n-push').uncheck();
    await page.locator('#n-save').click();
    await expect.poll(async () => (await sql(page, `select push_on() as on`))[0].on).toBe(false);
    await open(page, '/account/#/account', '#notify-table table');
    await expect(page.locator('#push-devices')).toContainText('Only Admins see this');   // and nobody else sees it at all
    await open(page, '/admin/#/admin/notifications', '#events tr[data-ev]');
    await expect(page.locator('#n-push')).not.toBeChecked();
    await expect(page.locator('[data-test="push"]')).toBeVisible();
    const kinds = await page.locator('#events tr[data-ev]').count();
    await expect(page.locator('#events [data-ch="push"]')).toHaveCount(kinds - 1);   // all but the alum's own email
    expect(await page.locator('#events [data-ch="push"]:checked').evaluateAll((l) => l.map((x) => x.closest('tr').dataset.ev))).toEqual(['submitted', 'event_reminder', 'event_schedule']);
    await page.locator('tr[data-ev="approved"] [data-edit]').click();
    await expect(page.locator('#push-preview')).toContainText('Approved: Seat foam');
    await page.fill('#push-title', 'Yes to {title}, {total}');
    await expect(page.locator('#push-preview')).toContainText('{total} can\'t be used');
    await page.locator('#n-save').click();
    await expect(page.locator('#n-errors')).toContainText('{total}');
    await page.fill('#push-title', 'Yes to {title}');
    await page.locator('tr[data-ev="approved"] [data-ch="push"]').check();
    await page.locator('tr[data-ev="event_poll"]').scrollIntoViewIfNeeded();
    await shot(page, 'admin-rows');
    await page.locator('#push-title').scrollIntoViewIfNeeded();
    await shot(page, 'admin-text');
    await page.locator('#n-push').check();
    await page.locator('#n-save').click();
    await expect(page.getByText('Notifications saved and turned on.')).toBeVisible();
    const now = (await sql(page, `select value from app_settings where key = 'notifications'`))[0].value;
    expect([now.push.on, now.events.approved.push, now.pushTexts]).toEqual([true, true, { approved: { title: 'Yes to {title}', body: '' } }]);
  });

  test('signing out takes this computer off the list', async () => {
    await signOut(page);
    expect(await page.evaluate(() => [localStorage.getItem('pretend'), localStorage.getItem('onesolar-push')])).toEqual([null, null]);
  });

  test('a member is asked once, right after "Going"; "No thanks" stays', async () => {
    await signUp(page, { name: 'Mia Member', email: 'pn-mia@ufl.edu', password: PASS }, ['member']);
    expect(await device()).toEqual([]);   // the Admin's, taken away by signing out
    await expect(page.locator('#app h1').first()).toBeVisible();
    await expect(page.locator('.push-ask')).toHaveCount(0);   // never on arrival
    eventId = (await sql(page, `insert into ev_events (title, starts_at, ends_at, created_by)
      select 'Battery workday 3', now() + interval '2 days', now() + interval '2 days 2 hours', id from profiles where email = 'pn-ada@ufl.edu' returning id`))[0].id;
    await sql(page, `insert into ev_invitees (event_id, user_id) select $1, id from profiles where email = 'pn-mia@ufl.edu'`, [eventId]);
    await open(page, `/events/#/events/e/${eventId}`, '[data-rsvp="yes"]');
    await expect(page.locator('.push-ask')).toHaveCount(0);
    await page.locator('[data-rsvp="yes"]').click();
    const ask = page.locator('.push-ask');
    await expect(ask).toContainText('Get a reminder on this computer?');
    await shot(page, 'offer');
    await ask.locator('[data-no]').click();
    await expect.poll(async () => (await sql(page, `select push_asked from profiles where email = 'pn-mia@ufl.edu'`))[0].push_asked).toBe(true);
    await page.reload();
    await page.locator('[data-rsvp="yes"]').click();   // taken back
    await expect(page.locator('[data-rsvp="yes"]')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('[data-rsvp="yes"]').click();
    await expect(page.locator('[data-rsvp="yes"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(ask).toHaveCount(0);
  });

  test('also asked after taking a shift, and with a first request to approve', async () => {
    await again();
    const me = (await sql(page, `select id from profiles where email = 'pn-mia@ufl.edu'`))[0].id;
    const sched = (await sql(page, `insert into ev_schedules (title, invite, mode, status) values ('Shop desk', '{"all":true}', 'self', 'published') returning id`))[0].id;
    await sql(page, 'insert into ev_schedule_invitees (schedule_id, user_id) values ($1, $2)', [sched, me]);
    const shift = (await sql(page, `insert into ev_events (title, starts_at, ends_at, kind, schedule_id) values ('Shop desk', now() + interval '3 days', now() + interval '3 days 2 hours', 'shift', $1) returning id`, [sched]))[0].id;
    await sql(page, `insert into ev_shift_roles (event_id, name) values ($1, 'Helper')`, [shift]);
    await open(page, `/events/#/events/s/${sched}/sheet`, '[data-sign-up]');
    await page.locator('[data-sign-up]').click();
    await expect(page.locator('.push-ask')).toContainText('Hear when this shift changes on this computer?');
    await sql(page, `insert into profile_roles (user_id, role) values ($1, 'ce')`, [me]);
    await sql(page, `insert into requests (request_number, title, status, season, requester, created_by)
      select 'SG27-900', 'Seat foam', 'Submitted', '2026-2027', 'Ada Admin', id from profiles where email = 'pn-ada@ufl.edu'`);
    await page.evaluate(() => { localStorage.removeItem('onesolar-push-shown'); sessionStorage.removeItem('onesolar-push-visit'); });
    await open(page, '/orders/#/approvals', '#queue');   // from a link in an email: the first page of a visit
    await page.waitForTimeout(1000);
    await expect(page.locator('.push-ask')).toHaveCount(0);
    await open(page, '/orders/#/home', '#main-nav');
    await open(page, '/orders/#/approvals', '#queue');
    await expect(page.locator('.push-ask')).toContainText('Get requests to approve on this computer?');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('onesolar-push-shown')), { timeout: 8000 }).toBe('1');
    await page.reload();   // left alone: it doesn't come back
    await expect(page.locator('#queue')).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(page.locator('.push-ask')).toHaveCount(0);
    await sql(page, `delete from profile_roles where user_id = $1 and role = 'ce'`, [me]);
    await sql(page, 'delete from ev_events where id = $1', [shift]);
  });

  test('asked and "Turn on": it is on, and My account has each kind by itself', async () => {
    await again();
    await sql(page, 'delete from ev_rsvps');
    await open(page, '/events/#/events', '[data-rsvp="yes"]');
    await page.locator('[data-rsvp="yes"]').first().click();
    await page.locator('.push-ask [data-yes]').click();
    await expect(page.locator('.push-ask')).toContainText('Push notifications are on');
    expect(await device()).toEqual([{ email: 'pn-mia@ufl.edu', name: 'Chrome on Windows' }]);
    await open(page, '/account/#/account', '#notify-table table');
    const mine = (ev) => page.locator(`#notify-table [data-ev="${ev}"][data-ch="push"]`);
    await expect(mine('event_schedule')).toBeChecked();
    await expect(mine('event_poll')).toHaveCount(0);   // not ticked for the team
    await mine('event_schedule').uncheck();
    await expect(page.locator('#notify-saved')).toBeVisible();
    await page.locator('[data-all="push"]').uncheck();
    await expect(mine('event_reminder')).toBeDisabled();
    await expect.poll(async () => (await sql(page, `select notify_events, notify_push from profiles where email = 'pn-mia@ufl.edu'`))[0])
      .toEqual({ notify_events: { event_schedule: { push: false } }, notify_push: false });
    await sql(page, `insert into push_devices (user_id, endpoint, p256dh, auth, name) select user_id, 'https://web.push.apple.com/other', p256dh, auth, 'iPhone' from push_devices`);
    await page.reload();
    await page.locator('[data-push-remove]').click();
    await expect(page.locator('#push-devices li')).toHaveCount(1);
    await page.locator('[data-push-off]').click();
    await expect(page.locator('[data-push-on]')).toBeVisible();
    expect(await device()).toEqual([]);
  });

  test('blocked in the browser: it says where to allow it again', async () => {
    await page.evaluate(() => localStorage.setItem('pretend-said', 'denied'));
    await page.reload();
    await expect(page.locator('#push-devices')).toContainText('Blocked in Chrome. Click the icon left of the address');
    await expect(page.locator('[data-push-on]')).toHaveCount(0);
  });

  test('Get the app: the browser\'s own question where it has one, otherwise the steps', async () => {
    await page.click('#account-btn');
    await page.click('#menu-install');
    const steps = page.locator('.get-app');
    await expect(steps).toContainText('Install page as app');
    await shot(page, 'get-app-laptop');
    await steps.locator('[data-close]').click();
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => { window.asked = true; };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      dispatchEvent(e);
    });
    await page.click('#account-btn');
    await page.click('#menu-install');
    await expect.poll(() => page.evaluate(() => window.asked)).toBe(true);
    await expect(steps).toHaveCount(0);
    await page.click('#account-btn');
    await expect(page.locator('#menu-install')).toBeHidden();   // it's installed now
    await open(page, '/', '#account, .account-menu');
    await page.locator('.account-menu .account-link').first().click();
    await expect(page.locator('[data-install]')).toBeVisible();   // the home screen has it too (the pretend install is forgotten there)
    expect(problems).toEqual([]);
  });

  test('an iPhone in Safari: the steps with pictures, in My account and nothing wider than the screen', async ({ browser }) => {
    const state = await page.context().storageState();   // Mia, on another device
    const phone = await browser.newPage({ userAgent: IPHONE, viewport: { width: 390, height: 844 }, storageState: state });
    const wrong = await watch(phone);
    await phone.addInitScript(() => { delete window.PushManager; });
    await open(phone, '/account/#/account', '#notify-table table');
    const box = phone.locator('#push-devices');
    await expect(box.locator('.get-steps li')).toHaveCount(3);
    await expect(box).toContainText('Add to Home Screen');
    await box.scrollIntoViewIfNeeded();
    await shot(phone, 'account-iphone');
    await phone.locator('#notify-table').scrollIntoViewIfNeeded();
    await shot(phone, 'account-iphone-table');
    expect(await phone.evaluate(() => [...document.querySelectorAll('#notify-table .table-wrap')].map((x) => x.scrollWidth - x.clientWidth))).toEqual([0]);
    expect(wrong).toEqual([]);
    await phone.close();
  });
});

/**
 * With the site's real sw.js (the practice server has its own, which only removes itself) and the browser's real store, service
 * worker and arriving messages. Made up: the subscription, which needs the push service, and the notification itself, which a
 * browser without a window refuses; what it would show is written down instead.
 */
test('the real service worker: words for who turned it on, in any app, and none after signing out in another one', async ({ browser, baseURL }) => {
  const real = `self.registration.showNotification = async (title, o) => (await caches.open('shown')).put('/shown', new Response(title + ' / ' + o.body));
${readFileSync(new URL('../../sw.js', import.meta.url), 'utf8')}`;
  const site = http.createServer((req, res) => {
    if (req.url.split('?')[0] === '/sw.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(real);
    req.pipe(http.request(new URL(req.url, baseURL), { method: req.method, headers: { ...req.headers, host: new URL(baseURL).host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }).on('error', () => res.destroy()));
  });
  await new Promise((ok) => site.listen(0, 'localhost', ok));
  const origin = `http://localhost:${site.address().port}`;
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  await page.addInitScript(() => {
    if (!('PushManager' in window)) return;
    window.Notification = { permission: 'granted', requestPermission: async () => 'granted' };
    const bytes = (n, first) => new Uint8Array(n).fill(7).fill(first, 0, 1).buffer;
    const sub = () => localStorage.getItem('pretend') && { endpoint: 'https://fcm.googleapis.com/fcm/send/real-worker', options: {}, getKey: (k) => (k === 'auth' ? bytes(16, 7) : bytes(65, 4)), unsubscribe: async () => { localStorage.removeItem('pretend'); return true; } };
    PushManager.prototype.getSubscription = async () => sub();
    PushManager.prototype.subscribe = async () => { localStorage.setItem('pretend', '1'); return sub(); };
  });
  const cdp = await context.newCDPSession(page);
  let registrationId;
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => { for (const r of registrations) if (r.scopeURL === `${origin}/` && !r.isDeleted) registrationId = r.registrationId; });
  await cdp.send('ServiceWorker.enable');
  await signUp(page, { name: 'Ada Admin', email: 'pn-real@ufl.edu', password: PASS }, ['admin']);
  await sql(page, `insert into push_keys (public_key, private_key) values ($1, '{"pretend": true}') on conflict do nothing`, [KEY]);
  const me = (await sql(page, `select id from profiles where email = 'pn-real@ufl.edu'`))[0].id;
  /** What the person sees when this arrives now. */
  const arrives = async () => {
    await page.evaluate(async () => { await navigator.serviceWorker.ready; await caches.delete('shown'); });
    await expect.poll(() => registrationId).toBeTruthy();
    await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId, data: JSON.stringify({ title: 'Needs your approval: Seat foam', body: 'Asked by Owen Okafor', path: 'orders/#/approvals', tag: 'a', to: me, at: new Date().toISOString() }) });
    let seen = '';
    await expect.poll(async () => (seen = await page.evaluate(async () => (await (await caches.open('shown')).match('/shown'))?.text() || ''))).not.toBe('');
    return seen;
  };
  const words = 'Needs your approval: Seat foam / Asked by Owen Okafor', none = 'one.solar / Sign in to see your messages.';
  const strays = () => page.evaluate(async () => (await (await caches.open('onesolar-push')).keys()).map((k) => new URL(k.url).pathname));
  for (const at of ['/account/#/account', '/orders/#/account']) {
    if (at.startsWith('/orders')) await open(page, '/orders/#/home', '#account-btn');
    await open(page, at, '[data-push-on]');
    await page.locator('[data-push-on]').click();
    await expect(page.locator('[data-push-off]')).toBeVisible();
    expect(await arrives(), at).toBe(words);
    expect(await strays()).toEqual(['/who']);
    if (at.startsWith('/account')) { await page.locator('[data-push-off]').click(); await expect(page.locator('[data-push-on]')).toBeVisible(); expect(await arrives()).toBe(none); }
  }
  // turned on in Orders; open the home screen, and sign out from there
  await open(page, '/', '.account-menu .account-link');
  expect(await arrives()).toBe(words);
  await page.locator('.account-menu .account-link').first().click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(strays).toEqual([]);
  expect(await arrives()).toBe(none);
  await context.close();
  site.closeAllConnections();
  site.close();
});
