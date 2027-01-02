/**
 * The card under an item's title: who, when, how far and how urgent, then where it stands and what to press. The steps of its
 * workflow as a path, the next move as the page's one orange button, and one line when it waits for something or holds something
 * up. A step can be pressed only when the workflow gives this person that move; what a move asks for (fields, a comment, an
 * approval) is asked the same way as anywhere else (inline.js, runMove).
 */
import { esc } from '../../ui.js';
import { movesFor } from '../../projects/core.js';
import { reviewSteps } from '../../projects/quickWork.js';
import { icon } from '../../../../shared/icons.js';
import { stepPath, ring, dateWords, daysTo, face, statusShape, dateChip, stepFills } from '../../../../shared/look.js';
import { can, ie, itemHref, mayMoveItem, personName, spaceName } from './kit.js';

/** The statuses of an item's workflow, in order. Only one ending shows: the one it is at, else the first. */
export function pathOf(cfg, item) {
  const flow = cfg.typeById.get(item.type_id)?.workflow_id;
  const all = cfg.statuses.filter((s) => s.workflow_id === flow).sort((a, z) => a.sort - z.sort);
  const end = all.find((s) => s.id === item.status_id && s.category === 'done') || all.find((s) => s.category === 'done');
  return all.filter((s) => s.category !== 'done' || s === end);
}
/** The next move to offer: the nearest step further along that this person may take it to, or null. */
export function nextMove(cfg, item) {
  if (item.category === 'done') return null;
  const at = new Map(pathOf(cfg, item).map((s, i) => [s.id, i]));
  const here = at.get(item.status_id) ?? -1;
  return movesFor(cfg, item, cfg.who).filter((t) => at.get(t.to_status) > here).sort((a, z) => at.get(a.to_status) - at.get(z.to_status))[0] || null;
}
/**
 * In review, for who may accept it there: { done: the move that finishes it, back: the move one step back, or null }. Accept makes that
 * move and accepts the work with it (pm_accept_done). Null for everybody else, and where somebody else has to approve the move first.
 */
export function acceptsWith(b, cfg, item) {
  const done = nextMove(cfg, item);
  if (!done || cfg.statusById.get(done.to_status)?.category !== 'done' || !reviewSteps(cfg).ids.includes(item.status_id) || !can(b, item.project_id, 'approve')
    || (done.require_approval && done.no_self_approval && item.owner_id === b.me)) return null;
  const path = pathOf(cfg, item).map((s) => s.id), at = path.indexOf(item.status_id);
  const before = (t) => path.slice(0, at).lastIndexOf(t.to_status);
  return { done, back: movesFor(cfg, item, cfg.who).filter((t) => before(t) >= 0).sort((a, z) => before(z) - before(a) || !a.from_status - !z.from_status)[0] || null };
}
const moveName = (cfg, tr) => (cfg.statuses.some((s) => s.name === tr.name) ? `Move to ${tr.name}` : tr.name);

/** The path and the buttons beside it: drawn again by themselves when the status changes. ready: nothing else has to happen first. */
export function whereItStands(b, cfg, item, { ready = true, pending = false } = {}) {
  const may = mayMoveItem(b, item);
  const moves = may && !pending ? movesFor(cfg, item, cfg.who) : [];
  const steps = pathOf(cfg, item).map((s) => ({ id: s.id, name: s.name, category: s.category, press: moves.some((t) => t.to_status === s.id) }));
  const next = pending ? null : may ? nextMove(cfg, item) : null;
  const accept = next && acceptsWith(b, cfg, item);
  // the list of every move, with "See the workflow": the same one as on a board or in a list, and the S key
  const list = (look) => (may ? ie(b, cfg, item, 'status', look) : '');
  return `${stepPath(steps, item.status_id, { look: 'line', label: 'Status' })}${accept?.back ? `<button type="button" class="btn pm-send-back" data-move-to="${esc(accept.back.to_status)}">Send back</button>` : ''}${may ? `<span class="pm-top-do${next ? ' is-split' : ''}">${
    next ? `<button type="button" class="btn${ready ? ' btn-primary' : ''}" data-${accept ? 'accept' : 'move'}-to="${esc(next.to_status)}">${accept ? 'Accept' : esc(moveName(cfg, next))}</button>${list('arrow')}` : list('moves')}</span>` : ''}`;
}

const day = (iso) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
/** "2 days late", "due tomorrow", "due Jan 2" for the middle of a sentence. */
export function dueWords(o) {
  const { text, tone } = dateWords(o.due_date);
  return !text ? '' : tone === 'late' ? text : `due ${/^[A-Z][a-z]{2} \d/.test(text) ? text : text.toLowerCase()}`;
}
/** The same with the day itself, while it isn't close: "due Sat, Jan 2". */
const dayWords = (o) => (dateWords(o.due_date).tone ? dueWords(o) : `due ${day(o.due_date)}`);
/** Owner, due date and priority as a picture and two lines. ieInner (kit.js) uses it for the look "fact". */
export function factInner(b, item, field, { ownerWord = 'Owner' } = {}) {
  const two = (pic, big, small, cls = '') => `${pic}<span class="pm-fact-words${cls}"><b>${big}</b><small>${small}</small></span>`;
  const tile = (ico, tone) => `<span class="os-tile is-fact tone-${tone}" aria-hidden="true">${icon(ico, 19)}</span>`;
  if (field === 'owner') {
    return item.owner_id ? two(face(personName(b, item.owner_id), { size: 'lg', alone: false }), esc(personName(b, item.owner_id)), `${ownerWord}${item.owner_id === b.me ? ', that\'s you' : ''}`)
      : two(`<span class="os-tile is-fact is-nobody" aria-hidden="true">${icon('plus', 18)}</span>`, 'Nobody yet', ownerWord);
  }
  if (field === 'due') {
    if (!item.due_date) return two(tile('events', 'gray'), 'No date', 'Due');
    const done = item.category === 'done';
    const { text, tone } = dateWords(item.due_date, { done });
    const n = daysTo(item.due_date);
    return two(tile('events', { late: 'red', soon: 'amber' }[tone] || 'gray'), esc(text), `${tone === 'late' ? 'Was due' : 'Due'} ${esc(day(item.due_date))}${!done && !tone && n > 7 && n < 60 ? `, in ${n} days` : ''}${item.tried ? ', only tried out' : ''}`, tone && ` is-due-${tone}`);
  }
  const [name, tone] = { urgent: ['Urgent', 'red'], high: ['High', 'orange'], low: ['Low', 'gray'] }[item.priority] || ['Medium', 'gray'];
  return two(tile('up', tone).replace('is-fact', `is-fact${item.priority === 'low' ? ' is-down' : ''}`), name, 'Priority');
}
/** How far its checklist is; '' without one. */
export function stepsFact(steps) {
  if (!steps.length) return '';
  const done = steps.filter((c) => c.done).length, next = steps.find((c) => !c.done);
  return `${ring(done, steps.length, { size: 36, what: 'steps done' })}<span class="pm-fact-words" aria-hidden="true"><b>${done} of ${steps.length} step${steps.length === 1 ? '' : 's'}</b><small${next ? ` title="${esc(next.text)}"` : ''}>${next ? `Next: ${esc(next.text)}` : 'All done'}</small></span>${next ? `<span class="sr-only">, next: ${esc(next.text)}</span>` : ''}`;
}

const link = (o) => (o ? `<a href="${itemHref(o.key)}">${esc(o.title)}</a>` : 'an item you can\'t see');
const more = (n) => (n > 0 ? ` and ${n} more` : '');
/** What must finish first, latest first; and what waits for this one, soonest first. Unfinished ones only; undefined for one I can't see. */
export function around(x, otherById) {
  const open = (list, end) => list.map((d) => otherById.get(d[end])).filter((o) => o?.category !== 'done');
  const by = (o) => o?.due_date || '9999';
  return { before: open(x.depsIn, 'from_item').sort((a, z) => (by(a) < by(z) ? -1 : 1)), after: open(x.depsOut.filter((d) => d.kind === 'FS'), 'to_item').sort((a, z) => (by(a) < by(z) ? -1 : 1)) };
}
/** The amber lines: what it waits for; and what can't start because of it, only while that is close. */
export function holdLines(b, item, { before, after }) {
  if (item.category === 'done' || item.archived_at) return '';
  const row = (o, words) => `<p class="pm-top-hold">${icon('hourglass', 16)}${o?.owner_id ? face(personName(b, o.owner_id)) : ''}<span>${words}</span></p>`;
  const [w, h] = [before[0], after[0]];
  const close = h && ((daysTo(item.due_date) ?? 1) < 0 || (daysTo(h.due_date) ?? 99) <= 7 || (item.due_date && h.due_date && item.due_date > h.due_date));
  return `${before.length ? row(w, `${item.category === 'todo' ? 'Can\'t start until' : 'Waits until'} ${link(w)}${more(before.length - 1)} ${before.length > 1 ? 'are' : 'is'} done.${w && dueWords(w) ? ` It's ${esc(dayWords(w))}.` : ''}`) : ''}${
    close ? row(h, `${link(h)}${more(after.length - 1)} can't start until this is done.${h.due_date ? ` It's ${esc(dayWords(h))}.` : ''}`) : ''}`;
}

/** The whole card. rows: which of owner, due_date and priority this kind of item has. */
export function itemTop(b, cfg, item, { rows, ownerWord, steps, x, otherById, pending }) {
  const near = around(x, otherById);
  const fact = (field, cls) => `<div class="pm-fact is-${cls}">${ie(b, cfg, item, field, 'fact', { ownerWord })}</div>`;
  return `<section class="pm-top" data-next aria-label="Where it stands"><div class="pm-top-in">
    <div class="pm-top-facts">${rows.includes('owner') ? fact('owner', 'owner') : ''}${rows.includes('due_date') ? fact('due', 'due') : ''}<div class="pm-fact is-steps" data-top-steps ${steps.length ? '' : 'hidden'}>${stepsFact(steps)}</div>${rows.includes('priority') ? fact('priority', 'priority') : ''}</div>
    <div class="pm-top-row" data-top-path>${whereItStands(b, cfg, item, { ready: !item.blocked && !near.before.length, pending })}</div>
    ${holdLines(b, item, near)}</div></section>`;
}

// ---- What it depends on ---------------------------------------------------------------------------------------------

/** How full the shape of an item's status is; from its category for an item of another Space, whose steps aren't here. */
const fillOf = (cfg, o) => {
  const steps = o.project_id === cfg.project?.id || cfg.statusById.has(o.status_id) ? pathOf(cfg, o) : [];
  const at = steps.findIndex((s) => s.id === o.status_id);
  return at < 0 ? { todo: 0, done: 1 }[o.category] ?? 0.5 : stepFills(steps)[at];
};
/**
 * First → This item → Then: what must finish before this one, and what comes after it. deps are pm_deps rows; words(d) says a link
 * that isn't plain "when it's finished" (kit), tools(d) is the button that takes it away.
 */
export function dependsPicture(b, cfg, item, x, otherById, { words, tools }) {
  const card = (o, d, mine) => {
    const done = o?.category === 'done';
    const late = o && !done && daysTo(o.due_date) < 0;
    const space = o && o.project_id !== item.project_id ? spaceName(b, b.projectById.get(o.project_id), { small: true }) || 'another Space' : '';
    const at = o && (cfg.statusById.get(o.status_id)?.name || { todo: 'Not started', done: 'Done' }[o.category] || 'Started');
    return `<li class="pm-dep${late && !mine ? ' is-overdue' : ''}${mine ? ' is-this' : ''}"><div class="pm-dep-name">${o ? mine ? `<span>${esc(o.title)}</span>` : `<a href="${itemHref(o.key)}">${esc(o.title)}</a>` : '<span class="muted">An item in a Space you can\'t see</span>'}${d ? tools(d) : ''}</div>
      ${o ? `<div class="pm-dep-at">${statusShape(fillOf(cfg, o))} ${esc(at)}</div><div class="pm-dep-facts">${dateChip(o.due_date, { done })}${space ? `<span class="chip">${space}</span>` : ''}${o.owner_id ? face(personName(b, o.owner_id)) : done ? '' : '<span class="os-avatar pm-dep-nobody" role="img" aria-label="No owner" title="No owner">?</span>'}</div>` : ''}${d && words(d) ? `<div class="muted small">${esc(words(d))}</div>` : ''}</li>`;
  };
  // the one that decides comes first: not finished, and due last (before) or soonest (after)
  const side = (list, end, last) => {
    const all = list.map((d) => ({ d, o: otherById.get(d[end]) }));
    const done = ({ o }) => o?.category === 'done', due = ({ o }) => Date.parse(o?.due_date || '') || (last ? 0 : Infinity);
    all.sort((p, q) => done(p) - done(q) || (due(p) === due(q) ? 0 : (due(p) < due(q)) === last ? 1 : -1));
    const shown = all.length > 2 ? all.slice(0, 1) : all, rest = all.slice(shown.length);
    return `<ul>${shown.map(({ o, d }) => card(o, d)).join('')}</ul>${rest.length ? `<details class="pm-dep-more"><summary>${rest.length} more</summary><ul>${rest.map(({ o, d }) => card(o, d)).join('')}</ul></details>` : ''}`;
  };
  const go = `<span class="pm-dep-go">${icon('arrow', 18)}</span>`;
  const [before, after] = [x.depsIn.length, x.depsOut.length];
  const late = item.category === 'done' ? null : x.depsIn.map((d) => otherById.get(d.from_item)).filter((o) => o && o.category !== 'done' && daysTo(o.due_date) < 0).sort((a, z) => (a.due_date < z.due_date ? -1 : 1))[0];
  return `<div class="pm-deps${before && after ? '' : ' is-two'}">${before ? `<div><h4>First</h4>${side(x.depsIn, 'from_item', true)}</div>${go}` : ''}<div><h4>This item</h4><ul>${card(item, null, true)}</ul></div>${after ? `${go}<div><h4>Then</h4>${side(x.depsOut, 'to_item', false)}</div>` : ''}</div>
    ${late ? `<p class="pm-top-hold">${icon('hourglass', 16)}<span><b>${esc(late.title)}</b> is ${esc(dueWords(late))}. ${item.category === 'todo' ? 'This one can\'t start until it\'s done.' : 'This one waits for it.'}</span></p>` : ''}`;
}
