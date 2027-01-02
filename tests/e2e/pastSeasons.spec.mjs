/** Finances and a season that ended (138): the season button, the warning on every page of it, how it ended, late money, Compare, and who gets to see any of it. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut } from './helpers.mjs';

const password = 'correct-horse-9';
const q = (page, text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);

/** The button at the top right. */
const top = (page) => page.locator('.os-create-btn');
/** An Admin who is Treasurer too, a season with some money in it, and the next one started. */
async function yearOn(page) {
  await signUp(page, { name: 'Ada Admin', email: 'ada-past@ufl.edu', password }, ['member', 'admin', 'treasurer']);
  const [{ s: last }] = await q(page, `select value ->> 'season' s from app_settings where key = 'general'`);
  const now = last.split('-').map((y) => Number(y) + 1).join('-');
  const y = Number(last.slice(0, 4));
  await q(page, `update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: ['Shell', 'Motor', 'Trips'], amounts: { Shell: '1000', Motor: '400', Trips: '300' } })]);
  await q(page, `insert into finance_purchases (season, description, amount, category, dept_status, purchased_on) values
    ($1, 'Foam', 600, 'Shell', 'received', $2), ($1, 'Hub motor', 450, 'Motor', 'paid', $3), ($1, 'Van', 120, 'Trips', 'received', null), ($1, 'Never got it', 99, 'Shell', 'to_submit', null)`, [last, `${y}-09-10`, `${y + 1}-02-10`]);
  await q(page, `insert into finance_funds (season, name, kind, expected, received, received_on) values ($1, 'University', 'University allocation', 1500, 1500, $2), ($1, 'ECE', 'Department', 800, null, null)`, [last, `${y}-09-01`]);
  await q(page, `insert into finance_seasons (season, notes) values ($1, 'Ask ECE again') on conflict (season) do update set notes = excluded.notes`, [last]);
  await page.evaluate(async (s) => { const { api } = await import('/orders/js/api.js'); await api.startNewSeason(s); }, now);
  return { last, now, y };
}
const band = (page) => page.locator('.season-band:not(.is-small)');
/** Open a page of Finances and wait until it is drawn itself: until then the page before it is still there. */
async function openPlace(page, place) {
  await page.evaluate(() => document.getElementById('fin-tab')?.setAttribute('data-before', ''));
  await page.goto(`/finances/#/finances/${place}`);
  await expect(page.locator('#fin-tab:not([data-before])'), `${place} is drawn`).toHaveCount(1);
}

test('A season that ended says so on every page, stays there on reload and Back, and only late money changes it', async ({ page }) => {
  test.setTimeout(240_000);   // many pages, one after another
  const problems = await watch(page);
  const { last, now, y } = await yearOn(page);
  const text = `You're looking at ${last}, which has ended.`;
  await open(page, '/finances/', '.fin-tabs');
  await expect(band(page)).toHaveCount(0);

  // the button beside the title: both seasons with their numbers
  await page.click('[data-season-menu]');
  await expect(page.locator(`[data-season="${last}"]`)).toContainText('Ended');
  await expect(page.locator(`[data-season="${last}"]`)).toContainText('$330 left over');
  await expect(page.locator(`[data-season="${now}"]`)).toContainText('This season, since');
  await page.keyboard.press('Escape');
  await expect(page.locator('.season-menu')).toHaveCount(0);

  // every page of it, opened by its address
  for (const place of ['purchases', 'budget', 'budget/Shell', 'funding', 'funding/University', 'sources', 'compare', 'edit-budgets']) {
    await openPlace(page, `${last}/${place}`);
    await expect(band(page), place).toContainText(text);
    await expect(page.locator('#fin-tab > *').first(), place).toBeVisible();
    await expect(page.locator('#fin-tab :is(input:not([type="search"], #ledger-q, [data-subs]), textarea, [data-money-in], [data-edit-fund], [data-delete-fund], [data-edit-budget], [data-budget], [data-next], [data-tick])'), place).toHaveCount(0);
    await expect(top(page), place).toHaveText('Late money or refund');
    await expect(page.locator('main').getByText('Late money or refund'), place).toHaveCount(0);   // once
  }
  await page.goto(`/finances/#/finances/${last}/budget`);
  await expect(page.locator('.fin-ended')).toContainText('Left over');
  await expect(page.locator('[data-item="Motor"]')).toContainText('$50 over');
  await expect(page.locator('[data-item="Trips"]')).toContainText('$180 not used');
  await page.click('[data-go-category="Shell"]');
  await expect(page).toHaveURL(new RegExp(`${last}/budget/Shell$`));
  await page.reload();
  await expect(band(page)).toContainText(text);
  await page.goBack();
  await expect(page.locator('.fin-pie')).toBeVisible();
  await expect(band(page)).toContainText(text);
  // it stays in view, on a phone too
  for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 700 }]) {
    await page.setViewportSize(size);
    await page.evaluate(() => scrollTo(0, 500));
    await expect(band(page)).toBeInViewport({ ratio: 0.95 });
    // nothing covers it, once the side menu has finished sliding away on a narrower window (.18s)
    await expect.poll(() => page.evaluate(() => { const r = document.querySelector('.season-band').getBoundingClientRect(); return document.querySelector('.season-band').contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), { timeout: 5000 }).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1366, height: 768 });

  // late money: the season it belongs to, shown apart, and in this season too
  await top(page).click();
  await expect(page.locator('#lm-from option:checked')).toHaveText('ECE ($800 still to come)');
  await expect(page.locator('#lm-amount')).toHaveValue('800.00');
  await page.fill('#lm-amount', '500');
  await expect(page.locator('[data-sum]')).toContainText('$330.00 → $830.00');
  await page.fill('#lm-on', `${y + 1}-09-09`);
  await page.locator('dialog [type="submit"]').click();
  await expect(page.locator('.fin-since').first()).toContainText(`$500.00 came in from ECE. Also added to ${now}`);
  await expect(page.locator('.fin-ended [data-stat="Left over"]')).toContainText('$830');
  await expect(page.locator('.fin-ended [data-stat="Left over"]')).toContainText('$330 when it ended');
  // a refund that names an order takes no more than the order cost
  await q(page, `insert into requests (request_number, title, status, season, requester) values ('SG20-777', 'Bolts', 'Received', $1, 'Someone')`, [last]);
  await q(page, `insert into request_items (request_id, position, item_name, quantity, unit_price) select id, 0, 'Bolt', 1, 30 from requests where request_number = 'SG20-777'`);
  await page.reload();
  await top(page).click();
  await page.getByRole('radio', { name: 'Refund' }).check();
  await page.fill('#lm-what', 'SG20-777, sent back');
  await page.fill('#lm-amount', '40');
  await page.locator('dialog [type="submit"]').click();
  await expect(page.locator('dialog[open]')).toContainText("SG20-777: That's more than the $30.00 it cost.");
  await page.locator('dialog [data-pick-cancel]').click();
  await q(page, `delete from requests where request_number = 'SG20-777'`);
  await page.reload();
  await top(page).click();
  await page.getByRole('radio', { name: 'Refund' }).check();
  await page.fill('#lm-what', 'Foam sent back');
  await page.fill('#lm-amount', '40');
  await page.fill('#lm-on', `${y + 1}-09-12`);
  await page.selectOption('#lm-cat', 'Shell');
  await page.uncheck('dialog [name="carry"]');
  await page.locator('dialog [type="submit"]').click();
  await expect(page.locator('.fin-since li')).toHaveCount(2);
  expect(await q(page, `select name, received::float r from finance_funds where season = $1`, [now])).toEqual([{ name: `Left over from ${last}`, r: 500 }]);
  await page.click('[data-tab="purchases"]');
  await expect(page.locator('.fp-group').first()).toContainText('After it ended');
  await page.click('[data-tab="funding"]');
  await expect(page.locator('.fin-month.is-after')).toContainText('$540');
  await expect(page.locator('.fin-notes')).toContainText('Ask ECE again');

  // the download says which season it is
  await page.locator('.page-header .head-more > summary').click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#fin-download').click()]);
  expect(file.suggestedFilename()).toContain(last);
  const names = await page.evaluate(async (bytes) => {
    const { loadExcelJS } = await import('/orders/js/excel.js');
    const wb = new (await loadExcelJS()).Workbook();
    await wb.xlsx.load(new Uint8Array(bytes).buffer);
    return [wb.worksheets.map((w) => w.name), wb.worksheets[0].getCell('A1').text];
  }, [...await (await import('node:fs')).promises.readFile(await file.path())]);
  expect(names[0]).toEqual(expect.arrayContaining([`Ended ${last}`, `Purchases ${last}`, `Budget ${last}`]));
  expect(names[1]).toContain(`${last} has ended`);

  // a mistake: off again, here and in this season
  await page.getByRole('button', { name: /Take off the \$500/ }).click();
  await expect(page.locator('.fin-since li')).toHaveCount(1);
  expect(await q(page, `select count(*)::int n from finance_funds where season = $1`, [now])).toEqual([{ n: 0 }]);
  await page.locator('[data-this-season]').click();
  await expect(band(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/finances\/funding$/);
  expect(problems).toEqual([]);
});

test('Compare: nothing yet, then the same day last season, all of it, renamed, new and dropped categories', async ({ page }) => {
  test.setTimeout(240_000);   // many pages, one after another
  const problems = await watch(page);
  const { last, now, y } = await yearOn(page);
  await page.goto(`/finances/#/finances/${last}/compare`);
  await expect(page.locator('[data-nothing]')).toContainText("there's nothing to put next to");
  await page.goto('/finances/#/finances/budget');
  await page.click('[data-compare]');
  await expect(page).toHaveURL(/#\/finances\/compare$/);
  await expect(page.locator('[data-nothing]')).toContainText(`${now} has no purchases or budgets yet`);

  await page.evaluate(async () => { const { api } = await import('/orders/js/api.js'); await api.renameCategory('Shell', 'Aero'); });
  await q(page, `update app_settings set value = jsonb_set(value, '{budgets}', (value -> 'budgets') || $1::jsonb) where key = 'workflow'`, [JSON.stringify({ amounts: { Aero: '1200', Motor: '400', Solar: '700' }, order: ['Aero', 'Motor', 'Solar'] })]);
  await page.clock.install({ time: new Date(`${y + 1}-11-15T12:00:00`) });   // running, not fixed: the practice database keeps only files whose time changed
  await q(page, `insert into finance_purchases (season, description, amount, category, dept_status, purchased_on) values ($1, 'New foam', 200, 'Aero', 'received', $2)`, [now, `${y + 1}-10-02`]);
  await page.reload();
  await expect(page.locator('.fc-table')).toBeVisible();
  await expect(page.locator('.fc-sums [data-sum="Spent"] td').first()).toHaveText('$200');
  await expect(page.locator('.fc-sums thead')).toContainText('by Nov 15');
  await expect(page.locator('.fc-sums [data-sum="Spent"] td').nth(1)).toHaveText('$600');   // by the same day
  await expect(page.locator('.fc-sums [data-sum="Spent"] td').nth(2)).toHaveText('$1,170');   // in all
  const cells = (name) => page.locator(`.fc-table [data-item="${name}"] .num`).allTextContents();
  expect(await cells('Aero')).toEqual(['$200', '$600', '$600', '$1,200', '$1,000']);
  await expect(page.locator('[data-item="Aero"]')).toContainText(`called Shell in ${last}`);
  await expect(page.locator('[data-item="Solar"]')).toContainText(`new in ${now}`);
  await expect(page.locator('[data-item="Trips"]')).toContainText(`not in ${now}`);
  expect(await cells('Motor')).toEqual(['$0', '$0', '$450', '$400', '$400']);
  await expect(page.locator('.fin-compare .hint')).toContainText('1 purchase from');   // the van has no date
  await page.locator('[data-item="Aero"] .num a').click();   // the purchases from then, under the name from then
  await expect(band(page)).toContainText(last);
  await expect(page.locator('.fin-cat h2')).toHaveText('Shell');
  await page.goBack();
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('.fc-table')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // the site is out a few minutes before its database: still the warning, still nothing to change, just no late money yet
  await q(page, `update app_settings set value = value || '{"schemaVersion": 136}' where key = 'general'`);
  await page.reload();
  await expect(page.locator('.fin-tabs')).toBeVisible();
  for (const place of ['purchases', 'budget', 'funding', 'compare']) {
    await openPlace(page, `${last}/${place}`);
    await expect(band(page), place).toContainText(last);
    await expect(page.locator('#fin-tab > *').first(), place).toBeVisible();
    await expect(top(page), place).not.toContainText('Late money');
    await expect(page.locator('#fin-tab [data-next], [data-edit-budgets], [data-edit-fund]'), place).toHaveCount(0);
  }
  expect(problems).toEqual([]);
});

test('Who sees an ended season: whoever sees Finances, without the late money button if they only look; nobody else, whatever the address', async ({ page }) => {
  test.setTimeout(240000);
  const { last } = await yearOn(page);
  const looks = [['chief', ['member', 'ce'], true], ['member', ['member'], false], ['guest', [], false]];
  for (const [who, roles, sees] of looks) {
    await signOut(page);
    await signUp(page, { name: `Pat ${who}`, email: `pat-${who}@ufl.edu`, password }, roles);
    const [{ v }] = await q(page, `select exists (select 1 from role_permissions where role = any($1) and permission = 'finances.view') v`, [roles]);
    expect(v, who).toBe(sees);
    for (const place of ['budget', 'compare', 'funding']) {
      if (sees) await openPlace(page, `${last}/${place}`);
      else await page.goto(`/finances/#/finances/${last}/${place}`), await page.waitForTimeout(700);
      if (sees) await expect(band(page), `${who} ${place}`).toContainText(last);
      else await expect(page.locator('#fin-tab'), `${who} ${place}`).toHaveCount(0);
      await expect(page.locator('.os-create-btn:has-text("Late money"), [data-take-back]'), who).toHaveCount(0);
      if (!sees) await expect(page.locator('body'), who).not.toContainText('$1,170');
    }
    const said = await page.evaluate(async (s) => {
      const { api } = await import('/orders/js/api.js');
      const out = [];
      for (const f of [() => api.finishedSeason(s), () => api.recordLateMoney(s, 'in', { source: 'x', amount: '5', on: '2020-01-01' }, false), () => api.takeBackLateMoney(1)]) out.push(await f().then((r) => (r ? 'yes' : 'none'), () => 'refused'));
      return out;
    }, last);
    expect(said, who).toEqual([sees ? 'yes' : 'refused', 'refused', 'refused']);
  }
});
