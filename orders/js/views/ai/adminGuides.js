/**
 * Admin → AI access → "How to connect each AI": the steps people see on Your AI (guides.js). Each AI is saved by itself; saving the
 * standard text keeps nothing. Needs site.admin; update_settings checks it (191).
 */
import { api } from '../../api.js';
import { esc, errorBox } from '../../ui.js';
import { setGroup } from '../../setRows.js';
import { guardLeaving, releaseGuard } from '../../leaveGuard.js';
import { ask } from '../../../../shared/ask.js';
import { toast } from '../../../../shared/toast.js';
import { guidesOf, guideSettings, standardGuide } from './guides.js';

const FIELDS = ['name', 'open', 'steps', 'use', 'note'];
const same = (a, b) => FIELDS.every((f) => (a[f] || '') === (b[f] || ''));

const one = (g, open) => {
  const field = (f, label, control, hint = '') => `<div class="field"><label for="g-${esc(g.key)}-${f}">${label}</label>${control(`id="g-${esc(g.key)}-${f}" data-f="${f}"`)}${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  const standard = standardGuide(g.key);
  return `<details class="ai-guide" data-guide-key="${esc(g.key)}" ${open ? 'open' : ''}><summary>${esc(g.name || 'New AI')}</summary>
    ${field('name', 'Name', (a) => `<input type="text" ${a} value="${esc(g.name)}" maxlength="40">`)}
    ${field('open', 'Page where it is added', (a) => `<input type="url" ${a} value="${esc(g.open)}" maxlength="300" placeholder="https://">`)}
    ${field('steps', 'Steps', (a) => `<textarea ${a} rows="5" maxlength="3000">${esc(g.steps)}</textarea>`, 'One on each line. **Two stars** make a button\'s name bold.')}
    ${field('use', 'How to ask it afterwards', (a) => `<input type="text" ${a} value="${esc(g.use)}" maxlength="300">`)}
    ${field('note', 'Good to know', (a) => `<textarea ${a} rows="2" maxlength="600">${esc(g.note)}</textarea>`)}
    <div data-errors></div>
    <div class="card-actions"><button type="button" class="btn btn-sm" data-do="save">Save</button>
      ${standard && !same(standard, g) ? '<button type="button" class="btn btn-sm btn-ghost" data-do="standard">Use the standard one</button>' : ''}
      <button type="button" class="btn btn-sm btn-ghost" data-do="remove">Remove</button></div></details>`;
};

/** Fills `el`. saved: the settings "ai_steps"; reload: reads the settings again. */
export function renderGuides(el, { saved, reload }) {
  let guides = guidesOf(saved);
  let adding = null;
  const typed = (box) => Object.fromEntries(FIELDS.map((f) => [f, box.querySelector(`[data-f="${f}"]`).value.trim()]));
  const draw = (open = '') => {
    const custom = Object.keys(guideSettings(guides)).length;
    el.innerHTML = setGroup('How to connect each AI', [...guides, adding].filter(Boolean).map((g) => one(g, g.key === open)).concat(
      `<p class="ai-guide-more"><button type="button" class="link-btn" data-do="add" ${adding || guides.length >= 12 ? 'disabled' : ''}>+ Add an AI</button>${custom ? ' <button type="button" class="link-btn" data-do="all">Use the standard list</button>' : ''}</p>`),
    { spot: 'ai-steps', about: 'What people see on <a href="../account/#/account/ai">Your AI</a>.' });
  };
  const dirty = () => [...el.querySelectorAll('[data-guide-key]')].some((box) => {
    const was = guides.find((g) => g.key === box.dataset.guideKey);
    return was ? !same(was, typed(box)) : FIELDS.some((f) => typed(box)[f]);
  });
  guardLeaving(el, dirty);

  /** Saves the list. What is typed in the other ones and not saved yet stays. */
  const save = async (next, words, open = '', undo = true) => {
    const before = guides;
    const kept = [...el.querySelectorAll('[data-guide-key]')].filter((b) => b.dataset.guideKey !== open).map((b) => [b.dataset.guideKey, typed(b), b.open]);
    await api.updateSettings('ai_steps', guideSettings(next));
    await reload();
    guides = next;
    if (adding && next.some((g) => g.key === adding.key)) adding = null;
    draw(open);
    for (const [key, values, wasOpen] of kept) {
      const box = el.querySelector(`[data-guide-key="${CSS.escape(key)}"]`);
      const old = before.find((g) => g.key === key);
      if (!box) continue;
      box.open = wasOpen;
      if (!old || !same(old, values)) FIELDS.forEach((f) => (box.querySelector(`[data-f="${f}"]`).value = values[f]));
    }
    toast(words, 'ok', undo ? { undo: () => save(before, 'Put back.', open, false).catch((err) => toast(err.message, 'error')) } : {});
  };

  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-do]');
    if (!btn) return;
    const box = btn.closest('[data-guide-key]');
    const key = box?.dataset.guideKey;
    const what = btn.dataset.do;
    const g = guides.find((x) => x.key === key);
    if (what === 'add') {
      adding = { key: crypto.randomUUID(), name: '', open: '', steps: '', use: '', note: '' };
      const was = [...el.querySelectorAll('[data-guide-key]')].map((b) => [b.dataset.guideKey, typed(b), b.open]);
      draw(adding.key);
      for (const [k, values, open] of was) { const b = el.querySelector(`[data-guide-key="${CSS.escape(k)}"]`); b.open = open; FIELDS.forEach((f) => (b.querySelector(`[data-f="${f}"]`).value = values[f])); }
      el.querySelector(`[data-guide-key="${adding.key}"] [data-f="name"]`).focus();
      return;
    }
    if (what === 'remove' && !g) { box.remove(); adding = null; el.querySelector('[data-do="add"]').disabled = false; return; }
    if (what === 'remove' && guides.length === 1) return void (box.querySelector('[data-errors]').innerHTML = errorBox(new Error('The list needs at least one AI.')));
    if (what === 'all' && !(await ask({ title: 'Use the standard list?', text: 'AIs you added go, and every guide is as it came.', ok: 'Use the standard list' }))) return;
    btn.disabled = true;
    try {
      if (what === 'save') {
        const now = { key, ...typed(box) };
        if (!now.name || !now.steps) throw new Error(now.name ? 'Write the steps.' : 'It needs a name.');
        if (now.open && !/^https:\/\//i.test(now.open)) throw new Error('The page must start with https://');
        await save(g ? guides.map((x) => (x.key === key ? now : x)) : [...guides, now], `Saved the steps for ${now.name}.`, key);
      } else if (what === 'standard') await save(guides.map((x) => (x.key === key ? standardGuide(key) : x)), `${g.name} has the standard steps.`, key);
      else if (what === 'remove') await save(guides.filter((x) => x.key !== key), `Removed ${g.name}.`);
      else if (what === 'all') { adding = null; releaseGuard(); await save(guidesOf({}), 'Every guide is as it came.'); guardLeaving(el, dirty); }
    } catch (err) {
      (box?.querySelector('[data-errors]') || el.closest('.card').parentElement.querySelector('#ai-errors')).innerHTML = errorBox(err);
      btn.disabled = false;
    }
  });
  draw();
}
