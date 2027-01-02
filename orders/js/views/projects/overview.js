/**
 * A Space's Overview: how it's going (how much is done, the updates), three numbers to act on that open the items they count, then
 * what's coming, who's in it and its money. Every number follows the car chosen at the top.
 */
import { esc, fmtDate, fmtDateTime, fmtMoney, askText, softReads } from '../../ui.js';
import { todayISO } from '../../projects/schedule.js';
import { saidOf } from '../../projects/core.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { pm } from '../../projects/api.js';
import { runsBecause, leadFirst } from '../../projects/whoRuns.js';
import { projectHref, itemHref, personName, whoAt, can, rich, ie, dueChip, attempt, invalidate } from './kit.js';
import { bindInline } from './inline.js';
import { howCard, bindUpdateCard } from './updates.js';
import { isReadyMade } from './spaceWords.js';
import { quickCounts } from './quickFilters.js';
import { spaceAlumniCard, bindSpaceAlumni } from './alumni.js';
import { from } from '../../wayBack.js';
import { face, kindTile, workKind } from '../../../../shared/look.js';
import { icon } from '../../../../shared/icons.js';

const COMING = 5;
const FACES = 4;

export async function renderOverview(el, scope) {
  const { b, project, cfg, rerender, only } = scope;
  const load = softReads();
  const [{ items: all }, counts, updates, people, events, alumniCard, spend, late, whole] = await Promise.all([
    pm.searchAll({ project: project.id, cars: only, sort: 'rank' }, 3000), quickCounts(scope),
    load(pm.spaceUpdates(project.id), [], 'its updates'), load(pm.spacePeople(project.id), { people: [] }, 'who works here'), pm.events({ projectIds: [project.id], limit: 15 }),
    project.archived_at ? '' : spaceAlumniCard(project.id),
    load(pm.projectSpend(project.id), null, 'what it spent'),   // 060
    load(pm.orderWarnings(project.id), [], 'late orders'),   // 061
    project.subsystem_id ? load(pm.subsystemSpend(project.id), null, "the subsystem's orders") : null,   // 097
  ]);
  const keyOf = new Map((await pm.itemsByIds([...new Set(events.map((e) => e.item_id).filter(Boolean))])).map((i) => [i.id, i.key]));
  const latest = events.map((e) => `<li><span class="muted small">${esc(fmtDateTime(e.created_at))}</span> <strong>${esc(e.actor_name || 'one.solar')}</strong> ${esc(saidOf(e.summary))}${keyOf.get(e.item_id) && !e.summary.includes(keyOf.get(e.item_id)) ? ` <a href="${itemHref(keyOf.get(e.item_id))}">${esc(keyOf.get(e.item_id))}</a>` : ''}</li>`);

  el.innerHTML = `${load.note()}<div class="pm-summary">
    ${howCard(b, project, updates, { done: all.filter((i) => i.category === 'done').length, total: all.length })}
    ${toActOn(b, project, all, counts)}
    ${comingUp(b, project, cfg, all)}
    ${whoIsHere(b, project, cfg, people.people)}
    ${spendCard(b, project, spend, late, whole)}
    ${alumniCard}
    ${isReadyMade(project.description) ? '' : project.description.includes('\n') || project.description.length > 160 || project.description.includes('](picture:') ? `<section class="card"><h2>About</h2><div class="pm-rich rt-text">${rich(project.description, `space:${project.id}`)}</div></section>` : ''}
    <details class="card pm-wide pm-latest"><summary><strong>What changed lately</strong></summary>
      ${latest.length ? `<ul class="pm-activity">${latest.join('')}</ul>` : '<p class="muted">Nothing has happened yet.</p>'}</details></div>`;

  bindUpdateCard(el, project, updates, rerender);
  bindSpaceAlumni(el, project.id, () => rerender());
  bindInline(el, { b, itemOf: (id) => all.find((i) => i.id === id), cfgOf: () => cfg, after: () => rerender() });   // "+ Owner"
  bindMoney(el, project, rerender);
}

/** What needs someone, each a number that opens exactly those items, with the faces it belongs to. What is nought isn't there. */
function toActOn(b, project, all, counts) {
  if (!all.length) return `<section class="card pm-wide"><p>Nothing has been added yet. <a href="${projectHref(project.key, 'board')}">Add the first item on the Board</a>.</p></section>`;
  const open = all.filter((i) => i.category !== 'done');
  const late = open.filter((i) => i.due_date && i.due_date < todayISO()).sort((x, y) => (x.due_date < y.due_date ? -1 : 1));
  const stuck = open.filter((i) => i.blocked);
  const why = stuck.map((i) => (i.blocked_reason || '').replace(/^waiting (on|for):?\s*/i, '')).filter(Boolean);
  const often = why.sort((x, y) => why.filter((w) => w === y).length - why.filter((w) => w === x).length)[0];   // the reason most of them share
  const faces = (rows) => {
    const who = [...new Set(rows.map((i) => i.owner_id).filter(Boolean))].map((id) => personName(b, id));
    return `<span class="pm-act-who"><span class="pm-faces">${who.slice(0, FACES).map((n) => face(n)).join('')}</span>${who.length > FACES ? `<span class="muted">+${who.length - FACES}</span>` : ''}</span>`;
  };
  const card = (quick, n, ico, word, about, end, bad) => (n ? `<a class="pm-act${bad ? ' is-bad' : ''}" href="${projectHref(project.key, 'list')}?quick=${quick}"><span class="pm-act-ico" aria-hidden="true">${icon(ico, 18)}</span>
      <strong>${n}</strong> <span class="pm-act-word">${word} ${about ? `<small title="${esc(about)}">${esc(about)}</small>` : ''}</span> ${end}</a>` : '');
  const cards = card('late', counts.late, 'clock', 'late', late[0] && `oldest: ${late[0].title}`, faces(late), true)
    + card('blocked', counts.blocked, 'hourglass', 'waiting on something', often, faces(stuck), true)
    + card('noowner', counts.noowner, 'hand', 'free to take', 'nobody has them yet', '<span class="pm-act-who"><span class="btn btn-sm">See them</span></span>');
  return cards && `<div class="pm-wide pm-acts">${cards}</div>`;
}

/** The next few dates. What's already late is counted above. */
function comingUp(b, project, cfg, all) {
  const today = todayISO();
  const next = all.filter((i) => i.category !== 'done' && i.due_date && i.due_date >= today).sort((x, y) => (x.due_date < y.due_date ? -1 : 1));
  return `<section class="card"><h2>Coming up</h2>
    ${next.length ? `<ul class="pm-coming">${next.slice(0, COMING).map((i) => { const t = cfg.typeById.get(i.type_id); return `<li>${kindTile(workKind(t), { size: 'sm', name: t?.name || '' })}<a href="${itemHref(i.key)}">${esc(i.title)}</a>${ie(b, cfg, i, 'owner', 'face')}<span class="pm-coming-day">${dueChip(i)}</span></li>`; }).join('')}</ul>` : '<p class="muted">Nothing open has a date ahead of it.</p>'}
    ${next.length > COMING ? `<p class="small"><a href="${projectHref(project.key, 'calendar')}">${next.length - COMING} more in the Calendar</a></p>` : ''}</section>`;
}

/** Who runs it, by name and with what makes them run it, the lead first, and who works here, as faces. */
function whoIsHere(b, project, cfg, people) {
  const run = leadFirst(people.filter((x) => x.level === 'runs')).map((x) => ({ id: x.id, name: personName(b, x.id), why: runsBecause(x, whoAt(b, cfg, x.id)).join(', ') }));
  const work = people.filter((x) => x.level === 'works').map((x) => personName(b, x.id));
  const more = [project.visibility === 'team' ? '' : '<span class="muted">Only the people here can see this Space.</span>',
    can(b, project.id, 'members') ? `<a href="${projectHref(project.key, 'settings/people')}">Add people</a>` : ''].filter(Boolean);
  return `<section class="card pm-here"><h2>People</h2>
    ${run.length ? `<h3>Run it</h3><ul>${run.map((x) => `<li>${face(x.name, { alone: false })} <span><a href="${esc(appUrl(`people/#/people/${x.id}`))}"><strong>${esc(x.name)}</strong></a>${x.why ? ` <small>${esc(x.why)}</small>` : ''}</span></li>`).join('')}</ul>` : ''}
    ${work.length ? `<h3>Work here</h3><ul class="is-faces">${work.map((n) => `<li>${face(n, { size: 'lg' })}</li>`).join('')}</ul>` : ''}
    ${run.length || work.length ? '' : '<p class="muted">Nobody yet.</p>'}
    ${more.length ? `<p class="small">${more.join(' ')}</p>` : ''}</section>`;
}

/** An amount without its cents, which stand in its title. */
const dollars = (n) => `<strong title="${esc(fmtMoney(n))}">${esc(fmtMoney(Math.round(n)).replace(/\.00$/, ''))}</strong>`;

/**
 * Orders this season (060, 097): what the subsystem's requests come to; without a subsystem, the requests linked to this Space's
 * items (on each item, "Parts & orders"). Spent: ordered or received; then approved, not ordered yet; then waiting for approval.
 * The Space's own budget and the linked requests one by one are folded under it.
 */
function spendCard(b, project, spend, late = [], whole = null) {
  if (!spend) return '';
  const sum = (sts) => spend.filter((r) => sts.includes(r.status)).reduce((s, r) => s + (Number(r.total) || 0), 0);
  const committedHere = sum(['Ordered', 'Received', 'Approved']);
  const budget = project.settings?.budget ?? null;
  const left = budget === null ? null : budget - committedHere;
  const mayEdit = can(b, project.id, 'configure');
  const season = whole?.count ? whole : null;
  if (!spend.length && budget === null && !late.length && !season) {
    return mayEdit ? `<section class="card pm-wide pm-oneline"><h2>Orders</h2><span class="muted small">No orders and no budget yet.</span>
      <button type="button" class="btn btn-sm" data-project-budget>Set budget…</button></section>` : '';
  }
  // each amount opens the requests it adds up (Orders)
  const orders = (q, html, cls = '') => `<a${cls ? ` class="${cls}"` : ''} href="${esc(appUrl(`orders/#/requests?${new URLSearchParams(q)}`))}"${from(project.name)}>${html}</a>`;
  const amount = (q, v, word) => { const inner = `${kindTile('request', { name: '' })}<span>${dollars(v)} <small>${word}</small></span>`; return q ? orders(q, inner, 'pm-money') : `<span class="pm-money">${inner}</span>`; };
  const linked = (st, sts, word) => {
    const rows = spend.filter((r) => sts.includes(r.status));
    return sum(sts) > 0 ? amount(rows.length <= 100 && { status: st, numbers: rows.map((r) => r.number).join(','), space: project.name }, sum(sts), word) : '';
  };
  const team = (st, v, word) => (v > 0 ? amount({ status: st, subsystem_id: project.subsystem_id, season: whole.season }, v, word) : '');
  const row = (html) => (html ? `<div class="pm-moneys">${html}</div>` : '');
  const here = row(linked('@spent', ['Ordered', 'Received'], 'spent') + linked('Approved', ['Approved'], 'approved, not ordered yet') + linked('Submitted', ['Submitted'], 'waiting for approval'));
  const list = spend.length ? `<ul class="pm-mini">${spend.slice(0, 12).map((r) => `<li><a href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(r.number)}`))}">${esc(r.number)}</a> ${esc(r.title)} <span class="muted small">${esc(r.status)} · ${esc(fmtMoney(r.total))} · ${r.items.map((k) => `<a href="${itemHref(k)}">${esc(k)}</a>`).join(', ')}</span></li>`).join('')}</ul>${spend.length > 12 ? `<p class="muted small">and ${spend.length - 12} more.</p>` : ''}` : '';
  const budgetLine = budget === null ? '' : `<p>Budget <strong>${esc(fmtMoney(budget))}</strong> · <span class="${left < 0 ? 'is-late' : ''}">${left < 0 ? `${esc(fmtMoney(-left))} over` : `${esc(fmtMoney(left))} left`}</span></p>`;
  const change = mayEdit ? `<p class="muted small">Orders not placed are flagged ${esc(String(project.settings?.order_lead_days ?? 7))} days before their item starts.
      <button type="button" class="btn btn-sm" data-order-lead>Change…</button> <button type="button" class="btn btn-sm" data-project-budget>Set budget…</button></p>` : '';
  const folded = `${season && spend.length ? here : ''}${list}${change}`;
  return `<section class="card pm-wide pm-orders"><h2>${season ? 'Orders this season' : 'Orders'}</h2>
    ${late.length ? `<div class="alert alert-warning"><strong>Not ordered in time:</strong><ul class="pm-mini">${late.map((w) => `<li><a href="${itemHref(w.key)}">${esc(w.key)}</a> ${esc(w.title)} ${w.start < todayISO() ? 'started' : 'starts'} ${esc(fmtDate(w.start))}; <a href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(w.number)}`))}">${esc(w.number)}</a> is ${esc(w.status)}.</li>`).join('')}</ul></div>` : ''}
    ${season ? row(team('@spent', season.spent, 'spent') + team('Approved', season.committed, 'approved, not ordered yet') + team('Submitted', season.waiting, 'waiting for approval')) : here}
    ${season ? `<p class="small">${orders({ status: '@sent', subsystem_id: project.subsystem_id, season: season.season }, `${season.count} request${season.count === 1 ? '' : 's'}`)}</p>` : ''}
    ${budgetLine}
    ${folded ? `<details><summary>${spend.length ? `Linked to items here (${spend.length})${mayEdit ? ' and budget' : ''}` : 'Budget and warnings'}</summary>${folded}</details>` : ''}
  </section>`;
}

function bindMoney(el, project, rerender) {
  el.querySelector('[data-project-budget]')?.addEventListener('click', async () => {
    const dollars = (t) => Number(t.replace(/[$,\s]/g, ''));
    const v = await askText({ title: 'Space budget', label: 'Budget ($)', placeholder: '1500', required: false, ok: 'Save', value: project.settings?.budget ?? '',
      hint: 'What this Space may spend on Orders. Leave it empty for none. Shown next to what its linked requests cost.',
      check: (t) => (dollars(t) >= 0 ? '' : 'Enter a dollar amount, or leave it empty.') });
    if (v === null) return;
    const n = v === '' ? null : dollars(v);
    if (await attempt(() => pm.saveProject(project.id, { settings: { budget: n } }), 'Budget saved.')) (invalidate(), rerender());
  });
  el.querySelector('[data-order-lead]')?.addEventListener('click', async () => {
    const v = await askText({ title: 'Warn about orders', label: 'Days before an item starts', placeholder: '7', required: false, ok: 'Save', value: project.settings?.order_lead_days ?? 7,
      hint: "An item linked to an Orders request that isn't ordered yet is a warning this many days before it starts, and its owner and the Space lead are told.",
      check: (t) => (Number.isInteger(Number(t)) && Number(t) >= 0 && Number(t) <= 365 ? '' : 'Enter a whole number of days, 0 to 365.') });
    if (v === null) return;
    const n = v.trim() === '' ? 7 : Number(v);
    if (await attempt(() => pm.saveProject(project.id, { settings: { order_lead_days: n } }), 'Saved.')) (invalidate(), rerender());
  });
}
