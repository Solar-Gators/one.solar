/**
 * Onboarding (U-1, U-2): what a newcomer sees while waiting, once accepted, and on a page their role can't
 * open. Fake backend only; the account exists only in this browser's fake database.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const NEW = { name: 'Nina Newcomer', email: 'nina-newcomer@ufl.edu', password: 'fake-only-onboard-pass-1' };

test.describe('onboarding', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page;
  let problems;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = await watch(page);
    await signUp(page, NEW); // a Guest
  });
  test.afterAll(async () => page?.close());
  test.afterEach(() => {
    const found = problems.splice(0);
    expect(found).toEqual([]);
  });

  test('a Guest sees whether their email is confirmed and who can accept them', async () => {
    await open(page, '/orders/', '.waiting-steps');
    await expect(page.locator('[data-email-confirmed="true"]')).toContainText('Email address confirmed');
    await expect(page.locator('#app')).toContainText(/Ask your .*Chief Engineer.* to accept you/);

    await sql(page, `update auth.users set email_confirmed_at = null where email = $1`, [NEW.email]);
    await page.locator('#account-btn').click();
    await page.getByRole('button', { name: /Sign out/ }).click();
    await page.locator('.os-lock').getByRole('link', { name: 'Sign in' }).click();
    await expect(page.locator('#auth-form')).toBeVisible();
    await page.fill('#l-email', NEW.email);
    await page.fill('#l-pass', NEW.password);
    await page.locator('#auth-form [type="submit"]').click();
    await expect(page.locator('[data-email-confirmed="false"]')).toContainText('not confirmed yet');
    await open(page, '/evals/?fake', '[data-email-confirmed="false"]');
    await sql(page, `update auth.users set email_confirmed_at = now() where email = $1`, [NEW.email]);
  });

  test('a Member on a page their role can\'t open is told which permission it needs and who has it', async () => {
    await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email = $1 on conflict do nothing`, [NEW.email]);
    await open(page, '/finances/', '.no-access [data-needs]');
    await expect(page.locator('[data-needs]')).toContainText(/This page needs “.+”\. People with it: .*Treasurer/);
  });

  test('Help has "Your first week" for their roles', async () => {
    await open(page, '/orders/#/help', '#first-week');
    await expect(page.locator('#first-week h3')).toHaveText(['Member']);
  });

  test('Workbench says why an item can\'t be changed, until they pick its subsystem', async () => {
    await sql(page, `insert into org_divisions (name) values ('Onboarding')`);
    await sql(page, `insert into org_subsystems (division_id, name) select id, 'Pack' from org_divisions where name = 'Onboarding'`);
    await sql(page, `insert into pm_items (project_id, type_id, status_id, category, seq, key, title)
      select p.id, t.id, s.id, s.category, 901, p.key || '-901', 'Weigh the pack' from pm_projects p join org_subsystems o on o.id = p.subsystem_id and o.name = 'Pack'
      join lateral (select id from pm_types where project_id = p.id limit 1) t on true join lateral (select id, category from pm_statuses where project_id = p.id limit 1) s on true`);
    const [{ key }] = await sql(page, `select key from pm_items where title = 'Weigh the pack'`);
    await open(page, `/projects/#/projects/item/${key}`, '.pm-readonly');
    await expect(page.locator('.pm-readonly')).toContainText("You haven't picked your subsystem yet");
    await expect(page.locator('.pm-readonly a')).toHaveAttribute('href', /account\/$/);
    await sql(page, `insert into person_org (user_id, division_id, subsystem_id, main) select p.id, s.division_id, s.id, true from profiles p, org_subsystems s where p.email = $1 and s.name = 'Pack'`, [NEW.email]);
    await page.reload();
    await expect(page.locator('[data-rename-title]')).toBeVisible();
    await expect(page.locator('.pm-readonly')).toHaveCount(0);
  });

  test('the home screen says "You\'re in" once, until dismissed', async () => {
    await open(page, '/?fake=admin', '#welcome:not([hidden])');
    await expect(page.locator('#welcome')).toContainText("You're in, Riley! Which subsystem are you in?");
    // 118: not sure is fine, and can be changed; picking one shows its lead, its Space and the next event
    await page.getByRole('button', { name: 'Not sure yet' }).click();
    await expect(page.locator('#welcome')).toContainText('message a Chief Engineer: Blake Barros');
    await page.getByRole('button', { name: 'Pick one now' }).click();
    await page.locator('#welcome').getByRole('button', { name: 'Battery' }).click();
    await expect(page.locator('#welcome')).toContainText("You're in Battery, Riley!");
    await expect(page.locator('#welcome')).toContainText('Zara Zielinski leads Battery.');
    await expect(page.locator('#welcome')).toContainText('23 items have no owner yet');
    await expect(page.locator('#welcome')).toContainText('Next event: General body meeting');
    await page.locator('#welcome-done').click();
    await expect(page.locator('#welcome')).toBeHidden();
    await open(page, '/?fake=admin', '#apps .app-chip');
    await expect(page.locator('#welcome')).toBeHidden();
    // 107: a new season says hello once too
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('onesolar:season-seen')).forEach((k) => localStorage.removeItem(k)));
    await open(page, '/?fake=admin&newseason', '#welcome:not([hidden])');
    await expect(page.locator('#welcome')).toContainText("You're in Battery, led by Zara Zielinski.");
    await expect(page.locator('#welcome')).toContainText('3 open items');
    await page.locator('#welcome-done').click();
    await open(page, '/?fake=admin&newseason', '#apps .app-chip');
    await expect(page.locator('#welcome')).toBeHidden();
  });
});

// Email links (password reset, confirm your email) that didn't work used to land on a plain sign-in page with no
// word about why: main.js tidied the address before the page could read it.
test.describe('email links', () => {
  const cases = [
    ['an expired or already-used link (in the address)', '/orders/?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', /expired or was already used/],
    ['an expired link (in the hash)', '/orders/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', /expired or was already used/],
    ['a link opened in a different browser', '/orders/?code=00000000-0000-4000-8000-000000000000', /same browser you asked for it from/],
    ['an expired link that opens on the home screen', '/?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', /expired or was already used/],
  ];
  for (const [what, url, message] of cases) {
    test(`${what} says what went wrong`, async ({ page }) => {
      const problems = await watch(page);
      await open(page, url, '#auth-form');
      await expect(page.locator('.auth-card .alert-error')).toContainText(message);
      expect(new URL(page.url()).search).toBe('');            // the address is tidied
      expect(new URL(page.url()).hash).not.toMatch(/error/);  // and the error isn't left as a "page"
      expect(problems).toEqual([]);
    });
  }
});

// token_hash links (Supabase email templates): opening the page doesn't use the link (UF's Outlook scanner opens
// every link); pressing the button does. The fake backend has no real links, so the button gets "expired" here.
test('a reset link in the token_hash form waits for the button, then uses the link', async ({ page }) => {
  const problems = await watch(page);
  await open(page, '/orders/?token_hash=pkce_0123456789abcdef&type=recovery', '#link-go');
  await expect(page.locator('.auth-card h1')).toHaveText('Reset your password');
  await expect(page.locator('#auth-form')).toHaveCount(0);   // nothing used yet: just the button
  await page.click('#link-go');
  await expect(page.locator('.auth-card .alert-error')).toContainText(/expired or was already used/);
  await expect(page.locator('#auth-form')).toBeVisible();      // back to signing in, to ask for a new link
  expect(problems).toEqual([]);
});
