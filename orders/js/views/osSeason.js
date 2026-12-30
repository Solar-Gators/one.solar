/**
 * inbox/#/season (107): what the season change asks of one person. "Are you coming back?", what should happen to the
 * unfinished work in the Spaces they lead, who takes over a role they have (108), and whether what they ordered last season arrived. Each answer saves at once.
 * The people who start seasons see the answers on Admin → New season (newSeason.js).
 */
import { api } from '../api.js';
import { esc, fmtDate, errorBox, setFlash, takeFlash } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { ANSWERS, WORK } from './newSeason.js';
import { spaceNames } from '../spaceNames.js';
import { openPicker } from './projects/pick.js';
import { notesHref } from './roleNotes.js';
import { ask } from '../../../shared/ask.js';

export async function renderOsSeason(el, { config, rerender }) {
  const q = await api.seasonQuestions();
  const mine = q?.open ? await api.myPositions() : null;   // 108; null before it
  const { season = '', open = false, answer = null, spaces = [], orders = [] } = q || {};
  const spaceHtml = await spaceNames(spaces);
  const hasNotes = Number(config.schemaVersion) >= 116;
  const keep = ['graduating', 'leaving'].includes(answer) ? 'Nobody picked yet' : "I'm keeping it";
  el.innerHTML = `${takeFlash()}
    <div class="page-header"><div><h1>${season ? `Getting ready for ${esc(season)}` : 'New season'}</h1><p class="subtitle"><a href="#/inbox">Back to the Inbox</a></p></div></div>
    <div id="sq-errors"></div>
    ${open ? `<section class="card"><h2>Are you coming back?</h2>
      <p class="muted">So your work and roles go to someone when you leave. Only the people who start the season see your answer, and you can change it until ${esc(season)} starts.</p>
      <div class="ns-answers" role="group" aria-label="Are you coming back?">${ANSWERS.map(([k, label]) => `<button type="button" class="btn${answer === k ? ' btn-primary' : ''}" data-say="${k}" aria-pressed="${answer === k}">${label}</button>`).join('')}</div></section>` : ''}
    ${mine?.positions.length ? `<section class="card"><h2>Who takes over from you?</h2>
      <p class="muted">Pick who gets ${mine.positions.length === 1 ? 'your role' : 'each of your roles'} when ${esc(season)} starts. You keep it until then, and can change this until the season starts.</p>
      ${mine.positions.map((p, i) => { const to = mine.people.find((x) => x.id === p.to)?.name; return `<div class="ns-row"><strong>${esc(p.label)}</strong><span class="muted small">${[to && `Goes to ${esc(to)}`, hasNotes && `<a href="${esc(appUrl('account/'))}${notesHref(p.role, p.sub)}">${to ? `Leave notes for ${esc(to)}` : 'Notes for this role'}</a>`].filter(Boolean).join(' · ')}</span>
        <div><button type="button" class="ns-pick" data-over="${i}" aria-haspopup="listbox" aria-label="Who takes over ${esc(p.label)}: ${esc(to || keep)}">${esc(to || keep)}</button></div></div>`; }).join('')}</section>` : ''}
    ${spaces.length ? `<section class="card"><h2>Unfinished work in your Space${spaces.length > 1 ? 's' : ''}</h2>
      <p class="muted">${open ? `This happens when ${esc(season)} starts.` : 'This happens as soon as you choose.'} Finished items aren't touched.</p>
      ${spaces.map((s) => `<div class="ns-row"><strong>${spaceHtml(s)}</strong><span class="muted small">${s.open} open, ${s.late} late</span><div>${!open && ['carry', 'archive'].includes(s.choice)
        ? `<span class="muted small">Done: ${esc(WORK.find(([k]) => k === s.choice)[1].toLowerCase())}</span>`
        : `<select data-space="${esc(s.id)}" aria-label="${esc(s.name)}'s unfinished work">${s.choice ? '' : '<option value="">Choose…</option>'}${WORK.map(([k, label]) => `<option value="${k}" ${k === s.choice ? 'selected' : ''}>${label}</option>`).join('')}</select>`}</div></div>`).join('')}</section>` : ''}
    ${orders.length ? `<section class="card"><h2>Did ${orders.length === 1 ? 'this' : 'these'} arrive?</h2>
      <p class="muted">Ordered last season and not marked as received. Open one and mark it as received. If it's never coming, tell the Treasurer.</p>
      ${orders.map((o) => `<div class="ns-row"><strong>${esc(o.title || 'Untitled request')}</strong><span class="muted small">${esc(o.number)}${o.ordered_on ? ` · ordered ${fmtDate(o.ordered_on)}` : ''}</span>
        <div><a class="btn" href="${esc(appUrl('orders/'))}#/requests/${encodeURIComponent(o.number)}">Open ${esc(o.number)}</a></div></div>`).join('')}</section>` : ''}
    ${open || spaces.length || orders.length ? '' : '<section class="card"><p>Nothing to answer right now.</p></section>'}`;

  const save = async (fn, words) => {
    try {
      await fn();
      setFlash(words);
      await rerender();
    } catch (err) {
      el.querySelector('#sq-errors').innerHTML = errorBox(err);
    }
  };
  el.querySelectorAll('[data-say]').forEach((b) => b.addEventListener('click', () => save(() => api.answerSeason(b.dataset.say), `Thanks! Saved: ${b.textContent.toLowerCase()}.`)));
  el.querySelectorAll('[data-over]').forEach((b) => b.addEventListener('click', async () => {
    const p = mine.positions[b.dataset.over];
    const v = await openPicker(b, { label: `Who takes over ${p.label}?`, value: p.to || 'me', search: true, placeholder: 'Type a name', width: Math.min(320, Math.max(240, b.offsetWidth)),
      options: [{ value: 'me', label: keep }, ...mine.people.map((x) => ({ value: x.id, label: x.name }))] });
    if (!v || v === (p.to || 'me')) return;
    save(() => api.handOverRole(p.role, p.sub, v === 'me' ? null : v), v === 'me' ? `Saved: nobody is picked for ${p.label}.` : `Saved: ${mine.people.find((x) => x.id === v).name} becomes ${p.label} when ${season} starts.${hasNotes ? ' You can leave them notes here.' : ''}`);
  }));
  el.querySelectorAll('[data-space]').forEach((s) => s.addEventListener('change', async () => {
    if (!s.value) return;
    const name = spaces.find((x) => x.id === s.dataset.space).name;
    if (!open && s.value !== 'leave' && !(await ask({ title: `Do this now for ${name}?`, text: `${WORK.find(([k]) => k === s.value)[1]}.`, ok: 'Do it now' }))) return void (s.value = spaces.find((x) => x.id === s.dataset.space).choice || '');
    save(() => api.decideSeasonWork(s.dataset.space, s.value), `Saved for ${name}.`);
  }));
}
