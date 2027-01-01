/**
 * Events: a line of work on an event's page, for What we agreed (agreed.js) and Jobs for this day (jobs.js). The items come from ev.work():
 * only those in Spaces the reader sees.
 */
import { esc } from '../../ui.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { dateChip, face, kindTile, workKind } from '../../../../shared/look.js';
import { personName } from './kit.js';

/** Does the database have these cards? And does this event's category have this one ('agreed', 'jobs')? Without a category: what we agreed. */
export const hasDay = (b) => b.categories.some((c) => 'agreed' in c);
export const wants = (b, e, card) => b.categoryById.get(e.category_id)?.[card] ?? card === 'agreed';

const firstName = (name) => name.trim().split(/\s+/)[0];
export const itemUrl = (key) => appUrl(`projects/#/projects/item/${encodeURIComponent(key)}`);
/** tile, title (HTML), small (text), end (HTML: a face, a date, a button). */
export const dayRow = ({ tile, title, small, end = '', attrs = '' }) => `<li${attrs ? ` ${attrs}` : ''}>${tile}<span class="ev-day-text">${title}<small>${esc(small)}</small></span>${end}</li>`;
export const itemTile = (i) => kindTile(workKind({ name: i.type, level: i.level }), { name: i.type });
export const itemTitle = (i) => `<a href="${esc(itemUrl(i.key))}">${esc(i.title)}</a>`;
export const dueOf = (i) => dateChip(i.due_date, { done: i.category === 'done' });
/** "BP-18 · To Do", who has it and when it's due. */
export const workRow = (b, i) => dayRow({ tile: itemTile(i), title: itemTitle(i), small: `${i.key} · ${i.status}`, attrs: `data-day-item="${esc(i.key)}"`,
  end: `${i.owner_id ? `<span class="ev-day-who" title="${esc(personName(b, i.owner_id))}">${face(personName(b, i.owner_id), { alone: false })}<span>${esc(firstName(personName(b, i.owner_id)))}</span></span>` : ''}${dueOf(i)}` });
