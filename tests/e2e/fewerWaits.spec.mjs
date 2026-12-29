/**
 * Pages ask the database at the same time for whatever doesn't depend on an earlier answer: on a slow connection every
 * wait costs more than a second. Here each answer takes a moment, and the longest row of waits is counted. Also: nobody's
 * page asks for more than before, and a page drawn again asks again.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

const password = 'correct-horse-9';

/** From the next page on: every read of a table takes at least 250 ms and is written down in window.__asked. */
const slowReads = (page) => page.route('**/orders/js/supabase.js', async (route) => {
  const res = await route.fetch();
  await route.fulfill({ response: res, body: `${await res.text()}
    window.__asked = [];
    const runNow = Query.prototype.run;
    Query.prototype.run = async function () {
      const one = { table: this.table, all: !this.filters.length, from: performance.now() };
      window.__asked.push(one);
      const [answer] = await Promise.all([runNow.call(this), new Promise((r) => setTimeout(r, 250))]);
      one.to = performance.now();
      return answer;
    };` });
});
const asked = (page) => page.evaluate(() => window.__asked);
/** The most reads that had to wait for one another, one after the next. */
function waits(list) {
  const done = list.filter((r) => r.to).sort((a, b) => a.from - b.from);
  for (const r of done) r.row = 1 + Math.max(0, ...done.filter((q) => q.row && q.to <= r.from).map((q) => q.row));
  return Math.max(...done.map((r) => r.row));
}
const again = async (page, path, landmark) => {
  await page.goto('about:blank');
  await open(page, path, landmark);
};

test('Evals: who you are first, then everything else together; a guest\'s page asks about nobody else', async ({ page }) => {
  const problems = await watch(page);
  const email = 'lena@ufl.edu';
  await signUp(page, { name: 'Lena Lead', email, password }, ['member', 'ce', 'admin']);
  await slowReads(page);
  await again(page, '/evals/', '#tabs');
  await expect(page.locator('#tabSetup')).toHaveCount(1);
  expect(waits(await asked(page))).toBeLessThanOrEqual(2);

  // More roles and permissions than the database sends at once: theirs are asked for by themselves, so nothing goes missing.
  const total = (await page.evaluate(() => window.fakeSql('select count(*)::int n from role_permissions')))[0].n;
  await page.evaluate((n) => localStorage.setItem('fake-max-rows', String(n)), total - 1);
  await again(page, '/evals/', '#tabs');
  await expect(page.locator('#tabSetup')).not.toHaveAttribute('hidden');
  expect((await asked(page)).filter((r) => r.table === 'role_permissions' && !r.all)).toHaveLength(1);
  await page.evaluate(() => localStorage.removeItem('fake-max-rows'));

  // Who evaluates whom didn't load: it says so, and the rest is there.
  await page.evaluate(() => localStorage.setItem('sg-fake-fail', 'eval_assignments'));
  await again(page, '/evals/', '.os-toast');
  await expect(page.locator('.os-toast').first()).toContainText("Couldn't load who evaluates whom");
  await expect(page.locator('#tabs')).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('sg-fake-fail'));

  await page.evaluate((e) => window.fakeSql(`delete from profile_roles where user_id = (select id from profiles where email = $1)`, [e]), email);
  await again(page, '/evals/', '#guestCheck');
  expect((await asked(page)).filter((r) => r.all).map((r) => r.table).filter((t) => !['role_permissions', 'roles'].includes(t))).toEqual([]);
  expect(problems.filter((p) => !/Couldn't load|Failed to fetch/.test(p))).toEqual([]);
});

test('People: the list of people is asked for once, and again when the page is drawn again', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Lena Lead', email: 'lena@ufl.edu', password }, ['member', 'admin']);
  await slowReads(page);
  await again(page, '/people/', '#app h1');
  await expect(page.locator('#app')).toContainText('Lena Lead');
  const lists = async () => (await asked(page)).filter((r) => r.all && ['profiles', 'removed_people'].includes(r.table)).map((r) => r.table).sort();
  expect(await lists()).toEqual(['profiles', 'removed_people']);
  // Someone joins meanwhile: opening the page again shows them.
  await page.evaluate(() => window.fakeSql(`insert into auth.users (id, email, password, raw_user_meta_data) values ('00000000-0000-0000-0000-00000000bbb7', 'nia@ufl.edu', 'x', '{"full_name":"Nia New"}')`));
  await page.evaluate(() => window.fakeSql(`insert into profile_roles (user_id, role) values ('00000000-0000-0000-0000-00000000bbb7', 'member') on conflict do nothing`));
  await page.evaluate(() => { location.hash = '#/people?q=nia'; });
  await expect(page.locator('#app')).toContainText('Nia New');
  expect((await lists()).filter((t) => t === 'profiles')).toHaveLength(2);
  expect(problems).toEqual([]);
});

test('Workbench: the item with what its page needs anyway, and the saved views with the statuses', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Lena Lead', email: 'lena@ufl.edu', password }, ['member', 'admin']);
  await open(page, '/projects/#/projects', '#app h1');
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'SPD', name: 'Speed' } });
    const [{ id }] = await window.fakeSql(`select id from pm_types where project_id = $1 and name = 'Task'`, [space.id]);
    await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: id, title: 'Cut the plate' } });
  });
  await slowReads(page);
  /** Asked before the other's answer came: neither waited for the other. */
  const together = async (a, b) => {
    const list = await asked(page), one = (t) => list.find((r) => r.table === t && r.to);
    expect(one(a).from).toBeLessThan(one(b).to);
    expect(one(b).from).toBeLessThan(one(a).to);
  };
  await again(page, '/projects/#/projects/item/SPD-1', '.pm-item');
  await expect(page.locator('#app')).toContainText('Cut the plate');
  await together('pm_projects', 'pm_items');
  for (const path of ['list', 'p/SPD/list', 'p/SPD/board']) {
    await again(page, `/projects/#/projects/${path}`, '[data-body] :text("Cut the plate")');
    const list = await asked(page), views = list.filter((r) => r.table === 'pm_views' && r.all);
    expect(views, path).toHaveLength(1);
    expect(views[0].from, path).toBeLessThan(list.find((r) => r.table === 'pm_statuses').to);
  }
  // An item that isn't there still says so.
  await again(page, '/projects/#/projects/item/SPD-99', '.no-access');
  await expect(page.locator('.no-access')).toContainText('No item "SPD-99"');
  expect(problems).toEqual([]);
});
