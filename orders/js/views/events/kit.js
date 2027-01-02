/**
 * Events pages (064): what they share. The team (members, divisions, subsystems, who's where, positions) and the
 * categories are loaded once and kept until something changes. Dialogs and notices are Projects' (kit.js there).
 */
import { auth } from '../../auth.js';
import { api } from '../../api.js';
import { esc, todayISO, COLOR_TONES, askText } from '../../ui.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { pct } from '../../events/stats.js';
import { ev } from '../../events/api.js';
import { phase, inviteText, dayKey, STANDING_LABELS, STANDING_TONES } from '../../events/core.js';
import { friendly, toast } from '../projects/kit.js';
export { formDialog, toast, attempt, friendly } from '../projects/kit.js';

/** Who can do what (the database checks again). */
export const mayCreate = () => auth.can('events.create') || auth.hasRole('admin');
export const seesAll = () => auth.can('events.attendance') || auth.hasRole('admin');
export const runs = (e) => !!e && (e.host_id === auth.user?.id || (e.cohosts || []).includes(auth.user?.id) || auth.hasRole('admin'));

/** The database has Events (064)? Otherwise pages say so instead of failing. */
export function needsDatabase(config) {
  if (Number(config.schemaVersion) >= 64) return '';
  return `<section class="card no-access"><h1>Events isn't set up yet</h1>
    <p>The database needs the update <code>supabase/migrations/064_events.sql</code>. ${auth.can('settings.edit') ? 'See the yellow banner above.' : 'Ask an Admin.'}</p></section>`;
}

let base = null;
let synced = 0;
/** Members, divisions, subsystems, who's where, positions and categories. Kept until invalidate(). */
export async function loadBase({ fresh = false } = {}) {
  // Upcoming events' invite lists follow the team (new members, people who moved): at most every 5 minutes.
  if (Date.now() - synced > 300000) {
    synced = Date.now();
    await ev.sync().catch(() => {});
  }
  if (!base || fresh) {
    base = Promise.all([api.listProfiles(), ev.divisions(), ev.subsystems(), ev.personOrg(), ev.categories()])
      .then(([profiles, divisions, subsystems, org, categories]) => {
        const people = profiles.filter((p) => (p.roles || []).some((r) => r !== 'guest' && r !== 'alumni'));
        const positions = (auth.roles || []).filter((r) => !['guest', 'alumni'].includes(r.key));
        return {
          me: auth.user?.id, people, divisions, subsystems, org, positions, categories,
          personById: new Map(profiles.map((p) => [p.id, p])),
          categoryById: new Map(categories.map((c) => [c.id, c])),
          names: {
            division: new Map(divisions.map((d) => [d.id, d.name])),
            subsystem: new Map(subsystems.map((s) => [s.id, s.name])),
            role: new Map(positions.map((r) => [r.key, r.label])),
            person: new Map(profiles.map((p) => [p.id, p.full_name || p.email])),
          },
        };
      });
    base.catch(() => (base = null));
  }
  return base;
}
export const invalidate = () => (base = null);

export const personName = (b, id) => b.names.person.get(id) || 'Someone';
/** "Electrical · Battery" for a person (their main place first). */
export function placeOf(b, userId) {
  const rows = b.org.filter((o) => o.user_id === userId).sort((a, z) => (z.main ? 1 : 0) - (a.main ? 1 : 0));
  return rows.map((o) => [b.names.division.get(o.division_id), o.subsystem_id ? b.names.subsystem.get(o.subsystem_id) : ''].filter(Boolean).join(' · ')).join(', ');
}

export const header = (title, subtitle = '', actions = '') => `<div class="page-header ev-head">
  <div><h1>${title}</h1>${subtitle ? `<p class="subtitle">${subtitle}</p>` : ''}</div>
  ${actions ? `<div class="card-actions">${actions}</div>` : ''}</div>`;

/** "+ New event" for the top bar (shared/main-action.js); on a phone it's in the + menu. Nothing for who may not make one. */
export const newEventAction = () => (auth.can('events.create') ? '<a hidden href="#/events/new" data-main="New event" data-main-without="events/#/events/new">New event</a>' : '');
export const eventHref = (id, tab = '') => `#/events/e/${encodeURIComponent(id)}${tab ? `/${tab}` : ''}`;
/** "Copy link": the plain address, which lets nobody in who can't see it already; who says who can. On a phone it's shared. */
export async function copyAddress(title, href, who) {
  const url = `${appUrl('events/')}${href}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) return void navigator.share({ title, url }).catch(() => {});   // closed without sharing: fine
  try {
    await navigator.clipboard.writeText(url);
    toast(`Link copied. ${who} can open it.`);
  } catch {
    askText({ title: 'Copy this link', label: `${who} can open it`, value: url, readonly: true, ok: 'Close' });
  }
}
export const pollHref = (id, tab = '') => `#/events/poll/${encodeURIComponent(id)}${tab ? `/${tab}` : ''}`;
export const scheduleHref = (id, tab = '') => `#/events/s/${encodeURIComponent(id)}${tab ? `/${tab}` : ''}`;
/** Runs this poll or schedule: an organizer (host or co-host) or an Admin. */
export const organizes = (x) => !!x && (x.host_id === auth.user?.id || (x.cohosts || []).includes(auth.user?.id) || auth.hasRole('admin'));
/** "Tue, Dec 8" and "6:00 PM" in this browser's time zone. */
export const dayText = (iso) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const timeText = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const spanText = (e) => `${timeText(e.starts_at)} – ${timeText(e.ends_at)}`;
export { dayKey };
/**
 * The same thing for several, one after another; one that doesn't work doesn't stop the rest. { done: [{ x, result }],
 * failed: [{ x, why }], said: "Not done: Max Member (…)" }
 */
export async function oneByOne(list, act, nameOf, before = () => {}) {
  const done = [], failed = [];
  for (const [i, x] of list.entries()) {
    before(i + 1, list.length);
    try {
      done.push({ x, result: await act(x) });
    } catch (err) {
      failed.push({ x, why: friendly(err) });
    }
  }
  return { done, failed, said: failed.length ? `Not done: ${failed.map((f) => `${nameOf(f.x)} (${f.why})`).join(', ')}` : '' };
}
/** How much of what they could have come to: a quiet bar, "9 of 15", 60%. */
export const share = (n, of, rate, words = `${n} of ${of}`) => (rate === null ? '<span class="muted">—</span>'
  : `<span class="ev-share"><span class="ev-share-bar" aria-hidden="true"><span style="width:${Math.min(100, Math.round(rate * 100))}%"></span></span>${words ? `<span>${esc(words)}</span>` : ''} <span class="muted">${pct(rate)}</span></span>`);

/** A tone chip. */
export const tone = (t, text, attrs = '') => `<span class="chip-tone tone-${esc(t)}"${attrs ? ` ${attrs}` : ''}>${esc(text)}</span>`;
/** Colors that say how something is going (fine, soon, press here, late): no kind of event has one. A kind that got one before is gray. */
const MEANS = /^(green|amber|orange|red)/;
export const CATEGORY_TONES = COLOR_TONES.filter((t) => !t.key.endsWith('-strong') && !MEANS.test(t.key));
export const categoryTone = (c) => (MEANS.test(c.color) ? 'gray' : c.color);
export const categoryChip = (b, id) => {
  const c = b.categoryById.get(id);
  return c ? `<span class="chip-tone tone-${esc(categoryTone(c))} ev-cat">${esc(c.name)}</span>` : '';
};
const PHASES = { upcoming: ['', 'blue'], now: ['Happening now', 'green'], over: ['Over', 'gray'], cancelled: ['Cancelled', 'red'] };
/** Where it is in its life, and whether check-in is open. Still to come is nothing to say: ''. */
export const phaseChip = (e) => {
  const [label, tone] = PHASES[phase(e)];
  const says = [label, e.checkin_open && !e.cancelled_at ? 'check-in open' : ''].filter(Boolean).join(' · ');
  return says && `<span class="chip-tone tone-${tone} ev-phase" data-phase="${phase(e)}">${says[0].toUpperCase()}${says.slice(1)}</span>`;
};
export const standingChip = (s) => (s ? `<span class="chip-tone tone-${STANDING_TONES[s]} ev-standing" data-standing="${s}">${STANDING_LABELS[s]}</span>` : '');
export const inviteWords = (b, e) => inviteText(e.invite, b.names);

/** Download a file made in the browser. */
export function downloadFile(filename, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([type === 'text/csv' ? `﻿${text}` : text], { type: `${type};charset=utf-8` }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export const fileDate = todayISO;
export const safeName = (s) => String(s || 'event').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-').slice(0, 40) || 'event';

/** Remembered in this browser (columns, views, filters). */
export const remember = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`ev.${key}`);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`ev.${key}`, JSON.stringify(value));
    } catch { /* not kept: fine */ }
  },
};


/** An Excel file: one sheet, a bold frozen header row with filters. */
export async function downloadXlsx(filename, sheetName, header, rows) {
  const { loadExcelJS } = await import('../../excel.js');
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'one.solar Events';
  const ws = wb.addWorksheet(String(sheetName).replace(/[\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1');
  ws.columns = header.map((h) => ({ header: h, width: Math.min(40, Math.max(10, String(h).length + 4)) }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const r of rows) ws.addRow(r.map((v) => (v === '' || v === null || v === undefined ? null : v)));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: header.length } };
  downloadFile(filename, await wb.xlsx.writeBuffer(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
