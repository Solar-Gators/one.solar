/**
 * "Hand over their work" (150): everything someone still holds goes to other people in one save: Workbench items, Spaces they
 * lead, sponsors, orders, evaluations and events. Opened from a person's page, after Graduated or Deactivate, and by the
 * person themself from My account. The database says what is in the list, who could take it and what the viewer may move.
 */
import { esc, fmtDate, initials } from '../ui.js';
import { spaceNames } from '../spaceNames.js';
import { dateChip } from '../../../shared/look.js';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { todayISO } from '../projects/schedule.js';
import { formDialog, toast } from './projects/kit.js';
import { openPicker } from './projects/pick.js';
import { touched, kept } from '../../../shared/half-filled.js';

const SHOWN = 5;       // lines of an open group before "Show more"
const FEW = 8;         // up to this many things, the groups start open
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const isAre = (n) => (n === 1 ? 'is' : 'are');
const list = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')}${parts.length > 2 ? ',' : ''} and ${parts.at(-1)}`);
const day = (iso) => fmtDate(iso).replace(new RegExp(`, ${todayISO().slice(0, 4)}$`), '');

/** Does their page offer it? Whoever takes people off the team can always look; anyone else when there is something they may move. */
export async function mayHandOver(userId, me) {
  if (auth.can('users.manage') && !me) return true;
  const held = await api.handOverList(userId).catch(() => null);
  return !!held && held.groups.length > 0;
}

/** " Nothing left to hand over." for the message after someone left, or '' (the window opens, or it couldn't be checked). */
export async function nothingLeft(userId) {
  const held = await api.handOverList(userId).catch(() => null);
  return held && !held.n ? ' Nothing left to hand over.' : '';
}

// ---- the words ------------------------------------------------------------------------------------------
const TITLE = {
  space: (g, me) => `${g.n === 1 ? 'Space' : 'Spaces'} ${me ? 'you' : 'they'} lead`,
  item: (g, me, several) => (several || !g.space ? `Workbench items in ${g.space || 'Spaces you can\'t open'}` : 'Workbench items'),
  builder: (g, me) => `${g.n === 1 ? 'List' : 'Lists'} of builders ${me ? 'you' : 'they'} are on`,
  making: (g, me) => `${g.n === 1 ? 'Request' : 'Requests'} ${me ? 'you' : 'they'} are making`,
  sponsor: () => 'Sponsors',
  request: () => 'Orders',
  eval: () => 'Evaluations to write',
  finished: () => 'Finished evaluations, not shared yet',
  event: (g, me) => `Events and shift schedules ${me ? 'you' : 'they'} run`,
};
const count = (lines, fn) => lines.filter(fn).length;

function subtitle(g, first, several) {
  const today = todayISO();
  if (g.kind === 'space' || g.kind === 'builder') return g.space;
  if (g.kind === 'item' || g.kind === 'making') {
    const late = count(g.lines, (l) => l.day && l.day < today);
    const due = count(g.lines, (l) => l.day);
    return [several && g.kind === 'item' ? '' : g.space, late ? `${late} ${isAre(late)} overdue` : due ? `${due} ${due === 1 ? 'has' : 'have'} a due date` : ''].filter(Boolean).join(' · ');
  }
  if (g.kind === 'sponsor') {
    const week = new Date(`${today}T12:00:00Z`);
    week.setUTCDate(week.getUTCDate() + 7);
    const cards = count(g.lines, (l) => l.kind === 'sponsor');
    const soon = count(g.lines, (l) => l.kind === 'sponsor' && l.day && l.day <= week.toISOString().slice(0, 10));
    const promises = g.n - cards;
    if (g.n === 1 && !soon) return '';
    return list([cards && many(cards, 'card'), soon && `${soon} with a follow-up this week`, promises && many(promises, 'promise')].filter(Boolean));
  }
  if (g.kind === 'request') {
    const word = { Draft: (n) => many(n, 'draft'), 'Changes Requested': (n) => `${n} sent back`, Submitted: (n) => `${n} waiting for approval`, Approved: (n) => `${n} approved`, Ordered: (n) => `${n} on the way` };
    return Object.entries(word).map(([k, f]) => [count(g.lines, (l) => l.status === k), f]).filter(([n]) => n).map(([n, f]) => f(n)).join(', ');
  }
  if (g.kind === 'eval') {
    const begun = count(g.lines, (l) => l.stays);
    return begun ? `${begun} already ${begun === 1 ? 'has' : 'have'} words in ${begun === 1 ? 'it' : 'them'} and ${begun === 1 ? 'stays' : 'stay'}` : '';
  }
  if (g.kind === 'finished') return `Take ${g.n === 1 ? 'it' : 'them'} over to read and share ${g.n === 1 ? 'it' : 'them'}. ${first}'s name stays on ${g.n === 1 ? 'it' : 'them'}, and the words can't be changed.`;
  const next = g.lines.find((l) => l.day);
  return next ? `Next: ${next.title}, ${day(next.day)}` : '';
}

function reason(to, me) {
  if (!to) return '';
  return { next: `${me ? 'You picked them' : 'Picked'} as the next ${to.of}`, leads: `Leads ${to.of}`, builds: `Already a builder: ${to.of}`, role: to.of, ce: `Chief Engineer, ${to.of}`, chart: 'Their evaluator on the chart' }[to.why] || '';
}

/** Who can hand over what the viewer can't. */
function whoCan(o, me, first) {
  if (o.kind === 'finished') {
    if (!o.here) return 'An Admin, for somebody else\'s evaluation';
    return me ? `Share ${o.n === 1 ? 'it' : 'them'} in Solar Evals before you leave. After that only an Admin can.` : `Only ${first} can share ${o.n === 1 ? 'it' : 'them'}. Once they've left, an Admin can.`;
  }
  if (['item', 'space', 'builder', 'making'].includes(o.kind)) return o.lead ? `The ${o.lead.of} lead, ${o.lead.name}, or an Admin` : o.space ? 'Its Chief Engineer or an Admin' : 'An Admin';
  return { sponsor: 'The Business Coordinator or an Admin', request: 'A Chief Engineer, the Treasurer or an Admin', eval: 'The President or an Admin', event: 'Somebody who runs them too, or an Admin' }[o.kind];
}

const WHEN = { item: 'Due', making: 'Due', request: 'Needed', sponsor: 'Follow up', promise: 'Due' };   // these dates are a day to be done by
function lineText(l) {
  if (l.kind === 'sponsor') return `${l.title}${l.day ? ', follow up' : ''}`;
  if (l.kind === 'promise') return `${l.code}: ${l.title}`;
  if (l.kind === 'eval' || l.kind === 'finished') return `${l.title || 'Someone'}${l.status ? `, ${l.status}` : ''}`;
  return l.title;
}
const LOCKED = { started: 'Already has words in it. Stays: change the evaluator in Solar Evals', yours: 'About you: another Admin can take it over' };

const notHere = (first, me, open = false) => `<details${open ? ' open' : ''}><summary>What isn't in this list?</summary>
  <p class="lv-note"><b>Stays in ${me ? 'your' : `${esc(first)}'s`} name:</b> finished work, received orders, approvals, shared evaluations and attendance.</p>
  <p class="lv-note"><b>Ends by itself when ${me ? 'you leave' : `${esc(first)} leaves`}:</b> roles, shifts still to come, GatorWire editing and the AI connection.</p></details>`;

const personButton = (name, attrs, off = false) => `<button type="button" class="lv-p${name ? '' : ' is-stay'}" ${attrs} aria-haspopup="listbox" aria-expanded="false"${off ? ' disabled' : ''}>
  ${name ? `<span class="os-avatar" aria-hidden="true">${esc(initials(name))}</span>` : ''}<span class="nm">${esc(name || 'Leave as it is')}</span><span class="cr" aria-hidden="true"></span></button>`;

/** Draw the page again where it is (after Undo). */
const redraw = () => window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: location.href, newURL: location.href }));

async function undo(id, again) {
  try {
    const { back, left } = await api.handOverUndo(id);
    const names = left.map((l) => l.title).filter(Boolean);
    toast(left.length ? `Put back ${many(back, 'thing')}. ${left.length} ${left.length === 1 ? 'stays' : 'stay'} where ${left.length === 1 ? 'it is' : 'they are'}, because somebody changed ${left.length === 1 ? 'it' : 'them'} since${names.length ? `: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` : ''}.`
      : `${many(back, 'thing')} put back.`);
    again();
  } catch (err) {
    toast(`Couldn't undo it: ${err.message}`, 'bad', { undo: () => undo(id, again), undoLabel: 'Try again' });
  }
}

/**
 * Resolves true once something was handed over. left: they've just been taken off the team (no window when nothing is left).
 * again: how the page is drawn again after Undo.
 */
export async function handOver(userId, name, { left = false, again = redraw } = {}) {
  let held;
  try {
    held = await api.handOverList(userId);
  } catch (err) {
    toast(`${left ? `What ${name} still holds` : 'The list'} couldn't be loaded: ${err.message}`, 'bad');
    return false;
  }
  const { me } = held;
  const first = held.name.includes('@') ? held.name : held.name.split(/\s+/)[0];
  if (!held.n) {
    if (left) return false;
    await formDialog({
      title: me ? 'Hand over what you hold' : `Hand over ${esc(held.name)}'s work`, submit: '', wide: true,
      body: `<div class="lv lv-none"><p>${held.whole ? `<strong>Nothing left to hand over.</strong> ${me ? 'You have' : `${esc(first)} has`} no open Workbench items, Spaces, sponsors, orders, evaluations or events.`
        : `There's nothing here you can hand over. An Admin can check the rest.`}</p>${notHere(first, me, true)}</div>`,
      onOpen: (form) => closeOnly(form),
    });
    return false;
  }

  const names = new Map(held.people.map((p) => [p.id, p.name]));
  const spaceHtml = await spaceNames(held.groups.filter((g) => g.kind === 'space').flatMap((g) => g.lines.map((l) => ({ id: l.id, name: l.title }))));
  const several = new Set([...held.groups, ...held.others].filter((g) => g.kind === 'item').map((g) => g.space)).size > 1;
  const groups = held.groups.map((g) => ({ ...g, pick: g.to?.id || '', open: held.n <= FEW, all: false, own: new Map() }));
  /** Who gets a line: its own choice, or the group's; '' = it stays. Nobody gets the evaluation of themself. */
  const goesTo = (g, l) => {
    if (l.stays) return '';
    const to = g.own.has(l.id) ? g.own.get(l.id) : g.pick;
    return to === l.except_id ? '' : to;
  };
  const picks = () => groups.flatMap((g) => g.lines.map((l) => ({ l, to: goesTo(g, l) })));
  const may = groups.reduce((n, g) => n + g.n, 0);

  const lineHtml = (g, l, i, j) => {
    const own = g.own.has(l.id) || (l.except_id && l.except_id === g.pick);
    const when = l.day ? day(l.day) : '';
    return `<li><span class="t">${l.code && l.kind !== 'promise' ? `<span class="k">${esc(l.code)}</span>` : ''}${g.kind === 'space' ? spaceHtml({ id: l.id, name: l.title }) : esc(lineText(l))}</span>${l.stays ? `<span class="lk">${esc(LOCKED[l.stays])}</span>`
      : `<span class="d">${WHEN[l.kind] ? dateChip(l.day, { what: WHEN[l.kind] }) : esc(when)}</span><span class="w">${own ? personButton(names.get(goesTo(g, l)), `data-line="${i}.${j}" aria-label="${esc(lineText(l))}: ${esc(names.get(goesTo(g, l)) || 'leave as it is')}"`)
        : `<button type="button" class="link-btn" data-line="${i}.${j}" aria-haspopup="listbox" aria-label="Someone else for ${esc(lineText(l))}">Someone else</button>`}</span>`}</li>`;
  };
  const groupHtml = (g, i) => {
    const title = TITLE[g.kind](g, me, several);
    const sub = subtitle(g, first, several);
    const fixed = g.lines.every((l) => l.stays);
    const why = g.pick && g.pick === g.to?.id ? reason(g.to, me) : !g.pick && !fixed && g.kind !== 'finished' ? 'Not handed over until you pick someone' : '';
    const lines = g.all ? g.lines : g.lines.slice(0, SHOWN);
    return `<section class="lv-g"><div class="lv-h"><button type="button" class="lv-f" data-fold="${i}" aria-expanded="${g.open}" aria-label="${g.open ? 'Hide' : 'Show'} ${esc(title)}">${g.open ? '▼' : '▶'}</button>
      <div class="lv-t"><b>${esc(title)}</b><span class="os-count-n">${g.n}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div>
      <div class="lv-to">${personButton(names.get(g.pick), `data-group="${i}" aria-label="${esc(title)}: ${esc(names.get(g.pick) || 'leave as it is')}"`, fixed)}${why ? `<small>${esc(why)}</small>` : ''}</div></div>
      ${g.open ? `<ul class="lv-l">${lines.map((l, j) => lineHtml(g, l, i, j)).join('')}${g.lines.length > lines.length ? `<li class="more"><button type="button" class="link-btn" data-more="${i}">Show ${g.lines.length - lines.length} more</button></li>` : ''}</ul>` : ''}</section>`;
  };
  const elsewhere = held.others.reduce((n, o) => n + o.n, 0);

  let root;
  let foot;
  let button;
  const drawFoot = () => {
    const to = new Map();
    for (const p of picks()) to.set(p.to, (to.get(p.to) || 0) + 1);
    const stay = to.get('') || 0;
    to.delete('');
    const moving = may - stay;
    foot.innerHTML = [...[...to].sort((a, b) => b[1] - a[1]).map(([id, n]) => `<span class="s"><span><b>${n}</b> to ${esc(names.get(id))}</span></span>`),
      stay ? `<span class="s"><span><b>${stay}</b> ${stay === 1 ? 'stays' : 'stay'} with ${me ? 'you' : esc(first)}</span></span>` : ''].join('');
    button.textContent = moving ? `Hand over ${many(moving, 'thing')}` : 'Hand over';
    button.disabled = !moving;
  };
  const draw = (focus) => {
    root.innerHTML = groups.map(groupHtml).join('');
    drawFoot();
    if (focus) root.querySelector(focus)?.focus({ preventScroll: true });
  };
  // the choices are buttons, so the pop-up is told when they differ from what it opened with
  const opened = groups.map((g) => g.pick);
  const mark = (dialog) => (groups.some((g, i) => g.pick !== opened[i] || g.own.size) ? touched : kept)(dialog);
  const choose = (anchor, g, now, except, label) => {
    const ids = g.among || held.people.map((p) => p.id);
    const row = (id, group) => ({ value: id, label: names.get(id), group, html: `<span class="os-avatar" aria-hidden="true">${esc(initials(names.get(id)))}</span> ${esc(names.get(id))}`, hint: id === g.to?.id ? reason(g.to, me) : '' });
    const people = ids.filter((id) => id !== except && names.has(id) && id !== g.to?.id).sort((a, b) => names.get(a).localeCompare(names.get(b)));
    return openPicker(anchor, { label, value: now, search: ids.length > 1, placeholder: 'Type a name', width: 290,
      options: [{ value: '', label: 'Leave as it is' }, ...(g.to && g.to.id !== except ? [row(g.to.id)] : []), ...people.map((id) => row(id))] });
  };

  // The same choices sent again (after a lost connection) carry the same id, so they are saved once.
  let sent = '';
  let id = '';
  const done = await formDialog({
    title: me ? 'Hand over what you hold' : `Hand over ${esc(held.name)}'s work`, submit: 'Hand over', wide: true,
    body: `<div class="lv">
      <p>${me ? `You hold <strong>${many(held.n, 'thing')}</strong>.${elsewhere ? ` You can hand over ${may} of them yourself.` : ''} The people you name are told in their Inbox. You keep your account and your roles.`
        : `${esc(first)} still holds <strong>${many(held.n, 'thing')}</strong>${held.whole ? '' : ' you can hand over'}.${elsewhere && may ? ` You can hand over ${may} of them.` : ''}${may ? ` ${may === 1 ? 'It' : 'Each one'} goes to the person named, who is told in their Inbox. Nothing changes until you press Hand over.` : ''}`}</p>
      ${may ? '<div class="lv-gs" data-groups></div>' : ''}
      ${elsewhere ? `<h3 class="lv-sub">Somebody else has to hand over ${elsewhere === 1 ? 'this one' : `these ${elsewhere}`}</h3>
      <div class="lv-gs lv-ask">${held.others.map((o) => `<section class="lv-g"><div class="lv-h"><div class="lv-t"><b>${esc(TITLE[o.kind](o, me, several))}</b><span class="os-count-n">${o.n}</span><small>${esc(o.kind === 'space' && o.space ? `${o.space}. ${whoCan(o, me, first)}` : whoCan(o, me, first))}</small></div></div></section>`).join('')}</div>` : ''}
      ${notHere(first, me)}</div>`,
    onOpen(form, dialog) {
      if (!may) return void closeOnly(form);
      root = form.querySelector('[data-groups]');
      button = form.querySelector('[data-submit]');
      // the counts, the buttons and any error stay in view under a long list
      const bar = document.createElement('div');
      bar.className = 'lv-foot';
      bar.innerHTML = '<div class="lv-sum" aria-live="polite"></div>';
      foot = bar.firstChild;
      bar.append(form.querySelector('.pm-dialog-error'), form.querySelector('.form-actions'));
      form.append(bar);
      root.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b || button.textContent === 'Saving…') return;
        const { fold, more, group, line } = b.dataset;
        if (fold) return (groups[fold].open = !groups[fold].open), draw(`[data-fold="${fold}"]`);
        if (more) return (groups[more].all = true), draw(`[data-line="${more}.${SHOWN}"]`);
        if (group) {
          const to = await choose(b, groups[group], groups[group].pick, null, 'Who takes these?');
          if (to === undefined || !dialog.isConnected) return;
          // only a builder can carry on with a request: what they were making goes along with the list
          const g = groups[group];
          if (g.kind === 'builder') for (const x of groups) if (x.kind === 'making' && x.space === g.space && x.pick === g.pick) x.pick = to;
          g.pick = to;
          mark(dialog);
          draw(`[data-group="${group}"]`);
        } else if (line) {
          const [i, j] = line.split('.');
          const g = groups[i];
          const l = g.lines[j];
          const to = await choose(b, g, goesTo(g, l), l.except_id, `Who takes ${lineText(l)}?`);
          if (to === undefined || !dialog.isConnected) return;
          if (to === g.pick) g.own.delete(l.id); else g.own.set(l.id, to);
          mark(dialog);
          draw(`[data-line="${line}"]`);
        }
      });
      draw();
      root.querySelector('button')?.focus();
    },
    async onSubmit() {
      const lines = picks().filter((p) => p.to).map(({ l, to }) => ({ kind: l.kind, id: l.id, to }));
      if (sent !== JSON.stringify(lines)) ((sent = JSON.stringify(lines)), (id = crypto.randomUUID()));
      return { ...(await api.handOverSave(id, userId, lines)), stay: may - lines.length };
    },
  });
  if (!done) return false;
  toast(`${many(done.moved, 'thing')} handed over${done.stay ? `, ${done.stay} ${done.stay === 1 ? 'stays' : 'stay'}` : ''}.`, 'ok', { undo: () => undo(done.id, again) });
  return true;
}

function closeOnly(form) {
  form.querySelector('[data-submit]')?.remove();
  const b = form.querySelector('[data-cancel]');
  b.textContent = 'Close';
  b.className = 'btn btn-primary';
  b.focus();
}
