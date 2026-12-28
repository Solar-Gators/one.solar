/**
 * Directions in the pages name places that exist, and the words people read are the ones the app uses now: a link or a
 * sentence that sends somebody to a menu that was renamed is worse than none.
 *
 *   node tests/linksAndWords.test.mjs
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { appCommands, typedCommands } from '../shared/commands-list.js';
import { APPS } from '../hub/apps.js';
import { needsText } from '../orders/js/messages.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
/** What a file's code says, without its comments. */
const code = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/ \/\/ .*$/gm, '');
const views = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.js$/.test(f)).map((f) => `${dir}/${f}`);
const PAGES = [...views('orders/js'), ...views('hub'), 'evals/index.html', 'sgaa/app.js'];
const says = (words) => PAGES.filter((f) => code(f).includes(words));

test('"My requests" opens your own requests, not the whole team\'s', () => {
  assert.equal(APPS.find((a) => a.id === 'orders').links.find((l) => l.label === 'My requests').href, 'orders/#/requests?owner=mine');
  assert.equal(appCommands(() => false).find((c) => c.id === 'my-requests').href, 'orders/#/requests?owner=mine');
});

test('directions name places that exist', () => {
  for (const gone of ['"Parts &amp; orders"', 'Receive → From Orders', 'made in Admin → Excel templates', 'Admin → Request form', 'Finances → Edit steps', '⚙ Settings', '→ New position',
    'Admin → Roles (', 'Admin → Roles.', 'Setup → Groups', 'Settings → Forms', 'in Work types', 'is set in Admin', '"Save as…"']) assert.deepEqual(says(gone), [], gone);
});

test('Ctrl + K finds the pages everyone has, and what a role may open', () => {
  const find = (can) => typedCommands(can).map((c) => c.id);
  const member = find((p) => ['projects.view', 'inventory.view'].includes(p));
  for (const id of ['os-inbox', 'os-help', 'os-people', 'os-timeline', 'ev-mine', 'pm-all']) assert.ok(member.includes(id), id);
  for (const id of ['approvals', 'finances', 'sponsors', 'ev-new', 'inv-new']) assert.ok(!member.includes(id), id);
  assert.ok(!find(() => false).includes('os-timeline'), 'no Workbench: no Timeline');
});

test('a message about a missing role names Admin\'s page by its name', () => {
  assert.match(needsText(['x.y'], { permissions: [{ key: 'x.y', label: 'X' }] }), /Admin → Roles & permissions/);
});

console.log(`${passed} passed`);
