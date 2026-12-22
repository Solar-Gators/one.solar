/** GatorWire: code hidden in a project file's drawing never runs, and ordinary labels still show. */
import { test, expect } from '@playwright/test';
import { open, watch } from './helpers.mjs';

const LISTS = ['enclosures', 'components', 'connectors', 'junctions', 'matings', 'segments', 'netdefs', 'harnesses', 'links', 'parts'];
const BAD = '<img src="x" onerror="window.__ran = 1">';
const project = () => JSON.stringify({
  format: 'gatorwire-workspace', version: 1, saved_at: '2026-01-01T00:00:00Z', project: 'Test',
  dataset: {
    project: { schema_version: '1.0.0', id: 'test', name: 'Test', vehicle: '', team: '', created: '2026-01-01', units: { length: 'mm', gauge_system: 'AWG' }, color_map: { rules: [] } },
    ...Object.fromEntries(LISTS.map((k) => [k, []])),
  },
  diagram: {
    drawio: `<mxfile><diagram name="Page-1" id="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="2" value="Motor ${BAD.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}" vertex="1" parent="1"><mxGeometry x="10" y="10" width="80" height="40" as="geometry"/></mxCell>
      </root></mxGraphModel></diagram></mxfile>`,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200"><g data-cell-id="2"><rect x="10" y="10" width="80" height="40" fill="#fff" stroke="#000"/>
      <switch><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">Motor label${BAD}</div></foreignObject><text x="20" y="30">Motor</text></switch></g>
      <image href="x" onerror="window.__ran = 1"/><script>window.__ran = 1</script><a href="javascript:window.__ran=1"><text x="20" y="90">link</text></a></svg>`,
  },
});

async function openProject(page) {
  page.on('dialog', (d) => d.accept());
  await open(page, '/gatorwire/', '#root > *');
  await page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(project()) });
  await expect(page.getByText('Motor label')).toBeVisible();
}

test('its security policy blocks nothing GatorWire needs to open', async ({ page }) => {
  const problems = await watch(page);
  await open(page, '/gatorwire/', '#root > *');
  await expect(page.locator('.os-bar')).toBeVisible();
  expect(problems).toEqual([]);
});

test.describe('the cleaner on its own', () => {
  test.use({ bypassCSP: true }); // so this doesn't pass only because the policy caught it
  test('code hidden in a drawing is removed; the labels stay', async ({ page }) => {
    await openProject(page);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__ran)).toBeUndefined();
    await expect(page.locator('[onerror], a[href^="javascript"]')).toHaveCount(0);
  });

  test('code hidden in a shape\'s label doesn\'t run when a drawing is uploaded', async ({ page }) => {
    await page.route(/^https:\/\/embed\.diagrams\.net\//, (r) => r.fulfill({ contentType: 'text/html', body: '' }));
    await open(page, '/gatorwire/', '#root > *');
    await page.locator('input[type=file][accept*="drawio"]').first().setInputFiles({ name: 'test.drawio', mimeType: 'text/xml', buffer: Buffer.from(JSON.parse(project()).diagram.drawio) });
    await expect(page.locator('.import-overlay')).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__ran)).toBeUndefined();
  });
});

test('the policy on its own: inline code added to the page does not run', async ({ page }) => {
  await openProject(page);
  await page.evaluate((bad) => { const d = document.createElement('div'); d.innerHTML = bad; document.body.append(d); }, BAD);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__ran)).toBeUndefined();
});
