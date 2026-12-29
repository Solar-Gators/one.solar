/**
 * one.solar Inbox (inbox/, the bell), for every app, with the selected one beside the list, Linear-style. Two tabs (101):
 * "Waiting on you" (my_inbox: it stays until you've done it; the number on the bell counts only these) and "Updates"
 * (my_updates: Workbench notices, @mentions, evals you can now read, roles handed over to you (110), events moved or cancelled (158), and orders and sponsors (113), kept after you read them). Opening one goes to its page in its own app.
 * What you're told about is chosen in My account.
 */
import { api } from '../api.js';
import { esc, fmtDate, fmtDateTime, plainText, errorBox, askText } from '../ui.js';
import { ev } from '../events/api.js';
import { appUrl } from '../../../shared/onesolar.js';
import { safeHref } from '../../../shared/app-switcher.js';
import { whereTo, lineWords } from '../../../shared/open-requests.js';
import { setInboxCount, icon } from '../../../shared/frame.js';
import { toast } from '../../../shared/toast.js';

const APP_NAMES = { sgaa: 'Alumni', orders: 'Orders', projects: 'Workbench', events: 'Events', scope: 'CE Scope Map', evals: 'Solar Evals', sponsors: 'Sponsors', inventory: 'Inventory', finances: 'Finances', people: 'People', admin: 'Admin', ai: 'Your AI', gatorwire: 'GatorWire' };
const KIND_ACTION = { offer: 'Read the offers', offer_end: 'Say how it ended', offer_card: 'Open the offers', alumni: 'Open it on the Alumni page', join: 'See who', request: 'Open the request', item: 'Open in Workbench', rsvp: 'Answer the invitation', eval: 'Open the evaluation', follow_up: 'Open the sponsor', approval: 'Open in Workbench', mentioned: 'Open the comment', comment: 'Open the comment', cancelled: 'Open in Events', moved: 'Open in Events', asked: 'Answer the invitation',
  season_question: 'Answer', season_work: 'Choose', season_orders: 'See which', season_plan: 'Open New season', season_money: 'Set up the money', role: 'Open "Your first week"', site: 'See what went wrong', joined: 'Give them a first item', person: 'Open their page', ai_request: 'Approve or refuse', wiring_access: 'See who can edit', wiring: 'Open GatorWire', space_access: 'Open the Space' };
const actionOf = (r) => (r.notes ? 'Read the notes for this role' : (r.list && r.kind === 'assigned' && 'Open My work') || KIND_ACTION[r.kind] || (r.app === 'projects' ? 'Open in Workbench' : 'Open'));

/** "Are you coming?" can be answered here (158): the event's id, from the line's link. */
const eventOf = (r) => (r.kind === 'rsvp' && /#\/events\/e\/([0-9a-f-]{36})/.exec(r.href)?.[1]) || '';
const RSVP = [['yes', 'Going'], ['maybe', 'Maybe'], ['no', 'Can\'t make it']];
const rsvpHtml = (r, cls = '') => (eventOf(r) ? `<span class="os-inbox-rsvp${cls}" role="group" aria-label="Your answer">${RSVP.map(([k, label]) => `<button type="button" class="btn btn-sm" data-rsvp="${k}">${label}</button>`).join('')}</span>` : '');

let filter = 'all';
let picked = 0;
let shownTab = '';

export async function renderOsInbox(el, { params }) {
  const tab = params?.parts?.[0] === 'updates' ? 'updates' : 'waiting';
  if (tab !== shownTab) ((filter = 'all'), (picked = 0), (shownTab = tab));
  let failed = null;       // the updates didn't load
  let failedWait = null;   // what's waiting didn't load: never "all caught up"
  const [waiting, news] = await Promise.all([api.myInbox().catch((err) => ((failedWait = err), [])), api.myUpdates().catch((err) => ((failed = err), { unread: 0, items: [] }))]);
  const todo = waiting.filter((r) => safeHref(r.href)).map((r) => ({ ...r, href: whereTo(r), title: lineWords(r.title), note: lineWords(r.note) }));
  setInboxCount(todo.length);
  const updates = tab === 'updates';
  // an update: the dot marks one you haven't read; its time is when it happened
  const rows = updates ? news.items.filter((r) => safeHref(r.href)).map((r) => ({ ...r, notes: safeHref(r.notes), note: plainText(r.note), urgent: r.unread, when: fmtDateTime(r.at) }))
    : todo.map((r) => ({ ...r, when: r.due ? fmtDate(r.due) : '' }));
  const unread = () => rows.filter((r) => r.urgent).length;
  const tabs = () => [['waiting', 'Waiting on you', todo.length || '', '#/inbox'], ['updates', 'Updates', (updates ? unread() : news.unread) ? `${updates ? unread() : news.unread} new` : '', '#/inbox/updates']]
    .map(([k, label, n, href]) => `<a href="${href}" ${k === tab ? 'class="active" aria-current="page"' : ''}>${label}${n ? ` <span class="os-tab-n">${n}</span>` : ''}</a>`).join('');
  const apps = [...new Set(rows.map((r) => r.app))];
  const draw = () => {
    const shown = rows.filter((r) => filter === 'all' || (filter === 'urgent' ? r.urgent : r.app === filter));
    picked = Math.min(picked, Math.max(shown.length - 1, 0));
    const sel = shown[picked];
    const chip = (key, label, n) => `<button type="button" class="os-chip" data-filter="${esc(key)}" aria-pressed="${filter === key}">${esc(label)}${n ? ` <span class="os-chip-n">${n}</span>` : ''}</button>`;
    el.innerHTML = `
      <div class="page-header"><div><h1>Inbox</h1><p class="subtitle">What needs you, and what changed on things you follow, from every app.</p></div></div>
      <nav class="page-tabs" aria-label="Inbox">${tabs()}</nav>
      <div class="os-inbox">
        <section class="os-inbox-list" aria-label="${updates ? 'Updates' : 'Waiting on you'}">
          ${updates && unread() ? '<div class="os-inbox-head"><button type="button" class="btn btn-sm" data-read-all>Mark all as read</button></div>' : ''}
          <div class="os-inbox-filters" role="group" aria-label="Show">
            ${chip('all', 'All', rows.length)}${chip('urgent', updates ? 'Unread' : 'Needs action', unread())}
            ${apps.map((a) => chip(a, APP_NAMES[a] || a, rows.filter((r) => r.app === a).length)).join('')}
          </div>
          ${shown.length ? `<ul role="listbox" aria-label="Items">${shown.map((r, i) => `<li role="option" aria-selected="${i === picked}" data-i="${i}" tabindex="${i === picked ? 0 : -1}" class="os-inbox-row${r.urgent ? ' is-urgent' : ''}">
              <span class="os-inbox-dot" aria-hidden="true"></span>
              <span class="os-inbox-main">
                <span class="os-inbox-meta"><span>${esc(APP_NAMES[r.app] || r.app)}</span>${r.when ? `<span class="os-inbox-when">${esc(r.when)}</span>` : ''}</span>
                <span class="os-inbox-title">${esc(r.title)}</span>
                <span class="os-inbox-note">${esc(r.note || '')}</span>
                ${rsvpHtml(r, ' is-on-line')}
              </span>
              ${r.count ? `<span class="os-count">${esc(r.count)}</span>` : ''}
            </li>`).join('')}</ul>`
            : (updates ? failed : failedWait) ? errorBox(updates ? failed : failedWait) : `<p class="os-inbox-clear">${icon('mywork', 18)} ${filter !== 'all' ? 'Nothing here.'
              : updates ? 'No updates yet. They show here when something you own or watch changes, when someone mentions you, when an evaluation is shared with you, when someone hands a role over to you, when someone joins the subsystem you lead, when an event moves or is cancelled, when a host asks again if you\'re coming, when an order is approved, ordered, rejected, cancelled or arrives, and when you\'re made the lead for a sponsor.' : "You're all caught up. Nothing is waiting on you in any app."}</p>`}
        </section>
        <section class="os-inbox-preview card" aria-live="polite">${sel ? `
          <p class="eyebrow">${esc(APP_NAMES[sel.app] || sel.app)}${sel.urgent && !updates ? ' · <strong class="os-urgent">Needs action</strong>' : ''}</p>
          <h2>${esc(sel.title)}</h2>
          ${sel.list ? `<ul class="os-inbox-many">${sel.list.map((x) => `<li><a href="${esc(appUrl(safeHref(x.href)))}">${esc(x.title)}</a></li>`).join('')}</ul>` : `<p>${esc(sel.note || '')}</p>`}
          ${sel.when ? `<p class="muted small">${updates ? '' : sel.urgent ? 'Since: ' : 'Date: '}${esc(sel.when)}</p>` : ''}
          ${rsvpHtml(sel)}
          <div class="form-actions">${sel.ask ? '<button type="button" class="btn" data-answer="no">Not now</button> <button type="button" class="btn" data-answer="yes">Allow</button> ' : ''}<a class="btn" data-open-sel href="${esc(appUrl(sel.notes || safeHref(sel.href)))}">${esc(eventOf(sel) ? 'Open the event' : actionOf(sel))}</a>${sel.notes ? ` <a class="btn" href="${esc(appUrl(safeHref(sel.href)))}">${esc(KIND_ACTION[sel.kind])}</a>` : ''}${updates && sel.urgent ? ' <button type="button" class="btn" data-read-one>Mark as read</button>' : ''}</div>
          <p class="muted small">Tip: <kbd>J</kbd> / <kbd>K</kbd> move through the list, <kbd>Enter</kbd> opens.${updates ? ' <a href="../account/#/account">Choose what you\'re told about</a>' : ''}</p>` : '<p class="muted">Pick something on the left.</p>'}
        </section>
      </div>`;
  };
  draw();
  const read = async (ids) => {
    const now = rows.filter((r) => r.urgent && (!ids || ids.includes(r.id)));
    if (!now.length) return;
    now.forEach((r) => (r.urgent = false));
    await api.readUpdates(ids);
  };
  /** Going / Maybe / Can't make it: the line goes, and Undo takes the answer back and puts the line where it was. */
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
  el.addEventListener('click', async (e) => {
    const sel = () => rows.filter((r) => filter === 'all' || (filter === 'urgent' ? r.urgent : r.app === filter))[picked];
    if (updates && e.target.closest('[data-open-sel]')) return void read([sel().id]).catch(() => {});   // it opens; reading it is marked on the way
    if (e.target.closest('[data-read-all], [data-read-one]')) {
      const all = e.target.closest('[data-read-all]');
      e.target.disabled = true;
      try {
        await read(all ? null : [sel().id]);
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
      const shown = rows.filter((r) => filter === 'all' || (filter === 'urgent' ? r.urgent : r.app === filter));
      return void rsvp(line ? shown[Number(line.dataset.i)] : sel(), going);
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
  el.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || (e.key === 'Enter' && e.target.closest('[data-rsvp]'))) return;
    const n = el.querySelectorAll('[data-i]').length;
    if (!n) return;
    if (['j', 'ArrowDown'].includes(e.key)) picked = Math.min(picked + 1, n - 1);
    else if (['k', 'ArrowUp'].includes(e.key)) picked = Math.max(picked - 1, 0);
    else if (e.key === 'Enter' && e.target.closest('[data-i]')) return el.querySelector('.os-inbox-preview [data-open-sel]')?.click();
    else return;
    e.preventDefault();
    draw();
    el.querySelector('[data-i][tabindex="0"]')?.focus();
  });
}
