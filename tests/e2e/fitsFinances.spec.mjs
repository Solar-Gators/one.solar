/** Nothing in Finances and Sponsors is cut off, off the page or covered, at every width people use (fits.mjs looks). */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, stayHome } from './helpers.mjs';
import { clipCheck } from './fits.mjs';

const password = 'fake-only-fits-1';
const LONG = 'Solar Array Lamination and Encapsulation';
const PICS = process.env.PICS;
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
/** Fine on purpose: the hidden "Skip to the page"; what is scrolled under the phone's bar; a card you can press; a long text in a field you can edit; this file's 60 letters on a button. */
const FINE = [/os-skip/, /under (span|button\.os-tab)/, /^a button on several lines: (button\.fp-step|.*"Mark (all \d+ )?"Approved by the)/, /^its own text is cut: input/];
/** What clipCheck finds at each width, by the page's name; pictures too when PICS says where. */
export async function look(page, name, widths = [1920, 1600, 1440, 1280, 1024, 375]) {
  const found = {};
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: w < 500 ? 812 : 900 });
    await page.waitForTimeout(150);
    const bad = await page.evaluate(clipCheck);
    if (PICS) await page.screenshot({ path: `${PICS}/${name}-${w}.jpg`, type: 'jpeg', quality: 80 });
    const says = [...new Set(bad.map((b) => `${b.kind}: ${b.what} "${b.text}" ${b.more}`))].filter((x) => !FINE.some((f) => f.test(x)));
    if (says.length) found[`${name} ${w}`] = says;
  }
  return found;
}

test('Purchases: every step\'s button can be read and pressed, whatever the step is called', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await stayHome(page.context());
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-fits@ufl.edu', password }, ['member', 'admin', 'treasurer']);
  await fill(page);
  await page.reload();
  await open(page, '/finances/#/finances/purchases', '.fp-steps');
  await expect(page.locator('[data-next]', { hasText: 'Request sent to MAE' }).first()).toBeVisible();
  const card = page.locator('.fp-card');
  const inside = async (w) => {
    const [box, over, name] = await card.evaluate((c) => [c.getBoundingClientRect().right, Math.max(...[...c.querySelectorAll('.fp-next .btn')].map((b) => b.getBoundingClientRect().right)), c.querySelector('[data-line] .fp-name').getBoundingClientRect().width]);
    expect(over, `the buttons are inside the card at ${w}`).toBeLessThanOrEqual(box);
    expect(name, `the purchase's name has room at ${w}`).toBeGreaterThan(110);
  };
  const found = {};
  for (const [i, sort] of ['next', 'newest'].entries()) {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.locator('#ledger-sort').selectOption(sort);
    Object.assign(found, await look(page, `purchases-${sort}`));
    for (const w of [2200, 1600, 1300, 1241, 1100, 1001, 900, 780]) { await page.setViewportSize({ width: w, height: 900 }); await inside(w); }
    if (!i) {   // the side bar folded, so the card is wider than at the same window with it open
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.locator('[data-os-collapse]').click();
      for (const w of [1600, 1280, 1024]) { await page.setViewportSize({ width: w, height: 900 }); await inside(w); }
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.locator('[data-os-collapse]').click();
    }
    if (i) continue;
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.locator('#ledger-body [data-open]').first().click();
    Object.assign(found, await look(page, 'purchases-panel', [1600, 1280]));
    await page.locator('[data-panel-close]').click();
  }
  // a category's page has the same table
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, `/finances/#/finances/budget/${encodeURIComponent(LONG)}`, '.fin-cat');
  Object.assign(found, await look(page, 'category'));
  expect(found).toEqual({});
  expect(problems).toEqual([]);
});
