/** 115: Admin → Notifications says what happened to a message, and "Retry all failed" sends the ones it safely can. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

test('messages that failed: what the log says, and Retry all failed', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Alex Rivera', email: 'alex.rivera@ufl.edu', password: 'correct horse battery' }, ['admin']);
  await sql(page, `insert into notification_outbox (event, email, channel, status, attempts, send_after, maybe_arrived, error) values
    ('approved', 'one@ufl.edu', 'email', 'pending', 2, now() + interval '30 minutes', false, 'Mailbox busy'),
    ('approved', 'two@ufl.edu', 'teams', 'failed', 5, now(), false, 'Too many requests'),
    ('approved', 'three@ufl.edu', 'teams', 'failed', 1, now(), true, 'The line dropped'),
    ('approved', 'four@ufl.edu', 'teams', 'sent', 1, now(), false, '')`);
  await open(page, '/admin/#/admin/notifications', '#log table');
  const row = (who) => page.locator('#log tbody tr', { hasText: who });
  await expect(row('one@')).toContainText('trying again');
  await expect(row('one@')).toContainText('Next try');
  await expect(row('two@')).toContainText('failed');
  await expect(row('three@')).toContainText('may have arrived');
  await expect(row('four@')).toContainText('handed to Teams');

  // The fake backend has no sender: one that delivers whatever is due.
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    supabase.functions = { invoke: async () => {
      const r = await window.fakeSql(`update notification_outbox set status = 'sent' where status = 'pending' and send_after <= now() returning channel`);
      const rows = r.rows || r;
      return { data: { sent: rows.length, teams: rows.filter((x) => x.channel === 'teams').length, failed: 0, errors: [] }, error: null };
    } };
  });
  await page.click('#send-now');
  await expect(page.locator('#send-result')).toContainText('Nothing is due yet');
  page.once('dialog', (d) => { expect(d.message()).toBe('Send 2 messages again?'); d.dismiss(); });
  await page.click('#retry-all');
  await expect(row('two@')).toContainText('failed'); // Cancel sends nothing
  await expect(page.locator('#retry-all')).toBeEnabled();
  page.once('dialog', (d) => d.accept());
  await page.click('#retry-all');
  await expect(page.locator('#send-result')).toContainText('1 email sent, 1 message handed to Teams.');
  await expect(page.locator('#send-result')).toContainText('1 left out');
  await expect(page.locator('#retry-all')).toBeHidden();

  // The doubtful one asks first.
  page.once('dialog', (d) => { expect(d.message()).toContain('It may have arrived already'); d.accept(); });
  await row('three@').locator('[data-retry]').click();
  await expect(row('three@')).toContainText('handed to Teams');

  // One from before the update: Retry all says there is nothing to send, its own Retry sends it.
  await sql(page, `insert into notification_outbox (event, email, channel, status, attempts, old_backlog) values ('approved', 'old@ufl.edu', 'teams', 'failed', 5, true)`);
  await page.click('#send-now');
  await page.click('#retry-all');
  await expect(page.locator('#send-result')).toContainText('There is nothing "Retry all failed" can send.');
  await expect(page.locator('#send-result')).toContainText('1 left out');
  await row('old@').locator('[data-retry]').click();
  await expect(row('old@')).toContainText('handed to Teams');
  expect(problems).toEqual([]);
});
