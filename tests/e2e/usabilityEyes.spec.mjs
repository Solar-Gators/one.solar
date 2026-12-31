/**
 * What a tester of the usability test is shown (tools/usability/screen.mjs): what somebody sees on the screen now, and nothing else.
 * Hidden words, words for screen readers, covered things and what is below the fold would tell them more than a person knows.
 */
import { expect, test } from '@playwright/test';
import { readFaults } from '../../tools/usability/faults.mjs';
import { find, linesOf, readScreen } from '../../tools/usability/screen.mjs';

const see = async (page, html) => {
  await page.setViewportSize({ width: 1000, height: 600 });
  await page.setContent(`<style>body{margin:20px;font:16px sans-serif}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}</style>${html}`);
  const screen = await page.evaluate(readScreen);
  return { screen, text: linesOf(screen).join('\n') };
};

test('only what can be seen is in the list', async ({ page }) => {
  const { text } = await see(page, `<h1>Orders</h1><button aria-label="Secret name" title="Secret tip"><svg width="20" height="20"><title>Secret drawing</title><rect width="20" height="20"/></svg></button>
    <span class="sr">Secret for readers</span><p hidden>Secret hidden</p><p style="visibility:hidden">Secret unseen</p><p style="opacity:0">Secret clear</p><p style="display:none">Secret none</p>
    <a href="/secret-address">Open</a><input aria-label="Secret field" placeholder="Find"><select aria-label="Secret pick"><option>All</option><option>Secret option</option></select>
    <div style="position:absolute;left:-900px">Secret aside</div><div style="height:40px;overflow:hidden"><p>First</p><p style="margin-top:60px">Secret cut</p></div><p style="margin-top:700px">Secret below</p>`);
  expect(text).not.toMatch(/secret/i);
  for (const words of ['# Orders', 'button without words, only a picture', 'link "Open"', 'in grey: Find', 'shows "All"', 'First']) expect(text).toContain(words);
});

test('what lies under something can\'t be seen, and so can\'t be clicked', async ({ page }) => {
  const { screen, text } = await see(page, `<button style="position:absolute;left:100px;top:100px;width:120px;height:40px">Under it</button><p style="position:absolute;left:100px;top:180px">Words under</p>
    <div style="position:absolute;left:80px;top:80px;width:300px;height:200px;background:#fff">On top</div><button style="position:absolute;left:500px;top:100px">Beside</button>`);
  expect(text).toContain('On top');
  expect(text).not.toMatch(/under/i);
  expect(find(screen, 'Under it')).toBeNull();
  const { point } = find(screen, 'Beside');
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).textContent, point)).toBe('Beside');
});

test('an open window hides the page behind it, and gives it back', async ({ page }) => {
  await see(page, '<button>Behind</button><dialog><p>Really?</p><button>Yes, do it</button></dialog>');
  await page.evaluate(() => document.querySelector('dialog').showModal());
  const open = linesOf(await page.evaluate(readScreen)).join('\n');
  expect(open).toContain('Yes, do it');
  expect(open).not.toContain('Behind');
  await page.evaluate(() => document.querySelector('dialog').close());
  expect(linesOf(await page.evaluate(readScreen)).join('\n')).toMatch(/^\[1\] button "Behind"/);
});

test('a thing keeps its number while the page changes around it', async ({ page }) => {
  const { screen } = await see(page, '<main><button>One</button> <button>Two</button></main>');
  const two = find(screen, 'Two').n;
  await page.evaluate(() => document.querySelector('main').insertAdjacentHTML('afterbegin', '<button>New</button> '));
  const after = await page.evaluate(readScreen);
  expect(find(after, 'Two').n).toBe(two);
  expect(find(after, 'New').n).toBeGreaterThan(two);
});

test('small, nameless and faint things are counted, and sound ones are not', async ({ page }) => {
  await see(page, `<p><button style="width:14px;height:14px;padding:0;font-size:9px">x</button><button style="width:14px;height:14px;padding:0;font-size:9px">y</button></p>
    <button><svg width="30" height="30"></svg></button><button aria-label="Close"><svg width="30" height="30"></svg></button><p style="color:#bbb">Faint words</p><p>Good words</p>`);
  const f = await page.evaluate(readFaults);
  expect(f.small.length).toBeGreaterThan(0);
  expect(f.unnamed).toHaveLength(1);
  expect(f.faint.map((x) => x.words)).toEqual(['Faint words']);
});
