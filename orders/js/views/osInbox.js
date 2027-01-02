/**
 * one.solar Inbox (inbox/, the bell), for every app, with the selected one beside the list, Linear-style. Two tabs (101):
 * "Waiting on you" (my_inbox: it stays until you've done it; the number on the bell counts only these), in three groups: Late, Needs your answer,
 * Coming up (shared/waiting.js, the same order as Today), with what you need to decide beside it for requests and work items; and "Updates"
 * (one row per thing with the face of who did it, updateRows.js, and how far that thing is beside it; my_updates: Workbench notices, @mentions, evals you can now read, roles handed over to you (110), events moved or cancelled (158), and orders and sponsors (113), kept after you read them). Opening one goes to its page in its own app.
 * What you're told about is chosen in My account.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { supabase } from '../supabase.js';
import { esc, fmtDate, fmtMoney, plainText, errorBox, askText } from '../ui.js';
import { updateRows } from '../updateRows.js';
import { quickButton } from '../viewBar.js';
import { easyMoves, goOn, press, stuck, unstick, undoMove, notSaved } from '../easyMoves.js';
import { answerBox, keepAnswer, sendAnswer } from '../inboxAnswer.js';
import { ev } from '../events/api.js';
import { appUrl } from '../../../shared/onesolar.js';
import { safeHref } from '../../../shared/app-switcher.js';
import { GROUPS, heldWords, isStopped, lineOf, readNear, sentBack, tileKind, tileOf, waitingRows, wayHtml } from '../../../shared/waiting.js';
import { dateChip, daysTo, face, kindTile, ring, vendorTile } from '../../../shared/look.js';
import { setInboxCount, icon } from '../../../shared/frame.js';
import { toast } from '../../../shared/toast.js';
import { freeKey } from '../shortcuts.js';
import { loadError } from '../tryAgain.js';

const APP_NAMES = { sgaa: 'Alumni', orders: 'Orders', projects: 'Workbench', events: 'Events', scope: 'CE Scope Map', evals: 'Solar Evals', sponsors: 'Sponsors', inventory: 'Inventory', finances: 'Finances', people: 'People', admin: 'Admin', ai: 'Your AI', gatorwire: 'GatorWire', dates: 'Team dates' };
const KIND_ACTION = { offer: 'Read the offers', offer_end: 'Say how it ended', offer_card: 'Open the offers', alumni: 'Open it on the Alumni page', join: 'See who', request: 'Open the request', item: 'Open in Workbench', rsvp: 'Answer the invitation', eval: 'Open the evaluation', thank: 'Open the sponsor', alum_join: 'See who', follow_up: 'Open the sponsor', approval: 'Open in Workbench', mentioned: 'Open the comment', comment: 'Open the comment', cancelled: 'Open in Events', moved: 'Open in Events', asked: 'Answer the invitation',
  season_question: 'Answer', season_work: 'Choose', season_orders: 'See which', season_plan: 'Open New season', season_money: 'Set up the money', role: 'Open "Your first week"', site: 'See what went wrong', joined: 'Give them a first item', person: 'Open their page', ai_request: 'Approve or refuse', self_evals: 'See them', wiring_access: 'See who can edit', wiring: 'Open GatorWire', space_access: 'Open the Space', team_date_check: 'Check them' };
const actionOf = (r) => (r.notes ? 'Read the notes for this role' : (r.list && r.kind === 'assigned' && 'Open My work') || KIND_ACTION[r.kind] || (r.app === 'projects' ? 'Open in Workbench' : 'Open'));

/** "Are you coming?" can be answered here (158): the event's id, from the line's link. */
const eventOf = (r) => (r.kind === 'rsvp' && /#\/events\/e\/([0-9a-f-]{36})/.exec(r.href)?.[1]) || '';
const RSVP = [['yes', 'Going'], ['maybe', 'Maybe'], ['no', 'Can\'t']];
const rsvpHtml = (r, cls = '') => (eventOf(r) ? `<span class="os-inbox-rsvp${cls}" role="group" aria-label="Your answer">${RSVP.map(([k, label]) => `<button type="button" class="btn btn-sm" data-rsvp="${k}">${label}</button>`).join('')}</span>` : '');

const rpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
};
const VISITS = 'onesolar:inbox-visits';
/** The tip about the keys: only on the first three visits. */
function tipDue() {
  try {
    const n = Number(localStorage.getItem(VISITS)) || 0;
    if (n < 3) localStorage.setItem(VISITS, n + 1);
    return n < 3;
  } catch { return true; }
}
const daysAgo = (date) => { const n = -daysTo(date); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };
const link = (href, words, cls = 'btn', open = false) => `<a class="${cls}"${open ? ' data-open-sel' : ''} href="${esc(appUrl(href))}">${esc(words)}</a>`;
const head = (tile, over, title, end = '') => `<div class="os-inbox-top">${tile}<div>${over ? `<div class="os-inbox-over">${over}</div>` : ''}<h2>${esc(title)}</h2></div>${end}</div>`;
const chipOf = (r) => dateChip(r.due, { what: r.what });
const fact = (ico, words, cls = '') => `<li${cls ? ` class="${cls}"` : ''}>${icon(ico, 16)}<span>${esc(words)}</span></li>`;
const said = (name, did, words) => `<div class="os-inbox-said">${face(name || '?', { size: 'lg', alone: false })}<div><p><strong>${esc(name || 'A reviewer')}</strong> <span class="muted">${esc(did)}</span></p>${words ? `<blockquote>${esc(plainText(words))}</blockquote>` : ''}</div></div>`;

/** What it is; a sponsor to write to has its own tile. */
const tileFor = (r, size = 'md') => { const sponsor = r.kind === 'follow_up' && /^Follow up with (.+)$/.exec(r.title)?.[1]; return sponsor ? vendorTile(sponsor, { size, name: '' }) : tileOf(r, size); };

/** A date the role has to remember (201): how it's done, and "Mark it done". Nobody has the role: who may give it starts there. */
function datePanel(r) {
  const nobody = r.kind === 'team_date_nobody', give = nobody && auth.can('users.manage');
  return `${head(tileOf(r, 'lg'), '', r.title, chipOf(r)).replace('</h2>', `</h2><p class="muted">${esc(nobody ? r.line : r.date.label)}</p>`)}
    ${r.date.how ? `<p class="os-inbox-what">${esc(r.date.how)}</p>` : ''}
    <div class="form-actions">${give ? `${link('people/#/people', 'Give the role', 'btn btn-primary')} ` : ''}<button type="button" class="btn${give ? '' : ' btn-primary'}" data-date-done>Mark it done</button> ${link(r.href, 'Open the date', 'btn', true)}</div>`;
}

/** A request: how far it is, what was said about it, and what to press. */
function requestPanel(r) {
  const q = r.request, items = [...(q.request_items || [])].sort((a, b) => a.position - b.position), back = r.back && sentBack(q);
  const total = items.reduce((n, i) => n + (Number(i.quantity) || 0) * (Number(i.unit_price) || 0) + (Number(i.shipping_cost) || 0), 0);
  const [one, ...more] = items.filter((i) => i.item_name);
  return `${head(tileOf(r, 'lg'), esc(q.request_number), r.title, total ? `<strong class="os-inbox-total">${fmtMoney(total)}</strong>` : '')}
    <div class="os-inbox-way">${wayHtml(q.way, auth.displayName)}${chipOf(r)}</div>
    ${back ? said(back.approver, `asked for changes ${daysAgo(back.created_at)}`, back.comment) : r.toMe ? said(q.requester, 'asks for your approval', q.justification) : ''}
    ${!r.back && one ? `<p class="os-inbox-what">${esc(`${Number(one.quantity) > 1 ? `${Number(one.quantity)} × ` : ''}${one.item_name}${more.length ? ` and ${more.length} more item${more.length === 1 ? '' : 's'}` : ''}${one.vendor ? `, from ${one.vendor}` : ''}`)}</p>` : ''}
    <div class="form-actions">${r.toMe ? link(r.href, 'Open and decide', 'btn btn-primary', true) : `${link(`${r.href}/edit`, r.back ? 'Fix and send again' : 'Finish it', 'btn btn-primary')} ${link(r.href, 'Open', 'btn', true)}`}</div>`;
}
/** Someone is stuck and asks me, or answered me (195): what they said, and the answer box or "I can go on". */
function helpPanel(r) {
  const h = r.help, asked = r.kind === 'stuck';
  return `${head(tileOf(r, 'lg'), [h.key, h.status].filter(Boolean).map(esc).join(' · '), h.title, h.due ? dateChip(h.due, { what: 'Due' }) : '')}
    <ul class="os-inbox-news"><li>${byHtml({ app: 'projects', kind: 'item', who: h.who }, 'md')}<span><b>${esc(h.who.split(' ')[0])}${asked ? ' is stuck' : ' answered'}:</b> "${esc(h.said.replace(`@${auth.displayName} `, ''))}"</span><time>${esc(timeOf(h.at))}</time></li></ul>
    ${asked ? answerBox(r) : ''}
    <div class="form-actions">${asked ? '' : '<button type="button" class="btn btn-primary" data-go-on>I can go on</button> '}${link(r.href, 'Open', 'btn', true)}</div>`;
}
/** A work item: whose work waits for it, what it waits for, its next step, and Start, Done or Stuck. */
function itemPanel(r) {
  const m = r.move, left = r.steps.filter((s) => !s.done), done = r.steps.length - left.length;
  const can = !m || m.process ? [] : [m.start && ['doing', 'Start'], m.done && ['done', 'Done'], m.edit && ['stuck', 'Stuck']].filter(Boolean);
  const main = r.blocked ? null : can.find(([k]) => k !== 'stuck');
  return `${head(tileOf(r, 'lg'), [r.key, m?.status].filter(Boolean).map(esc).join(' · '), r.title, chipOf(r))}
    <ul class="os-inbox-facts">${[r.holding.length && fact('people', heldWords(r)), m?.blocked && fact('stop', m.blocked_reason ? `Waiting on: ${m.blocked_reason}` : 'Blocked', 'is-stopped'), m?.waits_on && fact('hourglass', `It can't go on until this is done: ${m.waits_on}`, 'is-stopped'),
      left.length && `<li>${ring(done, r.steps.length, { size: 16, what: 'steps done' })}<span>${done ? 'Next' : 'First'} step: ${esc(left[0].text)} <span class="muted">(${done} of ${r.steps.length} done)</span></span></li>`].filter(Boolean).join('')}</ul>
    <div class="form-actions">${main ? `<button type="button" class="btn btn-primary" data-press="${main[0]}">${main[1]}</button> ` : ''}${can.filter((x) => x !== main).map(([k, l]) => `<button type="button" class="btn" data-press="${k}">${l}</button> `).join('')}${link(r.href, 'Open', main ? 'btn' : 'btn btn-primary', true)}</div>`;
}

// ---- Updates ---------------------------------------------------------------------------------------------------------------

const team = { timeZone: 'America/New_York' };
const timeOf = (at) => (daysTo(at) === 0 ? new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...team }).replace(':00', '') : fmtDate(at).replace(`, ${new Date().getFullYear()}`, ''));
const DAYS = [['Today', (n) => n >= 0], ['Yesterday', (n) => n === -1], ['Earlier', (n) => n < -1]];
/** Only a date that needs attention: late, or within three days. */
const nearDue = (r) => (r.due && daysTo(r.due) <= 3 ? dateChip(r.due) : '');
/** The face of who did it with a small icon for what it is about; nobody did it: the icon alone. */
const byHtml = (r, size) => {
  const kind = r.mark || tileKind(r);
  return r.who ? `<span class="os-inbox-by${size === 'lg' ? ' is-lg' : ''}">${face(r.who, { size: 'lg', alone: false })}${kindTile(kind, { size: 'sm', name: '' })}</span>` : kindTile(kind, { size, name: '' });
};
const waitWords = (why) => (/^(waiting|blocked)/i.test(why) ? why : `Waiting on: ${why}`);
const happened = (r) => `${r.strong ? `<b>${esc(r.strong)}</b>` : ''}${r.strong && r.soft ? ' ' : ''}${esc(r.soft)}`;

/** Beside an update: the thing itself, how far it is, and what was said about it. r.about: the thing, once it was read (waitingRows). */
function updatePanel(r) {
  const t = r.thing || {}, q = r.about?.request, i = r.about?.kind === 'item' && r.about;
  const items = [...(q?.request_items || [])].filter((x) => x.item_name).sort((a, b) => a.position - b.position);
  const total = items.reduce((n, x) => n + (Number(x.quantity) || 0) * (Number(x.unit_price) || 0) + (Number(x.shipping_cost) || 0), 0);
  const here = q?.status === 'Received' && [q.order_information].flat()[0]?.received_date;
  const way = q?.way && (here ? { ...q.way, text: `Here since ${fmtDate(here).replace(`, ${new Date().getFullYear()}`, '')}` } : q.way);
  const done = i ? i.steps.filter((s) => s.done).length : 0;
  const news = r.single && (r.all.length > 1 || ['comment', 'mentioned'].includes(r.kind) || !q) ? r.all.filter((x) => x.kind !== 'due').slice(0, 6) : [];   // (a reminder is the date at the top)
  const answer = r.single && ['comment', 'mentioned'].includes(r.kind) ? answerBox(r) : '';
  const stopped = r.all.some((x) => x.kind === 'part_here') && i?.move?.blocked && i.move;   // what it waited for is here (195)
  return `${head(t.vendor && q ? vendorTile(t.vendor, { size: 'lg' }) : i ? tileOf(i, 'lg') : kindTile(r.mark || tileKind(r), { size: 'lg', name: '' }), [t.id, i && t.status].filter(Boolean).map(esc).join(' · '), r.title, total ? `<strong class="os-inbox-total">${fmtMoney(total)}</strong>` : nearDue(r))}
    ${way ? `<div class="os-inbox-way">${wayHtml(way, auth.displayName)}</div>` : ''}
    ${items.length ? `<ul class="os-inbox-items">${items.slice(0, 6).map((x) => `<li><b>${esc(Number(x.quantity) || '')}</b><span>${esc(x.item_name)}</span></li>`).join('')}${items.length > 6 ? `<li><b></b><span class="muted">and ${items.length - 6} more</span></li>` : ''}</ul>` : ''}
    ${i ? `<ul class="os-inbox-facts">${[i.holding.length ? fact('people', heldWords(i)) : t.waits && fact('people', `${t.waits} ${t.waits === 1 ? 'other waits' : 'others wait'} on it`), i.steps.length && `<li>${ring(done, i.steps.length, { size: 16, what: 'steps done' })}<span>${done} of ${i.steps.length} steps done</span></li>`].filter(Boolean).join('')}</ul>` : ''}
    ${stopped?.blocked_reason ? `<ul class="os-inbox-facts">${fact('clock', waitWords(stopped.blocked_reason))}</ul>` : ''}
    ${news.length ? `<ul class="os-inbox-news">${news.map((x) => `<li>${byHtml(x, 'md')}<span>${happened(x)}</span><time>${esc(timeOf(x.at))}</time></li>`).join('')}</ul>` : ''}
    ${r.list ? `<ul class="os-inbox-many">${r.list.map((x) => `<li><a href="${esc(appUrl(safeHref(x.href)))}">${esc(x.title)}</a></li>`).join('')}</ul>` : !r.single && r.note ? `<p>${esc(r.note)}</p>` : ''}
    ${r.dates?.length ? `<h3>Your dates</h3><ul class="os-inbox-many">${r.dates.slice(0, 6).map((d) => `<li><a href="${esc(appUrl(`events/#/events/dates/${d.id}`))}">${esc(d.name)}</a><span class="muted">${d.day ? esc(fmtDate(d.day)) : 'No day yet'}</span></li>`).join('')}</ul>` : ''}
    ${answer}
    <div class="form-actions">${stopped?.edit ? '<button type="button" class="btn btn-primary" data-go-on>I can go on</button> ' : ''}${link(r.notes || safeHref(r.href), stopped?.edit ? 'Open' : actionOf(r), answer || stopped?.edit ? 'btn' : 'btn btn-primary', true)}${r.notes ? ` ${link(safeHref(r.href), KIND_ACTION[r.kind])}` : ''}${r.dates?.length ? ` ${link('events/#/events/dates', 'Open team dates')}` : ''}${r.urgent ? ' <button type="button" class="btn" data-read-one>Mark as read</button>' : ''}</div>`;
}

let filter = 'all';
let picked = 0;
let shownTab = '';

export async function renderOsInbox(el, { params, config }) {
  const tab = params?.parts?.[0] === 'updates' ? 'updates' : 'waiting';
  if (tab !== shownTab) ((filter = 'all'), (picked = 0), (shownTab = tab));
  let failed = null;       // the updates didn't load
  let failedWait = null;   // what's waiting didn't load: never "all caught up"
  const updates = tab === 'updates';
  const near = updates ? null : readNear(supabase, auth.user.id);
  const [waiting, news] = await Promise.all([api.myInbox().catch((err) => ((failedWait = err), [])), api.myUpdates().catch((err) => ((failed = err), { unread: 0, items: [] }))]);
  const lines = waiting.filter((r) => safeHref(r.href));
  const todo = updates ? lines : (await waitingRows(supabase, auth.user.id, lines, near, { moves: (keys) => easyMoves(rpc, { keys }), steps: true, addsPurchases: auth.can('finances.edit') })).rows;
  for (const r of todo) if (/^team_date/.test(r.kind)) r.app = 'dates';   // their own button above the list
  const tip = !updates && tipDue();
  if (!failedWait) setInboxCount(todo.length);
  // an update: the dot marks one you haven't read; everything about one thing is one row, and counts as one
  const told = updateRows(news.items.filter((r) => safeHref(r.href)).map((r) => ({ ...r, notes: safeHref(r.notes), note: plainText(r.note) }))).map((r) => ({ ...r, urgent: r.unread }));
  const rows = updates ? told : [...todo];
  const unread = () => rows.filter((r) => r.urgent).length;
  const visible = () => rows.filter((r) => filter === 'all' || r.app === filter);
  const tabs = () => [['waiting', 'Waiting on you', todo.length || '', '#/inbox'], ['updates', 'Updates', told.some((r) => r.urgent) ? `${told.filter((r) => r.urgent).length} new` : '', '#/inbox/updates']]
    .map(([k, label, n, href]) => `<a href="${href}" ${k === tab ? 'class="active" aria-current="page"' : ''}>${label}${n ? ` <span class="os-tab-n">${n}</span>` : ''}</a>`).join('');
  const apps = [...new Set(rows.map((r) => r.app))];
  const option = (r, i, inner) => `<li role="option" aria-selected="${i === picked}" data-i="${i}" tabindex="${i === picked ? 0 : -1}" class="os-inbox-row${updates ? ` is-update${r.urgent ? ' is-urgent' : ''}` : ''}">${inner}</li>`;
  const line = (r, i) => option(r, i, updates ? `${byHtml(r, 'md')}<span class="os-inbox-main"><span class="os-inbox-title">${esc(r.title)}</span>${r.strong || r.soft ? `<span class="os-inbox-note">${happened(r)}</span>` : ''}</span>
              ${nearDue(r) || `<span class="os-inbox-when">${esc(timeOf(r.at))}</span>`}<span class="os-inbox-dot">${r.urgent ? '<span class="sr-only">, new</span>' : ''}</span>`
    : `${tileFor(r)}
              <span class="os-inbox-main">
                <span class="os-inbox-title">${esc(r.title)}</span>
                ${r.line ? `<span class="os-inbox-note">${esc(r.back ? r.line.split(':')[0] : r.line)}</span>` : ''}
                ${rsvpHtml(r, ' is-on-line')}
              </span>
              ${chipOf(r)}`);
  /** The right side for the kinds without their own. */
  const plainPanel = (sel) => `${head(tileFor(sel, 'lg'), sel.kind === 'self_evals' ? esc(sel.line) : '', sel.title, chipOf(sel))}
          ${sel.list ? `<ul class="os-inbox-many">${sel.list.map((x) => `<li><a href="${esc(appUrl(safeHref(x.href)))}">${esc(x.title)}</a></li>`).join('')}</ul>` : sel.line && sel.kind !== 'self_evals' ? `<p>${esc(sel.line)}</p>` : ''}
          ${sel.since ? `<p class="muted small">${sel.kind === 'eval' ? 'Last changed' : 'Since'} ${esc(fmtDate(sel.since))}</p>` : ''}
          ${rsvpHtml(sel)}
          <div class="form-actions">${sel.ask ? '<button type="button" class="btn btn-primary" data-answer="yes">Allow</button> <button type="button" class="btn" data-answer="no">Not now</button> ' : ''}<a class="${sel.ask || eventOf(sel) ? 'btn' : 'btn btn-primary'}" data-open-sel href="${esc(appUrl(sel.notes || safeHref(sel.href)))}">${esc(eventOf(sel) ? 'Open the event' : actionOf(sel))}</a>${sel.notes ? ` <a class="btn" href="${esc(appUrl(safeHref(sel.href)))}">${esc(KIND_ACTION[sel.kind])}</a>` : ''}</div>`;
  const draw = () => {
    const shown = visible();
    picked = Math.min(picked, Math.max(shown.length - 1, 0));
    const sel = shown[picked];
    const chip = (key, label, n) => quickButton(label, { n: n || undefined, on: filter === key, attrs: `data-filter="${esc(key)}"`, cls: 'os-chip' });
    el.innerHTML = `
      <div class="page-header"><div><h1>Inbox</h1></div></div>
      <nav class="page-tabs" aria-label="Inbox">${tabs()}</nav>
      <div class="os-inbox">
        <section class="os-inbox-list" aria-label="${updates ? 'Updates' : 'Waiting on you'}">
          ${updates ? '' : `<div class="os-inbox-filters" role="group" aria-label="Show">
            ${chip('all', 'All', rows.length)}${apps.map((a) => chip(a, APP_NAMES[a] || a, rows.filter((r) => r.app === a).length)).join('')}
          </div>`}
          ${shown.length ? updates ? `${unread() ? '<button type="button" class="btn btn-sm os-inbox-all" data-read-all>Mark all as read</button>' : ''}<div role="listbox" aria-label="Items">${DAYS.map(([name, is]) => [name, shown.filter((r) => is(daysTo(r.at)))]).filter(([, list]) => list.length)
              .map(([name, list]) => `<div class="os-inbox-day" aria-hidden="true">${name}</div><ul role="group" aria-label="${name}">${list.map((r) => line(r, shown.indexOf(r))).join('')}</ul>`).join('')}</div>`
            : `<div role="listbox" aria-label="Items">${GROUPS.map(([k, name]) => [k, name, shown.filter((r) => r.group === k)]).filter(([, , list]) => list.length)
              .map(([k, name, list]) => `<div class="os-inbox-group${k === 'late' ? ' is-late' : ''}" aria-hidden="true">${k === 'late' ? icon('clock', 15) : ''}${name} <span>${list.length}</span></div><ul role="group" aria-label="${name}">${list.map((r) => line(r, shown.indexOf(r))).join('')}</ul>`).join('')}</div>`
            : (updates ? failed : failedWait) ? loadError(updates ? failed : failedWait, updates ? 'your updates' : 'what\'s waiting on you') : `<p class="os-inbox-clear">${icon('mywork', 18)} ${filter !== 'all' ? 'Nothing here.'
              : updates ? 'No updates yet. They show here when something you own or watch changes, when someone mentions you, when an evaluation is shared with you, when someone hands a role over to you, when someone joins the subsystem you lead, when an event moves or is cancelled, when a host asks again if you\'re coming, when an order is approved, ordered, rejected, cancelled or arrives, and when you\'re made the lead for a sponsor.' : "You're all caught up. Nothing is waiting on you in any app."}</p>`}
        </section>
        <section class="os-inbox-preview card" aria-live="polite"${!sel && (updates ? failed : failedWait) ? ' hidden' : ''}>${sel ? `
          ${updates ? updatePanel(sel) : sel.help ? helpPanel(sel) : sel.request?.way ? requestPanel(sel) : sel.kind === 'item' ? itemPanel(sel) : sel.date ? datePanel(sel) : plainPanel(sel)}
          ${tip || updates ? `<p class="muted small os-inbox-tip">${tip ? 'Tip: <kbd>J</kbd> / <kbd>K</kbd> move through the list, <kbd>Enter</kbd> opens. ' : ''}${updates ? '<a href="../account/#/account">Choose what you\'re told about</a>' : ''}</p>` : ''}` : (updates ? failed : failedWait) ? '' : '<p class="muted">Pick something on the left.</p>'}
        </section>
      </div>`;
  };
  draw();
  // how far the things are, read once the list is there: only the newest thirty, and only what I may see comes back
  const things = updates ? rows.filter((r) => r.single && r.thing.id).slice(0, 30) : [];
  if (things.length) {
    const asked = things.map((r) => ({ app: r.app, kind: r.href.startsWith('orders/') ? 'request' : 'item', title: r.title, note: '', href: r.href.split('?')[0] }));
    waitingRows(supabase, auth.user.id, asked, readNear(supabase, auth.user.id), { moves: (keys) => easyMoves(rpc, { keys }), steps: true, addsPurchases: auth.can('finances.edit') }).then(({ rows: found }) => {
      for (const r of things) r.about = found.find((x) => x.href === r.href.split('?')[0]);
      const panel = el.querySelector('.os-inbox-preview');
      if (panel && !panel.contains(document.activeElement)) draw();
    }).catch(() => {});   // without it the rows and what happened are there
  }
  // a role that was handed to you: the dates it comes with (201)
  if (updates && Number(config?.schemaVersion) >= 201 && rows.some((r) => r.kind === 'role')) {
    ev.teamDates().then(({ dates }) => {
      for (const r of rows) if (r.kind === 'role') r.dates = dates.filter((d) => d.mine && !d.done_on);
      const panel = el.querySelector('.os-inbox-preview');
      if (panel && !panel.contains(document.activeElement)) draw();
    }).catch(() => {});
  }
  /** rows: these; without: all of them. A row stands for every update about its thing. */
  const read = async (only) => {
    const now = (only || rows).filter((r) => r.urgent), ids = only && now.flatMap((r) => r.ids);
    if (!now.length) return;
    now.forEach((r) => (r.urgent = false));
    await api.readUpdates(ids);
  };
  /** Going / Maybe / Can't: the line goes, and Undo takes the answer back and puts the line where it was. */
  const rsvp = async (r, btn) => {
    const id = eventOf(r), answer = btn.dataset.rsvp;
    const note = answer !== 'no' ? '' : await askText({ title: 'Can\'t make it', label: 'Why? (optional, shown to the hosts)', required: false, ok: 'Send' });
    if (note === null) return;
    const all = btn.closest('.os-inbox-rsvp').querySelectorAll('button');
    all.forEach((x) => (x.disabled = true));
    const show = () => {
      if (!el.contains(list)) return;   // they went to another page
      setInboxCount(todo.length);
      draw();
      list = el.querySelector('.os-inbox');
    };
    let list = el.querySelector('.os-inbox');
    try {
      await ev.rsvp(id, answer, note);
    } catch (err) {
      all.forEach((x) => (x.disabled = false));
      return void toast(err.message, 'bad');
    }
    const was = [rows, todo].map((from) => [from, from.findIndex((x) => x.href === r.href)]);
    const kept = was.map(([from, i]) => (i < 0 ? null : from.splice(i, 1)[0]));
    show();
    toast(answer === 'yes' ? 'See you there' : 'Thanks for letting them know', 'ok', { undo: async () => {
      try {
        await ev.rsvp(id, null);
      } catch (err) {
        return void toast(err.message, 'bad');
      }
      was.forEach(([from, i], k) => kept[k] && from.splice(i, 0, kept[k]));
      show();
      toast('Answer taken back');
    } });
  };
  /** A team date is done: its line goes, and Undo brings both back. */
  const doneDate = async (r, btn) => {
    btn.disabled = true;
    try {
      await ev.teamDateDone(r.date.id);
    } catch (err) {
      btn.disabled = false;
      return void toast(notSaved(err), 'bad');
    }
    const places = [rows, todo].map((from) => [from, from.indexOf(r)]);
    const show = () => { if (el.querySelector('.os-inbox')) (setInboxCount(todo.length), draw()); };
    places.forEach(([from, i]) => i >= 0 && from.splice(i, 1));
    show();
    toast(`"${r.title}" is done.`, 'ok', { undo: async () => {
      try { await ev.teamDateDone(r.date.id, false); } catch (err) { return void toast(notSaved(err), 'bad'); }
      places.forEach(([from, i]) => i >= 0 && from.splice(i, 0, r));
      show();
    } });
  };
  /** Start, Done or Stuck: the line says how it is now, or goes when it's done; Undo puts it back. */
  const doItem = async (r, btn) => {
    const what = btn.dataset.press, was = r.move;
    const buttons = btn.closest('.form-actions').querySelectorAll('button');
    buttons.forEach((x) => (x.disabled = true));
    const show = () => { if (el.contains(btn) || el.querySelector('.os-inbox')) (setInboxCount(todo.length), draw()); };
    const again = async () => {
      r.move = (await easyMoves(rpc, { keys: [r.key] })).get(r.key) || null;
      r.blocked = isStopped(r);
      r.line = lineOf(r);
    };
    try {
      if (what === 'stuck') {
        const why = await stuck(rpc, was);
        if (why === null) return void buttons.forEach((x) => (x.disabled = false));
        toast(`"${r.title}" is waiting now.`, 'ok', { undo: async () => { try { await unstick(rpc, was); await again(); show(); } catch (err) { toast(notSaved(err), 'bad'); } } });
      } else {
        const did = await press(rpc, was, what);
        if (did?.open) return void location.assign(appUrl(r.href));
        if (!did) return void buttons.forEach((x) => (x.disabled = false));
        if (did.pending) toast('Sent for approval.');
        else {
          const places = what === 'done' ? [rows, todo].map((from) => [from, from.indexOf(r)]) : [];
          places.forEach(([from, i]) => i >= 0 && from.splice(i, 1));
          toast(`"${r.title}" is ${what === 'done' ? 'done' : 'started'}.`, 'ok', { undo: async () => {
            try { await undoMove(rpc, was); await again(); } catch (err) { return void toast(notSaved(err), 'bad'); }
            places.forEach(([from, i]) => i >= 0 && from.splice(i, 0, r));
            show();
          } });
        }
      }
      if (rows.includes(r)) await again();
      show();
      el.querySelector('.os-inbox-preview .btn-primary')?.focus({ preventScroll: true });
    } catch (err) {
      buttons.forEach((x) => (x.disabled = false));
      toast(notSaved(err), 'bad');
    }
  };
  /** Send what was typed: the question is answered and its line goes; an update stays, read, with the answer on top. */
  const answer = async (r, form) => {
    const box = form.elements.answer, text = box.value.trim();
    if (!text) return void box.focus();
    const all = form.querySelectorAll('input, button');
    all.forEach((x) => (x.disabled = true));
    try {
      await sendAnswer(r, text);
    } catch (err) {
      all.forEach((x) => (x.disabled = false));
      toast(notSaved(err), 'bad');
      return void box.focus();
    }
    if (updates) {
      r.all = [{ ...r, kind: 'mine', who: auth.displayName, strong: 'You:', soft: `"${text}"`, at: new Date().toISOString() }, ...r.all];
      await read([r]).catch(() => {});
    } else {
      for (const list of [rows, todo]) if (list.includes(r)) list.splice(list.indexOf(r), 1);
      setInboxCount(todo.length);
    }
    toast('Answered.');
    if (el.contains(form) || el.querySelector('.os-inbox')) draw();
  };
  /** It isn't stuck any more: what it waited for is here, or the question was answered. */
  const carryOn = async (r, btn) => {
    const m = r.help ? { id: r.help.item, blocked: true } : r.about.move;
    btn.disabled = true;
    try {
      const was = r.help ? (await easyMoves(rpc, { ids: [m.id] })).get(r.help.key) : { ...m };
      await goOn(rpc, m.id);
      const at = r.help ? [rows, todo].map((list) => [list, list.indexOf(r)]) : [];
      at.forEach(([list, i]) => i >= 0 && list.splice(i, 1));
      if (r.help) setInboxCount(todo.length);
      else (m.blocked = false), await read([r]).catch(() => {});
      toast(`"${r.help?.title || r.title}" can go on.`, 'ok', { undo: async () => {
        try { await unstick(rpc, was); } catch (err) { return void toast(notSaved(err), 'bad'); }
        m.blocked = true;
        if (el.querySelector('.os-inbox')) draw();
      } });
      if (el.querySelector('.os-inbox')) draw();
    } catch (err) {
      btn.disabled = false;
      toast(notSaved(err), 'bad');
    }
  };
  el.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-answer-form]')) return;
    e.preventDefault();
    answer(visible()[picked], e.target);
  });
  el.addEventListener('input', (e) => { if (e.target.closest('[data-answer-form]')) keepAnswer(visible()[picked], e.target.value); });
  el.addEventListener('click', async (e) => {
    const sel = () => visible()[picked];
    const on = e.target.closest('[data-go-on]');
    if (on) return void carryOn(sel(), on);
    const dated = e.target.closest('[data-date-done]');
    if (dated) return void doneDate(sel(), dated);
    const go = e.target.closest('[data-press]');
    if (go) return void doItem(sel(), go);
    if (updates && e.target.closest('[data-open-sel]')) return void read([sel()]).catch(() => {});   // it opens; reading it is marked on the way
    if (e.target.closest('[data-read-all], [data-read-one]')) {
      const all = e.target.closest('[data-read-all]');
      e.target.disabled = true;
      try {
        await read(all ? null : [sel()]);
        draw();
      } catch (err) {
        el.querySelector('.os-inbox').insertAdjacentHTML('beforebegin', errorBox(err));
      }
      return;
    }
    const answer = e.target.closest('[data-answer]');   // someone asks to edit the wiring (134) or for access to a Space (159): answered right here
    if (answer) {
      const r = sel();
      answer.disabled = true;
      try {
        await (r.kind === 'space_access' ? api.answerSpaceAccess : api.answerWiringAccess)(r.ask, answer.dataset.answer === 'yes');
        toast(answer.dataset.answer === 'yes' ? r.kind === 'space_access' ? 'They have access now, and will see it in their Inbox.' : 'They can edit now, and will see it in their Inbox.' : 'They\'ll see it in their Inbox.');
        for (const list of [rows, todo]) list.splice(list.findIndex((x) => x.ask === r.ask), 1);
        setInboxCount(todo.length);
        draw();
      } catch (err) {
        answer.disabled = false;
        el.querySelector('.os-inbox').insertAdjacentHTML('beforebegin', errorBox(err));
      }
      return;
    }
    const going = e.target.closest('[data-rsvp]');
    if (going) {
      const line = going.closest('[data-i]');   // on a phone the buttons are on the line itself
      return void rsvp(line ? visible()[Number(line.dataset.i)] : sel(), going);
    }
    const f = e.target.closest('[data-filter]');
    if (f) { filter = f.dataset.filter; picked = 0; draw(); return; }
    const row = e.target.closest('[data-i]');
    if (row) {
      picked = Number(row.dataset.i);
      draw();
      // Phones show one column: open the item straight away.
      if (matchMedia('(max-width: 760px)').matches) el.querySelector('.os-inbox-preview [data-open-sel]')?.click();
      else el.querySelector('[data-i][tabindex="0"]')?.focus();
    }
  });
  // J and K also when nothing in the list has the focus: on arrival, and after an answer took its line away
  let here = false;
  const anywhere = (e) => {
    if (el.isConnected) here = true;
    else if (here) document.removeEventListener('keydown', anywhere);
    if (el.isConnected && ['j', 'k'].includes(e.key) && !el.contains(e.target) && freeKey(e)) step(e);
  };
  document.addEventListener('keydown', anywhere);
  el.addEventListener('keydown', step);
  function step(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, textarea, select') || (e.key === 'Enter' && e.target.closest('[data-rsvp]'))) return;
    const n = el.querySelectorAll('[data-i]').length;
    if (!n) return;
    if (['j', 'ArrowDown'].includes(e.key)) picked = Math.min(picked + 1, n - 1);
    else if (['k', 'ArrowUp'].includes(e.key)) picked = Math.max(picked - 1, 0);
    else if (e.key === 'Enter' && e.target.closest('[data-i]')) return el.querySelector('.os-inbox-preview [data-open-sel]')?.click();
    else return;
    e.preventDefault();
    draw();
    el.querySelector('[data-i][tabindex="0"]')?.focus();
  }
}
