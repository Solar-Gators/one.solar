/**
 * One press on an item: Start, Done, Stuck and Undo, the same on Today (hub/home.js) and after checking in to an event
 * (workingOn.js). The database says what each person may do (pm_easy_moves, 151) and makes the move by the workflow's own rules;
 * a move that needs a comment, an approval or a field asks here first. rpc(name, arguments) resolves with the answer or throws.
 */
import { ask, askText } from '../../shared/ask.js';
import { face } from '../../shared/look.js';

const offline = (err) => /failed to fetch|networkerror|load failed|network request failed/i.test(String(err?.message || err || ''));
/** What to tell someone when it wasn't saved. */
export const notSaved = (err) => (offline(err) ? 'Not saved: one.solar couldn\'t be reached. Check your connection and try again.' : err?.message || 'Not saved. Try again.');

/** What can be done with these items: Map(key → { id, key, title, status, category, start, done, edit, process, … }). */
export async function easyMoves(rpc, { ids = null, keys = null }) {
  const rows = await rpc('pm_easy_moves', { p_ids: ids, p_keys: keys });
  return new Map((Array.isArray(rows) ? rows : []).map((m) => [m.key, m]));
}

/**
 * Start ('doing') or finish ('done') an item. Resolves { item } when it moved, { pending: true } when it was sent for approval,
 * { open: true } when they chose to fill in what's missing on the item's page, null when they changed their mind.
 */
export async function press(rpc, m, to) {
  const need = to === 'doing' ? m.start : m.done;
  if (need.fields.length) {
    const go = await ask({ title: `"${need.to}" needs more first`, text: `Fill in ${need.fields.join(', ')} on the item's page, then move it.`, ok: 'Open the item' });
    return go ? { open: true } : null;
  }
  let comment = '';
  if (need.comment) {
    comment = await askText({ title: `${m.title}: ${need.to}`, label: 'Comment', hint: `This Space asks for a comment on this move.${need.approval ? ' Someone also has to approve it.' : ''}`, ok: need.approval ? 'Ask for approval' : 'Move it', multiline: true });
    if (comment === null) return null;
  } else if (need.approval && !(await ask({ title: `Ask for approval to move it to "${need.to}"?`, text: `${m.title} moves when someone approves.`, ok: 'Ask for approval' }))) return null;
  const r = await rpc('pm_quick_move', { p_item: m.id, p_to: to, p: { comment } });
  return r?.pending ? { pending: true } : { item: r };
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const personLine = (p) => `${face(p.name, { size: 'sm', alone: false })}<span>${esc(p.name)}</span>`;
/**
 * "What is it waiting on?", and who can help (195): a searchable list with whoever leads the group first. Whoever is picked finds the
 * question in their Inbox. Resolves with { why, who } (who: '' for nobody), or null. more: askText's own words, when they differ.
 */
export async function askStuck(rpc, m, more = {}) {
  let who = '';
  const helpers = rpc('pm_who_can_help', { p_item: m.id }).then((list) => (Array.isArray(list) ? list : []), () => []);
  const why = await askText({ title: `${m.title} can't go on`, label: 'What is it waiting on?', placeholder: 'e.g. the connectors, until Friday', value: m.blocked_reason || '', ok: 'Save', ...more,
    required: () => more.required !== false || !!who,
    extra: `<div class="field" data-who-field hidden><span class="os-who-label" id="ask-who-label">Who can help? <span class="muted">(optional)</span></span>
      <button type="button" class="os-who" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="ask-who-label ask-who"><span class="os-who-name muted" id="ask-who">Pick someone…</span><span aria-hidden="true">▾</span></button></div>`,
    onOpen: async (input) => {
      const field = input.closest('dialog').querySelector('[data-who-field]'), btn = field.querySelector('button'), says = field.querySelector('#ask-who');
      const people = await helpers;
      if (!people.length) return;   // nobody else is here, or the database is older
      field.hidden = false;
      btn.addEventListener('click', async () => {
        const { openPicker } = await import('./views/projects/pick.js');
        const options = people.map((p) => ({ value: p.id, label: p.name, html: personLine(p), hint: p.leads ? `leads ${p.leads}` : '' }));
        const v = await openPicker(btn, { label: 'Who can help?', options: who ? [...options, { value: 'nobody', label: 'Nobody' }] : options, value: who, search: true, placeholder: 'Type a name', width: Math.max(260, btn.offsetWidth) });
        if (!v) return;
        const p = people.find((x) => x.id === v);
        who = p?.id || '';
        says.className = `os-who-name${p ? '' : ' muted'}`;
        says.innerHTML = p ? `${personLine(p)}${p.leads ? `<span class="muted">leads ${esc(p.leads)}</span>` : ''}` : 'Pick someone…';
      });
    } });
  return why === null ? null : { why, who };
}
/** Save it: with somebody to ask, they find it in their Inbox. */
export const saveStuck = (rpc, id, { why, who }) => (who ? rpc('pm_ask_help', { p_item: id, p_who: who, p_question: why })
  : rpc('pm_update_item', { p_id: id, p_version: null, p: { blocked: true, blocked_reason: why } }));
/** Say what an item is waiting on. Resolves with the words, or null. */
export async function stuck(rpc, m) {
  const said = await askStuck(rpc, m);
  if (!said) return null;
  await saveStuck(rpc, m.id, said);
  m.asked = !!said.who;
  return said.why;
}
/** As it was before. It goes on for a moment first when somebody was asked, which takes their question away. */
export async function unstick(rpc, m) {
  if (m.asked && m.blocked) await rpc('pm_update_item', { p_id: m.id, p_version: null, p: { blocked: false, blocked_reason: '' } });
  await rpc('pm_update_item', { p_id: m.id, p_version: null, p: { blocked: !!m.blocked, blocked_reason: m.blocked_reason || '' } });
}
/** "I can go on": it isn't stuck any more. */
export const goOn = (rpc, id) => rpc('pm_update_item', { p_id: id, p_version: null, p: { blocked: false, blocked_reason: '' } });
export const undoMove = (rpc, m) => rpc('pm_undo_move', { p_item: m.id });
