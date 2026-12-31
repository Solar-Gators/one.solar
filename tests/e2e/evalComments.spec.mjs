/**
 * Solar Evals: what's typed on one evaluation is saved on that one, whatever is open by the time it's saved. "Your comments"
 * (the person evaluated), "Your notes" (people giving input) and the evaluator's own form; with slow answers, answers out of
 * order and saves that fail. Fake backend only; the accounts and evals exist only in this browser's fake database.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const ME = { name: 'Mo Member', email: 'mo-comments@ufl.edu', password: 'fake-only-comments-pass-1' };
const OTHER = '00000000-0000-0000-0000-00000000bbb1';
const id = (n) => `00000000-0000-4000-8000-00000000c00${n}`;
const [C1, C2, N1, N2, E1] = [1, 2, 3, 4, 5].map(id);   // two shared with me, two I give input on, one I write

/** Database calls that wait (ms, one per call) or fail: slow(page, 'fn', [1500, 0]) / fail(page, 'fn', true). */
const slow = (page, fn, waits) => page.evaluate(([f, w]) => (window.__net.waits[f] = w), [fn, waits]);
const fail = (page, fn, on) => page.evaluate(([f, o]) => (window.__net.fails[f] = o), [fn, on]);
/** Do something that saves, and wait until that save is on the way. */
async function sends(page, fn, act) {
  const count = () => page.evaluate((f) => window.__net.sent[f] || 0, fn), was = await count();
  await act();
  await expect.poll(count).toBeGreaterThan(was);
}
async function control(page) {
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    window.__net = { waits: {}, fails: {}, sent: {} };
    const rpc = supabase.rpc.bind(supabase);
    supabase.rpc = async (fn, args) => {
      window.__net.sent[fn] = (window.__net.sent[fn] || 0) + 1;
      const wait = window.__net.waits[fn]?.shift();
      if (wait) await new Promise((r) => setTimeout(r, wait));
      return window.__net.fails[fn] ? { data: null, error: { message: 'No connection.' } } : rpc(fn, args);
    };
  });
}
const goTo = (page, hash) => page.evaluate((h) => (location.hash = h), hash);
const comments = async (page) => Object.fromEntries((await sql(page, `select id, member_comments c from evals where id = any($1)`, [[C1, C2]])).map((r) => [r.id, r.c]));
const notes = async (page) => Object.fromEntries((await sql(page, `select eval_id, body from eval_input_notes`)).map((r) => [r.eval_id, r.body]));
const box = (page) => page.locator('[data-mc]').first();
const noteBox = (page) => page.locator('.notesbox .rt-area');
const toast = (page) => page.locator('.os-toast');

test.describe('evaluations: typing is saved where it was typed', () => {
  /** @type {import('@playwright/test').Page} */
  let page;
  let problems;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    page.on('dialog', (d) => d.accept());   // leaving with something unsaved: only the browser's own question is left
    problems = await watch(page);
    await signUp(page, ME, ['member', 'ce']);
    await sql(page, `update profiles set accepted_at = now() where email = $1`, [ME.email]);
    await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values ('${OTHER}', 'olly-other@ufl.edu', 'x', '{"full_name":"Olly Other"}')`);
    await sql(page, `insert into profile_roles (user_id, role) values ('${OTHER}', 'ce') on conflict do nothing`);
    const me = (await sql(page, `select id from profiles where email = $1`, [ME.email]))[0].id;
    const make = (key, name, status, mine) => sql(page, `
      with t as (select id, label, rubric from eval_templates where track_id = 'master' order by created_at desc limit 1),
      s as (select jsonb_set(jsonb_set(jsonb_set(settings, '{input,notes}', 'true'), '{input,on}', 'true'), '{visibility,eval,input}', '"draft"') s from eval_types where id = 'member')
      insert into evals (id, template_id, template_label, rubric, member_name, semester, evaluator_id, member_id, subject_id, input_ids, status, kind, type_id, type_settings)
      select $1::uuid, t.id, 'Member eval · ' || t.label, t.rubric, $2::text, 'Fall 2026', $3::uuid, $4::uuid, $4::uuid, $5::uuid[], $6::text, 'ce', 'member', s.s from t, s`,
    [key, name, mine === 'writer' ? me : OTHER, mine === 'subject' ? me : null, mine === 'input' ? [me] : [], status]);
    await make(C1, ME.name, 'shared', 'subject');
    await make(C2, ME.name, 'shared', 'subject');
    await make(N1, 'Ana One', 'draft', 'input');
    await make(N2, 'Ben Two', 'draft', 'input');
    await make(E1, 'Eve Three', 'draft', 'writer');
  });
  // each test starts from evaluations with nothing written on them yet
  test.beforeEach(async () => {
    await sql(page, `update evals set member_comments = '', answers = '{}'`);
    await sql(page, `delete from eval_input_notes`);
    await page.goto('about:blank');
    await open(page, '/evals/?fake#/evals', '#main .tb');
    await control(page);
    problems.length = 0;
  });
  test.afterAll(async () => page?.close());
  test.afterEach(async () => {
    expect(problems.splice(0)).toEqual([]);
  });

  test('a comment stays with its evaluation when another one, or the list, is opened at once', async () => {
    await goTo(page, `#/evals/${C1}`);
    await box(page).click();
    await page.keyboard.type('About the first one');
    await goTo(page, `#/evals/${C2}`);
    await expect(box(page)).toHaveValue('');
    await box(page).click();
    await page.keyboard.type('About the second one');
    await goTo(page, '#/evals');
    await expect(page.locator('[data-mc]')).toHaveCount(0);
    expect(await comments(page)).toEqual({ [C1]: 'About the first one', [C2]: 'About the second one' });
    await page.waitForTimeout(1200);   // …and nothing lands later
    expect(await comments(page)).toEqual({ [C1]: 'About the first one', [C2]: 'About the second one' });
    await goTo(page, `#/evals/${C1}`);
    await expect(box(page)).toHaveValue('About the first one');
  });

  test('a note for the evaluator stays with its evaluation too', async () => {
    await goTo(page, `#/evals/${N1}`);
    await noteBox(page).click();
    await page.keyboard.type('Ana led the review');
    await goTo(page, `#/evals/${N2}`);
    await expect(page.locator('.notesbox')).toContainText('Ben Two');
    await expect(noteBox(page)).not.toContainText('Ana');
    await noteBox(page).click();
    await page.keyboard.type('Ben fixed the harness');
    await goTo(page, '#/evals');
    await expect(page.locator('.notesbox')).toHaveCount(0);
    expect(await notes(page)).toEqual({ [N1]: 'Ana led the review', [N2]: 'Ben fixed the harness' });
  });

  test('slow answers: the words typed last win, also when the first save is the slowest', async () => {
    await goTo(page, `#/evals/${C1}`);
    await slow(page, 'eval_member_comment', [2500, 0]);
    await sends(page, 'eval_member_comment', () => box(page).fill('First'));
    await box(page).fill('First, then more');
    await expect(page.locator('[data-mcs]').first()).toHaveText('Saved');
    await expect.poll(async () => (await comments(page))[C1]).toBe('First, then more');
    await page.waitForTimeout(800);   // …and nothing lands later
    expect((await comments(page))[C1]).toBe('First, then more');
    // leaving while an older save is still on the way
    await slow(page, 'eval_member_comment', [1500, 0]);
    await sends(page, 'eval_member_comment', () => box(page).fill('Older'));
    await box(page).fill('Newest');
    await goTo(page, `#/evals/${C2}`);
    await expect(box(page)).toHaveValue('');
    expect(await comments(page)).toEqual({ [C1]: 'Newest', [C2]: '' });
  });

  test("a comment that can't be saved: it says so, stays on the page, and is saved once it can be", async () => {
    await goTo(page, `#/evals/${C1}`);
    await expect(box(page)).toHaveValue('');
    await fail(page, 'eval_member_comment', true);
    await box(page).fill('Do not lose this');
    await goTo(page, '#/evals');
    await expect(toast(page)).toContainText("What you typed isn't saved: No connection.");
    await expect(page).toHaveURL(new RegExp(`${C1}$`));
    await expect(box(page)).toHaveValue('Do not lose this');
    await expect(page.locator('[data-mcs]').first()).toContainText('Not saved: No connection.');
    await fail(page, 'eval_member_comment', false);
    await goTo(page, '#/evals');
    await expect(page.locator('[data-mc]')).toHaveCount(0);
    expect((await comments(page))[C1]).toBe('Do not lose this');
  });

  test("the evaluator's own form: a failed save doesn't lose the text either, and leaving a second time goes", async () => {
    const answers = async () => JSON.stringify((await sql(page, `select answers from evals where id = $1`, [E1]))[0].answers);
    await goTo(page, `#/evals/${E1}`);
    const area = page.locator('.sheets textarea[data-box]').first();
    await area.click();
    await fail(page, 'eval_save', true);
    await page.keyboard.type('Kept words');
    await goTo(page, '#/evals');
    await expect(toast(page)).toContainText("isn't saved");
    await expect(page).toHaveURL(new RegExp(`${E1}$`));
    await expect(area).toHaveValue('Kept words');
    // finishing it while it can't be saved would leave the words out: refused, with the reason
    await page.locator('[data-act="evStatus"][data-s="final"]').first().click();
    await expect(toast(page)).toContainText('Nothing else was changed');
    await fail(page, 'eval_save', false);
    await goTo(page, `#/evals/${C1}`);
    await expect(box(page)).toBeVisible();
    expect(await answers()).toContain('Kept words');
    // told once, leaving again goes without saving
    await goTo(page, `#/evals/${E1}`);
    await fail(page, 'eval_save', true);
    await area.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' DROPPED');
    await goTo(page, '#/evals');
    await expect(toast(page)).toContainText('Leave again to go without saving it');
    await goTo(page, '#/evals');
    await expect(page.locator('.sheets')).toHaveCount(0);
    expect(await answers()).not.toContain('DROPPED');
  });
});
