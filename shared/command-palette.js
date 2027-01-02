/**
 * one.solar: the command palette (Ctrl/⌘ + K in every app). One box to go anywhere and do anything:
 *   - pages of the app you're in (its top bar links) and the other apps (the ⊞ switcher's list);
 *   - actions apps register ("New request", "Add a part"…) plus a few of its own (dark mode, home);
 *   - your own settings and the team settings you may change, in everyday words (settings-list.js);
 *   - requests, parts, sponsors, projects, work items, events and the car's wiring, found by name or number in the database
 *     (search_everything, migration 066; row-level security decides what each person finds), grouped by kind, each with how it is
 *     doing (167): the status and owner of work, the steps of a request, how much is left of a part, the day of an event.
 * Before anything is typed it starts with what you opened last (recent.js).
 *
 *   import { mountCommandPalette, registerCommands } from '../shared/command-palette.js';
 *   mountCommandPalette({ supabase });   // app-switcher.js mounts it; apps with a database pass their client
 *   registerCommands([{ id: 'new-request', title: 'New request', href: appUrl('orders/#/new'), keywords: 'order buy' }]);
 *
 * A command is { id, title, hint?, icon?, href? | run?(), keywords?, group? }. Styles are built in (GatorWire
 * doesn't load shared/onesolar.css); they use the shared colour tokens when present and follow data-theme.
 */
import { appUrl, getTheme, setTheme } from './onesolar.js';
import { noPermission, notOpenTo, typedCommands } from './commands-list.js';
import { rememberResults } from './way-back.js';
import { ICONS, appIcon, icon } from './icons.js';
import { dateChip, daysTo, face, kindTile, loadDivisionColors, statusShape, subsystemTile, track, vendorTile } from './look.js';
import { requestWay } from './open-requests.js';
import { namedFirst } from './named-first.js';
import { notOpen } from './remembered-apps.js';
import { recentVisits } from './recent.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const PALETTE_KEY = isMac ? '⌘ K' : 'Ctrl + K';

// Shared by every copy of this module on the page (apps import it by different relative paths).
const state = (globalThis.__osPalette ||= { commands: new Map(), supabase: null, appsSource: null, mounted: false, open: null, access: null });

/** Add (or replace, by id) commands the palette offers. Returns a function that removes them again. */
export function registerCommands(list) {
  for (const c of list) state.commands.set(c.id, c);
  return () => list.forEach((c) => state.commands.delete(c.id));
}

/**
 * Who's here, so the palette offers the settings they may change: shared/frame.js says so in every app with a sign-in. The
 * answer is kept in this browser for the pages without one (GatorWire); signing out clears it. It only
 * decides what's listed: each page, and the database, check again.
 */
const ACCESS = 'onesolar:settings-access';
export function setAccess(who) {
  state.access = who;
  if (!who) try { localStorage.removeItem(ACCESS); } catch {}
  state.accessChanged?.();   // the palette can be open already, while the page was still loading
}
/** settings-list.js and who may see what; only loaded once the palette is opened. */
async function loadSettings() {
  const list = await import('./settings-list.js');
  const keys = [...new Set(list.SETTINGS.flatMap((s) => [s, ...(s.spots || [])]).flatMap((s) => [...(s.need || []), ...(s.and || [])]))];
  try {
    if (state.access) localStorage.setItem(ACCESS, JSON.stringify({ member: Boolean(state.access.member), can: keys.filter((p) => state.access.can(p)) }));
    else {
      const kept = JSON.parse(localStorage.getItem(ACCESS) || 'null');
      if (kept) return { ...list, who: { member: kept.member, can: (p) => kept.can.includes(p) } };
    }
  } catch { /* nothing kept: this page offers no settings */ }
  return { ...list, who: state.access || { member: false, can: () => false } };
}

/** Open the palette from code (a button, the shortcuts list). */
export const openPalette = (text = '') => state.open?.(text);

/**
 * An app puts its own things first while you're in it (Workbench: orders/js/views/projects/command.js). Everything else is found as
 * always, under it, and nothing is listed twice. { when(), ready(), groups(typing), find(q), failed }:
 *   groups()  what it has at hand: [name, rows, how many at most]; a row is a command, `covers` is the address of one it replaces
 *   ready()   resolves once groups() knows everything
 *   find(q)   what it looks up, as search_everything gives it; `under` is the line under it. `failed` is said when that breaks.
 */
export const putFirst = (own) => (state.own = own);
const ownNow = () => (state.own?.when() ? state.own : null);
const full = (href) => (href ? new URL(href, location.href).href : '');

/** Where a search result goes. */
const RECORD = {
  request: { tile: 'request', href: (id) => appUrl(`orders/#/requests/${encodeURIComponent(id)}`) },
  person: { tile: 'person', href: (id) => appUrl(`people/#/people/${encodeURIComponent(id)}`) },
  part: { tile: 'part', href: (id) => appUrl(`inventory/#/inventory/items/${encodeURIComponent(id)}`) },
  sponsor: { tile: 'sponsor', href: (id) => appUrl(`sponsors/#/sponsors/${encodeURIComponent(id)}`) },
  project: { tile: 'space', href: (id) => appUrl(`projects/#/projects/p/${encodeURIComponent(id)}`) },
  item: { tile: 'task', href: (id) => appUrl(`projects/#/projects/item/${encodeURIComponent(id)}`) },
  event: { tile: 'event', href: (id) => appUrl(`events/#/events/e/${encodeURIComponent(id)}`) },
  schedule: { tile: 'event', href: (id) => appUrl(`events/#/events/s/${encodeURIComponent(id)}`) },
  decision: { tile: 'flag', href: (id, r) => appUrl(`events/#/events/e/${encodeURIComponent(r.event)}`) },
  poll: { tile: 'poll', href: (id) => appUrl(`events/#/events/poll/${encodeURIComponent(id)}`) },
  wiring: { tile: 'wiring', href: (id) => appUrl(`gatorwire/#show=${encodeURIComponent(id)}`) },
  topic: { tile: 'topic', href: (id) => appUrl(`scope-map/#/scope/map?topic=${encodeURIComponent(id)}`) },
};
/** What people also call an app: typing it finds the app. */
const OLD_NAMES = { projects: 'projects', gatorwire: 'wires wire plan plans cables plugs connectors pins harness diagram schematic' };
const STATUS_WORD = { todo: 'To do', doing: 'In progress', done: 'Done' };
/** The groups of what was found, in order. */
const FOUND = [['Spaces', ['project']], ['Work', ['item']], ['Requests', ['request']], ['Parts', ['part']], ['Wiring', ['wiring']], ['Events', ['event', 'schedule', 'poll']], ['Decisions', ['decision']], ['People', ['person']], ['Sponsors', ['sponsor']], ['CE Scope Map', ['topic']]];
/** What you visited last → its tile. */
const VISITED = { orders: 'request', inventory: 'part', projects: 'task', events: 'event', sponsors: 'sponsor' };

/** The letters that were typed, marked. */
function marked(text, q) {
  const words = [...new Set(q.split(/\s+/).filter((w) => w.length > 1))].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return esc(text);
  return String(text ?? '').split(new RegExp(`(${words.join('|')})`, 'gi')).map((s, i) => (i % 2 ? `<mark>${esc(s)}</mark>` : esc(s))).join('');
}

/** What was found, as a row: { title, under, tile, side }. Without `now` (a database from before 167) it says what it always did. */
function foundRow(r) {
  const n = r.now || {}, k = RECORD[r.kind];
  const named = String(r.title).startsWith(`${r.id} · `) ? r.title.slice(r.id.length + 3) : r.title;   // its number is on the line under it
  const row = { title: named, under: r.sub || '', tile: kindTile(k.tile, { name: '' }), side: '', href: k.href(r.id, r) };
  if (r.kind === 'item') {
    const within = STATUS_WORD[r.sub] ? '' : r.sub;   // 139: found by what's written in it: "In a comment: …"
    const [cat, word] = [n.category || r.sub, n.status || STATUS_WORD[r.sub] || ''];
    return { ...row, under: r.under || within || r.id, side: `${word && !within ? `${statusShape({ todo: 0, done: 1 }[cat] ?? 0.5, { size: 15 })}<span title="${esc(word)}">${esc(word)}</span>` : ''}${n.owner ? face(n.owner) : ''}` };
  }
  if (r.kind === 'request') {
    const way = requestWay({ status: n.status || r.sub, already_paid: n.paid });
    return { ...row, under: r.id, side: `<span title="${esc(n.status || r.sub)}">${esc(n.status || r.sub)}</span>${way.stopped ? '' : track(way.done, way.of, { back: way.back })}` };
  }
  if (r.kind === 'part' && n.left != null) {
    const low = n.left <= 0 ? 'Out' : n.keep > 0 && n.left <= n.keep ? 'Low' : '';   // as on the shelves (Inventory)
    return { ...row, side: `${low ? `<b class="os-pal-low${n.left <= 0 ? ' is-out' : ''}">${low}</b>` : ''}<span>${esc(Number(n.left).toLocaleString('en-US'))}${n.unit && n.unit !== 'ea' ? ` ${esc(n.unit)}` : ''} left</span>` };
  }
  if (r.kind === 'event' && n.at) return { ...row, under: new Date(n.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).replace(':00', ''), side: dateChip(n.at, { what: 'On', done: daysTo(n.at) < 0 }) };
  if (r.kind === 'sponsor') return { ...row, tile: vendorTile(named, { name: '' }) };
  if (r.kind === 'person') return { ...row, tile: face(r.title, { size: 'lg', alone: false }) };
  if (r.kind === 'project') return { ...row, under: n.division_name || r.sub, tile: n.division ? subsystemTile({ name: n.subsystem, icon: n.icon, division_id: n.division }) : row.tile };
  return row;
}

const CSS = `
.os-pal{position:fixed;inset:0;z-index:2000;display:flex;justify-content:center;align-items:flex-start;padding:12vh 16px 16px;background:rgba(8,20,38,.38)}
.os-pal[hidden]{display:none}
.os-pal-box{width:640px;max-width:100%;max-height:min(72vh,560px);display:flex;flex-direction:column;border-radius:12px;overflow:hidden;
  background:var(--surface,#fff);color:var(--text,#1f242b);border:1px solid var(--border,#e0e2e5);box-shadow:0 24px 64px rgba(11,37,69,.28);
  font:14px/1.4 var(--font,Inter,system-ui,sans-serif);text-align:left}
.os-pal-in{display:flex;align-items:center;gap:10px;padding:0 14px;border-bottom:1px solid var(--border,#e0e2e5)}
.os-pal-in span{color:var(--muted,#59616b);font-size:16px}
.os-pal-in input{flex:1;min-width:0;height:50px;border:0;outline:0;background:none;color:inherit;font:inherit;font-size:16px;padding:0;min-height:0;box-shadow:none}
.os-pal-list{overflow:auto;padding:6px;flex:1}
.os-pal-group{padding:8px 10px 4px;font-size:12px;font-weight:600;color:var(--muted,#59616b);}
.os-pal-row{display:flex;align-items:center;gap:12px;padding:5px 10px;min-height:40px;border-radius:8px;color:inherit;text-decoration:none;cursor:pointer;min-width:0}
.os-pal-row[aria-selected=true]{background:var(--nav-active,#e9eaed)}
.os-pal-row.is-two{min-height:52px}
.os-pal-ic{flex:none;display:grid;place-items:center;width:34px;color:var(--muted,#59616b)}
.os-pal .os-tile{width:34px;height:34px}
.os-pal-side{flex:none;display:flex;align-items:center;gap:8px;max-width:45%;color:var(--muted,#59616b);font-size:12.5px;white-space:nowrap}
.os-pal-side>span:not([class]){overflow:hidden;text-overflow:ellipsis}
.os-pal-side .os-track{width:84px}
.os-pal-low{color:var(--st-warning-fg,#7a5200)}.os-pal-low.is-out{color:var(--st-danger-fg,#8c1d18)}
.os-pal mark{background:none;color:inherit;font-weight:700;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:2px}
.os-pal-go{display:none}.os-pal-row[aria-selected=true] .os-pal-go{display:inline}
.os-pal.is-bare .os-tile,.os-pal.is-bare .os-avatar{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:50%;background:var(--border,#e0e2e5);font-size:11px;font-weight:600}
.os-pal.is-bare .os-tile{border-radius:8px}.os-pal.is-bare :is(.os-shape,.os-track){display:none}.os-pal.is-bare .os-date{display:inline-flex;gap:4px}
.os-pal-t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.os-pal-u{display:block;color:var(--muted,#59616b);font-size:12px;overflow:hidden;text-overflow:ellipsis}
.os-pal-h{flex:none;color:var(--muted,#59616b);font-size:12px;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.os-pal-no{margin:0;padding:10px;color:var(--muted,#59616b);font-size:13px}
.os-pal-none{padding:18px 12px;color:var(--muted,#59616b);text-align:center}
.os-pal-foot{display:flex;gap:14px;padding:8px 14px;border-top:1px solid var(--border,#e0e2e5);color:var(--muted,#59616b);font-size:12px;background:var(--surface-2,#f9f9fa)}
.os-pal-foot kbd,.os-pal-go kbd,.os-keys kbd{font:600 12px/1 var(--font,Inter,system-ui,sans-serif);padding:2px 5px;border-radius:4px;border:1px solid var(--border,#e0e2e5);background:var(--surface,#fff);color:var(--text,#1f242b)}
[data-theme=dark] .os-pal{background:rgba(0,0,0,.55)}
[data-theme=dark] .os-pal-box{background:var(--surface,#1c2025);color:var(--text,#e6e8eb);border-color:var(--border,#363c46);box-shadow:0 24px 64px #000c}
[data-theme=dark] .os-pal-row[aria-selected=true]{background:var(--nav-active,#282e37)}
[data-theme=dark] .os-pal-foot{background:var(--surface-2,#232830)}
@media(max-width:640px){.os-pal{padding:8px}.os-pal-box{max-height:calc(100vh - 16px)}.os-pal-foot{display:none}.os-pal-side{max-width:40%}.os-pal-side .os-track{width:52px;min-width:0}}
`;

/** This app's page links (the top bar's, or under the app in the sidebar) (what "Go to" offers), including ones folded into "More ▾". */
function pageLinks() {
  const seen = new Set();
  return [...document.querySelectorAll('.topbar .nav > a, .os-bar nav a, .os-subnav a')]
    .filter((a) => !a.classList.contains('os-nav-apps') && !a.hidden && a.getAttribute('href') && a.textContent.trim())
    .map((a) => ({ title: a.textContent.replace(/\s+/g, ' ').trim(), href: a.href, el: a }))
    .filter((p) => !seen.has(p.title) && seen.add(p.title));
}

/** How well a command matches what's typed: every word typed must appear in its title or keywords. 0 = no match. */
const score = (title, keywords, q) => {
  if (!q) return 1;
  const t = title.toLowerCase();
  const all = `${t} ${String(keywords || '').toLowerCase()}`;
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.every((w) => all.includes(w))) return 0;
  if (t.startsWith(q)) return 4;
  const starts = t.split(/[\s·/:–-]+/);
  if (words.every((w) => starts.some((s) => s.startsWith(w)))) return 3;
  return words.every((w) => t.includes(w)) ? 2 : 1;
};


export function mountCommandPalette({ supabase = null, apps = null } = {}) {
  if (supabase) state.supabase = supabase;
  if (apps) state.appsSource = apps;
  if (state.mounted) return;
  state.mounted = true;

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'os-pal';
  root.hidden = true;
  root.innerHTML = `<div class="os-pal-box" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="os-pal-in"><span aria-hidden="true">⌕</span><input type="text" role="combobox" aria-expanded="true" aria-controls="os-pal-list"
        aria-autocomplete="list" placeholder="Search or jump to…" autocomplete="off" spellcheck="false" aria-label="Search or jump to"></div>
      <div class="os-pal-list" id="os-pal-list" role="listbox"></div>
      <div class="os-pal-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span><span style="margin-left:auto">${esc(PALETTE_KEY)}</span></div>
    </div>`;
  document.body.append(root);
  const box = root.querySelector('input');
  const listEl = root.querySelector('.os-pal-list');
  let rows = [];        // what's shown, in order: { title, hint, icon, href, run, group }
  let sel = 0;
  let records = [];     // database matches for `recordsFor`
  let recordsFor = '';
  let ownFailed = false;
  let wiringFor = '';   // the wiring is asked for by itself: a big drawing takes longer than everything else
  let timer = 0;
  let lastFocus = null;
  let appList = [];
  let settings = null;
  let menu = { apps: [], known: null };   // every app there is, for the ones this person can't open

  const builtIns = () => [
    { id: 'os-home', title: 'Today', icon: 'today', href: appUrl(''), keywords: 'one.solar home screen apps start', group: 'Actions' },
    {
      id: 'os-theme', group: 'Actions', icon: 'eye', keywords: 'appearance theme dark light mode',
      title: document.documentElement.getAttribute('data-theme') === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
      run: () => setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'),
    },
    ...(getTheme() !== 'auto' ? [{ id: 'os-theme-auto', group: 'Actions', icon: 'eye', title: 'Match my device (light / dark)', keywords: 'appearance theme auto', run: () => setTheme('auto') }] : []),
    { id: 'os-account', title: 'My account & notifications', icon: 'me', href: appUrl('account/'), keywords: 'profile settings email password', group: 'Actions' },
  ];

  function build() {
    const q = box.value.trim().toLowerCase();
    const groups = [];
    const own = ownNow(), seen = new Set();
    const put = (name, items) => {
      const list = own ? items.filter((r) => !r.href || !seen.has(full(r.href))) : items;
      for (const r of own ? list : []) [r.href, r.covers].forEach((h) => h && seen.add(full(h)));
      const there = groups.find(([n]) => n === name);
      if (there) there[1].push(...list);
      else if (list.length) groups.push([name, list]);
    };
    const add = (name, items, max) => put(name, items.map((c) => ({ ...c, s: score(c.title, c.keywords, q) }))
      .filter((c) => c.s > 0).sort((a, b) => b.s - a.s).slice(0, max));
    const found = q.length >= 2 && recordsFor === q ? records : [];
    const here = location.href.split('#')[0];
    if (own) {
      put('Work', found.filter((r) => r.kind === 'item').map(foundRow));
      for (const [name, items, max] of own.groups(!!q)) add(name, items, max);
    }
    // nothing typed yet: what you opened last, else where you can go
    const lately = q ? [] : recentVisits().filter((v) => !own || v.app !== own.app).slice(0, 7).map((v) => ({ title: v.title, under: /\d/.test(v.id) ? v.id : '', tile: v.app === 'sponsors' ? vendorTile(v.title, { name: '' }) : kindTile(VISITED[v.app] || 'update', { name: '' }), href: appUrl(v.href) }));
    if (lately.length) put(own ? 'Visited in other apps' : 'Visited last', lately);
    else add('Go to', pageLinks().map((p) => ({ ...p, icon: 'arrow' })), q ? 6 : 8);
    // Pages of the other apps, for apps that haven't put them forward themselves (Today, Solar Evals): once you type
    const shown = new Set(pageLinks().map((p) => p.title));
    const typed = q && state.access?.member ? typedCommands((p) => state.access.can(p)).filter((c) => !state.commands.has(c.id) && !shown.has(c.title)).map((c) => ({ ...c, href: appUrl(c.href) })) : [];
    add('Actions', [...state.commands.values(), ...typed, ...builtIns()].map((c) => ({ ...c, icon: ICONS[c.icon] ? c.icon : c.icon === '→' ? 'arrow' : 'plus' })), q ? 6 : 5);
    if (q.length >= 2 && settings) {
      const mine = settings.findSettings(q, settings.who, 8, { every: true }).map((s) => ({
        title: `${s.name}: ${s.line[0].toLowerCase() === s.line[0] || /^[A-Z]{2}/.test(s.line) ? s.line : s.line[0].toLowerCase() + s.line.slice(1)}`,
        icon: s.group === 'yours' ? 'me' : 'admin', href: appUrl(s.href), hint: s.app, setting: true,
      }));
      const yours = (r) => r.icon === 'me';
      if (mine.some(yours)) groups.push(['Yours', mine.filter(yours).slice(0, 3)]);
      if (!mine.every(yours)) groups.push(['Settings you can change', mine.filter((r) => !yours(r)).slice(0, 5)]);
    }
    add('Apps', appList.map((a) => ({ title: a.name, keywords: OLD_NAMES[a.id], app: a, href: a.url, hint: a.url.split('#')[0] === here ? 'This app' : '', external: a.external })), q ? 5 : 0);
    for (const [name, list] of namedFirst(FOUND.map(([name, kinds]) => [name, found.filter((r) => kinds.includes(r.kind)).map(foundRow)]), q)) put(name, list);
    rows = groups.flatMap(([g, list]) => list.map((r) => ({ ...r, group: g })));
    sel = Math.min(sel, Math.max(rows.length - 1, 0));
    let i = -1;
    const looking = q.length >= 2 && state.supabase && (recordsFor !== q || wiringFor !== q);
    // an app they can't open: said once, whatever else is found
    const shut = q && state.access?.member ? notOpenTo(q, (p) => state.access.can(p), menu.apps, menu.known) : [];
    const no = (own && ownFailed && recordsFor === q ? `<p class="os-pal-no" role="alert">${esc(own.failed)}</p>` : '') + (shut.length ? `<p class="os-pal-no" role="status">${esc(noPermission(shut.join(' or ')))}</p>` : '');
    listEl.innerHTML = no + (rows.length
      ? groups.map(([g, list]) => `<div class="os-pal-group" role="presentation">${esc(g)}</div>${list.map((r) => {
          i++;
          const side = r.side || (r.hint ? esc(r.hint) : r.tile ? '<span class="os-pal-go" aria-hidden="true"><kbd>↵</kbd></span>' : '');
          return `<div class="os-pal-row${r.under ? ' is-two' : ''}" role="option" id="os-pal-${i}" data-i="${i}" aria-selected="${i === sel}">
            <span class="os-pal-ic" aria-hidden="true">${r.tile || (r.app ? appIcon(r.app) : icon(r.icon, 18))}</span><span class="os-pal-t" title="${esc([r.title, r.under].filter(Boolean).join(' · '))}">${marked(r.title, q)}${r.external ? ' ↗' : ''}${r.under ? `<small class="os-pal-u">${marked(r.under, q)}</small>` : ''}</span>${side ? `<span class="${r.side || !r.hint ? 'os-pal-side' : 'os-pal-h'}">${side}</span>` : ''}</div>`;
        }).join('')}`).join('')
      : no && !looking ? '' : `<p class="os-pal-none">${looking ? 'Searching…' : 'Nothing matches. Try a person, a request number, a part, a wire, a sponsor or a page name.'}</p>`);
    box.setAttribute('aria-activedescendant', rows.length ? `os-pal-${sel}` : '');
  }

  function move(to) {
    if (!rows.length) return;
    sel = (to + rows.length) % rows.length;
    listEl.querySelectorAll('.os-pal-row').forEach((el) => el.setAttribute('aria-selected', String(+el.dataset.i === sel)));
    listEl.querySelector(`#os-pal-${sel}`)?.scrollIntoView({ block: 'nearest' });
    box.setAttribute('aria-activedescendant', `os-pal-${sel}`);
  }

  /** Draw again, still on the row Enter would open. */
  function redraw() {
    const on = rows[sel];
    build();
    const now = on ? rows.findIndex((r) => r.title === on.title && r.href === on.href) : -1;
    if (now >= 0 && now !== sel) move(now);
  }

  function choose(r, newTab = false) {
    if (!r) return;
    if (r.setting && !newTab) rememberResults({ to: r.href, words: box.value.trim(), in: 'palette' });
    close();
    if (r.run) return r.run();
    if (r.el && !newTab) return r.el.click();   // the app's own link (its click handlers, hash routing)
    if (newTab || r.external) return void window.open(r.href, '_blank', 'noopener');
    location.href = r.href;
  }

  async function search(q) {
    if (!state.supabase || q.length < 2) return;
    const fetchRows = (fn) => state.supabase.rpc(fn, { p_q: q, p_limit: 5 }).then(({ data, error }) => (!error && Array.isArray(data) ? data.filter((r) => RECORD[r.kind]) : []), () => []);
    const typing = () => box.value.trim().toLowerCase() !== q;   // they kept typing
    const wiring = fetchRows('gw_search');
    const own = ownNow();
    let failed = false;
    const [all, first] = await Promise.all([fetchRows('search_everything'), own ? own.find(q).catch((err) => (console.error(err), (failed = true), [])) : []]);
    if (typing()) return;
    // the app's own first; what the site knows about the same thing (its step, who has it) comes along
    const same = (r) => all.find((x) => x.kind === r.kind && x.id === r.id);
    const rest = [...first.map((r) => ({ ...r, now: same(r)?.now || r.now })), ...all.filter((x) => !first.some((r) => r.kind === x.kind && r.id === x.id))];
    [records, recordsFor, wiringFor, ownFailed] = [rest, q, '', failed];
    if (sel) redraw(); else build();
    const wires = await wiring;
    if (typing()) return;
    [records, wiringFor] = [[...rest, ...wires], q];
    redraw();
  }

  box.addEventListener('input', () => {
    sel = 0;
    build();
    clearTimeout(timer);
    const q = box.value.trim().toLowerCase();
    if (q.length >= 2 && state.supabase) timer = setTimeout(() => search(q), 160);
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), move(sel + 1));
    else if (e.key === 'ArrowUp') (e.preventDefault(), move(sel - 1));
    else if (e.key === 'Enter') (e.preventDefault(), choose(rows[sel], e.ctrlKey || e.metaKey));
    else if (e.key === 'Escape') (e.preventDefault(), close());
    else if (e.key === 'Tab') e.preventDefault();
  });
  listEl.addEventListener('mousemove', (e) => {
    const row = e.target.closest('.os-pal-row');
    if (row && +row.dataset.i !== sel) move(+row.dataset.i);
  });
  listEl.addEventListener('click', (e) => {
    const row = e.target.closest('.os-pal-row');
    if (row) choose(rows[+row.dataset.i], e.ctrlKey || e.metaKey);
  });
  root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });

  async function open(text = '') {
    lastFocus = document.activeElement;
    root.hidden = false;
    root.classList.toggle('is-bare', !getComputedStyle(document.documentElement).getPropertyValue('--face'));   // a page without onesolar.css (GatorWire): words, no shapes
    if (state.supabase && state.access) loadDivisionColors(state.supabase);
    box.value = text;
    sel = 0;
    records = [];
    recordsFor = wiringFor = '';
    build();
    box.focus();
    ownNow()?.ready().then(() => root.hidden || (sel ? redraw() : build()), () => {});
    search(box.value.trim().toLowerCase());   // opened with words already in it: look for them now
    if (!settings || state.access) settings = await loadSettings().catch(() => null);
    try { appList = state.appsSource ? await state.appsSource() : []; } catch { appList = []; }
    menu = { apps: (await import('../hub/apps.js').catch(() => ({ APPS: [] }))).APPS, known: notOpen() };
    if (!root.hidden) build();
  }
  function close() {
    if (root.hidden) return;
    root.hidden = true;
    clearTimeout(timer);
    if (lastFocus?.isConnected) lastFocus.focus?.();
  }
  state.open = open;
  state.accessChanged = async () => {
    if (root.hidden) return;
    settings = await loadSettings().catch(() => null);
    build();
  };

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (!root.hidden) close();
      else if (!document.querySelector('dialog:modal')) open();   // it would open behind the dialog
    }
  });
  addEventListener('hashchange', close);
  addEventListener('onesolar:palette', (e) => open(e.detail));   // "← Back to results for …" (way-back.js)
}
