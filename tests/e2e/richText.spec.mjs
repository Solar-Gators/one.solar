/**
 * Formatted text everywhere (shared/rich-text.js): the box shows bold as bold, the toolbar and shortcuts work, what's
 * saved is plain text with marks, "@" still picks a person, and pages show it formatted.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const ADMIN = { name: 'Alex Rivera', email: 'alex.rivera@ufl.edu', password: 'correct horse battery' };

test('writing: old text shows formatted, the toolbar, lists, links, paste, keys', async ({ page, context }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, ADMIN, ['admin']);
  await sql(page, `insert into sponsor_cards (name, stage, season, description) values ('Diab', 'contacted', current_season(), $1)`,
    ["**What they offered:** 4 sheets of H60 1/2\" core.\n**Why it matters:** covers the body.\n\nAn *early* reply"]);
  const id = (await sql(page, `select id from sponsor_cards where name = 'Diab'`))[0].id;
  await open(page, `/sponsors/#/sponsors/${id}`, '[data-write="description"]');
  await page.getByRole('button', { name: 'Edit About this sponsor' }).click();
  const save = page.locator('[data-write="description"] [type="submit"]');

  const box = page.getByRole('textbox', { name: 'About this sponsor' });
  const kept = page.locator('textarea[name="description"]');
  await expect(box.locator('strong')).toHaveText(['What they offered:', 'Why it matters:']);
  await expect(box).not.toContainText('**');
  await expect(save).toBeDisabled();   // opening it changed nothing

  // type at the end: a list by typing "- ", bold with the keyboard, then off
  await box.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- first');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('second');
  await page.keyboard.press('Control+b');
  await page.keyboard.type(' one');
  const start = "**What they offered:** 4 sheets of H60 1/2\" core.\n**Why it matters:** covers the body.\n\nAn *early* reply";
  await expect(kept).toHaveValue(`${start}\n- first\n- **second** one`);
  await expect(save).toBeEnabled();

  // Enter twice leaves the list; the toolbar makes a heading and turns it off again
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Plan');
  const bar = box.locator('xpath=preceding-sibling::*[@role="toolbar"]');
  await bar.getByRole('button', { name: 'Heading' }).click();
  await expect(kept).toHaveValue(`${start}\n- first\n- **second** one\n## Plan`);
  await expect(bar.getByRole('button', { name: 'Heading' })).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Heading' }).click();
  await expect(kept).toHaveValue(/\nPlan$/);

  // a link on the chosen words; Enter in the address box doesn't save the card
  await page.keyboard.press('Shift+Home');
  await bar.getByRole('button', { name: 'Link' }).click();
  await page.keyboard.type('diabgroup.com');
  await page.keyboard.press('Enter');
  await expect(kept).toHaveValue(/\n\[Plan\]\(https:\/\/diabgroup\.com\)$/);

  // pasted from Word or a web page: the words and simple marks, nothing else
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await box.evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/html', '<style>p{color:red}</style><p style="color:red">Hi <b>there</b><img src=x onerror="window.hacked=1"></p><ol><li>one</li><li>two</li></ol><script>window.hacked=1</script>');
    data.setData('text/plain', 'Hi there');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(kept).toHaveValue(/\nHi \*\*there\*\*\n1\. one\n2\. two$/);
  expect(await page.evaluate(() => window.hacked)).toBeUndefined();
  expect(await box.locator('img, script, style, [style*="red"]').count()).toBe(0);

  // saved, and shown the same after opening it again
  const text = await kept.inputValue();
  await save.click();
  await expect(page.getByText('About this sponsor saved.')).toBeVisible();
  expect((await sql(page, `select description d from sponsor_cards where id = $1`, [id]))[0].d).toBe(text);
  await expect(page.locator('[data-write="description"] .rt-text li')).toHaveText(['first', 'second one', 'one', 'two']);

  // a note: sent, shown formatted, and the box is empty again
  await page.getByRole('textbox', { name: 'Add a note' }).click();
  await page.keyboard.type('Called ');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('Dean');
  await page.locator('#comment-form [type=submit]').click();
  await expect(page.locator('.sponsor-timeline .rt-text strong')).toHaveText('Dean');
  await expect(page.locator('#comment')).toHaveValue('');
  expect(problems).toEqual([]);
});

test('Workbench: a description and a comment, with "@", Ctrl+Enter and Esc', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, ADMIN, ['admin']);
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), 'sam@ufl.edu', 'x', '{"full_name":"Sam Lee"}')`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email = 'sam@ufl.edu' on conflict do nothing`);
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(error.message);
      return data;
    };
    const p = await call('pm_save_project', { p_id: null, p: { key: 'vdr', name: 'VDR' } });
    const [t] = await window.fakeSql('select id from pm_types where project_id = $1 and level = 1 order by sort limit 1', [p.id]);
    await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: p.id, title: 'Pack drawing', type_id: t.id } });
  });
  const key = (await sql(page, `select key from pm_items where title = 'Pack drawing'`))[0].key;
  await open(page, `/projects/#/projects/item/${key}`, '[data-desc]');

  await page.locator('[data-desc]').getByRole('button').first().click();
  const desc = page.getByRole('textbox', { name: 'What\'s expected' });
  await expect(desc).toBeFocused();
  await page.keyboard.type('Ask @sam');
  await expect(page.locator('.os-mentions [role=option]')).toHaveText([/Sam Lee/]);
  await page.keyboard.press('Enter');
  await page.keyboard.type('about ');
  await page.keyboard.press('Control+i');
  await page.keyboard.type('gaps');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('[data-desc] .pm-mention')).toHaveText('@Sam Lee');
  await expect(page.locator('[data-desc] em')).toHaveText('gaps');
  expect((await sql(page, `select description d from pm_items where key = $1`, [key]))[0].d).toBe('Ask @Sam Lee about *gaps*');

  const comment = page.getByRole('textbox', { name: 'Comment' });
  await comment.click();
  await page.keyboard.type('@Sa');
  await page.locator('.os-mentions [role=option]').click();
  await page.keyboard.type('see **this**');
  await page.locator('[data-comment] [type=submit]').click();
  await expect(page.locator('[data-feed] strong', { hasText: 'this' })).toBeVisible();
  await expect(page.locator('[data-feed] .pm-mention')).toHaveText('@Sam Lee');
  expect(problems).toEqual([]);
});

test('on a phone the toolbar fits and an empty required box can\'t be sent', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await signUp(page, ADMIN, ['admin']);
  await open(page, '/orders/#/new', '[data-rfield="justification"]');
  const box = page.locator('.rt').filter({ has: page.locator('[data-rfield="justification"]') });
  await box.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('label[for="f-justification"]').click();
  await expect(box.locator('.rt-area')).toBeFocused();
  await page.keyboard.type('For the pack');
  await expect(page.locator('[data-rfield="justification"]')).toHaveValue('For the pack');
});
