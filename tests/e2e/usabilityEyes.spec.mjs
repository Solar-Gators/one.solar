/**
 * What a tester of the usability test is shown (tools/usability/screen.mjs): what somebody sees on the screen now, and nothing else.
 * Hidden words, words for screen readers, covered things and what is below the fold would tell them more than a person knows.
 */
import { expect, test } from '@playwright/test';
import { readFaults, readLayers, realCuts } from '../../tools/usability/faults.mjs';
import { openList, suggestions } from '../../tools/usability/hands.mjs';
import { clipCheck } from './fits.mjs';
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

const cuts = async (page) => realCuts(await page.evaluate(clipCheck), await page.evaluate(readLayers)).map((x) => `${x.kind}: ${x.text}`);
test('behind an open side bar, menu or window nothing counts as covered; without one it does', async ({ page }) => {
  const cover = (style) => see(page, `<button style="position:absolute;left:50px;top:200px">Behind</button>${style}`);
  await cover('<div style="position:fixed;inset:0;background:#0006"></div><nav style="position:fixed;left:0;top:0;width:200px;height:100%;background:#fff">Apps</nav>');
  expect(await cuts(page)).toEqual([]);
  await cover('<div role="menu" style="position:absolute;left:40px;top:180px;width:200px;height:90px;background:#fff">Choices</div>');
  expect(await cuts(page)).toEqual([]);
  await cover('<div style="position:absolute;left:40px;top:180px;width:200px;height:90px;background:#fff">A stray box</div>');
  expect(await cuts(page)).toEqual(['something lies over it: Behind']);
});
test('a row that slides sideways is right when something at its edge shows it, and a fault when nothing does', async ({ page }) => {
  const row = (width) => see(page, `<style>::-webkit-scrollbar{display:none}</style><div style="width:300px;display:flex;overflow-x:auto">${['Shelf one', 'Shelf two', 'Shelf three', 'Shelf four'].map((n) => `<button style="flex:none;width:${width}px">${n}</button>`).join('')}</div>`);
  await row(110);   // the third is cut in the middle of its name
  expect(await cuts(page)).toEqual([]);
  await row(150);   // two fit exactly: nobody would guess the others
  expect(await cuts(page)).toHaveLength(2);
});
test('a click on a drop-down in an open window tells what is in it, and leaves the window open', async ({ page }) => {
  await see(page, '<dialog><label>Division <select><option>Choose</option><option>Powertrain</option></select></label></dialog><script>window.esc = 0; addEventListener("keydown", () => { window.esc += 1; });</script>');
  await page.evaluate(() => document.querySelector('dialog').showModal());
  const list = find(await page.evaluate(readScreen), 'Division');
  expect(await openList(page, list.n)).toEqual(['Choose', 'Powertrain']);
  expect(await page.evaluate(() => [document.querySelector('dialog').open, window.esc])).toEqual([true, 0]);
});

test('a box that writes its own grey words shows them, and text that is only out of view isn\'t called empty', async ({ page }) => {
  const { text } = await see(page, `<style>.a:empty::before{content:attr(data-say)}</style><div class="a" contenteditable data-say="Add a comment" style="height:30px"></div>
    <div style="position:absolute;top:560px"><div class="b" contenteditable style="padding-top:60px">Long ago</div></div>`);
  expect(text).toContain('(empty, in grey: Add a comment)');
  expect(text).toContain('(what is in it is out of view, scroll to it)');
});

test('chips say which one is chosen, and the suggestions of a box are told', async ({ page }) => {
  const { text } = await see(page, `<style>input[type=radio]{position:absolute;opacity:0}label{cursor:pointer}</style><label><input type="radio" name="a" checked>Own money</label> <label><input type="radio" name="a">Team card</label>
    <input id="to" list="all"><datalist id="all"><option value="Travel"><option value="Battery Pack"></datalist>`);
  expect(text).toMatch(/round button "Own money" \(ticked\).*round button "Team card" \(not ticked\)/s);
  await page.fill('#to', 'batt');
  expect(await page.evaluate(suggestions)).toEqual(['Battery Pack']);
});

test('a link inside a sentence is one of its words', async ({ page }) => {
  const { text } = await see(page, '<p>Its work is in the <a href="#x">Battery Space</a>: 3 items.</p><nav><a href="#y">Home</a> <a href="#z">Help</a></nav>');
  expect(text).toContain('Its work is in the Battery Space: 3 items.');
  expect(text).toMatch(/link "Battery Space"/);
  expect(text).not.toMatch(/Home Help/);
});

test('a list that is always open shows its lines, and a tick box in a table says its column and row', async ({ page }) => {
  const { text } = await see(page, `<select size="4" aria-label="x"><option>BP-10 Weld<option>BP-11 Seal</select>
    <table><thead><tr><th></th><th>Inbox</th><th>Email</th></tr></thead><tbody><tr><td>Your request arrived</td><td>—</td><td><input type="checkbox" checked></td></tr></tbody></table>`);
  expect(text).toMatch(/list to choose from with "BP-10 Weld" \| "BP-11 Seal"/);
  expect(text).toContain('tick box "Email, Your request arrived" (ticked)');
});
