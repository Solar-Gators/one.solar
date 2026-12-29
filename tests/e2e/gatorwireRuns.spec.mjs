/**
 * GatorWire as a person uses it: what a click on each kind of thing shows, filling in facts, "Parts & wires", older
 * project files, two people at once, and the exports. All on a made-up project (tests/support/gatorwire-demo.mjs).
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { open, watch, atOnce } from './helpers.mjs';
import { busyProject, colorProject, demoProject } from '../support/gatorwire-demo.mjs';

const value = (v) => ({ state: 'VALUE', value: v });
const shape = (page, id) => page.locator(`.diagram-paper g[data-cell-id="cell-${id}"]`);
const click = (page, id) => (id.startsWith('L-') ? shape(page, id).locator('.diagram-hit').dispatchEvent('click') : shape(page, id).click());
const board = (page) => page.locator('.ce-board > section').evaluateAll((columns) => columns.map((c) => [...c.querySelectorAll('.ce-node-name')].map((n) => n.textContent)));
const side = (page, label) => page.locator('.gw-side').getByLabel(label, { exact: true });
const pins = (page) => page.getByRole('button', { name: 'Open pins and wires' }).click();
const close = async (page) => {
  const back = page.getByRole('button', { name: 'Back to the drawing' });
  if (await back.count()) await back.click();
  await page.locator('.gw-close').click();
};
/** What's lit up on the drawing. */
const lit = (page) => page.evaluate(() => {
  const ids = (css) => [...document.querySelectorAll(`.architecture-svg ${css}`)].map((g) => g.dataset.cellId.slice(5)).sort();
  return { lines: ids('.gw-line'), nodes: ids('.diagram-cell:not(.gw-off):not(.gw-line):not(.gw-zone)'), picked: ids('.gw-picked') };
});
/** What's wrong on a board: wires over a box they don't touch, and numbers on a box or on each other. */
const mess = (page) => page.evaluate(() => {
  const out = [];
  const boxes = [...document.querySelectorAll('.ce-board .ce-node[data-node], #board .card[data-node]')].map((b) => ({ name: b.dataset.node, r: b.getBoundingClientRect() }));
  for (const path of document.querySelectorAll('.ce-line-wire, #board path.wire')) {
    const to = path.getScreenCTM(), long = path.getTotalLength();
    for (let i = 0; i <= 80; i++) {
      const p = path.getPointAtLength(long * i / 80).matrixTransform(to);
      const hit = boxes.find(({ r }) => p.x > r.left + 14 && p.x < r.right - 14 && p.y > r.top + 1 && p.y < r.bottom - 1); // its own pins are within 14 of the edge
      if (hit) { out.push(`wire over ${hit.name}`); break; }
    }
  }
  const numbers = [...document.querySelectorAll('.gw-number, #board .line text')].map((t) => ({ name: t.textContent, r: t.getBoundingClientRect() }));
  const meet = (a, b) => a.left + 3 < b.right && b.left + 3 < a.right && a.top + 3 < b.bottom && b.top + 3 < a.bottom;
  numbers.forEach((a, i) => {
    for (const b of boxes) if (meet(a.r, b.r)) out.push(`${a.name} on ${b.name}`);
    for (const b of numbers.slice(i + 1)) if (meet(a.r, b.r)) out.push(`${a.name} on ${b.name}`);
  });
  return numbers.length ? out : ['no numbers'];
});
const draft = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('gatorwire:workspace:draft')).dataset);

async function openFile(page, project, name) {
  await page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.locator('.diagram-paper').getByText(name, { exact: true })).toBeVisible();
}
async function start(page, project = demoProject(), first = 'J-001') {
  const problems = await watch(page);
  page.on('dialog', (d) => d.accept());
  await page.addInitScript(() => localStorage.setItem('gatorwire:details', 'open'));   // the boxes to fill in: unfolded
  await open(page, '/gatorwire/', '.studio-shell');
  await page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(shape(page, first)).toBeVisible();
  return problems;
}
async function download(page, name) {
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('button', { name: 'Export' }).click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.menu-popover button', { hasText: name }).click()]);
  return readFileSync(await file.path(), 'utf8');
}

test('clicking a connector shows item, connector, item; each run can be picked; nothing errors', async ({ page }) => {
  const problems = await start(page);
  await click(page, 'J-001');
  await pins(page);
  await expect(page.getByRole('dialog', { name: 'Connector: Battery plug' })).toBeVisible();
  expect(await board(page)).toEqual([['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Motor controller', 'Dash']]);
  await page.getByRole('button', { name: /^Battery → Motor controller/ }).click();
  await expect.poll(() => board(page)).toEqual([['Battery'], ['Battery plug'], ['Motor controller']]);
  await close(page);

  await click(page, 'J-002'); // through two connectors
  await pins(page);
  expect(await board(page)).toEqual([['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Dash']]);
  await close(page);
  await click(page, 'JX-001'); // a splice: every end
  await pins(page);
  expect(await board(page)).toEqual([['Dash'], ['Lights splice'], ['Left light', 'Right light']]);
  await page.keyboard.press('Escape'); // back to the panel, then closed
  await expect(page.locator('.gw-dock')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  await click(page, 'L-0002'); // a line on the drawing: the item at each end
  await pins(page);
  expect(await board(page)).toEqual([['Battery'], ['Battery plug'], ['Motor controller']]);
  await close(page);
  expect(problems).toEqual([]);
});

test('an end that is not connected is said plainly, and can be connected right there', async ({ page }) => {
  await start(page);
  await click(page, 'J-004');
  await pins(page);
  expect(await board(page)).toEqual([['Horn'], ['Spare plug'], []]);
  await expect(page.locator('.gw-say')).toHaveText('Spare plug, pin 1: only one side is connected so far.');
  await expect(page.getByText('Not connected yet. Choose what this end goes to.')).toBeVisible();
  await close(page);

  await click(page, 'J-003');
  await pins(page);
  await expect(page.locator('.gw-say')).toContainText('line to Fan, but no wire is recorded on it yet');
  await page.locator('[data-node="J-003"] [data-contact="1"]').click();
  await page.locator('[data-node="C-005"] [data-contact="+"]').click();
  await expect(page.locator('.gw-say')).toHaveCount(0);
  await expect(page.locator('.gw-facts-head')).toContainText('W-016'); // the new wire's details are open, ready to fill in
  await expect(page.locator('.gw-facts-head')).toContainText('Fan plug: 1 → Fan: +');
});

test('the run lights up on the drawing, beside the panel; empty space closes it', async ({ page }) => {
  const problems = await start(page);
  await click(page, 'J-001');
  const panel = page.getByRole('complementary', { name: 'Connector: Battery plug' });
  await expect(panel).toBeVisible();
  expect(await lit(page)).toEqual({ lines: ['L-0001', 'L-0002', 'L-0003', 'L-0004'], nodes: ['C-001', 'C-002', 'C-003', 'J-001', 'J-002'], picked: ['J-001'] });
  const [beside, drawing] = [await panel.boundingBox(), await page.locator('.diagram-scroll').boundingBox()];
  expect(drawing.x + drawing.width).toBeLessThanOrEqual(beside.x + 1);

  // Where each pin goes comes first, with the wire on each side of it.
  await expect(panel.locator('.gw-pins dl > div')).toHaveCount(4);
  await expect(panel.locator('.gw-pins dl > div').nth(2)).toHaveText('3Battery: CAN H → Dash: CAN HW-005 to Battery, W-006 to Bulkhead plug');
  await panel.getByLabel('Which run to show').selectOption({ label: 'Battery → Motor controller (4 wires)' });
  expect((await lit(page)).lines).toEqual(['L-0001', 'L-0002']);
  await expect(panel.locator('.gw-pins dl > div')).toHaveCount(2);
  await panel.getByLabel('Which run to show').selectOption('');
  await panel.locator('.gw-wire', { hasText: 'W-006' }).click(); // one wire: its own run, end to end
  await expect.poll(async () => (await lit(page)).lines).toEqual(['L-0001', 'L-0003', 'L-0004']);
  await expect(panel.locator('.gw-facts-head')).toContainText('W-006');
  await panel.getByRole('button', { name: '← Battery plug' }).click();
  await expect(panel.locator('.gw-pins')).toBeVisible();
  // The boxes to fill in are folded, with what's missing beside them, and stay the way they were left.
  await expect(panel.locator('summary')).toHaveText('Detailstype and part number missing');
  await panel.locator('summary').click();
  await expect(side(page, 'Maker')).toBeHidden();
  await click(page, 'J-004');
  await expect(page.locator('.gw-pins')).toHaveText('1Horn: 1 → not connected yetW-015 to HornNothing on pin 2.');
  await expect(side(page, 'Maker')).toBeHidden();

  await click(page, 'JX-001'); // straight to another thing
  await expect(page.getByRole('complementary', { name: 'Splice: Lights splice' })).toBeVisible();
  await page.locator('.diagram-scroll').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  await expect(page.locator('.gw-off, .gw-line, .gw-picked')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('no wire crosses a box it is not connected to, also after a box is dragged; pointing at a wire brings its run forward', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const problems = await start(page);
  await click(page, 'J-001');
  await pins(page);
  await expect(page.locator('.gw-number')).toHaveCount(10);
  expect(await mess(page)).toEqual([]);
  const heightOf = (id) => page.locator(`.ce-board [data-node="${id}"]`).evaluate((n) => n.getBoundingClientRect().top);
  expect(await heightOf('J-002')).toBeGreaterThan(await heightOf('C-002') + 100); // Motor controller's wires have the way to themselves, above

  await page.locator('.ce-line-hit').nth(4).dispatchEvent('pointerover'); // W-005
  await expect(page.locator('.gw-front')).toHaveCount(3);
  expect((await page.locator('.gw-number.on').allTextContents()).sort()).toEqual(['W-005', 'W-006', 'W-007']);

  const grip = page.locator('[data-node="C-003"] .ce-grip').first(); // Dash, dragged above Motor controller
  const [from, to] = [await grip.boundingBox(), await page.locator('.ce-board [data-node="C-002"]').boundingBox()];
  await page.mouse.move(from.x + 4, from.y + 4);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await board(page))[3]).toEqual(['Dash', 'Motor controller']);
  await expect.poll(() => mess(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('that also holds on busy drawings: 3 to 6 runs, splices, plugs passed by, pins mixed up', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  let problems = null;
  for (const [runs, seed] of [[3, 1], [4, 2], [5, 7], [6, 9]]) {
    if (!problems) problems = await start(page, busyProject(runs, seed), 'J-200');
    else await openFile(page, busyProject(runs, seed), `Right ${runs - 1}`);
    await click(page, 'J-200');
    await pins(page);
    await expect(page.locator('.gw-number').first()).toBeVisible();
    await expect.poll(() => mess(page), `${runs} runs`).toEqual([]);
    await close(page);
  }
  expect(problems).toEqual([]);
});

test('what was clicked stays in sight when the panel opens, also on a phone', async ({ page }) => {
  await start(page);
  const inSight = (id) => page.evaluate((cell) => {
    const [r, v, panel] = [`.diagram-paper g[data-cell-id="${cell}"]`, '.diagram-scroll', '.gw-dock'].map((css) => document.querySelector(css).getBoundingClientRect());
    const under = innerWidth <= 640 ? panel.top : innerHeight;
    return r.left >= v.left && r.right <= v.right && r.top >= Math.max(0, v.top) && r.bottom <= Math.min(v.bottom, under);
  }, `cell-${id}`);
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  await click(page, 'C-007'); // at the right edge, where the panel goes
  await expect(page.locator('.gw-dock')).toBeVisible();
  await expect.poll(() => inSight('C-007')).toBe(true);
  await close(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await click(page, 'J-004');
  await expect(page.locator('.gw-dock')).toBeVisible();
  await expect.poll(() => inSight('J-004')).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the search box goes to a part, a pin or a wire', async ({ page }) => {
  await start(page);
  const find = page.getByRole('combobox', { name: 'Find a part, pin or wire' });
  await find.fill('right l');
  await expect(page.getByRole('option').first()).toContainText('Right light');
  await find.press('Enter');
  await expect(page.getByRole('complementary', { name: 'Item: Right light' })).toBeVisible();
  await expect(page.locator('.zoom-controls span')).toHaveText('120%');

  await find.fill('W-009'); // a wire on a line of the drawing
  await page.getByRole('option').first().click();
  await expect(page.locator('.gw-facts-head')).toContainText('Battery plug: 4 → Bulkhead plug: 2');
  await expect.poll(async () => (await lit(page)).lines).toEqual(['L-0001', 'L-0003', 'L-0004']);

  await find.fill('can h');
  await expect(page.getByRole('option').first()).toContainText('on Battery');
  await find.press('Enter');
  await expect(page.locator('.gw-facts-head')).toContainText('Battery: CAN H → Battery plug: 3');
  await find.fill('nothing like this');
  await expect(page.getByText('Nothing by that name.')).toBeVisible();
  await find.press('Escape'); // closes the list, not the panel
  await expect(page.locator('.gw-dock')).toBeVisible();
});

test('without a drawing there are buttons to begin with', async ({ page }) => {
  await open(page, '/gatorwire/', '.studio-shell');
  const empty = page.locator('.gw-empty-page');
  await expect(empty).toContainText('No drawing yet');
  await expect(page.locator('.diagram-paper, .zoom-controls').first()).toBeHidden();
  const [drawing] = await Promise.all([page.waitForEvent('filechooser'), empty.getByRole('button', { name: 'Upload a drawing' }).click()]);
  expect(await drawing.element().getAttribute('accept')).toContain('.drawio');
  const [file] = await Promise.all([page.waitForEvent('filechooser'), empty.getByRole('button', { name: 'Open it' }).click()]);
  await file.setFiles({ name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(demoProject())) });
  await expect(shape(page, 'J-001')).toBeVisible();
  await expect(empty).toHaveCount(0);
});

const how = (page) => page.getByRole('button', { name: 'How this works' });
const card = (page) => page.getByRole('region', { name: 'How this works' });
/** The words of each row in the card, without the ones for screen readers. */
const legend = (page) => card(page).locator('li').evaluateAll((all) => all.map((li) => li.querySelector('.gw-sr')?.nextSibling.textContent ?? li.textContent));

test('"How this works" shows the legend of the drawing that is open, also on a phone, and never covers the zoom buttons', async ({ page }) => {
  await start(page, colorProject());
  await how(page).click();
  const words = await legend(page);
  expect(words[0]).toMatch(/^A part, such as/);
  expect(words.slice(1)).toEqual(['Also a part: Horn', 'A connector, where it unplugs', 'A box with parts inside: Rear box', 'Green: Control <5 V', 'Light Blue: CAN',
    'Black: HV−, or Dark Grey: Ground (the same color on this drawing)', 'Purple: Lights', 'Pink line: no name yet. Only people who can edit see this.']);
  await expect(card(page)).toContainText('Double click a wire or a box to open its pins and wires');
  // Drawn as on the drawing: the dotted edge of a connector, the thick one of a box.
  await expect(card(page).locator('li', { hasText: 'A connector' }).locator('rect').last()).toHaveAttribute('stroke-dasharray', '2 4');
  await expect(card(page).locator('li', { hasText: 'A box with' }).locator('rect').last()).toHaveAttribute('stroke-width', '4');
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 780 }, { width: 700, height: 420 }]) {
    await page.setViewportSize(size);
    await how(page).click();
    await expect(card(page)).toBeInViewport({ ratio: 1 });
    // Nothing at the top of the page lies over it.
    expect(await card(page).evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + 30, r.y + 8)); })).toBe(true);
    const [c, z] = [await card(page).boundingBox(), await page.locator('.zoom-controls').boundingBox()];
    expect(c.y + c.height).toBeLessThanOrEqual(z.y);
    await page.keyboard.press('Escape');
  }
  // Another drawing, another legend: this one has a splice, and no colors.
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFile(page, demoProject(), 'Lights splice');
  await how(page).click();
  await expect(card(page)).toContainText('A splice, where wires join for good');
  await expect(card(page)).not.toContainText('CAN');
});

test('the legend can be edited: words, hiding, order, a new row, undo, and back to automatic; it is saved with the project', async ({ page }) => {
  const problems = await start(page, colorProject());
  await how(page).click();
  await card(page).getByRole('button', { name: 'Edit legend' }).click();
  const saved = async () => (await draft(page)).project.legend;
  await card(page).getByLabel('Words for: Pink line').fill('Brake <b>light</b>');
  await page.keyboard.press('Enter');
  await expect.poll(saved).toEqual({ rows: [{ id: 'line-ff00aa', words: 'Brake <b>light</b>' }] });
  await card(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(saved).toBeUndefined();
  await card(page).getByLabel('Words for: Pink line').fill('Brake <b>light</b>');
  await card(page).getByRole('button', { name: 'Hide: Purple: Lights' }).click();
  // With the keyboard: the cursor goes along with the row, and stays at the end.
  const up = card(page).getByRole('button', { name: 'Move up: Brake' });
  await up.focus();
  for (let i = 0; i < 9; i++) { await page.keyboard.press('Enter'); await expect(up).toBeFocused(); }
  await expect(card(page).locator('ol li').first().locator('input')).toHaveValue('Brake <b>light</b>');
  await expect(card(page).getByRole('status')).toHaveText('Moved up. Now 1 of 9.');
  // Escape puts back what's being typed; once more leaves the editor, once more the card.
  await card(page).getByLabel('Words for: Green line').fill('oops');
  await page.keyboard.press('Escape');
  await expect(card(page).getByLabel('Words for: Green line')).toHaveValue('Green: Control <5 V');

  await card(page).getByRole('button', { name: 'Add a row' }).click();
  await expect(card(page).getByLabel('What it means')).toBeFocused();
  await page.keyboard.type('Spare wire');
  await card(page).getByLabel('Color', { exact: true }).fill('#7a5a10');
  await card(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(card(page).getByRole('button', { name: 'Add a row' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card(page).getByRole('button', { name: 'Edit legend' })).toBeFocused();
  const now = await legend(page);
  expect(now[0]).toBe('Brake <b>light</b>');
  expect(now.at(-1)).toBe('Spare wire');
  expect(now).not.toContain('Purple: Lights');
  await page.keyboard.press('Escape');
  await expect(how(page)).toBeFocused();

  // It goes with the file, and comes back after opening the page again. The read-only page has the same.
  await page.getByRole('button', { name: 'File' }).click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save file' }).click()]);
  expect(JSON.parse(readFileSync(await file.path(), 'utf8')).dataset.project.legend.rows).toHaveLength(3);
  await page.keyboard.press('Escape');
  const html = await download(page, 'Read-only page');
  expect(html).toContain('Brake &lt;b&gt;light');
  expect(html).not.toContain('Purple: Lights');
  await page.reload();
  await how(page).click();
  expect(await legend(page)).toEqual(now);
  await card(page).getByRole('button', { name: 'Edit legend' }).click();
  await card(page).getByRole('button', { name: 'Back to the automatic legend' }).click();
  await expect.poll(saved).toBeUndefined();
  await expect(card(page).getByLabel('Words for: Pink line')).toHaveValue('');
  expect(problems).toEqual([]);
});

/** Part of the way along a line of the drawing, on the screen. */
const onLine = (page, id, part = 0.5) => shape(page, id).locator('.diagram-hit').evaluate((el, t) => {
  const p = el.getPointAtLength(el.getTotalLength() * t).matrixTransform(el.getScreenCTM());
  return [p.x, p.y];
}, part);
const view = (page) => page.evaluate(() => { const s = document.querySelector('.diagram-scroll'); return [Math.round(s.scrollLeft), Math.round(s.scrollTop), document.querySelector('.zoom-controls span').textContent, Math.round(scrollY)]; });
const full = (page) => page.locator('.gw-shell:not(.gw-dock):not(.gw-table)');
/** Two slow clicks: the panel is already there at the second. 400 ms apart by the page's clock, however long a busy computer takes to show the panel in between. */
const slowDouble = async (page, x, y) => {
  await page.evaluate(() => { window.__stamp = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp'); window.__at = 1000; Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: () => window.__at }); });
  await page.mouse.click(x, y);
  await page.locator('.gw-dock').waitFor({ state: 'attached' });
  await page.evaluate(() => { window.__at = 1400; });
  await page.mouse.down();
  await page.mouse.up();
  await page.evaluate(() => Object.defineProperty(Event.prototype, 'timeStamp', window.__stamp));
};

test('a double click on a wire opens its pins and wires at once, with every wire on that line, and closing it changes nothing on the drawing', async ({ page }) => {
  const problems = await start(page);
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.locator('.diagram-scroll').evaluate((s) => { s.scrollLeft = 120; s.scrollTop = 40; });
  const before = await view(page);
  await page.evaluate(() => { window.__docks = 0; new MutationObserver(() => { if (document.querySelector('.gw-dock')) window.__docks++; }).observe(document.body, { childList: true, subtree: true }); });

  const at = await onLine(page, 'L-0001', 0.6);
  await atOnce(page, () => page.mouse.dblclick(at[0], at[1] + 4));   // a little beside the thin line
  await expect(full(page)).toBeVisible();
  expect(await page.evaluate(() => window.__docks)).toBe(0);   // the panel never flashed up
  await expect(page.locator('.gw-number')).not.toHaveCount(0);
  const numbers = await page.locator('.gw-number').evaluateAll((all) => all.map((t) => t.dataset.wire));
  for (const wire of ['W-001', 'W-003', 'W-005', 'W-008']) expect(numbers).toContain(wire);
  const picked = await page.locator('.gw-choices button[aria-pressed="true"]').allTextContents();   // each with the rest of its run
  for (const wire of ['W-001', 'W-003', 'W-005', 'W-008']) expect(picked).toContain(wire);
  await expect(page.locator('.gw-number[data-wire="W-001"]')).toBeInViewport();
  await page.getByRole('button', { name: 'Back to the drawing' }).click();
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  await expect.poll(() => view(page)).toEqual(before);

  // One wire on the line, two slow clicks (the panel is already there), and Escape: the same.
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const fitted = await view(page);
  const [x, y] = await onLine(page, 'L-0008');
  await slowDouble(page, x, y);
  await expect(full(page)).toBeVisible();
  await expect(page.locator('.gw-facts-head')).toContainText('W-014');
  await page.keyboard.press('Escape');
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  await expect.poll(() => view(page)).toEqual(fitted);

  // A single click still opens the panel, and Enter then does what the double click does.
  await page.waitForTimeout(600);
  await page.mouse.click(x, y);
  await expect(page.locator('.gw-line').first()).toBeAttached();   // lit up before the panel comes
  await expect(page.locator('.gw-dock')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(full(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(full(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.gw-dock')).toBeVisible();
  // Two clicks on two different things are two clicks.
  const [bx, by] = await onLine(page, 'L-0001', 0.6);
  await page.mouse.click(bx, by);
  await shape(page, 'C-001').click();
  await page.waitForTimeout(500);
  await expect(page.locator('.gw-dock .gw-title strong')).toHaveText('Battery');
  expect(problems).toEqual([]);
});

test('a double click on an item, a connector or a splice opens its pins and wires too, and a single click still opens the panel', async ({ page }) => {
  const problems = await start(page);
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  const before = await view(page);
  await page.evaluate(() => { window.__docks = 0; new MutationObserver(() => { if (document.querySelector('.gw-dock')) window.__docks++; }).observe(document.body, { childList: true, subtree: true }); });
  const things = await page.evaluate(() => ['C-001', 'J-001', 'JX-001'].filter((id) => document.querySelector(`.diagram-paper g[data-cell-id="cell-${id}"]`)));
  expect(things).toHaveLength(3);
  const middle = (id) => shape(page, id).evaluate((el) => { el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  for (const id of things) {
    const at = await middle(id);
    const was = await view(page);
    await atOnce(page, () => page.mouse.dblclick(...at));
    await expect(full(page)).toBeVisible();
    await expect(page.locator(`.ce-board .ce-node[data-node="${id}"]`)).toBeVisible();   // the board, not the list
    await expect(page.getByRole('button', { name: 'Pins and wires', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.__docks)).toBe(0);   // the panel never flashed up
    await page.getByRole('button', { name: 'Back to the drawing' }).click();
    await expect(page.locator('.gw-shell')).toHaveCount(0);
    await expect.poll(() => view(page)).toEqual(was);
    await page.waitForTimeout(600);
  }
  expect(before[2]).toBe((await view(page))[2]);

  // Two slow clicks: the panel is already there. Then one click, and Enter does the same.
  const [x, y] = await middle('C-001');
  await slowDouble(page, x, y);
  await expect(full(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.mouse.click(...await middle('C-001'));
  await expect(page.locator('.gw-dock .gw-title strong')).toHaveText('Battery');
  await page.waitForTimeout(600);
  await expect(full(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(full(page)).toBeVisible();
  await expect(page.locator('.ce-board .ce-node[data-node="C-001"]')).toBeVisible();
  expect(problems).toEqual([]);
});

test.describe('by touch', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('a double tap on a wire opens its pins and wires without zooming the page; a single tap opens the panel', async ({ page }) => {
    await start(page);
    const before = await view(page);
    const at = await onLine(page, 'L-0002');
    await atOnce(page, async () => {
      await page.touchscreen.tap(at[0] + 3, at[1] + 6);
      await page.touchscreen.tap(at[0] - 3, at[1] + 4);
    });
    await expect(full(page)).toBeVisible();
    await expect(page.locator('.gw-number[data-wire="W-002"]')).toBeInViewport();
    expect(await page.evaluate(() => visualViewport.scale)).toBe(1);
    expect(await page.locator('.diagram-scroll').evaluate((el) => getComputedStyle(el).touchAction)).toBe('manipulation');
    await page.getByRole('button', { name: 'Back to the drawing' }).tap();
    await expect(page.locator('.gw-shell')).toHaveCount(0);
    await expect.poll(() => view(page)).toEqual(before);
    await page.waitForTimeout(600);
    await page.touchscreen.tap(...await onLine(page, 'L-0002'));
    await expect(page.locator('.gw-dock')).toBeVisible();
    await page.locator('.gw-close').tap();
    await page.waitForTimeout(600);
    const box = await shape(page, 'C-001').boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await atOnce(page, async () => {
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x + 3, y - 2);
    });
    await expect(full(page)).toBeVisible();
    await expect(page.locator('.ce-board .ce-node[data-node="C-001"]')).toBeInViewport();
  });
});

test('the keyboard: boxes on the drawing, the search box, and Tab stays inside Parts & wires', async ({ page }) => {
  await start(page);
  const at = () => page.evaluate(() => { const e = document.activeElement; return e.getAttribute('aria-label') ?? e.className; });
  // One Tab stop on the drawing; arrows go from box to box; Enter opens, Esc goes back to the box.
  await expect(page.locator('.diagram-paper g[tabindex="0"]')).toHaveCount(1);
  await page.locator('.diagram-paper g[tabindex="0"]').focus();
  const seen = new Set();
  const boxes = await page.locator('.diagram-paper g[role="button"]').count();
  for (let i = 0; i < boxes; i++) { seen.add(await at()); await page.keyboard.press('ArrowRight'); }
  expect(seen.size).toBe(boxes);
  expect([...seen]).toContain('Lights splice, splice');
  while (await at() !== 'Bulkhead plug, connector') await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.locator('.gw-dock .gw-title')).toContainText('Bulkhead plug');
  expect(await at()).toBe('Connector: Bulkhead plug');
  await page.locator('.gw-dock').getByRole('button', { name: 'W-006' }).press('Enter');   // the button goes away; the cursor doesn't
  expect(await page.evaluate(() => !!document.activeElement.closest('.gw-dock'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(at).toBe('Bulkhead plug, connector');

  // After a search result the cursor is in the panel it opened.
  await page.getByRole('combobox', { name: 'Find a part, pin or wire' }).fill('dash');
  await page.keyboard.press('Enter');
  await expect.poll(at).toBe('Item: Dash');
  await page.keyboard.press('Escape');

  const opener = page.getByRole('button', { name: /Parts & wires/ });
  await opener.focus();
  await page.keyboard.press('Enter');
  const inside = () => page.evaluate(() => !!document.activeElement.closest('.gw-table'));
  await expect.poll(inside).toBe(true);
  await page.keyboard.press('Shift+Tab');   // from the start, backwards: the far end of the window
  expect(await inside()).toBe(true);
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); expect(await inside()).toBe(true); }
  await page.keyboard.press('Escape');
  await expect(page.locator('.gw-table')).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('files are under one button, and Clear all asks first', async ({ page }) => {
  await start(page);
  const asked = [];
  page.removeAllListeners('dialog');
  page.on('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await expect(page.getByRole('button', { name: 'Clear all' })).toHaveCount(0);
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('button', { name: 'Clear all' }).click();
  expect(asked.length).toBe(1);
  await expect(shape(page, 'J-001')).toBeVisible(); // said no: still there
  await expect(page.locator('.gw-file .menu-popover')).toHaveCount(0);
});

test('the drawing has the room: the zoom buttons float, and on a phone the files are in "•••"', async ({ page }) => {
  await start(page);
  const more = page.getByRole('button', { name: 'Project actions' });
  const menus = page.locator('.menu-popover');
  const [bar, drawing] = [await page.locator('.topbar').boundingBox(), await page.locator('.diagram-scroll').boundingBox()];
  expect(Math.abs(bar.y + bar.height - drawing.y)).toBeLessThan(45);   // nothing between them (a message may show for a moment)
  await more.click();
  await expect(menus).toBeVisible();
  await expect(menus.getByText('Save file')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(menus).toHaveCount(0);
  await more.click();
  await page.getByRole('button', { name: 'File' }).click();   // one menu at a time
  await expect(menus).toHaveCount(1);
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 390, height: 780 });
  const top = (css) => page.locator(css).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const oneLine = async () => new Set([await top('.gwt-car'), await top('.gwt-state'), await top('.menu-button')]).size;
  for (const width of [340, 360, 390]) {   // also with wider letters than this computer's
    await page.setViewportSize({ width, height: 780 });
    expect(await oneLine(), `${width} wide`).toBe(1);
    const wide = await page.addStyleTag({ content: '.topbar * { letter-spacing: 1.4px !important; }' });
    expect(await oneLine(), `${width} wide, wide letters`).toBe(1);
    await wide.evaluate((el) => el.remove());
  }
  expect(await top('.gw-find')).toBe(await top('.gw-table-button'));
  await expect(page.locator('.gw-file')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await more.click();
  await expect(menus.getByRole('button', { name: 'Edit drawing' })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent('download'), menus.getByRole('button', { name: 'Save file' }).click()]);
  expect(file.suggestedFilename()).toMatch(/\.json$/);
  await expect(menus).toHaveCount(0);
});

test('clicking an item lists its connections', async ({ page }) => {
  await start(page);
  await click(page, 'C-001');
  await page.getByRole('button', { name: 'Open the list' }).click();
  await expect(page.locator('.gw-list section')).toHaveCount(2);
  await expect(page.locator('.gw-list section').first()).toContainText('Motor controllerthrough Battery plug');
  await expect(page.locator('.gw-list tr').nth(2)).toContainText('CAN HDash: CAN H');
  await page.locator('.gw-list section').nth(1).getByRole('button', { name: 'Show pins' }).click();
  expect(await board(page)).toEqual([['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Dash']]);
  await close(page);
  await click(page, 'C-005'); // Fan: only drawn
  await page.getByRole('button', { name: 'Open the list' }).click();
  await expect(page.locator('.gw-list')).toContainText('Nothing on pins +, -.');
  await page.getByRole('button', { name: 'Join the pins' }).click();
  expect(await board(page)).toEqual([['Fan'], ['Fan plug']]);
});

test('facts are saved as you go, on one thing or several wires at once, and can be undone', async ({ page }) => {
  await start(page);
  await click(page, 'J-001');
  await side(page, 'Connector type').fill('Deutsch DT');
  await side(page, 'Part number').fill('DT06-4S');
  await side(page, 'Link').fill('javascript:alert(1)');
  await side(page, 'Notes').fill('Grease it');
  await expect(page.getByText("That doesn't look like a web link.")).toBeVisible();
  await side(page, 'Link').fill('example.com/dt06');
  await side(page, 'Link').press('Enter');
  await expect(page.getByRole('link', { name: 'Open ↗' })).toHaveAttribute('href', 'https://example.com/dt06');
  await pins(page);
  await expect(page.locator('[data-node="J-001"] .gw-card-facts')).toHaveText('Deutsch DT · DT06-4S');

  await page.getByRole('button', { name: /^Battery → Motor controller/ }).click();
  await page.locator('.ce-line-hit').first().dispatchEvent('click');
  await page.getByRole('button', { name: 'All 4' }).click();
  await side(page, 'Gauge').selectOption({ label: '12 AWG' });
  await side(page, 'Color red').click();
  await side(page, 'Length').fill('35 cm');
  await side(page, 'Length').press('Enter');
  await expect(side(page, 'Length')).toHaveValue('350');
  let ds = await draft(page);
  for (const s of ds.segments.slice(0, 4)) expect([s.overrides.gauge, s.overrides.color, s.length_mm]).toEqual([value('12'), value('red'), value(350)]);
  expect(ds.segments[4].overrides).toBeUndefined();
  expect(ds.connectors[0]).toMatchObject({ link: 'example.com/dt06', notes: 'Grease it', overrides: { family: value('Deutsch DT'), mpn: value('DT06-4S') } });

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(side(page, 'Length')).toHaveValue('');
  ds = await draft(page);
  expect(ds.segments[0].overrides.gauge).toEqual(value('12')); // only the last change went

  // Closing while still typing keeps what was typed.
  await side(page, 'Wire type').fill('TXL');
  await page.keyboard.press('Tab');
  await close(page);
  await click(page, 'C-001');
  await side(page, 'Part name').fill('Pack');
  await page.locator('.diagram-scroll').click({ position: { x: 5, y: 5 } }); // empty space on the drawing
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  await expect.poll(async () => (await draft(page)).components[0].part_name).toBe('Pack');
});

test('"Parts & wires" lists what is missing and sets it on several at once, with the last gauge one click away', async ({ page }) => {
  const problems = await start(page);
  await expect(page.locator('.gw-count')).toHaveText('27');
  await page.getByRole('button', { name: /Parts & wires/ }).click();
  await expect(page.locator('.gw-rows tbody tr')).toHaveCount(15);
  await page.locator('.gw-table').getByRole('searchbox').fill('splice');
  await page.getByLabel('Choose all shown').check();
  await side(page, 'Gauge').selectOption({ label: '18 AWG' });
  await expect(page.locator('.gw-rows tbody tr', { hasText: '18 AWG' })).toHaveCount(3);
  await page.locator('.gw-table').getByRole('searchbox').fill('horn');
  await page.getByRole('button', { name: 'W-015' }).click();
  await side(page, 'Color blue').click();
  await side(page, 'Length').fill('2 m');
  await page.getByRole('button', { name: 'Use 18 AWG' }).click();
  await expect(page.locator('.gw-rows tbody tr', { hasText: 'W-015' })).toContainText('18 AWGblue2000 mm');
  await close(page);
  await expect(page.locator('.gw-count')).toHaveText('26');
  expect(problems).toEqual([]);
});

test('wire after wire without the mouse: the cursor starts in the first empty box, stays put, and Enter goes to the next', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: /Parts & wires/ }).click();
  await page.locator('.gw-rows tbody tr').nth(1).click();
  const at = page.locator('.gw-facts-head strong');
  await expect(side(page, 'Gauge')).toBeFocused();
  await side(page, 'Gauge').selectOption({ label: '6 AWG' });
  await expect(side(page, 'Gauge')).toBeFocused();
  await page.keyboard.press('Tab');           // one stop for all the colors
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(side(page, 'Color red')).toBeFocused();
  await side(page, 'Length').fill('abc');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');         // can't be read: it says so and stays
  await expect(page.locator('.gw-side .gw-bad')).toContainText('That was not saved.');
  await page.getByRole('button', { name: 'Next wire' }).click();
  await expect(side(page, 'Length')).toBeFocused();
  await expect(at).toHaveText('W-002');
  await side(page, 'Length').fill('35 cm');
  await page.keyboard.press('Enter');
  await expect(at).toHaveText('W-003');       // W-002 is done, and off the list
  await expect(side(page, 'Gauge')).toBeFocused();
  await page.getByRole('button', { name: 'Use 6 AWG' }).click();   // the button goes, the cursor doesn't
  await expect(side(page, 'Gauge')).toBeFocused();
  await expect(side(page, 'Gauge')).toHaveValue('=6');
  const ds = await draft(page);
  expect([ds.segments[1].overrides, ds.segments[1].length_mm]).toEqual([{ gauge: value('6'), color: value('red') }, value(350)]);
  expect(ds.segments[2].length_mm).toBeUndefined();

  await page.locator('.gw-switch').getByRole('button', { name: 'Connectors' }).click();
  await page.locator('.gw-rows tbody tr').last().click();
  await expect(side(page, 'Connector type')).toBeFocused();
  await side(page, 'Part number').fill('DT04-2P');
  await page.keyboard.press('Enter');         // the last one: done
  await expect(page.locator('.gw-table').getByRole('searchbox')).toBeFocused();
  expect((await draft(page)).connectors.at(-1).overrides.mpn).toEqual(value('DT04-2P'));
});

test('"Parts & wires" on a phone: two lines a wire, and the list has the whole screen until one is opened', async ({ page }) => {
  await start(page);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.getByRole('button', { name: /Parts & wires/ }).click();
  const row = page.locator('.gw-rows tbody tr');
  await expect(row.first()).toHaveText(/Battery plug: 1 → Battery: \+W-001Nothing filled in yet$/);
  await expect(page.locator('.gw-table .gw-side')).toBeHidden();
  expect(await row.evaluateAll((all) => all.filter((r) => r.getBoundingClientRect().bottom <= innerHeight).length)).toBeGreaterThanOrEqual(8);
  expect(await page.evaluate(() => { const r = document.querySelector('.gw-rows'); return r.scrollWidth - r.clientWidth; })).toBe(0);
  await row.nth(1).locator('.gw-two').click();
  await side(page, 'Gauge').selectOption({ label: '6 AWG' });
  await expect(row.nth(1)).toHaveText(/W-0026 AWG · colou?r, length missing$/);
  await row.nth(1).locator('.gw-two').click();   // again: the list is back
  await expect(page.locator('.gw-table .gw-side')).toBeHidden();
  await page.getByLabel('All', { exact: true }).check();
  await expect(page.locator('.gw-facts-head')).toContainText('15 chosen');
});

test('an older project file opens unchanged, and saving it gives back everything that was in it', async ({ page }) => {
  const old = demoProject((ds) => {
    Object.assign(ds.segments[0], { overrides: { gauge: value('22 AWG'), color: value('#aa0000'), ampacity_a: value(5) }, length_mm: { state: 'TBD' }, provenance: { source: 'sheet' }, notes: 'old note' });
    ds.connectors[0].something_newer = { kept: true };
  });
  await start(page, old);
  await click(page, 'J-001');
  await page.locator('.gw-wire', { hasText: 'W-001' }).click();
  await expect(side(page, 'Gauge')).toHaveValue('=22');
  await expect(side(page, 'Notes')).toHaveValue('old note');
  await close(page);
  await page.getByRole('button', { name: 'File' }).click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save file' }).click()]);
  expect(JSON.parse(readFileSync(await file.path(), 'utf8')).dataset).toEqual(old.dataset);
});

test('the exports carry the facts, and the read-only page shows the same runs', async ({ page, context }) => {
  await start(page, demoProject((ds) => {
    ds.segments[0].overrides = { gauge: value('12'), color: value('red') };
    Object.assign(ds.connectors[0], { overrides: { family: value('Deutsch DT') }, link: 'example.com/x', notes: '<img src=x onerror="window.__ran=1">' });
  }));
  expect(await download(page, 'Wire list')).toContain('W-001,Battery plug:1,Battery:+,red,12,unknown');
  expect(await download(page, 'Parts list')).toContain('Battery plug,connector,Deutsch DT');
  const html = await download(page, 'Read-only page');
  const viewer = await context.newPage();
  await viewer.setContent(html);
  await viewer.getByText('How this works').click();
  await expect(viewer.locator('.how')).toContainText('A splice, where wires join for good');
  await viewer.getByText('How this works').click();
  await viewer.locator('g[data-cell-id="cell-J-001"]').click();
  const columns = () => viewer.locator('#board .col').evaluateAll((all) => all.map((c) => [...c.querySelectorAll('.title strong')].map((n) => n.textContent)));
  expect(await columns()).toEqual([['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Motor controller', 'Dash']]);
  await expect.poll(() => mess(viewer)).toEqual([]);
  await expect(viewer.locator('.card[data-node="J-001"] .facts')).toContainText('Connector type: Deutsch DT');
  await expect(viewer.locator('.facts a')).toHaveAttribute('href', 'https://example.com/x');
  expect(await viewer.evaluate(() => window.__ran)).toBeUndefined();
  await viewer.locator('#shut').click();
  await viewer.locator('g[data-cell-id="cell-J-004"]').click();
  expect(await columns()).toEqual([['Horn'], ['Spare plug'], []]);
  await expect(viewer.locator('#where')).toContainText('only one side is connected so far');
});
