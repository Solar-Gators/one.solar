/**
 * People (people/, approved person-page mockup): everyone on the team, and a page per person with what they're doing
 * across one.solar: their open Workbench items, purchase requests, events, the parts they used, and (for people who
 * may see them) their evaluations.
 *
 * Nothing new in the database: every section is read with the viewer's own access (row-level security), so a person
 * only ever sees what they could already see in that app. A section the viewer can't read is left out, never shown
 * as zero. Attendance is only worked out for yourself and for people who see every event (events.attendance, Admin),
 * because anyone else would only count the events they host.
 */
import { handOver, mayHandOver } from './handOver.js';
import { supabase } from '../supabase.js';
import { auth } from '../auth.js';
import { esc, fmtDate, fmtMoney, initials, statusBadge, round2, STATUS } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { describeLinks } from '../related.js';

const UUID = /^[0-9a-f-]{36}$/i;
const ok = (res) => {
  if (res.error) throw res.error;
  return res.data || [];
};
/** One section's rows, or null when this viewer can't read them (the section is then left out). */
const tryRead = (p) => Promise.resolve(p).then(ok).catch(() => null);

const memberRoles = (roles) => roles.filter((r) => r !== 'guest' && r !== 'alumni');
const roleLabels = (keys) => {
  const shown = keys.length > 1 ? keys.filter((k) => k !== 'member') : keys;
  return shown.map((k) => auth.roles.find((r) => r.key === k)?.label || k);
};

async function loadOrg() {
  const [divs, subs, links] = await Promise.all([
    tryRead(supabase.from('org_divisions').select('id, name, sort').order('sort').order('name')),
    tryRead(supabase.from('org_subsystems').select('id, division_id, name, sort').order('sort').order('name')),
    tryRead(supabase.from('person_org').select('*')),
  ]);
  const div = new Map((divs || []).map((d) => [d.id, d]));
  const sub = new Map((subs || []).map((s) => [s.id, s]));
  const byPerson = new Map();
  for (const l of links || []) {
    const name = [div.get(l.division_id)?.name, sub.get(l.subsystem_id)?.name].filter(Boolean).join(' · ') + (l.leads ? ' (lead)' : '');
    if (!name) continue;
    const list = byPerson.get(l.user_id) || [];
    list.push({ name, main: l.main, divisionId: l.division_id, subsystemId: l.subsystem_id, division: div.get(l.division_id)?.name || '', subsystem: sub.get(l.subsystem_id)?.name || '', subSort: sub.get(l.subsystem_id)?.sort ?? 999, divSort: div.get(l.division_id)?.sort ?? 999 });
    byPerson.set(l.user_id, list.sort((a, b) => b.main - a.main));
  }
  return { byPerson, divisions: divs || [] };
}

export const personHref = (id) => `${appUrl('people/')}#/people/${encodeURIComponent(id)}`;

/** A person's name as a link to their page (a plain name when there's no id). */
export function personLink(id, name) {
  const chip = `<span class="os-avatar" aria-hidden="true">${esc(initials(name))}</span><span>${esc(name)}</span>`;
  return id ? `<a class="os-person" href="${esc(personHref(id))}">${chip}</a>` : `<span class="os-person">${chip}</span>`;
}

// ---- The directory ------------------------------------------------------------------------------------------

let dirQuery = '';
let dirUnplaced = false;
const SETTLED_DAYS = 14;   // after this, someone with no subsystem has probably been missed

export async function renderPeople(el, ctx) {
  // ?subsystem=<id> or ?division=<id>: just those people (the numbers on Admin → Divisions & subsystems)
  const only = { subsystem: ctx?.params?.query?.get('subsystem') || '', division: ctx?.params?.query?.get('division') || '' };
  const [profiles, { byPerson, divisions }] = await Promise.all([
    supabase.from('profiles').select('id, full_name, email, created_at, accepted_at, profile_roles(role)').order('full_name').then(ok),
    loadOrg(),
  ]);
  const people = profiles
    .map(({ profile_roles, ...p }) => ({ ...p, roles: memberRoles((profile_roles || []).map((r) => r.role)), org: byPerson.get(p.id) || [] }))
    .filter((p) => p.roles.length);
  const place = only.subsystem || only.division ? people.flatMap((p) => p.org).find((o) => (only.subsystem ? o.subsystemId === only.subsystem : o.divisionId === only.division)) : null;
  const onlyName = only.subsystem || only.division ? (place ? (only.subsystem ? place.subsystem : place.division) : 'an empty subsystem') : '';
  const order = new Map(divisions.map((d, i) => [d.name, i]));

  // For whoever can change people's subsystems (Chief Engineers, Admins): on the team two weeks or more, and in none
  const mayPlace = auth.can('people.subsystems') || auth.can('users.manage');
  const isUnplaced = (p) => !p.org.length && Date.now() - new Date(p.accepted_at || p.created_at) > SETTLED_DAYS * 864e5;
  const unplaced = mayPlace ? people.filter(isUnplaced).length : 0;
  if (!unplaced) dirUnplaced = false;

  const draw = () => {
    const q = dirQuery.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);   // every word, in any order: "chassis lead"
    const shown = people.filter((p) => {
      if (dirUnplaced && !isUnplaced(p)) return false;
      if (only.subsystem && !p.org.some((o) => o.subsystemId === only.subsystem)) return false;
      if (only.division && !p.org.some((o) => o.divisionId === only.division)) return false;
      const about = [p.full_name, p.email, ...p.org.flatMap((o) => [o.name, o.division]), ...roleLabels(p.roles)].join(' ').toLowerCase();
      return words.every((w) => about.includes(w));
    });
    const groups = new Map();
    for (const p of shown) {
      const key = p.org[0]?.division || 'Not in a division yet';
      groups.set(key, [...(groups.get(key) || []), p]);
    }
    const keys = [...groups.keys()].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b));
    /** A division's people, then each subsystem's under its name: [['', whole division], ['Battery', people], …]. */
    const bySubsystem = (list) => {
      const subs = new Map();
      for (const p of list) subs.set(p.org[0]?.subsystem || '', [...(subs.get(p.org[0]?.subsystem || '') || []), p]);
      const sort = (l) => l[0].org[0]?.subSort ?? 999;
      return [...subs].sort(([a, x], [z, y]) => (a ? 1 : 0) - (z ? 1 : 0) || sort(x) - sort(y) || a.localeCompare(z));
    };
    const row = (p) => `<a class="os-people-row" href="#/people/${esc(p.id)}">
        <span class="os-avatar os-avatar-lg" aria-hidden="true">${esc(initials(p.full_name || p.email))}</span>
        <span class="os-people-name">${esc(p.full_name || p.email)}</span>
        <span class="os-people-org">${esc(p.org.map((o) => o.name).join(', '))}</span>
        <span class="os-people-roles">${roleLabels(p.roles).map((r) => `<span class="os-tag">${esc(r)}</span>`).join('')}</span>
      </a>`;
    el.querySelector('[data-people-list]').innerHTML = shown.length
      ? keys.map((k) => `<section class="os-people-group" aria-label="${esc(k)}"><h2 class="os-label">${esc(k)} <span class="os-count-n">${groups.get(k).length}</span></h2>
          <div class="os-people-rows">${bySubsystem(groups.get(k)).map(([name, list]) => `${name ? `<h3 class="os-people-sub">${esc(name)} <span class="os-count-n">${list.length}</span></h3>` : ''}${list.map(row).join('')}`).join('')}</div></section>`).join('')
      : `<div class="empty">${q ? 'Nobody matches.' : 'Nobody on the team yet.'}</div>`;
    el.querySelector('[data-people-count]').textContent = `${shown.length} ${shown.length === 1 ? 'person' : 'people'}`;
  };

  el.innerHTML = `
    <div class="page-header"><div><h1>People</h1><p class="subtitle">Everyone on the team, by division. Open someone to see what they're working on.</p></div></div>
    <div class="list-bar">
      <input type="search" class="os-people-q" placeholder="Search by name, subsystem or role" aria-label="Search people" value="${esc(dirQuery)}">
      ${unplaced ? `<button type="button" class="os-chip" aria-pressed="false" data-unplaced>No subsystem yet (${unplaced})</button>` : ''}
      ${onlyName ? `<a class="os-chip" href="#/people">Only ${esc(onlyName)} <span aria-hidden="true">×</span><span class="sr-only">Show everyone</span></a>` : ''}
      <span class="muted small" data-people-count></span>
    </div>
    <p class="muted small" data-unplaced-note hidden>On the team for two weeks or more, and in no subsystem. Ask them, then set it in <a href="${esc(appUrl('admin/'))}#/admin/people?show=none">Admin → Divisions &amp; people</a>.</p>
    <div data-people-list></div>`;
  const chip = el.querySelector('[data-unplaced]');
  const drawChip = () => {
    chip?.setAttribute('aria-pressed', String(dirUnplaced));
    el.querySelector('[data-unplaced-note]').hidden = !dirUnplaced;
  };
  chip?.addEventListener('click', () => ((dirUnplaced = !dirUnplaced), drawChip(), draw()));
  drawChip();
  const q = el.querySelector('.os-people-q');
  q.addEventListener('input', () => ((dirQuery = q.value), draw()));
  draw();
}

// ---- One person ---------------------------------------------------------------------------------------------

const TABS = [
  ['work', 'Work'],
  ['requests', 'Requests'],
  ['events', 'Events'],
  ['inventory', 'Inventory'],
  ['evals', 'Evals'],
];
const WORK_TONE = { todo: '', doing: 'amber' };

async function loadPerson(id, config) {
  const me = auth.user?.id === id;
  const seesAttendance = me || auth.can('events.attendance') || auth.hasRole('admin');
  const [profile, roles, org] = await Promise.all([
    supabase.from('profiles').select('id, full_name, email, created_at, accepted_at').eq('id', id).maybeSingle().then((r) => {
      if (r.error) throw r.error;
      return r.data;
    }),
    tryRead(supabase.from('profile_roles').select('role').eq('user_id', id)),
    loadOrg(),
  ]);
  if (!profile) return null;

  const [work, requests, attended, invited, shifts, used] = await Promise.all([
    tryRead(supabase.from('pm_items').select('id, key, title, category, due_date, status_id, project_id').eq('owner_id', id).is('archived_at', null)
      .neq('category', 'done').order('due_date', { ascending: true, nullsFirst: false }).limit(60)),
    tryRead(supabase.from('requests').select('id, request_number, title, status, season, created_at')
      .eq('created_by', id).order('created_at', { ascending: false }).limit(100)),
    tryRead(supabase.from('ev_attendance').select('event_id, checked_in_at, late').eq('user_id', id)),
    seesAttendance ? tryRead(supabase.from('ev_invitees').select('event_id').eq('user_id', id)) : null,
    tryRead(supabase.from('ev_commitments').select('event_id, status').eq('user_id', id).eq('status', 'confirmed')),
    tryRead(supabase.from('inventory_movements').select('id, item_id, qty, unit_entered, qty_entered, subsystem_name, division_name, project, occurred_on, kind')
      .eq('actor_id', id).in('kind', ['consume', 'direct_use']).eq('reversal', false).order('created_at', { ascending: false }).limit(40)),
  ]);

  // Names for what the rows point at, each read with the viewer's access
  const eventIds = [...new Set([...(attended || []), ...(invited || []), ...(shifts || [])].map((x) => x.event_id))];
  const projectIds = [...new Set((work || []).map((w) => w.project_id))];
  const statusIds = [...new Set((work || []).map((w) => w.status_id))];
  const reqIds = (requests || []).map((r) => r.id);
  const [events, projects, statuses, lines, parts] = await Promise.all([
    eventIds.length ? tryRead(supabase.from('ev_events').select('id, title, starts_at, cancelled_at').in('id', eventIds)) : [],
    projectIds.length ? tryRead(supabase.from('pm_projects').select('id, key, name').in('id', projectIds)) : [],
    statusIds.length ? tryRead(supabase.from('pm_statuses').select('id, name').in('id', statusIds)) : [],
    reqIds.length ? tryRead(supabase.from('request_items').select('request_id, quantity, unit_price, shipping_cost').in('request_id', reqIds)) : [],
    (used || []).length ? describeLinks([...new Set(used.map((u) => u.item_id))].map((x) => ({ kind: 'inventory', ref_id: x }))).then((m) => m.get('inventory') || new Map()).catch(() => new Map()) : new Map(),
  ]);
  const ev = new Map((events || []).map((e) => [e.id, e]));
  const proj = new Map((projects || []).map((p) => [p.id, p]));
  const stat = new Map((statuses || []).map((s) => [s.id, s.name]));
  const now = Date.now();
  const past = (eid) => {
    const e = ev.get(eid);
    return e && !e.cancelled_at && new Date(e.starts_at).getTime() <= now;
  };

  const totals = new Map();
  for (const i of lines || []) totals.set(i.request_id, (totals.get(i.request_id) || 0) + (Number(i.quantity) || 0) * (Number(i.unit_price) || 0) + (Number(i.shipping_cost) || 0));
  const reqs = (requests || []).map((r) => ({ ...r, total: round2(totals.get(r.id) || 0) }));
  const counted = (r) => ![STATUS.DRAFT, STATUS.REJECTED, STATUS.CANCELLED].includes(r.status);
  const season = reqs.filter((r) => !config.season || r.season === config.season);

  return {
    me,
    profile,
    roles: memberRoles((roles || []).map((r) => r.role)),
    org: org.byPerson.get(id) || [],
    work: work && work.map((w) => ({ ...w, project: proj.get(w.project_id), status: stat.get(w.status_id) || '' })),
    requests: requests && reqs,
    seasonRequests: requests && season.filter(counted),
    attended: attended && attended.map((a) => ({ ...a, event: ev.get(a.event_id) })).filter((a) => a.event)
      .sort((a, b) => b.event.starts_at.localeCompare(a.event.starts_at)),
    attendance: seesAttendance && invited && attended
      ? { went: new Set(attended.filter((a) => past(a.event_id)).map((a) => a.event_id)).size, of: new Set(invited.filter((i) => past(i.event_id)).map((i) => i.event_id)).size }
      : null,
    shifts: shifts && shifts.map((s) => ev.get(s.event_id)).filter((e) => e && !e.cancelled_at),
    used: used && used.map((u) => ({ ...u, part: parts.get(u.item_id) })),
    evals: me || auth.can('evals.view') || auth.can('evals.all'),
  };
}

const when = (iso) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
};
const monthYear = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

const endOfDay = (w) => new Date(`${w.due_date}T23:59:59`).getTime();
const isLate = (w) => !!w.due_date && endOfDay(w) < Date.now();
/** What a number at the top narrows its tab to. */
const ONLY = { late: ['work', 'Overdue'], season: ['requests', "This season's requests"], came: ['events', 'Events they came to'], shifts: ['events', 'Shifts'] };

function statsHTML(p) {
  // each number opens the tab with exactly what it counts
  const cell = (label, value, sub, tab, only = '', bad = false) => `<button type="button" class="os-pstat${bad ? ' is-late' : ''}" data-go-tab="${tab}" data-only="${only}"><span class="os-label">${esc(label)}</span><span class="os-pstat-n">${esc(value)}</span><span class="os-pstat-sub">${esc(sub)}</span></button>`;
  const cells = [];
  if (p.attendance) {
    const { went, of } = p.attendance;
    cells.push(cell('Attendance', of ? `${Math.round((Math.min(went, of) / of) * 100)}%` : '—', of ? `${went} of ${of} events invited to` : 'No past events yet', 'events', 'came'));
  }
  if (p.work) {
    const late = p.work.filter(isLate).length;
    const soon = p.work.filter((w) => w.due_date && !isLate(w) && endOfDay(w) - Date.now() < 7 * 864e5).length;
    cells.push(cell('Open work', String(p.work.length), soon ? `${soon} due within a week` : 'Nothing due this week', 'work'));
    cells.push(cell('Overdue', String(late), late ? 'Past the due date' : 'Nothing is late', 'work', 'late', !!late));
  }
  if (p.seasonRequests) {
    const sum = p.seasonRequests.reduce((s, r) => s + r.total, 0);
    cells.push(cell('Requests', String(p.seasonRequests.length), `${fmtMoney(sum)} this season`, 'requests', 'season'));
  }
  if (p.shifts) {
    const next = p.shifts.filter((e) => new Date(e.starts_at).getTime() > Date.now()).sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
    cells.push(cell('Shifts', String(p.shifts.length), next ? `Next: ${when(next.starts_at)}` : 'None coming up', 'events', 'shifts'));
  }
  return cells.length ? `<section class="os-pstats" aria-label="At a glance" style="--n:${cells.length}">${cells.join('')}</section>` : '';
}

function tabBody(tab, p, only = '') {
  if (!only || ONLY[only]?.[0] !== tab) return tabRows(tab, p);
  const now = Date.now();
  const came = [...new Map((p.attended || []).filter((a) => !a.event.cancelled_at && new Date(a.event.starts_at).getTime() <= now).map((a) => [a.event_id, a])).values()];
  const picked = { late: { work: p.work?.filter(isLate) }, season: { requests: p.seasonRequests }, came: { attended: came, shifts: [] }, shifts: { onlyShifts: true } }[only];
  return `<p class="os-linked"><span class="chip">${esc(p.me && only === 'came' ? 'Events you came to' : ONLY[only][1])}</span><button type="button" class="link-btn small" data-only-off>Show all</button></p>${tabRows(tab, { ...p, ...picked })}`;
}

function tabRows(tab, p) {
  const none = (msg) => `<div class="empty">${esc(msg)}</div>`;
  const cant = none("This couldn't be loaded. Reload the page to try again.");
  if (tab === 'work') {
    if (!p.work) return cant;
    if (!p.work.length) return none('No open Workbench items.');
    return `${p.mayHandOver ? '<p><button type="button" class="btn btn-sm" data-hand-over>Hand over this work…</button></p>' : ''}<div class="os-plist">${p.work.map((w) => `<a class="os-prow" href="${esc(appUrl(`projects/#/projects/item/${encodeURIComponent(w.key)}`))}">
        <span class="os-rel-dot${WORK_TONE[w.category] ? ` tone-${WORK_TONE[w.category]}` : ''}" aria-hidden="true"></span>
        <span class="os-prow-code">${esc(w.key)}</span>
        <span class="os-prow-title">${esc(w.title)}</span>
        <span class="os-prow-meta">${esc(w.status)}</span>
        <span class="os-prow-meta">${esc(w.project?.name || '')}</span>
        <span class="os-prow-when${isLate(w) ? ' overdue' : ''}">${w.due_date ? esc(fmtDate(w.due_date)) : ''}</span>
      </a>`).join('')}</div>`;
  }
  if (tab === 'requests') {
    if (!p.requests) return cant;
    if (!p.requests.length) return none('No purchase requests.');
    return `<div class="os-plist">${p.requests.map((r) => `<a class="os-prow" href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(r.request_number)}`))}">
        <span class="os-prow-code">${esc(r.request_number)}</span>
        <span class="os-prow-title">${esc(r.title || 'Untitled request')}</span>
        <span class="os-prow-meta">${statusBadge(r.status)}</span>
        <span class="os-prow-meta">${esc(fmtMoney(r.total))}</span>
        <span class="os-prow-when">${esc(fmtDate(r.created_at))}${r.season ? ` · ${esc(r.season)}` : ''}</span>
      </a>`).join('')}</div>`;
  }
  if (tab === 'events') {
    if (!p.attended) return cant;
    const upcoming = (p.shifts || []).filter((e) => new Date(e.starts_at).getTime() > Date.now()).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const ev = (e, meta) => `<a class="os-prow" href="${esc(appUrl(`events/#/events/e/${encodeURIComponent(e.id)}`))}">
        <span class="os-prow-title">${esc(e.title)}</span><span class="os-prow-meta">${esc(meta)}</span><span class="os-prow-when">${esc(when(e.starts_at))}</span></a>`;
    if (p.onlyShifts) {
      const list = [...(p.shifts || [])].sort((a, b) => b.starts_at.localeCompare(a.starts_at));
      return list.length ? `<div class="os-plist">${list.map((e) => ev(e, 'Shift')).join('')}</div>` : none('No shifts.');
    }
    return `${upcoming.length ? `<h3 class="os-label">Shifts coming up</h3><div class="os-plist">${upcoming.map((e) => ev(e, 'Shift')).join('')}</div>` : ''}
      <h3 class="os-label">Checked in</h3>
      ${p.attended.length ? `<div class="os-plist">${p.attended.map((a) => ev(a.event, a.late ? 'Late' : 'On time')).join('')}</div>` : none('No check-ins you can see.')}`;
  }
  if (tab === 'inventory') {
    if (!p.used) return cant;
    if (!p.used.length) return none('No parts used.');
    return `<div class="os-plist">${p.used.map((u) => `<a class="os-prow" href="${esc(appUrl(u.part?.path || `inventory/#/inventory/items/${u.item_id}`))}">
        <span class="os-prow-code">${esc(u.part?.code || '')}</span>
        <span class="os-prow-title">${esc(u.part?.title || 'A part')}</span>
        <span class="os-prow-meta">${esc(`${Math.abs(Number(u.qty_entered ?? u.qty))}${u.unit_entered ? ` ${u.unit_entered}` : ''}`)}</span>
        <span class="os-prow-meta">${esc(u.project || u.subsystem_name || u.division_name || 'General')}</span>
        <span class="os-prow-when">${esc(fmtDate(u.occurred_on))}</span>
      </a>`).join('')}</div>`;
  }
  if (tab === 'evals') {
    return p.evals
      ? `<div class="os-pnote"><p>${p.me ? 'Your evaluations' : 'Evaluations'} are in Solar Evals.</p><a class="btn btn-secondary" href="${esc(appUrl('evals/'))}">Open Solar Evals</a></div>`
      : cant;
  }
  return '';
}

export async function renderPerson(el, { params, config, rerender }) {
  const id = params.id;
  if (!UUID.test(id || '')) {
    el.innerHTML = '<div class="empty">No such person.</div>';
    return;
  }
  const p = await loadPerson(id, config);
  if (!p) {
    el.innerHTML = '<div class="empty">No such person. <a href="#/people">Back to People</a></div>';
    return;
  }
  const name = p.profile.full_name || p.profile.email;
  p.mayHandOver = !!p.work?.length && await mayHandOver(p.work.map((w) => w.project_id));
  const counts = { work: p.work?.length, requests: p.requests?.length, events: p.attended?.length, inventory: p.used?.length };
  const tabs = TABS.filter(([k]) => (k === 'evals' ? p.evals : true));
  let tab = tabs.some(([k]) => k === params.query.get('tab')) ? params.query.get('tab') : 'work';
  let only = ONLY[params.query.get('only')]?.[0] === tab ? params.query.get('only') : '';
  const since = p.profile.accepted_at || p.profile.created_at;
  const teams = `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(p.profile.email)}`;

  el.innerHTML = `
    <div class="os-person-page">
      <span hidden data-crumb="${esc(name)}"></span>
      <header class="os-phead">
        <span class="os-avatar os-avatar-xl" aria-hidden="true">${esc(initials(name))}</span>
        <div class="os-phead-text">
          <h1>${esc(name)}</h1>
          <div class="os-phead-meta">
            ${roleLabels(p.roles).map((r) => `<span class="os-tag os-tag-blue">${esc(r)}</span>`).join('')}
            ${p.org.map((o) => `<span class="os-tag">${esc(o.name)}</span>`).join('')}
            ${since ? `<span class="muted small">On the team since ${esc(monthYear(since))}</span>` : ''}
          </div>
        </div>
        <div class="os-phead-actions">
          ${p.me ? `<a class="btn btn-secondary" href="${esc(appUrl('account/'))}">My account</a>` : `<a class="btn btn-secondary" href="${esc(teams)}" target="_blank" rel="noopener">Message on Teams</a>
          <a class="btn btn-secondary" href="mailto:${esc(p.profile.email)}">Email</a>`}
        </div>
      </header>
      ${statsHTML(p)}
      <div class="os-ptabs" role="tablist" aria-label="${esc(name)}">
        ${tabs.map(([k, label]) => `<button type="button" role="tab" id="ptab-${k}" aria-controls="ptab-panel" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}" data-tab="${k}">${esc(label)}${counts[k] != null ? `<span class="os-count-n">${counts[k]}</span>` : ''}</button>`).join('')}
      </div>
      <section id="ptab-panel" role="tabpanel" aria-labelledby="ptab-${tab}" class="os-ptab-panel">${tabBody(tab, p, only)}</section>
    </div>`;

  el.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-go-tab]');
    if (go) {
      show(go.dataset.goTab, false, go.dataset.only);
      const panel = el.querySelector('#ptab-panel');
      if (panel.getBoundingClientRect().top > window.innerHeight * 0.75) panel.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.target.closest('[data-only-off]')) return show(tab);
    if (e.target.closest('[data-hand-over]') && await handOver(id, name)) rerender();
  });
  const bar = el.querySelector('.os-ptabs');
  const show = (k, focus, narrowed = '') => {
    tab = k;
    only = narrowed;
    bar.querySelectorAll('[role="tab"]').forEach((b) => {
      const on = b.dataset.tab === k;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    const panel = el.querySelector('#ptab-panel');
    panel.setAttribute('aria-labelledby', `ptab-${k}`);
    panel.innerHTML = tabBody(k, p, only);
    const q = new URLSearchParams({ ...(k === 'work' ? {} : { tab: k }), ...(only ? { only } : {}) });
    history.replaceState(null, '', `#/people/${encodeURIComponent(id)}${q.size ? `?${q}` : ''}`);
  };
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) show(b.dataset.tab);
  });
  bar.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const keys = tabs.map(([k]) => k);
    const i = keys.indexOf(tab);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length;
    show(keys[next], true);
  });
}
