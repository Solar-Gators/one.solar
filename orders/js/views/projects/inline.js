/**
 * Projects: change a field right where it shows (a list cell, a card, the item page, the panel beside a list).
 * Click it (or press its letter: S status, A owner, D due date, P priority, E estimate), pick, and it's saved:
 * the page shows the new value at once, the save happens behind it, and a notice offers Undo. If the save is
 * refused, the old value comes back and the notice says why. The buttons come from kit.js → ie().
 */
import { pm } from '../../projects/api.js';
import { movesFor } from '../../projects/core.js';
import { ieInner, attempt, can, runMove, toast, refused, openAsk, personName } from './kit.js';
import { trying, withTried } from './whatIf.js';
import { pickPerson, pickDate, pickPriority, pickKind, pickMove, pickNumber, closePicker, VIEW_WORKFLOW } from './pick.js';

const NAMES = { owner_id: 'owner', due_date: 'due date', start_date: 'start date', priority: 'priority', type_id: 'kind', estimate_hours: 'estimate', progress: 'progress' };
const COLUMN = { owner: 'owner_id', due: 'due_date', start: 'start_date', priority: 'priority', type: 'type_id', estimate: 'estimate_hours', progress: 'progress' };
const bound = new WeakSet();

// Status lists never offer moves from a status the item has left. A list asked for while a move of that item is being saved (and
// its page drawn again) opens when that's done; one that's already open is opened again when the item turns out to be elsewhere.
const moving = new Map();   // item id → a promise of the moved item (null: it didn't move), kept when the move is saved and shown
let list = null;            // the open status list: { id, from, btn }
const openAgain = (id, btn) => (btn?.isConnected ? btn : document.querySelector(`[data-ie="status"][data-ie-id="${CSS.escape(id)}"]`))?.click();
function checkList(item) {
  if (!list || !item || list.id !== item.id || list.from === item.status_id) return;
  const { id, btn } = list;
  closePicker();
  setTimeout(() => openAgain(id, btn));   // once a page being drawn is in its place
}

/**
 * Make [data-ie] buttons inside `root` work. itemOf(id) gives the item object (kept up to date here); cfgOf(item)
 * its project's configuration. after(item, field) runs once a change is saved (e.g. to re-sort quietly).
 */
export function bindInline(root, { b, itemOf, cfgOf, after = null }) {
  if (bound.has(root)) return;
  bound.add(root);
  if (list) checkList(itemOf(list.id));   // the page was drawn again under an open list
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ie]');
    if (!btn || !root.contains(btn) || btn.classList.contains('is-saving')) return;
    e.preventDefault();
    e.stopPropagation();
    const item = itemOf(btn.dataset.ieId);
    if (item) editField(btn, { b, item, cfg: cfgOf(item), root, after });
  });
}

/** Redraw every inline value of an item inside root (after it changed). */
export function redrawItem(root, b, cfg, item) {
  root.querySelectorAll(`[data-ie-id="${CSS.escape(item.id)}"]`).forEach((n) => (n.innerHTML = ieInner(b, cfg, item, n.dataset.ie, n.dataset.ieLook, { ownerWord: n.dataset.ieWord })));
  root.dispatchEvent(new CustomEvent('item-shown', { detail: item }));   // an item's page draws its path again
  checkList(item);
}

/** Open the picker for one field and save what's picked. */
export async function editField(btn, { b, item: saved, cfg, root = document, after = null }) {
  const field = btn.dataset.ie;
  const item = withTried(saved);
  if (field === 'status') return changeStatus(btn, { b, item: saved, cfg, root, after });
  const col = COLUMN[field];
  let v;
  if (field === 'owner') v = await pickPerson(btn, b, item.owner_id, { onlyMe: !can(b, item.project_id, 'assign') });
  else if (field === 'due' || field === 'start') v = await pickDate(btn, item[col], { label: field === 'due' ? 'Due date' : 'Start date', blank: field === 'due' ? 'No due date' : 'No start date' });
  else if (field === 'priority') v = await pickPriority(btn, item.priority);
  else if (field === 'type') v = await pickKind(btn, cfg, item.type_id);
  else if (field === 'estimate') v = await pickNumber(btn, item.estimate_hours, { label: 'Estimate (hours)', choices: [1, 2, 4, 8, 16, 40], unit: ' h' });
  else if (field === 'progress') v = await pickNumber(btn, item.progress, { label: 'Progress (%)', choices: [0, 25, 50, 75, 100], unit: '%', max: 100, step: 5, blank: '' });
  if (v === undefined) return;
  const value = v === '' ? (field === 'progress' ? 0 : null) : v;
  if (String(value ?? '') === String(item[col] ?? '')) return;
  return saveField({ b, item: saved, cfg, root, after }, { [col]: value });
}

/**
 * Save a change to an item now: show it straight away, then save; Undo puts it back. Returns the saved item, or
 * null if it was refused (and the old value is back on the page).
 */
export async function saveField(ctx, patch) {
  if (trying() && ctx.undo !== false && ('due_date' in patch || 'start_date' in patch)) return tryIt(ctx, patch);
  const save = saveNow(ctx, patch);
  saving.set(ctx.item.id, save);
  const saved = await save;
  if (saving.get(ctx.item.id) === save) saving.delete(ctx.item.id);
  return saved;
}
/** The Timeline's What-if is on: a date is only tried out there (whatIf.js). */
function tryIt({ b, item, cfg, root = document }, patch) {
  const { start_date: start, due_date: due } = { ...withTried(item), ...patch };
  if (start && due && start > due) return toast('The start date is after the due date.', 'bad');
  if (!trying().change(item.id, start, due)) return toast(`${item.key} isn't on this timeline, so its dates can't be tried out here.`, 'bad');
  redrawItem(root, b, cfg, item);
}
const saving = new Map();   // item id → the change on its way: a move right after it waits, or it would be refused as made on an older item
async function saveNow({ b, item, cfg, root = document, after = null, undo = true }, patch) {
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, item[k] ?? null]));
  Object.assign(item, patch);
  const nodes = [...root.querySelectorAll(`[data-ie-id="${CSS.escape(item.id)}"]`)];
  nodes.forEach((n) => n.classList.add('is-saving'));
  redrawItem(root, b, cfg, item);
  try {
    const saved = await pm.updateItem(item.id, null, patch);
    Object.assign(item, saved || {});
    redrawItem(root, b, cfg, item);
    if (undo) {
      const what = Object.keys(patch).map((k) => NAMES[k] || k).join(', ');
      const shown = patch.owner_id !== undefined ? (patch.owner_id ? personName(b, patch.owner_id) : 'nobody') : '';
      toast(`${item.key}: ${what} changed${shown ? ` to ${shown}` : ''}.`, 'ok', { undo: async () => {
        const back = await saveField({ b, item, cfg, root, after, undo: false }, before);
        if (back) toast(`${item.key}: put back.`);
      } });
    }
    after?.(item, Object.keys(patch));
    return item;
  } catch (err) {
    Object.assign(item, before);
    redrawItem(root, b, cfg, item);
    refused(err, item);
    return null;
  } finally {
    nodes.forEach((n) => n.classList.remove('is-saving'));
  }
}

/** Status is a workflow move: pick where it goes; a move that needs more (fields, a comment, approval) asks first. */
async function changeStatus(btn, { b, item, cfg, root, after }) {
  if (moving.has(item.id)) {
    const at = location.href;
    btn.classList.add('is-saving');
    const now = await moving.get(item.id);
    btn.classList.remove('is-saving');
    if (now) (Object.assign(item, now), redrawItem(root, b, cfg, item));   // this page may have been drawn before the move was in
    return location.href === at ? openAgain(item.id, btn) : undefined;
  }
  const moves = movesFor(cfg, item, cfg.who);
  if (!moves.length) return toast(`${item.key} can't move from "${cfg.statusById.get(item.status_id)?.name || 'here'}" yet: the next move is for someone else.`, 'bad', { undoLabel: 'Ask for access', undo: () => openAsk(`runs:${item.project_id}`) });
  const mine = { id: item.id, from: item.status_id, btn };
  const picked = pickMove(btn, cfg, moves, { workflow: true });   // closes any other list first
  list = mine;
  const id = await picked;
  if (list === mine) list = null;
  if (id === VIEW_WORKFLOW) return (await import('./workflowEditor.js')).showWorkflow(b, cfg, item);
  if (!id) return;
  return makeMove(btn, { b, item, cfg, root, after }, moves.find((t) => t.id === id));
}

/** accept: accept the work with it, as one. Make a move: shown at once, then saved (it may ask for fields, a comment or an approval first). Not while another one is being saved. */
export async function makeMove(btn, { b, item, cfg, root = document, after = null }, tr, { accept = false } = {}) {
  if (!tr || moving.has(item.id)) return;
  await saving.get(item.id);
  const before = { status_id: item.status_id, category: item.category };
  let landed;
  moving.set(item.id, new Promise((r) => (landed = r)));
  let saved = null;
  try {
    const to = cfg.statusById.get(tr.to_status);
    Object.assign(item, { status_id: to.id, category: to.category });
    redrawItem(root, b, cfg, item);
    btn.classList.add('is-saving');
    const res = await runMove(b, cfg, { ...item, ...before }, tr, accept && { undo: async () => {
      const back = await attempt(() => pm.undoMove(item.id), `${item.key} is back in "${cfg.statusById.get(before.status_id)?.name}".`);
      if (!back) return;
      Object.assign(item, back);
      redrawItem(root, b, cfg, item);
      await after?.(item, ['status_id']);
    } });
    btn.classList.remove('is-saving');
    if (!res || res.pending) Object.assign(item, before);
    else if (res.id) Object.assign(item, (saved = res));
    redrawItem(root, b, cfg, item);
    if (res) await after?.(item, ['status_id']);   // a move waiting for approval changes the page too (the approval note)
  } finally {
    moving.delete(item.id);
    landed(saved);
  }
}
