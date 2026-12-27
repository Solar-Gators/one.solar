/**
 * GatorWire as a person uses it: what a click on each kind of thing shows, filling in facts, "Parts & wires", older
 * project files, two people at once, and the exports. All on a made-up project (tests/support/gatorwire-demo.mjs).
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { open, watch } from './helpers.mjs';
import { demoProject } from '../support/gatorwire-demo.mjs';

const value = (v) => ({ state: 'VALUE', value: v });
const shape = (page, id) => page.locator(`.diagram-paper g[data-cell-id="cell-${id}"]`);
const click = (page, id) => (id.startsWith('L-') ? shape(page, id).locator('.diagram-hit').dispatchEvent('click') : shape(page, id).click());
const board = (page) => page.locator('.ce-board > section').evaluateAll((columns) => columns.map((c) => [...c.querySelectorAll('.ce-node-name')].map((n) => n.textContent)));
const side = (page, label) => page.locator('.gw-side').getByLabel(label, { exact: true });
const close = (page) => page.locator('.gw-close').click();
const draft = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('gatorwire:workspace:draft')).dataset);

async function start(page, project = demoProject()) {
  const problems = await watch(page);
  page.on('dialog', (d) => d.accept());
  await open(page, '/gatorwire/', '.studio-shell');
  await page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(shape(page, 'J-001')).toBeVisible();
  return problems;
}
async function download(page, name) {
  await page.getByRole('button', { name: 'Export' }).click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.menu-popover button', { hasText: name }).click()]);
  return readFileSync(await file.path(), 'utf8');
}

test('clicking a connector shows item, connector, item; each run can be picked; nothing errors', async ({ page }) => {
  const problems = await start(page);
  await click(page, 'J-001');
  await expect(page.getByRole('dialog', { name: 'Connector: Battery plug' })).toBeVisible();
  expect(await board(page)).toEqual([['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Motor controller', 'Dash']]);
  await page.getByRole('button', { name: /^Battery → Motor controller/ }).click();
  await expect.poll(() => board(page)).toEqual([['Battery'], ['Battery plug'], ['Motor controller']]);
  await close(page);

  await click(page, 'J-002'); // through two connectors
  expect(await board(page)).toEqual([['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Dash']]);
  await close(page);
  await click(page, 'JX-001'); // a splice: every end
  expect(await board(page)).toEqual([['Dash'], ['Lights splice'], ['Left light', 'Right light']]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  await click(page, 'L-0002'); // a line on the drawing: the item at each end
  expect(await board(page)).toEqual([['Battery'], ['Battery plug'], ['Motor controller']]);
  await close(page);
  expect(problems).toEqual([]);
});

test('an end that is not connected is said plainly, and can be connected right there', async ({ page }) => {
  await start(page);
  await click(page, 'J-004');
  expect(await board(page)).toEqual([['Horn'], ['Spare plug'], []]);
  await expect(page.locator('.gw-say')).toHaveText('Spare plug, pin 1: only one side is connected so far.');
  await expect(page.getByText('Not connected yet. Choose what this end goes to.')).toBeVisible();
  await close(page);

  await click(page, 'J-003');
  await expect(page.locator('.gw-say')).toContainText('line to Fan, but no wire is recorded on it yet');
  await page.locator('[data-node="J-003"] [data-contact="1"]').click();
  await page.locator('[data-node="C-005"] [data-contact="+"]').click();
  await expect(page.locator('.gw-say')).toHaveCount(0);
  await expect(page.locator('.gw-facts-head')).toContainText('W-016'); // the new wire's details are open, ready to fill in
  await expect(page.locator('.gw-facts-head')).toContainText('Fan plug: 1 → Fan: +');
});

test('clicking an item lists its connections', async ({ page }) => {
  await start(page);
  await click(page, 'C-001');
  await expect(page.locator('.gw-list section')).toHaveCount(2);
  await expect(page.locator('.gw-list section').first()).toContainText('Motor controllerthrough Battery plug');
  await expect(page.locator('.gw-list tr').nth(2)).toContainText('CAN HDash: CAN H');
  await page.locator('.gw-list section').nth(1).getByRole('button', { name: 'Show pins' }).click();
  expect(await board(page)).toEqual([['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Dash']]);
  await close(page);
  await click(page, 'C-005'); // Fan: only drawn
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
  await expect(page.locator('[data-node="J-001"] .gw-card-facts')).toHaveText('Deutsch DT · DT06-4S');

  await page.getByRole('button', { name: /^Battery → Motor controller/ }).click();
  await page.locator('.ce-line-hit').first().dispatchEvent('click');
  await page.getByRole('button', { name: 'All 4' }).click();
  await side(page, 'Gauge').selectOption({ label: '12 AWG' });
  await side(page, 'Colour red').click();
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
  await page.locator('.ce-overlay').dispatchEvent('mousedown');
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  await expect.poll(async () => (await draft(page)).components[0].part_name).toBe('Pack');
});

test('"Parts & wires" lists what is missing and sets it on several at once, with the last gauge one click away', async ({ page }) => {
  const problems = await start(page);
  await expect(page.locator('.gw-count')).toHaveText('27');
  await page.getByRole('button', { name: /Parts & wires/ }).click();
  await expect(page.locator('.gw-rows tbody tr')).toHaveCount(15);
  await page.getByRole('searchbox').fill('splice');
  await page.getByLabel('Choose all shown').check();
  await side(page, 'Gauge').selectOption({ label: '18 AWG' });
  await expect(page.locator('.gw-rows tbody tr', { hasText: '18 AWG' })).toHaveCount(3);
  await page.getByRole('searchbox').fill('horn');
  await page.getByRole('button', { name: 'W-015' }).click();
  await side(page, 'Colour blue').click();
  await side(page, 'Length').fill('2 m');
  await page.getByRole('button', { name: 'Use 18 AWG' }).click();
  await expect(page.locator('.gw-rows tbody tr', { hasText: 'W-015' })).toContainText('18 AWGblue2000 mm');
  await close(page);
  await expect(page.locator('.gw-count')).toHaveText('26');
  expect(problems).toEqual([]);
});

test('an older project file opens unchanged, and saving it gives back everything that was in it', async ({ page }) => {
  const old = demoProject((ds) => {
    Object.assign(ds.segments[0], { overrides: { gauge: value('22 AWG'), color: value('#aa0000'), ampacity_a: value(5) }, length_mm: { state: 'TBD' }, provenance: { source: 'sheet' }, notes: 'old note' });
    ds.connectors[0].something_newer = { kept: true };
  });
  await start(page, old);
  await click(page, 'J-001');
  await page.locator('.gw-choices button, .ce-line-hit').first().dispatchEvent('click');
  await expect(side(page, 'Gauge')).toHaveValue('=22');
  await expect(side(page, 'Notes')).toHaveValue('old note');
  await close(page);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save file' }).click()]);
  expect(JSON.parse(readFileSync(await file.path(), 'utf8')).dataset).toEqual(old.dataset);
});

test('you set a gauge while a teammate set the length: both are kept, with nothing to ask', async ({ page }) => {
  await start(page);
  const base = demoProject();
  const mine = demoProject((ds) => { ds.segments[0].overrides = { gauge: value('22') }; });
  const theirs = demoProject((ds) => { ds.segments[0].length_mm = value(500); });
  let saved = null;
  await page.route('https://api.github.com/**', (route) => {
    const request = route.request();
    if (request.url().endsWith('/user')) return route.fulfill({ json: { login: 'me' } });
    if (request.method() === 'PUT') { saved = JSON.parse(Buffer.from(request.postDataJSON().content, 'base64').toString()).dataset; return route.fulfill({ json: { content: { sha: 'three' } } }); }
    return route.fulfill({ json: { sha: 'two', encoding: 'base64', content: Buffer.from(JSON.stringify(theirs)).toString('base64') } });
  });
  await page.evaluate(([b, m]) => {
    localStorage.setItem('gatorwire:shared', JSON.stringify({ owner: 'made', repo: 'up', path: 'demo.json' }));
    localStorage.setItem('gatorwire:shared:token', 'not-a-real-token');
    localStorage.setItem('gatorwire:shared:base', JSON.stringify({ sha: 'one', etag: null, text: b }));
    localStorage.setItem('gatorwire:workspace:draft', m);
  }, [JSON.stringify(base), JSON.stringify(mine)]);
  await page.reload();
  await expect(page.getByText('Brought in 1 change from a teammate.')).toBeVisible();
  await expect(page.getByText('Changes that clash')).toHaveCount(0);
  await expect.poll(() => saved?.segments[0], { timeout: 20000 }).toMatchObject({ overrides: { gauge: value('22') }, length_mm: value(500) });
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
  await viewer.locator('g[data-cell-id="cell-J-001"]').click();
  const columns = () => viewer.locator('#board .col').evaluateAll((all) => all.map((c) => [...c.querySelectorAll('.title strong')].map((n) => n.textContent)));
  expect(await columns()).toEqual([['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Motor controller', 'Dash']]);
  await expect(viewer.locator('.card[data-node="J-001"] .facts')).toContainText('Connector type: Deutsch DT');
  await expect(viewer.locator('.facts a')).toHaveAttribute('href', 'https://example.com/x');
  expect(await viewer.evaluate(() => window.__ran)).toBeUndefined();
  await viewer.locator('#shut').click();
  await viewer.locator('g[data-cell-id="cell-J-004"]').click();
  expect(await columns()).toEqual([['Horn'], ['Spare plug'], []]);
  await expect(viewer.locator('#where')).toContainText('only one side is connected so far');
});
