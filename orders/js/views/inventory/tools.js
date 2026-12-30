/** Inventory → More tools: the detailed pages, in one list, so the first page stays simple. */
import { esc, takeFlash } from '../../ui.js';
import { header, needsDatabase, can } from './kit.js';
import { appTitle } from '../../../../shared/icons.js';

const TOOLS = [
  ['overview', 'Overview', 'What it\'s all worth, batches to check, and what\'s due for a count.'],
  ['items', 'Full item list', 'Every item with its code and part number. Filter, download, print labels.'],
  ['activity', 'History', 'Who took or added what, and when. Undo a mistake.'],
  ['receive', 'Receive part of an order', 'When only some of a line came, or it goes straight to a subsystem.', () => can.receive()],
  ['counts', 'Formal counts', 'Count a cabinet against the system and approve the differences.'],
  ['reports', 'Reports', 'What each division and subsystem used.'],
  ['scan', 'Scan a label', 'Point your phone at a QR label to open that item.'],
];

export async function renderInvTools(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  el.innerHTML = `${takeFlash()}${header(appTitle('inventory', 'More tools'), 'For the occasional job. Day to day, the Inventory page is all you need.')}
    <ul class="inv-tools">${TOOLS.filter(([, , , ok]) => !ok || ok()).map(([to, name, what]) => `<li><a class="card" href="#/inventory/${to}"><strong>${esc(name)}</strong><span class="muted">${esc(what)}</span></a></li>`).join('')}</ul>`;
}
