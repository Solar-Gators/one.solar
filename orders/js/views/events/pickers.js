/**
 * Events (075): the pieces the poll and schedule forms share with the event form: who's asked (the same
 * everyone / divisions / subsystems / positions / people picker), and a shift's roles (name, how many, who may take it).
 */
import { esc } from '../../ui.js';
import { invitedPeople, ledSubsystems, peopleWords } from '../../events/core.js';
import { peoplePicker, bindPeoplePicker } from './people.js';

const check = (name, v, label, on) => `<label class="pm-check"><input type="checkbox" name="${name}" value="${esc(v)}" ${on ? 'checked' : ''}> ${esc(label)}</label>`;
const opt = (v, label, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(label)}</option>`;

/** Asked to begin with, on a new event or poll (a shift schedule starts with everyone: shop days need many hands): a lead's own subsystem; everybody else starts with the whole team. */
export const startInvite = (b) => {
  const [own] = ledSubsystems(b.me, b);
  return own ? { subsystems: [own.id] } : { all: true };
};
/** The radio buttons: a lead's own subsystems first, with how many people that is. name: the radios' name. */
export function inviteModes(b, inv, name, allLabel = 'Everyone on the team') {
  const own = ledSubsystems(b.me, b);
  const only = ['divisions', 'roles', 'people', 'joined'].every((k) => !inv?.[k]?.length) && inv?.subsystems?.length === 1 ? inv.subsystems[0] : null;
  const mode = inviteMode(inv) === 'some' && own.some((s) => s.id === only) ? `own:${only}` : inviteMode(inv);
  return { mode, html: `<div class="ev-invite-mode">${[
    ...own.map((s) => [`own:${s.id}`, `${s.name}, ${peopleWords(s.n)}`]),
    ['all', own.length ? `${allLabel}, ${peopleWords(b.people.length)}` : allLabel],
    ['link', 'Anyone on the team with the link'], ['some', 'Choose divisions, subsystems, roles or people'],
  ].map(([v, label]) => `
      <label class="pm-check"><input type="radio" name="${name}" value="${esc(v)}" ${mode === v ? 'checked' : ''}> ${esc(label)}</label>`).join('')}
    </div>` };
}
/** The invite of a picked radio button; null for "Choose…", whose ticks the form reads. */
export const inviteOfMode = (mode = '') => (mode === 'all' ? { all: true } : mode === 'link' ? { link: true } : mode.startsWith('own:') ? { subsystems: [mode.slice(4)] } : null);
/** " to 25 people" on the button that sends it; nothing for a link, or while nobody is picked. more: people asked besides. */
export function reachText(b, invite, word, more = []) {
  if (invite.link) return '';
  const n = new Set([...invitedPeople(invite, b), ...more]).size;
  return n ? ` ${word} ${peopleWords(n)}` : '';
}

/** The "who's asked" fieldset. prefix keeps two of them apart in one form. */
export function inviteFields(b, invite = { all: true }, { prefix = 'inv', allLabel = 'Everyone on the team' } = {}) {
  const inv = invite || {};
  const { mode, html } = inviteModes(b, inv, `${prefix}-mode`, allLabel);
  const divs = b.divisions.filter((d) => !d.archived_at);
  return `<div class="ev-invite" data-invite="${prefix}">
    ${html}
    ${linkHint(mode, inv)}
    <div class="ev-invite-some" ${mode === 'some' ? '' : 'hidden'}>
      ${divs.length ? `<div class="field"><span class="label">Divisions and subsystems <span class="muted">(everyone in them)</span></span>
        <div class="ev-org">${divs.map((d) => `<div class="ev-org-div">${check(`${prefix}-division`, d.id, d.name, (inv.divisions || []).includes(d.id))}
          <div class="ev-org-subs">${b.subsystems.filter((s) => s.division_id === d.id && !s.archived_at).map((s) => check(`${prefix}-subsystem`, s.id, s.name, (inv.subsystems || []).includes(s.id))).join('')}</div></div>`).join('')}</div></div>`
        : '<p class="hint">No divisions yet (Admin → Divisions &amp; subsystems).</p>'}
      <div class="field"><span class="label">Roles</span><div class="pm-checks">${b.positions.map((r) => check(`${prefix}-role`, r.key, r.label, (inv.roles || []).includes(r.key))).join('')}</div></div>
      <div class="field"><span class="label">People</span>${peoplePicker(b, `${prefix}-person`, inv.people || [])}</div>
    </div></div>`;
}
export function bindInvite(root, prefix = 'inv', b = null) {
  const box = root.querySelector(`[data-invite="${prefix}"]`);
  if (!box) return;
  bindPeoplePicker(box, b);
  bindInviteMode(box, `${prefix}-mode`);
}
/** Show the picker only for "Choose…", and the link hint only for the link. */
export function bindInviteMode(box, name) {
  const sync = () => {
    const mode = box.querySelector(`[name=${name}]:checked`)?.value;
    box.querySelector('.ev-invite-some').hidden = mode !== 'some';
    const hint = box.querySelector('[data-link-hint]');
    if (hint) hint.hidden = mode !== 'link';
  };
  box.querySelectorAll(`[name=${name}]`).forEach((r) => r.addEventListener('change', sync));
}
/** 'all' | 'link' | 'some' for an invite. */
export const inviteMode = (inv = {}) => (inv?.all ? 'all' : inv?.link ? 'link' : 'some');
/** Under the choices: where the link is, and who has joined by it. */
export const linkHint = (mode, inv = {}) => {
  const n = (inv?.joined || []).length;
  return `<p class="hint" data-link-hint ${mode === 'link' ? '' : 'hidden'}>Nobody gets a message. After saving, copy the link from the page and share it; whoever on the team opens it is in.${n ? ` ${n} ${n === 1 ? 'person has' : 'people have'} joined so far.` : ''}</p>`;
};
const picked = (root, name) => [...root.querySelectorAll(`[name="${name}"]:checked`)].map((i) => i.value);
export function readInvite(root, prefix = 'inv') {
  const mode = root.querySelector(`[name=${prefix}-mode]:checked`)?.value;
  return inviteOfMode(mode) || { divisions: picked(root, `${prefix}-division`), subsystems: picked(root, `${prefix}-subsystem`), roles: picked(root, `${prefix}-role`), people: picked(root, `${prefix}-person`) };
}
export const pickedPeople = picked;

/** Who may take a role, as one choice: anyone asked, a list, a division, a subsystem or a position. */
function eligibleOptions(b, lists, current) {
  const key = !current ? '' : current.lists?.[0] ? `list:${current.lists[0]}` : current.divisions?.[0] ? `division:${current.divisions[0]}`
    : current.subsystems?.[0] ? `subsystem:${current.subsystems[0]}` : current.roles?.[0] ? `role:${current.roles[0]}` : '';
  const group = (label, items) => (items.length ? `<optgroup label="${esc(label)}">${items.map(([v, l]) => opt(v, l, v === key)).join('')}</optgroup>` : '');
  return opt('', 'Anyone asked', !key)
    + group('Lists', lists.filter((l) => !l.archived_at).map((l) => [`list:${l.id}`, l.name]))
    + group('Divisions', b.divisions.filter((d) => !d.archived_at).map((d) => [`division:${d.id}`, d.name]))
    + group('Subsystems', b.subsystems.filter((s) => !s.archived_at).map((s) => [`subsystem:${s.id}`, s.name]))
    + group('Roles', b.positions.map((r) => [`role:${r.key}`, r.label]));
}
const eligibleFrom = (v) => {
  if (!v) return null;
  const [k, id] = v.split(':');
  return { [{ list: 'lists', division: 'divisions', subsystem: 'subsystems', role: 'roles' }[k]]: [id] };
};
const roleRow = (b, lists, r = {}) => `<li class="ev-role" data-role-id="${esc(r.id || '')}">
  <input type="text" class="ev-role-name" maxlength="40" value="${esc(r.name ?? 'Anyone')}" placeholder="e.g. Helper" aria-label="Role">
  <label class="ev-role-n">at least <input type="number" class="ev-role-min" min="0" max="500" value="${esc(r.min ?? r.min_people ?? 1)}" aria-label="At least"></label>
  <label class="ev-role-n">at most <input type="number" class="ev-role-max" min="1" max="500" value="${esc(r.max ?? r.max_people ?? '')}" placeholder="any" aria-label="At most"></label>
  <select class="ev-role-elig" aria-label="Who can take it">${eligibleOptions(b, lists, r.eligible)}</select>
  <button type="button" class="btn btn-ghost btn-sm" data-role-remove aria-label="Remove role">✕</button>
</li>`;
export const rolesEditor = (b, lists, roles = [{ name: 'Anyone', min: 1, max: null }]) => `<div class="field"><span class="label">Each shift needs</span>
  <ol class="ev-roles" data-roles>${roles.map((r) => roleRow(b, lists, r)).join('')}</ol>
  <button type="button" class="btn btn-sm" data-role-add>+ Add a role</button>
  <p class="hint">A role is a job on the shift (Helper, Machinist, Driver). "At most" empty: no limit. When a role is full, people can join its waitlist.</p></div>`;
export function bindRoles(root, b, lists) {
  const list = root.querySelector('[data-roles]');
  root.querySelector('[data-role-add]').addEventListener('click', () => {
    list.insertAdjacentHTML('beforeend', roleRow(b, lists, { name: '', min: 1 }));
    list.lastElementChild.querySelector('.ev-role-name').focus();
  });
  list.addEventListener('click', (e) => {
    if (e.target.closest('[data-role-remove]') && list.children.length > 1) e.target.closest('.ev-role').remove();
  });
}
export const readRoles = (root) => [...root.querySelectorAll('.ev-role')].map((r) => ({
  id: r.dataset.roleId || undefined,
  name: r.querySelector('.ev-role-name').value.trim(),
  min: r.querySelector('.ev-role-min').value === '' ? 0 : Number(r.querySelector('.ev-role-min').value),
  max: r.querySelector('.ev-role-max').value === '' ? null : Number(r.querySelector('.ev-role-max').value),
  eligible: eligibleFrom(r.querySelector('.ev-role-elig').value),
})).filter((r) => r.name);
