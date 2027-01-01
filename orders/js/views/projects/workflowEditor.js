/**
 * Workbench → Settings → Statuses: the workflow as a drawing.
 *
 * Steps (statuses) in their columns, and arrows for the allowed moves. Click one and its settings open below; drag a step to
 * move it, the orange dot on it to draw an arrow, either end of an arrow to put it on another step; Delete removes. Everything
 * can also be done in the panel, so a phone or a keyboard is enough. What a change does to the rest is in
 * orders/js/projects/flow.js (tested without a page). Nothing is saved until "Save": the save is previewed first, a step that
 * still has items in it has to be given a replacement, and every saved version is kept so an earlier one can be brought back.
 */
import { esc, fmtDateTime } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { holdsValue, PRESS, pressWords, CATEGORIES, TONES, REQUIRABLE, newId, fieldLabel, filterText, unreachableStatuses, asksFor, saidOf } from '../../projects/core.js';
import { NODE, STARTS, startFrom, layout, problems, modeOf, tidy, lostBy, startCustom, stepIx, stepName, defaultName, arrowBetween, connect, repoint, rename, addStep, removeStep, placeStep, nudge, dropAt } from '../../projects/flow.js';
import { formDialog, toast, conditionDialog, personName, invalidate, loadConfig, can } from './kit.js';
import { guardLeaving, releaseGuard } from '../../leaveGuard.js';
import { ask } from '../../../../shared/ask.js';
import { helpOpen } from '../../../../shared/help.js';

const ACTIONS = [['notify', 'Send a notice'], ['comment', 'Add a comment'], ['set_status', 'Move it to a status'], ['assign', 'Assign it'], ['set_field', 'Set a field'], ['add_label', 'Add a label'],
  ['add_watcher', 'Add a watcher'], ['create_item', 'Create an item'], ['move_parent', 'Move its parent (once everything under it is done)'], ['move_children', 'Move the open items under it']];

/** The rows of an "actions" editor (used for a move's follow-up actions and for automation rules). */
export function actionsEditor(b, cfg, actions, add = '+ Action') {
  const model = actions.map((a) => ({ ...a }));
  const who = (v, extra = []) => [...extra, ['owner', 'The item\'s owner'], ['reporter', 'Whoever created it'], ['lead', 'The Space lead'], ['actor', 'Whoever triggered the rule'],
    ...b.people.map((p) => [p.id, p.full_name || p.email])].map(([k, l]) => `<option value="${esc(k)}" ${v === k ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const settable = [['priority', 'Priority'], ['due_date', 'Due date'], ['start_date', 'Start date'], ['blocked', 'Blocked'], ['progress', 'Progress %'], ['estimate_hours', 'Estimate (hours)'],
    ...cfg.fields.filter((f) => !f.archived_at && holdsValue(f)).map((f) => [`cf.${f.key}`, f.name])];
  const params = (a, n) => {
    const at = (k) => `data-a="${n}" data-k="${k}"`;
    switch (a.type) {
      case 'notify': return `<select ${at('to')} aria-label="Who">${who(a.to || 'owner', [['watchers', 'Everyone on the item']])}</select><input type="text" ${at('message')} value="${esc(a.message || '')}" placeholder="Message. {key}, {title}, {status}, {owner}, {due} are filled in" aria-label="Message">`;
      case 'comment': return `<input type="text" ${at('text')} value="${esc(a.text || '')}" placeholder="Comment text. {key}, {title}, {owner}… are filled in" aria-label="Comment">`;
      case 'set_status': case 'move_parent': case 'move_children': return `<select ${at('status')} aria-label="Status">${cfg.statuses.map((s) => `<option value="${esc(s.id)}" ${a.status === s.id ? 'selected' : ''}>${esc(s.name)}${cfg.workflows.length > 1 ? ` (${esc(cfg.workflows.find((w) => w.id === s.workflow_id)?.name || '')})` : ''}</option>`).join('')}</select>`;
      case 'assign': return `<select ${at('user')} aria-label="Who">${who(a.user || 'lead', [['none', 'Nobody (clear the owner)']])}</select>`;
      case 'add_watcher': return `<select ${at('user')} aria-label="Who">${who(a.user || 'lead')}</select>`;
      case 'add_label': return `<input type="text" ${at('label')} maxlength="40" value="${esc(a.label || '')}" placeholder="Label" aria-label="Label">`;
      case 'set_field': {
        const isDate = ['due_date', 'start_date'].includes(a.field);
        return `<select ${at('field')} aria-label="Field">${settable.map(([k, l]) => `<option value="${esc(k)}" ${a.field === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          ${isDate ? `<input type="number" ${at('days')} value="${esc(a.value?.days ?? 7)}" aria-label="Days from today" style="width:90px"> <span class="muted small">days from that day</span>`
            : `<input type="text" ${at('value')} value="${esc(typeof a.value === 'object' ? '' : a.value ?? '')}" placeholder="${a.field === 'blocked' ? 'true or false' : 'Value'}" aria-label="Value">`}`;
      }
      case 'create_item': return `<select ${at('type_id')} aria-label="Kind">${cfg.types.filter((t) => !t.archived_at).map((t) => `<option value="${esc(t.id)}" ${a.type_id === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
        <input type="text" ${at('title')} value="${esc(a.title || '')}" placeholder="Title. {title} is the title of the item that triggered the rule" aria-label="Title">
        <select ${at('owner')} aria-label="Owner">${who(a.owner || 'none', [['none', 'No owner']])}</select>
        <input type="number" ${at('due_in_days')} value="${esc(a.due_in_days ?? '')}" placeholder="Due in … days" aria-label="Due in days" style="width:120px">`;
      default: return '';
    }
  };
  const html = () => `${model.map((a, n) => `<div class="pm-cond-row pm-action" data-n="${n}"><select data-a="${n}" data-k="type" aria-label="Action">${ACTIONS.map(([k, l]) => `<option value="${k}" ${a.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${params(a, n)}<button type="button" class="btn btn-sm btn-ghost" data-del-action="${n}" aria-label="Remove action">✕</button></div>`).join('')}
    <button type="button" class="btn btn-sm" data-add-action>${esc(add)}</button>`;
  const defaults = (type) => ({ notify: { to: 'owner', message: '' }, comment: { text: '' }, set_status: { status: cfg.statuses[0]?.id }, assign: { user: 'lead' }, add_watcher: { user: 'lead' },
    add_label: { label: '' }, move_parent: { status: (cfg.statuses.find((s) => s.category === 'done') || cfg.statuses[0])?.id }, move_children: { status: (cfg.statuses.find((s) => s.category === 'done') || cfg.statuses[0])?.id }, set_field: { field: 'priority', value: 'high' }, create_item: { type_id: cfg.types.find((t) => !t.archived_at)?.id, title: '', owner: 'none' } }[type]);
  return {
    html: () => `<div data-actions>${html()}</div>`,
    bind(root) {
      const box = root.querySelector('[data-actions]');
      const draw = () => (box.innerHTML = html());
      box.addEventListener('change', (e) => {
        const { a, k } = e.target.dataset;
        if (a === undefined) return;
        const row = model[Number(a)];
        if (k === 'type') (model[Number(a)] = { type: e.target.value, ...defaults(e.target.value) }, draw());
        else if (k === 'days') row.value = { days: Number(e.target.value) || 0 };
        else if (k === 'due_in_days') e.target.value === '' ? delete row.due_in_days : (row.due_in_days = Number(e.target.value));
        else if (k === 'field') ((row.field = e.target.value), (row.value = ['due_date', 'start_date'].includes(e.target.value) ? { days: 7 } : ''), draw());
        else row[k] = e.target.value;
      });
      box.addEventListener('input', (e) => {
        const { a, k } = e.target.dataset;
        if (a !== undefined && e.target.tagName === 'INPUT' && !['days', 'due_in_days'].includes(k)) model[Number(a)][k] = e.target.value;
      });
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-add-action]')) (model.push({ type: 'notify', ...defaults('notify') }), draw());
        const del = e.target.closest('[data-del-action]');
        if (del) (model.splice(Number(del.dataset.delAction), 1), draw());
      });
    },
    read: () => model.map((a) => (a.type === 'set_field' && a.field === 'blocked' ? { ...a, value: String(a.value) === 'true' } : a.type === 'set_field' && ['progress', 'estimate_hours'].includes(a.field) ? { ...a, value: Number(a.value) || 0 } : a)),
  };
}

/** What a move asks for and does, in words. */
const ruleWords = (cfg, t) => [t.role_ids?.length && `only ${pressWords(cfg, t.role_ids) || 'certain people'}`,
  t.require_fields?.length && `needs ${t.require_fields.map((k) => fieldLabel(k, cfg.fields)).join(', ')}`, t.require_comment && 'asks for a comment',
  t.require_approval && `needs approval${t.no_self_approval ? ' (not the owner\'s own)' : ''}`, t.conditions && `only when ${filterText(t.conditions)}`,
  t.actions?.length && `then ${t.actions.length === 1 ? 'one thing happens' : `${t.actions.length} things happen`}`].filter(Boolean);
const LEVEL = { contributor: 'works here', manager: 'runs it', builder: 'builders' };
/** The same on the drawing, where there is room for one word or two. */
function pill(cfg, t) {
  const who = (t.role_ids || []).map((id) => LEVEL[cfg?.roles.find((r) => r.id === id)?.key]).filter(Boolean);
  const all = [t.role_ids?.length && (who.length === 1 ? who[0] : 'some people'), t.require_fields?.length && 'fill in', t.require_comment && 'comment', t.require_approval && 'approval',
    t.conditions && 'condition', t.actions?.length && 'then…'].filter(Boolean);
  return all.length > 1 ? `${all.length} rules` : all[0] || '';
}

/**
 * The drawing. `edit`: steps and arrows can be focused, pulled and added to. `can`: the arrows that can be pressed now (Try it).
 * Without arrows ("Any order") a step shows the rules for moving to it.
 */
export function workflowSvg(m, { current = null, cfg = null, mode = modeOf(m), sel = null, edit = false, can = null, scale = 1 } = {}) {
  const l = layout(m, { arrows: mode !== 'free' });
  const { lost } = problems(m);
  const bottom = l.base + l.h;
  const words = (t) => [t.name, ...(cfg ? ruleWords(cfg, t) : [])].join(', ');
  const zone = (z) => `<rect class="pm-wf-zone is-${z.key}" x="${z.x}" y="4" width="${z.w}" height="${l.height - 8}" rx="10"/><text class="pm-wf-zone-name" x="${z.x + 12}" y="23">${esc(z.label)}</text>
    ${edit ? `<g class="pm-wf-new" data-add="${z.key}" tabindex="0" role="button" aria-label="Add a step in ${esc(z.label)}"><rect x="${z.x + z.w / 2 - 54}" y="${l.height - 38}" width="108" height="26" rx="7"/><text x="${z.x + z.w / 2}" y="${l.height - 21}" text-anchor="middle">+ Add a step</text></g>` : ''}`;
  const tag = (t, x, y) => {
    const p = pill(cfg, t), w = p.length * 6.7 + 14;
    return p ? `<g class="pm-wf-pill"><rect x="${x - w / 2}" y="${y - 10}" width="${w}" height="20" rx="10"/><text x="${x}" y="${y + 4}" text-anchor="middle">${esc(p)}</text></g>` : '';
  };
  const arrow = ({ t, d, label: [x, y], from }) => `<g class="pm-wf-arrow${t.id === sel ? ' is-sel' : ''}${can && !can.has(t.id) ? ' is-off' : ''}" data-arrow="${esc(t.id)}"${edit ? ` tabindex="0" role="button" aria-label="${esc(`Arrow from ${stepName(m, t.from_status)} to ${stepName(m, t.to_status)}: ${words(t)}`)}"` : ''}>
    <title>${esc(words(t))}</title><path class="pm-wf-hit" d="${d}"/><path class="pm-wf-line" d="${d}"/>${tag(t, x, y === from[1] ? y - 16 : y)}</g>`;
  // a step's name: on two lines when it's long and nothing stands under it; what still doesn't fit is in its tooltip
  const cut = (t) => (t.length > 15 ? `${t.slice(0, 14).trimEnd()}…` : t);
  const nameOf = (name, sub) => {
    const at = name.lastIndexOf(' ', 15);
    if (sub || name.length <= 15 || at < 1) return `<text class="pm-wf-name" x="26" y="${sub ? 24 : 31}">${esc(cut(name))}</text>`;
    return `<text class="pm-wf-name" y="23"><tspan x="26">${esc(name.slice(0, at + 1))}</tspan><tspan x="26" dy="17">${esc(cut(name.slice(at + 1)))}</tspan></text>`;
  };
  const node = (s, n) => {
    const any = m.transitions.find((t) => !t.from_status && t.to_status === s.id), p = any && pill(cfg, any), bad = lost.includes(s);
    const sub = bad ? 'nothing leads here' : mode === 'free' && p ? `${p} to enter` : n === 0 ? 'new items start here' : '';
    return `<g class="pm-wf-node${s.id === sel ? ' is-sel' : ''}${bad ? ' is-bad' : ''}${s.id === current ? ' is-current' : ''}" data-node="${esc(s.id)}" transform="translate(${l.pos[s.id]} ${l.base})">
      <g class="pm-wf-step" data-step="${esc(s.id)}"${edit || can ? ` tabindex="0" role="button" aria-label="${esc(`Step ${n + 1}: ${s.name}${sub ? `, ${sub}` : ''}`)}"` : ''}><title>${esc(s.name)}</title><rect class="pm-wf-box" width="${NODE.w}" height="${l.h}" rx="9"/>
        <circle class="pm-wf-color tone-${esc(s.color)}" cx="15" cy="${sub ? 20 : 27}" r="5"/>${nameOf(s.name, sub)}
        ${sub ? `<text class="pm-wf-sub" x="13" y="43">${esc(sub)}</text>` : ''}</g>
      ${any && mode !== 'free' ? `<g class="pm-wf-any${any.id === sel ? ' is-sel' : ''}" data-arrow="${esc(any.id)}"${edit ? ` tabindex="0" role="button" aria-label="${esc(`From any step to ${s.name}: ${words(any)}`)}"` : ''}><title>${esc(words(any))}</title><rect x="1" y="${NODE.h}" width="${NODE.w - 2}" height="${NODE.any - 1}" rx="8"/><text x="13" y="${NODE.h + 16}">↳ from any step${p ? ` · ${esc(p)}` : ''}</text></g>` : ''}
      ${edit ? `<g class="pm-wf-pull" data-pull><title>Drag to another step to draw an arrow</title><circle class="pm-wf-reach" cx="${NODE.w}" cy="${NODE.h / 2}" r="15"/><circle cx="${NODE.w}" cy="${NODE.h / 2}" r="7.5"/></g>` : ''}</g>`;
  };
  const picked = edit && l.arrows.find((a) => a.t.id === sel);
  const end = (which, [x, y]) => `<g class="pm-wf-end" data-end="${which}"><title>Drag to another step</title><circle class="pm-wf-reach" cx="${x}" cy="${y}" r="15"/><circle cx="${x}" cy="${y}" r="6.5"/></g>`;
  const tip = (id) => `<marker id="${id}" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 z"/></marker>`;
  return `<svg class="pm-wf-svg${edit ? ' is-edit' : ''}" viewBox="0 0 ${l.width} ${l.height}" width="${Math.round(l.width * scale)}" height="${Math.round(l.height * scale)}" role="${edit || can ? 'group' : 'img'}" aria-label="Workflow drawing: ${esc(m.statuses.map((s) => s.name).join(', '))}">
    <defs>${tip('pm-wf-tip')}${tip('pm-wf-tip-on')}</defs>${l.zones.map(zone).join('')}
    ${l.arrows.map(arrow).join('')}${m.statuses.map(node).join('')}${picked ? end('from', picked.from) + end('to', picked.to) : ''}<path class="pm-wf-rub"/></svg>`;
}

/** "View workflow" from an item's status menu: the drawing with the item's status marked, where it can go from here, and who may change the workflow. */
export async function showWorkflow(b, cfg, item) {
  const type = cfg.typeById?.get(item.type_id) || cfg.types.find((t) => t.id === item.type_id);
  const wf = cfg.workflows.find((w) => w.id === type?.workflow_id);
  if (!wf) return toast('This kind of work has no workflow.', 'bad');
  const m = workflowOf(cfg, wf.id);
  tidy(m);
  const name = (id) => stepName(m, id);
  const here = m.transitions.filter((t) => (t.from_status || item.status_id) === item.status_id && t.to_status !== item.status_id);
  const mayEdit = can(b, item.project_id, 'workflows');
  const project = b.projectById?.get(item.project_id);
  await formDialog({ title: `Workflow: ${esc(wf.name)}`, submit: '', wide: true,
    body: `<p class="muted small">Used by ${esc(type.name)}${wf.description ? ` · ${esc(wf.description)}` : ''}. ${esc(item.key)} is in <strong>${esc(name(item.status_id))}</strong> (outlined).${modeOf(m) === 'free' ? ' It can go from any step to any other.' : ''}</p>
      <div class="pm-wf-canvas" tabindex="0" role="group" aria-label="The drawing">${workflowSvg(m, { current: item.status_id, cfg })}</div>
      <h3>From here it can go to</h3>
      ${here.length ? `<ul class="pm-mini">${here.map((t) => `<li><strong>${esc(name(t.to_status))}</strong>${t.name !== name(t.to_status) && !/^(Move to|Back to) /.test(t.name) ? ` <span class="muted">(${esc(t.name)})</span>` : ''}
        ${ruleWords(cfg, t).map((x) => ` · <span class="muted small">${esc(x)}</span>`).join('')}</li>`).join('')}</ul>` : '<p class="muted">Nowhere: no move leads out of this status.</p>'}
      <p class="hint">Who can change this workflow: whoever runs this Space (Settings → Statuses)${mayEdit && project ? `. <a href="#/projects/p/${encodeURIComponent(project.key)}/settings/workflows/${esc(wf.id)}">Edit it</a>` : ''}.</p>`,
    onOpen(form, dialog) {
      form.querySelector('[data-cancel]').textContent = 'Close';
      form.addEventListener('click', (e) => e.target.closest('a[href]') && dialog.close());
      form.querySelector('.is-current')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    },
  });
}

/** A saved workflow as a working copy: { name, description, statuses, transitions }. */
function workflowOf(cfg, id) {
  const w = cfg.workflows.find((q) => q.id === id);
  const mine = (list) => list.filter((q) => q.workflow_id === id).sort((x, y) => x.sort - y.sort).map((q) => ({ ...q }));
  return { name: w.name, description: w.description || '', statuses: mine(cfg.statuses), transitions: mine(cfg.transitions) };
}
/** Another one like it, with steps and arrows of its own. "Move it to a status" right after a move can't be copied: those statuses belong to the first one. */
function copyOf(cfg, id) {
  const m = workflowOf(cfg, id), ids = new Map(m.statuses.map((s) => [s.id, newId()]));
  const swap = (x) => (x ? JSON.parse(JSON.stringify(x).replace(/[0-9a-f-]{36}/g, (q) => ids.get(q) || q)) : x);
  let left = 0;
  m.statuses = m.statuses.map((s) => ({ ...s, id: ids.get(s.id) }));
  m.transitions = m.transitions.map((t) => {
    const actions = (t.actions || []).filter((a) => !(a.type === 'set_status' && ids.has(a.status)));
    left += (t.actions || []).length - actions.length;
    return { ...t, id: newId(), from_status: ids.get(t.from_status) || null, to_status: ids.get(t.to_status), conditions: swap(t.conditions), actions };
  });
  return { m: { ...m, name: `Copy of ${m.name}`.slice(0, 80) }, left };
}

const MODES = [['free', 'Any order', 'Items can go from any step to any other, so there are no arrows. Right for most work.'],
  ['steps', 'Step by step', 'Each step leads to the next one, or back one.'], ['custom', 'My own', 'Only the arrows you draw are allowed.']];
const MAX = { steps: 40, moves: 300 };
const OWN = 'Items now move only by the arrows drawn here ("My own").';
let picked = null;   // the step or arrow that was open when it was saved: { wf, id }

export async function renderWorkflows(el, scope) {
  const { b, project, cfg } = scope;
  const flows = cfg.workflows.filter((w) => !w.archived_at);
  const wfId = scope.params.sub2 && flows.some((w) => w.id === scope.params.sub2) ? scope.params.sub2 : scope.params.sub2 === 'new' ? null : flows[0]?.id;
  const wf = flows.find((w) => w.id === wfId) || null;
  const versions = wf ? await pm.workflowVersions(wf.id).catch(() => []) : [];
  const usedBy = wf ? cfg.types.filter((t) => t.workflow_id === wf.id && !t.archived_at) : [];
  const which = `<label class="inline-field">Workflow <select data-wf-pick>${flows.map((w) => `<option value="${esc(w.id)}" ${w.id === wfId ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}${wf ? '' : '<option selected>New workflow</option>'}</select></label>`;
  const bindPick = () => (el.querySelector('[data-wf-pick]').onchange = (e) => (location.hash = `${scope.base}/workflows/${e.target.value}`));
  if (wf) return editor(workflowOf(cfg, wf.id));

  // a new one starts from something close
  el.innerHTML = `<div class="pm-toolbar pm-wf-bar"><div class="card-actions">${which}</div></div>
    <section class="card"><h2>Start from something close</h2><p class="hint">You can change everything afterwards. Nothing is saved until you press Save workflow.</p>
      <div class="pm-wf-starts">${STARTS.map((s) => `<button type="button" class="btn" data-start="${s.key}"><strong>${esc(s.name)}</strong><span>${esc(s.about)}</span></button>`).join('')}</div>
      ${flows.length ? `<h3>Or copy one from this Space</h3><div class="pm-wf-starts">${flows.map((w) => `<button type="button" class="btn" data-copy="${esc(w.id)}"><strong>${esc(w.name)}</strong><span>${esc(cfg.statuses.filter((s) => s.workflow_id === w.id).sort((x, y) => x.sort - y.sort).map((s) => s.name).join(' → '))}</span></button>`).join('')}</div>
      <p><a class="btn btn-ghost" href="${scope.base}/workflows/${esc(flows[0].id)}">Cancel</a></p>` : ''}</section>`;
  bindPick();
  el.querySelectorAll('[data-start], [data-copy]').forEach((btn) => (btn.onclick = () => {
    const { start, copy } = btn.dataset;
    if (start) return editor({ name: STARTS.find((s) => s.key === start).name, description: '', ...startFrom(start) });
    const made = copyOf(cfg, copy);
    editor(made.m);
    if (made.left) toast('Copied, except "Move it to a status" right after a move: add that again once this one is saved.');
  }));

  function editor(m) {
    tidy(m);
    let mode = modeOf(m);
    tidy(m, mode);
    let base = JSON.stringify(m);
    let sel = wf && picked?.wf === wf.id ? picked.id : null, trying = null, typing = null, said = null, acts = null, cancelDrag = null;
    const hist = [];
    const dirty = () => JSON.stringify(m) !== base;
    const step = (id) => m.statuses.find((s) => s.id === id), arrow = (id) => m.transitions.find((t) => t.id === id);
    if (!step(sel) && !arrow(sel)) sel = null;
    const fields = [...REQUIRABLE.filter((k) => k !== 'vehicle' || asksFor(cfg.layouts, k) || cfg.transitions.some((t) => t.require_fields?.includes(k))).map((k) => [k, fieldLabel(k)]), ...cfg.fields.filter((f) => !f.archived_at && holdsValue(f)).map((f) => [`cf.${f.key}`, f.name])];
    const levels = Object.keys(PRESS).map((k) => cfg.roles.find((r) => r.key === k)).filter(Boolean);
    const up = (s) => s[0].toUpperCase() + s.slice(1);

    el.innerHTML = `<div class="pm-toolbar pm-wf-bar"><div class="card-actions">${which}${wf ? `<a class="btn btn-sm btn-ghost" href="${scope.base}/workflows/new">+ New workflow</a>` : ''}</div>
        <div class="card-actions"><span class="muted small" data-wf-dirty aria-live="polite"></span><button type="button" class="btn" data-wf-undo title="Undo (Ctrl+Z)">Undo</button><button type="button" class="btn" data-wf-try></button><button type="button" class="btn" data-wf-save>Save workflow</button></div></div>
      <p class="muted small">${wf ? `Used by ${usedBy.map((t) => `<strong>${esc(t.name)}</strong>`).join(', ') || 'no kind of work yet (pick it in Settings → Kinds of work)'}. Version ${wf.version}.` : 'Not saved yet. Once it is, pick it in Settings → Kinds of work to use it.'}</p>
      <section class="card pm-wf-draw"><div class="pm-wf-how"><strong id="wf-how">How items move</strong><div class="pm-seg" role="radiogroup" aria-labelledby="wf-how">${MODES.map(([k, l]) => `<button type="button" role="radio" data-mode="${k}">${esc(l)}</button>`).join('')}</div><span class="muted small" data-mode-hint></span></div>
        <div class="pm-wf-canvas" data-wf-draw tabindex="-1"></div><p class="hint" data-wf-help></p><div data-wf-warn aria-live="polite"></div></section>
      <section class="card" data-wf-panel tabindex="-1" aria-label="What is picked in the drawing"></section>
      <details class="card pm-wf-more" data-help="pm-wf-more"${helpOpen('pm-wf-more') || !wf ? ' open' : ''}><summary>Name${versions.length ? ', description and earlier versions' : ' and description'}</summary>
        <div class="form-grid"><div class="field span-2"><label for="wf-name">Name</label><input id="wf-name" type="text" maxlength="80" value="${esc(m.name)}"></div>
          <div class="field span-2"><label for="wf-desc">What it's for</label><input id="wf-desc" type="text" maxlength="300" value="${esc(m.description)}"></div></div>
        ${versions.length ? `<h3>Earlier versions (${versions.length})</h3><ul class="pm-mini">${versions.map((v) => `<li>Version ${v.version} <span class="muted small">${esc(fmtDateTime(v.created_at))} · ${esc(personName(b, v.created_by) || 'one.solar')}${v.note ? ` · ${esc(saidOf(v.note))}` : ''}</span>
        ${v.version !== wf.version ? `<button type="button" class="btn btn-sm" data-restore="${v.version}">Load into the editor</button>` : '<span class="chip-tone tone-green">Current</span>'}</li>`).join('')}</ul>
        <p class="hint">Loading a version only fills the editor. It becomes the workflow when you save, as a new version; nothing is lost.</p>` : ''}</details>`;
    bindPick();
    const [canvas, panel] = [el.querySelector('[data-wf-draw]'), el.querySelector('[data-wf-panel]')];
    const [nameBox, descBox] = [el.querySelector('#wf-name'), el.querySelector('#wf-desc')];

    // ---- drawing it, and one change at a time ----
    const focusOn = (id) => canvas.querySelector(`[data-step="${CSS.escape(id)}"], [data-arrow="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    function drawing() {
      const at = document.activeElement, held = canvas.contains(at) ? at.dataset.step || at.dataset.arrow || at.dataset.add : null, left = canvas.scrollLeft;
      const l = layout(m, { arrows: mode !== 'free' });
      const scale = Math.max(0.78, Math.min(1.1, (canvas.clientWidth - 2) / l.width || 1));
      canvas.innerHTML = workflowSvg(m, { cfg, mode, sel, scale, edit: !trying, current: trying?.at, can: trying ? new Set(m.transitions.filter(mayPress).map((t) => t.id)) : null });
      canvas.scrollLeft = left;
      if (held) (canvas.querySelector(`[data-step="${CSS.escape(held)}"], [data-arrow="${CSS.escape(held)}"], [data-add="${CSS.escape(held)}"]`) || canvas).focus({ preventScroll: true });
      const { lost, stuck } = problems(m);
      const warn = [...lost.map((s) => `Nothing leads to "${s.name}", so items can never get there.`), ...stuck.map((s) => `Items can't leave "${s.name}".`)];
      el.querySelector('[data-wf-warn]').innerHTML = warn.length ? `<ul class="pm-wf-warn">${warn.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '';
      el.querySelector('[data-wf-undo]').disabled = !hist.length || !!trying;
      el.querySelector('[data-wf-save]').disabled = !!trying;
      el.querySelector('[data-wf-save]').classList.toggle('btn-primary', !wf || dirty());
      el.querySelector('[data-wf-dirty]').textContent = dirty() ? 'Unsaved changes' : '';
    }
    function draw() {
      drawing();
      el.querySelectorAll('[data-mode]').forEach((x) => { x.classList.toggle('is-on', x.dataset.mode === mode); x.setAttribute('aria-checked', String(x.dataset.mode === mode)); x.disabled = !!trying; });
      el.querySelector('[data-mode-hint]').textContent = MODES.find(([k]) => k === mode)[2];
      el.querySelector('[data-wf-help]').textContent = trying ? 'Nothing here is real or saved. Click a step to put the pretend item there.'
        : `Click a step${mode === 'free' ? '' : ' or an arrow'} to change it below. Drag a step to move it. Drag the orange dot on a step to another step to draw an arrow${mode === 'free' ? '.' : '; the Delete key removes the arrow you picked.'}`;
      el.querySelector('[data-wf-try]').textContent = trying ? 'Stop trying' : 'Try it';
      const held = panel.contains(document.activeElement) && document.activeElement.dataset.f;
      acts = null;
      panel.innerHTML = trying ? tryPanel() : step(sel) ? stepPanel(step(sel)) : arrow(sel) ? arrowPanel(arrow(sel)) : '<p class="muted">Pick a step or an arrow in the drawing to see and change it here.</p>';
      acts?.bind(panel);
      if (held) (panel.querySelector(`[data-f="${CSS.escape(held)}"]`) || panel).focus({ preventScroll: true });
    }
    const pick = (id, focus = true) => {
      (sel = id), (typing = null), draw();
      if (id && focus) focusOn(id);
    };
    const back = () => {
      const was = hist.pop();
      if (!was) return;
      said?.remove();
      ({ mode, sel } = was);
      m = JSON.parse(was.m);
      typing = null;
      [nameBox.value, descBox.value] = [m.name, m.description];
      draw();
    };
    /** One change that Undo takes back. `say`: a notice with Undo on it. `key`: typing in one box is one change, and leaves the panel alone. */
    function edit(change, { say = null, key = null } = {}) {
      const was = { m: JSON.stringify(m), mode, sel };
      change();
      const words = say?.();
      tidy(m, mode);
      if (!key || key !== typing) hist.push(was);
      if (hist.length > 200) hist.shift();
      typing = key;
      said?.remove();
      said = words ? toast(words, 'ok', { undo: back }) : null;
      if (key) drawing(); else draw();
    }
    /** Drawing or removing an arrow makes it a workflow of your own. */
    const own = () => { const was = mode; startCustom(m, mode); mode = 'custom'; return was === 'custom' ? '' : OWN; };
    const full = () => m.transitions.length >= MAX.moves && !!toast(`A workflow can have up to ${MAX.moves} arrows.`, 'bad');
    /** Rules on arrows that "Step by step" no longer has once the steps are in another order. */
    const lostWords = () => { const gone = lostBy(m, mode); return gone.length ? `The rules on ${gone.map((t) => `"${t.name}"`).join(', ')} went with the arrow.` : ''; };

    function drawArrow(from, to) {
      const there = mode !== 'free' && arrowBetween(m, from, to);
      if (there) return (pick(there.id), toast('That arrow was already there. It\'s picked now.'));
      if (!to || from === to || full()) return;
      let words;
      edit(() => { words = own(); sel = connect(m, from, to).id; }, { say: () => words });
      focusOn(sel);
    }
    function moveEnd(t, change) {
      const [from, to] = ['from' in change ? change.from : t.from_status || null, change.to || t.to_status];
      if (from === (t.from_status || null) && to === t.to_status) return draw();
      if (from === to) return (draw(), toast('An arrow has to go to a different step.', 'bad'));
      const there = arrowBetween(m, from, to, t);
      if (there) return (pick(there.id), toast('There was already an arrow there. It\'s picked now, and the other one stays where it was.'));
      let words;
      edit(() => { words = own(); repoint(m, arrow(t.id), { from, to }); }, { say: () => words });
    }
    function remove(id) {
      const [s, t] = [step(id), arrow(id)];
      if (t) {
        if (mode === 'free') return toast('In "Any order" there are no arrows to remove. Pick "My own" to draw them.');
        let words;
        edit(() => { words = own(); m.transitions = m.transitions.filter((q) => q !== t); sel = null; },
          { say: () => `Removed the arrow ${stepName(m, t.from_status)} → ${stepName(m, t.to_status)}. ${words}`.trim() });
      } else if (s) {
        if (m.statuses.length < 2) return toast('A workflow needs at least one step.', 'bad');
        const saved = wf && cfg.statuses.some((q) => q.id === id && q.workflow_id === wf.id);
        edit(() => { removeStep(m, id); sel = null; }, { say: () => `Removed "${s.name}".${saved ? ' If items are in it, you say where they go when you save.' : ''}` });
      }
      canvas.focus({ preventScroll: true });
    }
    function add(category) {
      if (m.statuses.length >= MAX.steps) return toast(`A workflow can have up to ${MAX.steps} steps.`, 'bad');
      edit(() => (sel = addStep(m, category, mode).id));
      canvas.querySelector(`[data-node="${CSS.escape(sel)}"]`).scrollIntoView({ block: 'nearest', inline: 'center' });
      const box = panel.querySelector('[data-f=name]');
      box.focus();
      box.select();
    }
    const shift = (id, by) => {
      const n = stepIx(m, id) + by;
      if (m.statuses[n]) edit(() => { nudge(m, id, by); sel = id; }, { say: lostWords });
    };
    async function setMode(next) {
      if (next === mode) return;
      const lose = lostBy(m, next);
      if (lose.length && !(await ask({ title: 'Switch anyway?', text: `${lose.length === 1 ? 'An arrow with rules' : `${lose.length} arrows with rules`} (${lose.map((q) => q.name).join(', ')}) won't exist any more.`, ok: 'Switch', danger: true }))) return;
      edit(() => { if (next === 'custom') startCustom(m, mode); mode = next; if (arrow(sel)) sel = null; });
    }

    // ---- the settings of what is picked ----
    const options = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
    const x = (f, what) => `<button type="button" class="btn btn-sm btn-ghost" data-f="${f}" data-drop="${f}" aria-label="Remove: ${esc(what)}">✕</button>`;
    const adder = (f, label, list) => (list.length ? `<select class="pm-wf-adder" data-f="${f}" aria-label="${esc(label)}"><option value="">+ ${esc(label)}</option>${options(list)}</select>` : '');
    function stepPanel(s) {
      const n = stepIx(m, s.id), any = arrowBetween(m, null, s.id), out = m.transitions.filter((t) => t.from_status === s.id);
      const left = m.statuses.filter((q) => q !== s && (mode === 'free' || !out.some((t) => t.to_status === q.id))).map((q) => [q.id, q.name]);
      const anyRow = (words) => `<div class="pm-wf-rule"><span>${words}</span><button type="button" class="btn btn-sm" data-f="any-rules" data-go="${esc(any.id)}">Rules</button>${mode === 'custom' ? x('any', 'moving here from any step') : ''}</div>`;
      return `<div class="pm-wf-cols"><div><h2>Step</h2><div class="field"><label for="wf-step">Name</label><input id="wf-step" data-f="name" type="text" maxlength="40" value="${esc(s.name)}"></div>
          <h3>Colour</h3><div class="pm-wf-tones">${TONES.map((t) => `<button type="button" class="pm-wf-dot tone-${t}" data-f="tone-${t}" data-tone="${t}" aria-label="${up(t)}" title="${up(t)}" aria-pressed="${s.color === t}"></button>`).join('')}</div></div>
        <div><h2>Counts as</h2><div class="field"><select data-f="category" aria-label="Counts as">${options(CATEGORIES, s.category)}</select><span class="hint">Decides what shows as open, in progress and finished in Overview and My work.</span></div>
          <div class="card-actions"><button type="button" class="btn btn-sm" data-f="left" ${n ? '' : 'disabled'}>← Earlier</button><button type="button" class="btn btn-sm" data-f="right" ${m.statuses[n + 1] ? '' : 'disabled'}>Later →</button><button type="button" class="btn btn-sm" data-remove ${m.statuses.length < 2 ? 'disabled' : ''}>Remove step</button></div></div>
        <div><h2>${mode === 'free' ? 'Moving here' : 'From here it can go to'}</h2>${mode === 'free' ? anyRow(esc(up(ruleWords(cfg, any).join('; ') || 'anyone who works here, any time')))
          : out.map((t) => `<div class="pm-wf-rule"><span>${esc(stepName(m, t.to_status))}${ruleWords(cfg, t).length ? ` <small class="muted">${esc(ruleWords(cfg, t).join('; '))}</small>` : ''}</span><button type="button" class="btn btn-sm" data-f="go-${esc(t.id)}" data-go="${esc(t.id)}">Rules</button></div>`).join('') || '<p class="muted small">Nowhere yet.</p>'}
          ${adder('connect', mode === 'free' ? 'Draw an arrow to…' : 'Allow a move to…', left)}
          ${mode === 'free' ? '' : `<h3>Coming here</h3>${any ? anyRow('From any step') : '<button type="button" class="btn btn-sm" data-f="any-on">+ Allow it from any step</button>'}`}</div></div>`;
    }
    function arrowPanel(t) {
      acts = actionsEditor(b, cfg, t.actions || [], '+ Do something after');
      const who = (t.role_ids || []).map((id) => cfg.roles.find((r) => r.id === id)).filter(Boolean), need = t.require_fields || [], from = stepName(m, t.from_status), to = stepName(m, t.to_status);
      const rest = fields.filter(([k]) => !need.includes(k));
      return `<div class="pm-wf-top"><h2>${t.from_status ? `${esc(from)} → ${esc(to)}` : `Moving to ${esc(to)} from any step`}</h2>${mode === 'free' ? '' : '<button type="button" class="btn btn-sm" data-remove>Remove arrow</button>'}</div>
        <div class="pm-wf-cols"><div><div class="field"><label for="wf-says">The button people press says</label><input id="wf-says" data-f="name" type="text" maxlength="60" value="${esc(t.name)}"></div>
            <div class="field"><label for="wf-about">Explanation shown with it (optional)</label><input id="wf-about" data-f="description" type="text" maxlength="500" value="${esc(t.description || '')}"></div>
            ${mode === 'free' ? '' : `<div class="pm-wf-ends"><div class="field"><label for="wf-from">From</label><select id="wf-from" data-f="from">${options([['', 'Any step'], ...m.statuses.map((s) => [s.id, s.name])], t.from_status || '')}</select></div>
              <div class="field"><label for="wf-to">To</label><select id="wf-to" data-f="to">${options(m.statuses.map((s) => [s.id, s.name]), t.to_status)}</select></div></div>`}</div>
          <div><h3>Who can press it</h3>${who.map((r) => `<div class="pm-wf-rule"><span>${esc(up(PRESS[r.key] || r.name))}</span>${x(`role-${esc(r.id)}`, PRESS[r.key] || r.name)}</div>`).join('') || '<p class="muted small">Anyone who works here.</p>'}
            ${adder('role', who.length ? 'Add another…' : 'Only certain people…', levels.filter((r) => !who.includes(r)).map((r) => [r.id, up(PRESS[r.key])]))}</div>
          <div><h3>What it needs first</h3>${need.map((k, n) => `<div class="pm-wf-rule"><span>Fill in</span><select data-f="field-${n}" aria-label="Fill in">${options([[k, fieldLabel(k, cfg.fields)], ...rest], k)}</select>${x(`need-${n}`, fieldLabel(k, cfg.fields))}</div>`).join('')}
            ${t.require_comment ? `<div class="pm-wf-rule"><span>Write a comment</span>${x('comment', 'the comment')}</div>` : ''}
            ${t.require_approval ? `<div class="pm-wf-rule"><span>Approval by</span><select data-f="noself" aria-label="Who approves">${options([['', 'whoever runs this Space'], ['1', 'whoever runs it, but not the owner']], t.no_self_approval ? '1' : '')}</select>${x('approval', 'the approval')}</div>` : ''}
            ${t.conditions ? `<div class="pm-wf-rule"><span>Only when ${esc(filterText(t.conditions))}</span><button type="button" class="btn btn-sm" data-f="condition">Change</button>${x('conditions', 'the condition')}</div>` : ''}
            ${need.length || t.require_comment || t.require_approval || t.conditions ? '' : '<p class="muted small">Nothing.</p>'}
            ${adder('need', 'Add something it needs…', [rest.length && ['field', 'Fill in a field'], !t.require_comment && ['comment', 'Write a comment'], !t.require_approval && ['approval', 'Someone approves it'], !t.conditions && ['condition', 'Only when…']].filter(Boolean))}</div></div>
        <h3>What happens after</h3>${(t.actions || []).length ? '' : '<p class="muted small" data-just-moves>It just moves.</p>'}${acts.html()}
        <p class="hint">More fields can be asked for (not required) on this move's own form: Settings → Kinds of work → Form &amp; fields → "When making a move".</p>`;
    }
    const condition = async (t) => {
      const next = await conditionDialog(b, t.conditions || null, { fields: cfg.fields, statuses: cfg.statuses, sprints: cfg.sprints, layouts: cfg.layouts }, 'Only allow this move when…');
      if (next !== undefined && arrow(t.id)) edit(() => (arrow(t.id).conditions = next));
    };
    panel.addEventListener('input', (e) => {
      const f = e.target.dataset.f, one = step(sel) || arrow(sel), v = e.target.value;
      if (!one || trying || !['name', 'description'].includes(f)) return;
      edit(() => (f === 'name' && step(sel) ? rename(m, one, v) : (one[f] = v)), { key: `${sel}:${f}` });
    });
    panel.addEventListener('focusin', (e) => (e.target.dataset.f === 'name' && (e.target.dataset.was = e.target.value)));
    panel.addEventListener('change', (e) => {
      const f = e.target.dataset.f, v = e.target.value, [s, t] = [step(sel), arrow(sel)];
      if (trying) return void (f === 'as' && ((trying.as = v), (trying.ask = null), draw()));
      if (f === 'name' && !v.trim()) {   // an empty name isn't a name
        e.target.value = e.target.dataset.was || (s ? 'Step' : defaultName(m, t.from_status, t.to_status));
        e.target.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (f === 'category') edit(() => { placeStep(m, s.id, v, m.statuses.filter((q) => q !== s && CATEGORIES.findIndex(([k]) => k === q.category) <= CATEGORIES.findIndex(([k]) => k === v)).length); }, { say: lostWords });
      else if (!v && f !== 'from' && f !== 'noself') return;
      else if (f === 'connect') drawArrow(s.id, v);
      else if (f === 'from') moveEnd(t, { from: v || null });
      else if (f === 'to') moveEnd(t, { to: v });
      else if (f === 'role') edit(() => (t.role_ids = [...(t.role_ids || []), v]));
      else if (f === 'noself') edit(() => (t.no_self_approval = !!v));
      else if (f?.startsWith('field-')) edit(() => (t.require_fields = t.require_fields.map((k, n) => (n === Number(f.slice(6)) ? v : k))));
      else if (f === 'need') {
        if (v === 'condition') return void ((e.target.value = ''), condition(t));
        edit(() => { if (v === 'field') t.require_fields = [...(t.require_fields || []), fields.find(([k]) => !t.require_fields?.includes(k))[0]]; else t[`require_${v}`] = true; });
        if (v === 'field') panel.querySelector(`[data-f="field-${t.require_fields.length - 1}"]`).focus();
      }
    });
    /** What happens after: its own small editor (actionsEditor), read after every change in it. */
    const readActions = (e) => {
      if (!acts || !arrow(sel) || !e.target.closest('[data-actions]') && e.type !== 'click') return;
      const next = acts.read();
      if (JSON.stringify(next) === JSON.stringify(arrow(sel).actions || [])) return;
      edit(() => (arrow(sel).actions = next), { key: `${sel}:actions:${next.length}` });
      const none = panel.querySelector('[data-just-moves]');
      if (none) none.hidden = !!next.length;
    };
    for (const kind of ['input', 'change', 'click']) panel.addEventListener(kind, readActions);

    panel.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const { f, go, drop, tone, press } = btn.dataset, t = arrow(sel);
      if (press) tryPress(arrow(press));
      else if (f === 'pretend') tryMove(arrow(trying.ask));
      else if (f === 'not-now') ((trying.ask = null), draw());
      else if (btn.dataset.remove !== undefined) remove(sel);
      else if (go) pick(go);
      else if (tone) edit(() => (step(sel).color = tone));
      else if (f === 'left' || f === 'right') shift(sel, f === 'left' ? -1 : 1);
      else if (f === 'any-on') full() || edit(() => { own(); connect(m, null, sel); });
      else if (f === 'condition') condition(t);
      else if (drop === 'any') { const id = sel; edit(() => { m.transitions = m.transitions.filter((q) => q.from_status || q.to_status !== id); }); }
      else if (drop?.startsWith('role-')) edit(() => (t.role_ids = t.role_ids.filter((id) => id !== drop.slice(5))));
      else if (drop?.startsWith('need-')) edit(() => (t.require_fields = t.require_fields.filter((k, n) => n !== Number(drop.slice(5)))));
      else if (drop === 'comment') edit(() => (t.require_comment = false));
      else if (drop === 'approval') edit(() => { t.require_approval = false; t.no_self_approval = false; });
      else if (drop === 'conditions') edit(() => (t.conditions = null));
    });

    // ---- Try it: a pretend item, moved by a pretend person ----
    const AS = { contributor: 'Someone who works here', manager: 'Whoever runs this Space', builder: 'A builder' };
    const from = (t) => (!t.from_status || t.from_status === trying.at) && t.to_status !== trying.at;
    const pressable = (t) => !t.role_ids?.length || t.role_ids.some((id) => { const k = cfg.roles.find((r) => r.id === id)?.key; return k === trying.as || (k === 'contributor' && trying.as === 'manager'); });
    const mayPress = (t) => from(t) && pressable(t);
    const asks = (t) => [...(t.require_fields || []).map((k) => `fill in ${fieldLabel(k, cfg.fields)}`), t.require_comment && 'write a comment',
      t.require_approval && `wait for approval by whoever runs this Space${t.no_self_approval ? ', if they aren\'t the item\'s owner' : ''}`, t.conditions && `be an item where ${filterText(t.conditions)}`].filter(Boolean);
    function tryPanel() {
      const all = m.transitions.filter(from), ok = all.filter(pressable), p = arrow(trying.ask);
      return `<div class="pm-wf-cols"><div><h2>A pretend item</h2><p>It's in <strong>${esc(stepName(m, trying.at))}</strong>.</p><div class="field"><label for="wf-as">See it as</label><select id="wf-as" data-f="as">${options(levels.map((r) => [r.key, AS[r.key]]), trying.as)}</select></div></div>
        <div><h2>${p ? esc(p.name) : 'Buttons they would see'}</h2>${p ? `<p class="small">Before it moves, it has to:</p><ul>${asks(p).map((q) => `<li>${esc(q)}</li>`).join('')}</ul><div class="card-actions"><button type="button" class="btn btn-sm btn-primary" data-f="pretend">Pretend that's done</button><button type="button" class="btn btn-sm" data-f="not-now">Cancel</button></div>`
          : `<div class="card-actions">${ok.map((t) => `<button type="button" class="btn btn-sm" data-f="press-${esc(t.id)}" data-press="${esc(t.id)}">${esc(t.name)}</button>`).join('') || '<span class="muted">None.</span>'}</div>${all.filter((t) => !ok.includes(t)).map((t) => `<p class="muted small">"${esc(t.name)}" is only for ${esc(pressWords(cfg, t.role_ids) || 'certain people')}.</p>`).join('')}`}</div>
        <div><h2>What happened</h2><div class="pm-wf-log small" aria-live="polite">${trying.log.map((q) => `<div>${esc(q)}</div>`).join('') || '<span class="muted">Nothing yet.</span>'}</div></div></div>`;
    }
    const tryPress = (t) => { if (asks(t).length) { trying.ask = t.id; draw(); panel.querySelector('[data-f=pretend]').focus(); } else tryMove(t); };
    function tryMove(t) {
      trying.at = t.to_status;
      trying.log.push(`${AS[trying.as]} pressed "${t.name}": now in ${stepName(m, t.to_status)}.`);
      for (const a of t.actions || []) {
        const own = a.type === 'set_status' && step(a.status);
        trying.log.push(`Then: ${ACTIONS.find(([k]) => k === a.type)?.[1].toLowerCase() || a.type}${own ? `, so it's in ${own.name} now` : a.message || a.text || a.label || a.title ? ` "${a.message || a.text || a.label || a.title}"` : ''}.`);
        if (own) trying.at = own.id;
      }
      trying.ask = null;
      draw();
      (panel.querySelector('[data-press]') || panel.querySelector('[data-f=as]')).focus({ preventScroll: true });
    }

    // ---- the drawing with a mouse, a finger or the keyboard ----
    let dragged = false;
    canvas.addEventListener('click', (e) => {
      if (dragged) return void (dragged = false);
      const at = e.target.closest('[data-add], [data-step], [data-arrow], [data-node]');
      const id = at && (at.dataset.step || at.dataset.arrow || at.dataset.node);
      if (trying) return void (step(id) && ((trying.at = id), (trying.ask = null), draw()));
      if (at?.dataset.add) add(at.dataset.add);
      else if (id) pick(id);
      else if (sel && !e.target.closest('[data-end]')) pick(null);
    });
    canvas.addEventListener('pointerdown', (e) => {
      dragged = false;
      const end = e.target.closest('[data-end]')?.dataset.end, pull = e.target.closest('[data-pull]'), node = e.target.closest('[data-node]');
      if (trying || e.button || !e.isPrimary || !(end || node)) return;
      const svg = canvas.querySelector('svg'), rub = svg.querySelector('.pm-wf-rub'), l = layout(m, { arrows: mode !== 'free' });
      const id = node?.dataset.node, t = end && arrow(sel), line = end && l.arrows.find((a) => a.t === t);
      const still = end ? line[end === 'to' ? 'from' : 'to'] : [l.pos[id] + NODE.w, l.base + NODE.h / 2];   // the end that stays
      const not = end ? (end === 'to' ? t.from_status : t.to_status) : id;
      const point = (ev) => new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse());
      const start = point(e);
      let last = e, moved = false;
      const over = (p) => m.statuses.find((s) => s.id !== not && p.x > l.pos[s.id] - 8 && p.x < l.pos[s.id] + NODE.w + 8 && p.y > l.base - 8 && p.y < l.base + l.h + 8)?.id;
      const show = () => {
        const p = point(last);
        if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 5) return;
        moved = true;
        svg.classList.add('is-dragging');
        if (!end && !pull) return node.setAttribute('transform', `translate(${l.pos[id] + p.x - start.x} ${l.base + p.y - start.y})`);
        rub.setAttribute('d', end === 'from' ? `M${p.x} ${p.y} L${still.join(' ')}` : `M${still.join(' ')} L${p.x} ${p.y}`);
        const on = over(p);
        svg.querySelectorAll('[data-node]').forEach((q) => q.classList.toggle('is-over', q.dataset.node === on));
      };
      const move = (ev) => ((last = ev), show());
      const roll = setInterval(() => {   // near the edge, the drawing scrolls along
        const r = canvas.getBoundingClientRect(), by = last.clientX > r.right - 36 ? 12 : last.clientX < r.left + 36 ? -12 : 0;
        if (moved && by) ((canvas.scrollLeft += by), show());
      }, 30);
      const stop = () => {
        clearInterval(roll);
        for (const [k, fn] of [['pointermove', move], ['pointerup', drop], ['pointercancel', cancel]]) window.removeEventListener(k, fn);
        cancelDrag = null;
      };
      const cancel = () => (stop(), (dragged = moved), draw());
      const drop = (ev) => {
        stop();
        if (!moved) return;   // a click
        dragged = true;
        const p = point(ev), on = over(p);
        if (end) return on ? moveEnd(t, { [end]: on }) : draw();
        if (pull) return on ? drawArrow(id, on) : draw();
        const to = dropAt(m, l, id, l.pos[id] + p.x - start.x + NODE.w / 2);
        if (to.category === step(id).category && to.n === stepIx(m, id)) return pick(id);
        edit(() => { placeStep(m, id, to.category, to.n); sel = id; }, { say: lostWords });
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', drop);
      window.addEventListener('pointercancel', cancel);
      cancelDrag = cancel;
    });
    const keys = (e) => {
      if (!canvas.isConnected) return document.removeEventListener('keydown', keys);
      const inside = canvas.contains(e.target);
      if (!(inside || e.target === document.body) || e.altKey || document.querySelector('dialog[open]')) return;
      const at = inside ? e.target.closest('[data-step], [data-arrow], [data-add]') : null, id = at?.dataset.step || at?.dataset.arrow || null;
      const press = e.key === 'Enter' || e.key === ' ', side = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      const does = cancelDrag && e.key === 'Escape' ? () => cancelDrag()
        : (e.ctrlKey || e.metaKey) ? (e.key.toLowerCase() === 'z' && !e.shiftKey && !trying && hist.length ? back : null)
          : trying ? (press && at?.dataset.step ? () => { trying.at = id; trying.ask = null; draw(); } : null)
            : ['Delete', 'Backspace'].includes(e.key) && (id || sel) ? () => remove(id || sel)
              : e.key === 'Escape' && sel ? () => pick(null)
                : press && at?.dataset.add ? () => add(at.dataset.add)
                  : press && id ? () => { pick(id); panel.querySelector('[data-f=name]').focus(); }
                    : side && at?.dataset.step ? () => shift(id, side) : null;
      if (does) (e.preventDefault(), e.stopPropagation(), does());
    };
    document.addEventListener('keydown', keys);
    let wide = 0;
    new ResizeObserver(() => { if (canvas.clientWidth !== wide && !cancelDrag) ((wide = canvas.clientWidth), wide && drawing()); }).observe(canvas);

    // ---- the rest of the page ----
    nameBox.oninput = () => edit(() => (m.name = nameBox.value), { key: 'wf:name' });
    descBox.oninput = () => edit(() => (m.description = descBox.value), { key: 'wf:description' });
    el.addEventListener('click', (e) => {
      const { mode: next, wfUndo, wfTry, wfSave, restore } = e.target.closest('button')?.dataset || {};
      if (next) setMode(next);
      else if (wfUndo !== undefined) back();
      else if (wfTry !== undefined) {
        trying = trying ? null : { at: m.statuses[0].id, as: levels[0]?.key || 'contributor', log: [], ask: null };
        said?.remove();
        draw();
      } else if (wfSave !== undefined) save();
      else if (restore) {
        const snap = versions.find((v) => v.version === Number(restore)).snapshot;
        trying = null;
        edit(() => {
          m = { name: snap.name, description: snap.description || '', statuses: snap.statuses.map((s) => ({ ...s })), transitions: snap.transitions.map((q) => ({ ...q })) };
          tidy(m);
          mode = modeOf(m);
          sel = null;
        }, { say: () => `Version ${restore} is in the editor. Save to make it the workflow.` });
        [nameBox.value, descBox.value] = [m.name, m.description];
      }
    });
    draw();
    guardLeaving(el, dirty);

    async function save() {
      m.statuses.forEach((s, n) => (s.sort = (n + 1) * 10));
      const payload = { name: m.name.trim(), description: m.description, version: wf?.version,
        statuses: m.statuses.map(({ id, name, category, color, sort, x: sx, y: sy }) => ({ id, name: name.trim(), category, color, sort, x: sx || 0, y: sy || 0 })),
        transitions: m.transitions.map((t, n) => ({ id: t.id, name: t.name, from_status: t.from_status || null, to_status: t.to_status, description: t.description || '', role_ids: t.role_ids || [],
          require_fields: t.require_fields || [], require_comment: !!t.require_comment, require_approval: !!t.require_approval, no_self_approval: !!t.no_self_approval,
          conditions: t.conditions || null, actions: t.actions || [], sort: (n + 1) * 10 })) };
      let preview;
      try {
        preview = await pm.saveWorkflow(project.id, wf?.id || null, { ...payload, dry_run: true });
      } catch (err) {
        return toast(err.message, 'bad');
      }
      // 069: a status no chain of moves gets to (new items start in the first one)
      for (const st of unreachableStatuses(m.statuses, m.transitions)) preview.warnings.push(`No move leads to "${st.name}", so items can never get there.`);
      const stuck = preview.removed.filter((r) => r.items > 0);
      const res = await formDialog({ title: 'Save this workflow?', submit: 'Save as a new version',
        body: `<p>${wf ? `${preview.items} item${preview.items === 1 ? '' : 's'} use this workflow.` : 'A new workflow. Pick it on a kind of work to use it.'}</p>
          ${preview.warnings.length ? `<div class="alert alert-info"><strong>Worth a look:</strong><ul>${preview.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
          ${preview.removed.length ? `<p>Removing: ${preview.removed.map((r) => `${esc(r.name)} (${r.items} item${r.items === 1 ? '' : 's'})`).join(', ')}.</p>` : ''}
          ${stuck.map((r) => `<div class="field"><label for="map-${esc(r.id)}">Items now in "${esc(r.name)}" (${r.items}) become</label>
            <select id="map-${esc(r.id)}" name="map:${esc(r.id)}" required><option value="">Pick a step</option>${m.statuses.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></div>`).join('')}
          ${preview.recategorized ? `<p>${preview.recategorized} item${preview.recategorized === 1 ? '' : 's'} will count differently (open / in progress / finished) because a status changed category.</p>` : ''}
          <div class="field"><label for="wf-note">Note for the version history (optional)</label><input id="wf-note" name="note" type="text" maxlength="300"></div>
          <p class="hint">Each moved item gets a line in its history. The current version stays in "Earlier versions".</p>`,
        onSubmit: (f) => pm.saveWorkflow(project.id, wf?.id || null, { ...payload, note: f.elements.note.value,
          mapping: Object.fromEntries(stuck.map((r) => [r.id, f.elements[`map:${r.id}`].value])) }) });
      if (!res) return;
      picked = sel && { wf: res.id, id: sel };
      base = JSON.stringify(m);
      releaseGuard();
      invalidate(project.id);
      await loadConfig(b, project.id);
      toast(`Saved "${m.name}" as version ${res.version}.`);
      if (!wf) location.hash = `${scope.base}/workflows/${res.id}`;
      else scope.rerender();
    }
  }
}
