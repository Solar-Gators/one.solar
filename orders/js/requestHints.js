/**
 * "We already have this": the quiet line under an item on the request form, and under the same item for whoever approves
 * or orders it. Also how long a vendor usually takes. The database decides what matches (request_hints, migration 111):
 * exactly the same part number, link or name, never a guess. Here it's only asked and put into words.
 */
import { api } from './api.js';
import { esc, fmtDate, todayISO } from './ui.js';
import { plainQty } from './inventory/simple.js';
import { appUrl } from '../../shared/onesolar.js';

/** The parts of an item that say what it is. */
export const hintItem = (i, vendor) => ({ name: i.item_name || '', part: i.part_number || '', link: i.product_link || '', vendor: vendor || '' });
export const hintKey = (h) => JSON.stringify([h.name, h.part, h.link, h.vendor]);

/** { lines, vendor }, or null when it can't be asked (a database from before 111, no connection): then nothing is said. */
export async function askHints(config, items, vendor, requestId) {
  if (Number(config.schemaVersion) < 111) return null;
  if (!vendor && !items.some((i) => i.name || i.part || i.link)) return { lines: [], vendor: null };
  try {
    return await api.requestHints(items, vendor, requestId);
  } catch {
    return null; // only a hint: the page works the same without it
  }
}

/** "today", "3 days ago", "5 weeks ago", "4 months ago" (whole days here, not hours). */
export function ago(when, today = todayISO()) {
  const day = String(when).length > 10 ? new Date(when).toLocaleDateString('en-CA') : String(when);
  const days = Math.round((Date.parse(today) - Date.parse(day)) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

const STAGE = { Submitted: 'waiting for approval', 'Changes Requested': 'sent back for changes', Approved: 'approved, not ordered yet' };
const link = (href, text, title) => `<a href="${esc(href)}" target="_blank" rel="noopener" title="${esc(title)}">${esc(text)}</a>`;

/** One item's line as HTML ('' for nothing to say). Links open in a new tab, so nothing typed is lost. */
export function hintLine(l) {
  if (!l) return '';
  const bits = [];
  const s = l.shelf;
  if (s) {
    const seen = s.counted ? `counted ${ago(s.counted)}` : `last changed ${ago(s.changed)}`;
    const others = s.places - 1;
    const reserved = Number(s.reserved) > 0 ? `, ${esc(plainQty(s.reserved, s.unit))} reserved for Workbench items` : '';
    bits.push(`${link(appUrl(`inventory/#/inventory/items/${s.id}`), `${plainQty(s.qty, s.unit)} on the shelf`, s.name)} in ${esc(s.place)}${others ? ` and ${others} other place${others === 1 ? '' : 's'}` : ''} (${seen})${reserved}`);
  }
  const all = l.requests || [];
  const named = all.slice(0, s ? 1 : 2); // short enough to read as one line
  for (const r of named) {
    bits.push(`${link(`#/requests/${encodeURIComponent(r.number)}`, r.number, r.title || 'Untitled request')} has this too, ${r.status === 'Ordered' ? `ordered ${ago(r.ordered)}` : STAGE[r.status] || r.status}`);
  }
  const more = all.length - named.length + (l.more || 0);
  if (more) bits.push(`${more} more request${more === 1 ? ' has' : 's have'} it`);
  return bits.join(' · ');
}

/** The vendor's line: { text, late }. late: even ordered today, it would usually come after the needed-by date. */
export function vendorHint({ days, orders }, neededBy, today = todayISO()) {
  const text = days === 0 ? `Usually here the day it's ordered (last ${orders} orders).` : `Usually here about ${days} day${days === 1 ? '' : 's'} after ordering (last ${orders} orders).`;
  const here = new Date(Date.parse(today) + days * 864e5).toISOString().slice(0, 10);
  const late = !!neededBy && neededBy >= today && neededBy < here; // a date in the past has its own note
  return { late, text: late ? `${text} Even ordered today, that's after ${fmtDate(neededBy)}, when you need it.` : text };
}
