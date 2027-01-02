/**
 * Events → Team dates (201): what somebody has to remember every year, and the role that does it. Reading ev_team_dates() decides who sees what.
 *   renderTeamDates   the list by month with the quick buttons; empty, the first list; ?show=check, the days of a new season
 *   renderTeamDate    one date: in the panel beside the list, or its own page (#/events/dates/<id>, from the Inbox and messages)
 */
import { auth } from '../../auth.js';
import { esc, fmtDate } from '../../ui.js';
import { ev } from '../../events/api.js';
import { KINDS, OWN_KINDS, QUICK, byMonth, firstList, near } from '../../events/dates.js';
import { quickButton } from '../../viewBar.js';
import { bindPeekLinks, closeAfter } from '../../peek.js';
import { openPicker } from '../projects/pick.js';
import { appTitle } from '../../../../shared/icons.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { ask } from '../../../../shared/ask.js';
import { calendarTile, dateChip, daysTo, face, teamToday } from '../../../../shared/look.js';
import { needsDatabase, header, formDialog, toast, attempt, friendly } from './kit.js';

const href = (id) => `#/events/dates/${encodeURIComponent(id)}`;
const days = (n) => (n === 0 ? 'On the day' : `${n} day${n === 1 ? '' : 's'} before`);
const shortDay = (day) => fmtDate(day).replace(`, ${teamToday().slice(0, 4)}`, '');

const roleName = (d) => d.label || 'No role';
const whoHtml = (d) => (d.workbench ? '' : d.people.length
  ? `<span class="ev-date-who">${face(d.people[0].name, { alone: false })}<span>${esc(d.people[0].name)}${d.people.length > 1 ? ` +${d.people.length - 1}` : ''}<small>${esc(roleName(d))}</small></span></span>`
  : `<span class="ev-date-who"><span><b class="fund-word is-near">Nobody</b><small>${esc(roleName(d))}</small></span></span>`);
/** Done, late, or how many days there are left. */
function chipHtml(d) {
  const is = near(d);
  if (is === 'done') return `<span class="fund-word is-ok">Done ${esc(shortDay(d.done_on))}</span>`;
  const n = daysTo(d.day);
  return is === 'soon' && n > 1 ? `<span class="os-date is-soon"><span>In ${n} days</span></span>` : is ? dateChip(d.day) : '';
}
const mayFinish = (data, d) => data.manage || d.mine;
/** What can be done about it in the row: only what is missing, or taking "done" back. */
const actHtml = (data, d) => (d.workbench ? '' : d.done_on ? (mayFinish(data, d) ? '<button type="button" class="btn btn-sm" data-act="undo">Undo</button>' : '')
  : !d.people.length && auth.can('users.manage') ? `<a class="btn btn-sm" href="${esc(appUrl('people/#/people'))}">Give the role</a>`
  : !d.day && d.edit ? '<button type="button" class="btn btn-sm" data-act="change">Set the day</button>' : '');

const rowHtml = (data, d) => `<li class="ev-date${d.done_on ? ' is-done' : ''}" data-id="${esc(d.id)}">${d.day ? calendarTile(d.day, { size: 'sm' }) : '<span class="ev-date-none" aria-label="No day yet">?</span>'}
  <span class="ev-date-name">${d.workbench ? `<strong>${esc(d.name)}</strong>` : `<a href="${href(d.id)}">${esc(d.name)}</a>`}<small>${esc(KINDS[d.kind] || d.kind)}${d.end_day && d.end_day !== d.day ? ` · until ${esc(shortDay(d.end_day))}` : ''}</small></span>
  ${whoHtml(d) || '<span></span>'}<span class="ev-date-chip">${chipHtml(d)}</span><span class="ev-date-act">${actHtml(data, d)}</span></li>`;

// ---- picking a role --------------------------------------------------------------------------------------------------------
const roleSelect = (roles, value, id) => { const now = roles.find((r) => r.key === value); return `<span class="ev-person-select" data-role-select><input type="hidden" name="role" value="${esc(now ? value : '')}">
  <button type="button" class="ev-select" id="${esc(id)}" aria-haspopup="listbox" aria-expanded="false"><span class="ev-select-text${now ? '' : ' is-empty'}">${esc(now?.label || 'Pick a role…')}</span><span class="ev-select-caret" aria-hidden="true">▾</span></button></span>`; };
function bindRoleSelects(root, roles) {
  root.querySelectorAll('[data-role-select]').forEach((box) => {
    const [input, btn] = [box.querySelector('input'), box.querySelector('button')];
    btn.addEventListener('click', async () => {
      const v = await openPicker(btn, { label: 'Who does it', value: input.value, search: true, placeholder: 'Type a role', width: Math.min(320, Math.max(240, btn.offsetWidth)), options: roles.map((r) => ({ value: r.key, label: r.label })) });
      if (!v) return;
      input.value = v;
      const text = btn.querySelector('.ev-select-text');
      text.textContent = roles.find((r) => r.key === v).label;
      text.classList.remove('is-empty');
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
}

/** Add one (d null) or change it. Resolves to true when something was saved or deleted; 'gone' when it was deleted. */
async function dateDialog(data, d = null) {
  const v = d || { name: '', kind: 'deadline', role: data.roles.length === 1 ? data.roles[0].key : '', day: '', remind_days: 14, how: '', yearly: true, shown: false };
  const roles = !d || data.roles.some((r) => r.key === d.role) || !d.role ? data.roles : [...data.roles, { key: d.role, label: d.label }];
  let gone = false;
  const did = await formDialog({
    title: d ? `Change ${esc(d.name)}` : 'New date', submit: d ? 'Save' : 'Add it',
    body: `<div class="form-grid fin-add-form">
      <div class="field span-2"><label for="td-name">What</label><input id="td-name" name="name" type="text" maxlength="120" required value="${esc(v.name)}"></div>
      <div class="field"><label for="td-role">Who does it</label>${roleSelect(roles, v.role, 'td-role')}</div>
      <div class="field"><label for="td-kind">Kind</label><select id="td-kind" name="kind">${OWN_KINDS.map((k) => `<option value="${k}"${k === v.kind ? ' selected' : ''}>${KINDS[k]}</option>`).join('')}</select></div>
      <div class="field"><label for="td-day">Day</label><input id="td-day" name="day" type="date" value="${esc(v.day || '')}"></div>
      <div class="field"><label for="td-remind">In their Inbox</label><div class="with-unit"><input id="td-remind" name="remind_days" type="number" min="0" max="180" step="1" required value="${v.remind_days}"><span>days before</span></div></div>
      <div class="field span-2"><label for="td-how">How it's done</label><textarea id="td-how" name="how" rows="3" maxlength="2000">${esc(v.how)}</textarea></div>
      <label class="span-2 ev-date-switch"><input type="checkbox" class="set-switch" role="switch" name="yearly"${v.yearly ? ' checked' : ''}> Every year</label>
      <label class="span-2 ev-date-switch"><input type="checkbox" class="set-switch" role="switch" name="shown"${v.shown ? ' checked' : ''}> Show to everyone on the team</label></div>`,
    onOpen: (form, dialog) => {
      bindRoleSelects(form, roles);
      if (!d) return;
      form.querySelector('.form-actions').insertAdjacentHTML('afterbegin', '<button type="button" class="btn btn-ghost ev-date-delete">Delete</button>');
      form.querySelector('.ev-date-delete').addEventListener('click', async () => {
        if (!await ask({ title: `Delete ${d.name}?`, text: 'This can\'t be undone.', ok: 'Delete it', danger: true })) return;
        if (await attempt(async () => (await ev.deleteTeamDate(d.id), true), 'Deleted.')) ((gone = true), dialog.close());
      });
    },
    onSubmit: (f) => {
      const el = f.elements;
      if (!el.role.value) throw new Error('Say who does it: pick a role.');
      const said = { name: el.name.value.trim(), role: el.role.value, kind: el.kind.value, day: el.day.value || null, remind_days: Number(el.remind_days.value), how: el.how.value.trim(), yearly: el.yearly.checked, shown: el.shown.checked };
      return ev.saveTeamDate(d?.id || null, d ? { ...changed(said, d), seen: d.seen } : said);
    },
  });
  if (did && !gone) toast(d ? 'Saved.' : 'Added.');
  return gone ? 'gone' : !!did;
}
/** Only what is different. The day always: saving it says it is right for this season. */
const changed = (said, d) => Object.fromEntries(Object.entries(said).filter(([k, v]) => k === 'day' || v !== d[k]));

/** Done, or not after all, with Undo beside the message. */
async function finish(d, on, after) {
  try {
    await ev.teamDateDone(d.id, on);
  } catch (err) {
    return void toast(friendly(err), 'bad');
  }
  toast(on ? `"${d.name}" is done.` : `"${d.name}" isn't done any more.`, 'ok', on ? { undo: () => finish(d, false, after) } : {});
  after();
}

// ---- the list ---------------------------------------------------------------------------------------------------------------
/** Nothing there yet: what most years have, to start from. */
const firstHtml = (data) => `<section class="card ev-date-first"><h2>What does the team do every year?</h2>
  <div class="ev-date-pick is-head"><span></span><span>What</span><span>Who does it</span><span>Day</span></div>
  ${firstList(data.roles, teamToday()).map((x, i) => `<div class="ev-date-pick"><input type="checkbox" checked aria-label="${esc(x.name)}"><b>${esc(x.name)}</b>${roleSelect(data.roles, x.role, `td-first-${i}`)}<input type="date" value="${x.day}" aria-label="Day of ${esc(x.name)}"></div>`).join('')}
  <div class="ev-date-foot"><button type="button" class="btn" data-empty>Start with an empty list</button><button type="button" class="btn btn-primary" data-first></button></div></section>`;

function bindFirst(el, data, again) {
  const rows = [...el.querySelectorAll('.ev-date-pick:not(.is-head)')], add = el.querySelector('[data-first]');
  const on = () => rows.filter((r) => r.querySelector('[type="checkbox"]').checked);
  const count = () => {
    const n = on().length;
    rows.forEach((r) => r.classList.toggle('is-off', !on().includes(r)));
    add.textContent = `Add ${n} date${n === 1 ? '' : 's'}`;
    add.disabled = !n;
  };
  bindRoleSelects(el, data.roles);
  el.querySelector('.ev-date-first').addEventListener('change', count);
  count();
  add.addEventListener('click', async () => {
    add.disabled = true;
    const list = on().map((r) => ({ name: r.querySelector('b').textContent, role: r.querySelector('[name="role"]').value, day: r.querySelector('[type="date"]').value || null }));
    if (await attempt(() => ev.startTeamDates(list), 'Added.')) return again();
    add.disabled = false;
  });
}

/** The days a new season moved on, each with the day it was last time. */
const checkHtml = (data, list) => `<h2 class="ev-date-month">Check the days for ${esc(data.season)} <span class="muted">${list.length}</span></h2><ul class="ev-date-rows">${list.map((d) => `<li class="ev-date is-check" data-id="${esc(d.id)}">${calendarTile(d.last, { size: 'sm' })}
  <span class="ev-date-name"><a href="${href(d.id)}">${esc(d.name)}</a><small>${esc(roleName(d))}</small></span><small>Last time ${esc(fmtDate(d.last))}</small>
  <input type="date" value="${esc(d.day || '')}" required aria-label="Day of ${esc(d.name)}"><span class="ev-date-act"><button type="button" class="btn btn-sm" data-right>That's right</button></span></li>`).join('')}</ul>`;

export async function renderTeamDates(el, ctx) {
  const missing = needsDatabase(ctx.config) || (Number(ctx.config.schemaVersion) < 201 ? '<section class="card"><p class="empty">The site is being updated. Come back in a few minutes.</p></section>' : '');
  if (missing) return void (el.innerHTML = missing);
  const data = await ev.teamDates();
  const top = header(appTitle('events', 'Team dates', '📅'));
  if (!data.roles.length && !data.dates.length) return void (el.innerHTML = `${top}<section class="card"><p class="empty">Nothing here for you yet.</p></section>`);
  const toCheck = data.dates.filter((d) => d.check && d.edit && d.last);
  let show = ctx.params.query?.get('show') || '', started = data.dates.length > 0;
  const again = () => ctx.rerender();
  const draw = () => {
    const main = data.roles.length && (started || !data.manage) ? '<button type="button" hidden data-main="New date" data-new>New date</button>' : '';
    if (!started && data.manage) {
      el.innerHTML = top + firstHtml(data);
      el.querySelector('[data-empty]').addEventListener('click', () => ((started = true), draw()));
      return bindFirst(el, data, again);
    }
    const checking = show === 'check' && toCheck.length;
    const months = checking ? [] : byMonth(data, show);
    el.innerHTML = `${main}${top}<div class="ev-date-quick"${data.roles.length ? '' : ' hidden'} role="group" aria-label="Show">${toCheck.length ? quickButton('Check the days', { n: toCheck.length, on: !!checking, attrs: 'data-show="check"' }) : ''}${
      QUICK.map(([k, words, is]) => quickButton(words, { n: data.dates.filter(is).length || undefined, on: show === k, attrs: `data-show="${k}"` })).join('')}</div>
      <div data-dates>${checking ? checkHtml(data, toCheck) : months.length ? months.map(([name, list]) => `<h2 class="ev-date-month">${esc(name)}</h2><ul class="ev-date-rows">${list.map((d) => rowHtml(data, d)).join('')}</ul>`).join('')
        : `<section class="card"><p class="empty">${show ? 'Nothing here.' : 'No dates yet.'}</p></section>`}</div>`;
    bindPeekLinks(el.querySelector('[data-dates]'), { ctx });
  };
  el.addEventListener('click', async (e) => {
    const quick = e.target.closest('[data-show]');
    if (quick) {
      show = show === quick.dataset.show ? '' : quick.dataset.show;
      draw();
      return el.querySelector(`[data-show="${quick.dataset.show}"]`)?.focus({ preventScroll: true });
    }
    if (e.target.closest('[data-new]')) return (await dateDialog(data)) && again();
    const row = e.target.closest('.ev-date'), d = row && data.dates.find((x) => x.id === row.dataset.id);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'undo') return finish(d, false, again);
    if (act === 'change') return (await dateDialog(data, d)) && again();
    const right = e.target.closest('[data-right]');
    if (right) {
      const day = row.querySelector('input');
      if (!day.reportValidity()) return;
      right.disabled = true;
      if (!await attempt(async () => (await ev.saveTeamDate(d.id, { day: day.value, seen: d.seen }), true))) return void (right.disabled = false);
      toCheck.splice(toCheck.indexOf(d), 1);
      if (!toCheck.length) return again();
      draw();
    }
  });
  draw();
}

// ---- one date ---------------------------------------------------------------------------------------------------------------
export async function renderTeamDate(el, ctx) {
  const data = await ev.teamDates(ctx.params.parts[0]), d = data.dates[0];
  if (!d) return void (el.innerHTML = '<section class="card"><p class="empty">That date isn\'t there any more.</p></section>');
  const again = () => ctx.rerender();
  const fact = (name, html) => `<dt>${name}</dt><dd>${html}</dd>`;
  el.innerHTML = `<article class="ev-date-one"><h1>${esc(d.name)}</h1>
    <dl>${fact('Who does it', whoHtml(d))}${fact('Day', d.day ? `${esc(fmtDate(d.day))} ${near(d) ? chipHtml(d) : ''}` : 'No day yet')}${fact('In their Inbox', days(d.remind_days))}${d.yearly ? fact('Comes back', 'Every year') : ''}${d.shown ? fact('Who sees it', 'Everyone on the team') : ''}</dl>
    <div class="ev-date-do">${mayFinish(data, d) ? `<button type="button" class="btn" data-finish>${d.done_on ? 'Not done after all' : 'Mark it done'}</button>` : ''}${d.edit ? '<button type="button" class="btn" data-change>Change</button>' : ''}</div>
    ${d.how ? `<h2>How it's done</h2><p class="ev-date-how">${esc(d.how)}</p>` : ''}
    ${d.before.length ? `<h2>Before</h2><ul class="ev-date-before">${d.before.map((y) => `<li>${y.done_on ? `${face(y.by, { alone: false })}<span>${esc(y.by)}</span><span>done ${esc(fmtDate(y.done_on))}</span>` : `<span>${y.day ? esc(fmtDate(y.day)) : ''}</span><span>not marked done</span>`}</li>`).join('')}</ul>` : ''}</article>`;
  el.querySelector('[data-finish]')?.addEventListener('click', () => finish(d, !d.done_on, again));
  el.querySelector('[data-change]')?.addEventListener('click', async () => {
    const did = await dateDialog(data, d);
    if (did !== 'gone') return did && again();
    if (el.closest('.peek')) closeAfter();
    else location.hash = '#/events/dates';
  });
}
