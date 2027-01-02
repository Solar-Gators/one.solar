/**
 * People → Edit: one side panel to change someone. Their subsystems (and which they lead), their roles, and leaving
 * (hand over their work, Graduated, Deactivate; for former members Reactivate, alum, Delete permanently).
 *
 * Who may do what is decided in the database: set_user_roles (042), set_person_org (056 / 115), deactivate_person (044),
 * remove_person (035). This only offers what they would allow, and says why when something is greyed out.
 */
import { handOver, nothingLeft } from './handOver.js';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { supabase } from '../supabase.js';
import { openPicker } from './projects/pick.js';
import { esc, errorBox, fmtDate, initials, setFlash, askText } from '../ui.js';
import { ask } from '../../../shared/ask.js';
import { SCHOOL_EMAIL } from './account.js';
import { appUrl } from '../../../shared/onesolar.js';
import { editableFor, formerWord, leadRole, placeLabel } from './peopleOrg.js';
import { againIn, loadError } from '../tryAgain.js';
import { boardByHand, canBeGiven, shownRoles } from '../../../shared/positions.js';

export const nameOf = (p) => p.full_name || p.email;
export const isFormer = (p) => p.roles.includes('alumni');
export const isGuest = (p) => p.roles.length > 0 && p.roles.every((r) => r === 'guest');
/** Member is what you are with no other role, Guest until you're accepted, Alumni when you've left, and the E-board goes with a position: none is given by hand. */
export const givenRoles = () => auth.roles.filter((r) => !['member', 'guest', 'alumni'].includes(r.key) && canBeGiven(r));
/** For one person: also the E-board, if they have it by hand. It can only be taken off. */
const rolesFor = (p) => auth.roles.filter((r) => givenRoles().includes(r) || (r.key === 'eboard' && boardByHand(p.roles, auth.roles)));
/** What somebody's roles are, as shown. */
export const rolesShown = (p) => shownRoles(p.roles, auth.roles);
export const roleLabel = (key) => auth.roles.find((r) => r.key === key)?.label || key;

/** "Added Treasurer; removed CE", "Accepted", "Removed from the site: note", from a role_changes row (042). */
export function describeRoleChange(c, roles) {
  const label = (k) => roles.find((r) => r.key === k)?.label || k;
  const before = c.old_roles || [];
  const after = c.new_roles || [];
  if (c.via === 'sign-up') return 'Signed up (Guest)';
  if (c.via === 'accept_member') return 'Accepted as Member';
  if (c.via === 'remove_person') return `Removed from the site${c.note ? `: ${c.note}` : ''}`;
  if (c.via === 'rename') return `Changed their name: ${c.note}`;
  if (c.via === 'sgaa_review_alum') return 'Approved as an alum (Alumni page)';
  if (c.via === 'sgaa_set_alum') return 'Marked as an alum';
  const one = c.via === 'database' && /^(added|removed) (.+)$/.exec(c.note || ''); // one role row, changed outside the site
  if (one) return `${one[1] === 'added' ? 'Added' : 'Removed'} ${label(one[2])}`;
  const added = after.filter((k) => !before.includes(k) && k !== 'member' && k !== 'guest').map(label);
  const taken = before.filter((k) => !after.includes(k) && k !== 'member' && k !== 'guest').map(label);
  const parts = [added.length ? `Added ${added.join(', ')}` : '', taken.length ? `removed ${taken.join(', ')}` : ''].filter(Boolean);
  if (!parts.length) return before.includes('guest') && !after.includes('guest') ? 'Accepted as Member' : 'No change';
  const text = parts.join('; ');
  const ai = /Prepared by their AI, confirmed by .+$/.exec(c.note || '');   // 168
  return text[0].toUpperCase() + text.slice(1) + (ai ? `. ${ai[0]}` : '');
}

/** Why this person's roles can't be changed by me ('' when they can). 035: an Admin's only by an Admin. 042: never your own. */
export function lockedWhy(p) {
  if (!auth.can('users.manage')) return 'Changing roles needs "Manage people"';
  if (auth.hasRole('admin')) return '';
  if (p.id === auth.user.id) return 'Only an Admin can change your roles';
  return p.roles.includes('admin') ? "Only an Admin can change an Admin's roles" : '';
}

/** May I open Edit for this person at all? */
export function mayEdit(org, p) {
  if (auth.can('users.manage')) return true;
  const scope = editableFor(org, p.id);
  return !isFormer(p) && (scope === 'all' ? auth.can('people.subsystems') : scope.size > 0);
}

/**
 * What the buttons on a person do: accept, let back in, graduate, deactivate, reactivate, alum, delete.
 * done(message, person) after one worked; failed(error) when it didn't.
 */
export function personActions({ people, done, failed }) {
  const me = auth.user.id;
  /** Nobody else has this role: said before it goes, since it's easy to graduate the only Treasurer. '' when someone does. */
  const lastOne = async (p, keys = p.roles) => {
    const only = givenRoles().filter((r) => keys.includes(r.key) && p.roles.includes(r.key)
      && !people.some((x) => x.id !== p.id && !isFormer(x) && x.roles.includes(r.key)));
    if (!only.length) return '';
    const orders = only.some((r) => r.key === 'treasurer') ? await api.countByStatus('Approved').catch(() => 0) : 0;
    return `${p.id === me ? 'You are' : `${nameOf(p)} is`} the only ${only.map((r) => r.label).join(' and the only ')}. Give someone else that role first.${orders
      ? ` ${orders} approved order${orders === 1 ? ' would have' : 's would have'} nobody to place ${orders === 1 ? 'it' : 'them'}.` : ''}`;
  };
  const run = async (button, work, message, person, after) => {
    button.disabled = true;
    try {
      await work();
    } catch (err) {
      button.disabled = false;
      return failed(err);
    }
    await done(typeof message === 'function' ? await message() : message, person);
    await after?.();
  };
  const left = (p) => () => handOver(p.id, nameOf(p), { left: true });
  const acts = {
    accept: (p, b) => run(b, () => api.acceptMember(p.id), `${nameOf(p)} is on the team now, as a Member.`, p),
    'let-back': (p, b) => run(b, () => api.clearRemovedFlag(p.email), `${p.email} is no longer flagged. Give them roles as usual.`, p),
    async remove(p, b) {
      const typed = await askText({
        title: `Delete ${nameOf(p)}'s account for good?`,
        label: `Type their email (${p.email}) to confirm`,
        placeholder: p.email,
        hint: `This can't be undone. ${isFormer(p)
          ? 'Deleted: their login, settings, notifications, Space memberships, watch lists, private Workbench views, AI connections, Alumni page details and place in past seasons\' team lists. Kept, with their name: what they did for the team, like orders, approvals, comments, evals and attendance. Boards they shared go to someone who can manage them. Their email address is kept for one year, in the list of removed people, in the role history and on their evals, then cleared.'
          : 'They never joined the team, so their account goes with everything in it. Their email address is kept for one year, in the list of removed people and in the role history, then cleared.'} If they sign up again with that address within the year, they're flagged here.`,
        ok: 'Delete permanently',
        danger: true,
      });
      if (typed === null) return;
      if (typed.toLowerCase() !== (p.email || '').toLowerCase()) return failed(new Error("That isn't their email address, so nothing was deleted."));
      await run(b, () => api.removePerson(p.id, isFormer(p) ? 'Deleted (former member)' : 'Deleted (guest)'), `${nameOf(p)}'s account was deleted.`, p);
    },
    async deactivate(p, b) {
      const note = await askText({
        title: `Deactivate ${nameOf(p)}?`,
        warn: await lastOne(p),
        label: 'Why? (optional, kept for the record)',
        placeholder: 'e.g. Graduated, left the team',
        hint: `They lose access to every one.solar app (evals included) and can't sign in. Their roles are recorded, and everything they did keeps their name. You can reactivate them later.`,
        ok: 'Deactivate',
        multiline: true,
        required: false,
      });
      if (note !== null) await run(b, () => api.deactivatePerson(p.id, note), async () => `${nameOf(p)} is now a former member.${await nothingLeft(p.id)}`, p, left(p));
    },
    async graduate(p, b) {
      const note = await askText({
        title: `${nameOf(p)} graduated?`,
        warn: await lastOne(p),
        label: 'Note (optional, kept for the record)',
        placeholder: 'e.g. Graduated Spring 2027',
        hint: `They leave the team like Deactivate (no team apps, history kept) and become an alum: they can still sign in, to the Alumni page only.
          ${SCHOOL_EMAIL.test(p.email || '') ? 'They\'ll be asked to switch to a personal email, since UF turns theirs off soon.' : ''}`,
        ok: 'Graduated',
        multiline: true,
        required: false,
      });
      if (note !== null) await run(b, () => api.graduatePerson(p.id, note), async () => `${nameOf(p)} is now an alum.${await nothingLeft(p.id)}`, p, left(p));
    },
    'alum-on': (p, b) => run(b, () => api.setAlum(p.id, true), `${nameOf(p)} is now an alum: they can sign in to the Alumni page.`, p),
    async 'alum-off'(p, b, { formerMembersCanSignIn } = {}) {
      if (await ask({ title: `Mark ${nameOf(p)} as not an alum?`, ok: 'Not an alum', danger: true,
        text: `${nameOf(p)} won't be an alum any more: no Alumni page${formerMembersCanSignIn ? '' : ', and they can\'t sign in'}.` })) {
        await run(b, () => api.setAlum(p.id, false), `${nameOf(p)} is no longer an alum.`, p);
      }
    },
    async reactivate(p, b) {
      if (await ask({ title: `Reactivate ${nameOf(p)}?`, text: 'They come back as a Member and can sign in again. Give them any other roles they need afterwards.', ok: 'Reactivate' })) {
        await run(b, () => api.reactivatePerson(p.id, []), `${nameOf(p)} is back on the team, as a Member.`, p);
      }
    },
  };
  return { ...acts, lastOne };
}

const joined = (p) => fmtDate(p.accepted_at || p.created_at);

/**
 * Open the panel. data: { config, people, org, alums, problems, needed } as People loaded them.
 * onDone(person) after something changed: the page draws itself again.
 */
export function openPersonEdit(p, data, { onDone, onClose = () => {} }) {
  const { config, org, people, alums = {}, problems = {}, needed = {} } = data;
  const me = auth.user.id;
  const self = p.id === me;
  const iAmAdmin = auth.hasRole('admin');
  const manage = auth.can('users.manage');
  const former = isFormer(p);
  const lead = leadRole();
  const scope = editableFor(org, p.id);
  const mayPlace = (r) => scope === 'all' || scope.has(r.division_id);
  const locked = lockedWhy(p);
  const offRole = (key) => locked || problems[key] || (key === 'admin' && !iAmAdmin ? 'Only an Admin can give or take the Admin role' : '');

  const places = () => (org.byUser.get(p.id) || []).map((r) => ({ division_id: r.division_id, subsystem_id: r.subsystem_id, main: !!r.main, leads: !!r.leads }));
  const had = { roles: rolesFor(p).filter((r) => p.roles.includes(r.key)).map((r) => r.key), places: places() };
  const now = { roles: [...had.roles], places: places() };
  const rolesDirty = () => now.roles.length !== had.roles.length || now.roles.some((k) => !had.roles.includes(k));
  const placesDirty = () => JSON.stringify(now.places) !== JSON.stringify(had.places);
  const isLead = () => now.roles.includes(lead);
  /** Someone with the role who leads nothing leads the only subsystem they're in, as the database does (115). */
  const settle = () => {
    if (!isLead()) return now.places.forEach((r) => (r.leads = false));
    const subs = now.places.filter((r) => r.subsystem_id);
    if (subs.length === 1 && !subs[0].leads && mayLead(subs[0]) === '') subs[0].leads = true;
  };
  /** Why I can't change whether they lead this one ('' when I can). */
  const mayLead = (r) => (!mayPlace(r) ? "It isn't in your division" : self && !iAmAdmin ? "You can't make yourself a lead"
    : !lead ? 'There is no Subsystem Lead role' : !isLead() && offRole(lead) ? offRole(lead) : '');

  const box = document.createElement('dialog');
  box.className = 'ppl-panel';
  box.setAttribute('aria-label', `Edit ${nameOf(p)}`);
  const before = document.activeElement;

  const placesHTML = () => `
    <div class="ppl-chips">${now.places.map((r, i) => `<span class="org-chip${r.main ? ' is-main' : ''}">${r.main ? '<span aria-hidden="true">★</span><span class="sr-only">Main:</span> ' : ''}${esc(placeLabel(org, r))}${r.leads ? ' <strong class="ppl-lead">Lead</strong>' : ''}
      ${mayPlace(r) && !r.main ? `<button type="button" class="org-x" data-main="${i}" title="Make this their main one" aria-label="Make ${esc(placeLabel(org, r))} the main one">☆</button>` : ''}
      ${mayPlace(r) ? `<button type="button" class="org-x" data-off="${i}" title="Remove" aria-label="Remove ${esc(placeLabel(org, r))}">×</button>` : ''}</span>`).join('') || '<span class="muted small">No subsystem yet.</span>'}</div>
    <button type="button" class="btn btn-sm" data-add aria-haspopup="dialog">+ Add a subsystem</button>
    ${now.places.map((r, i) => {
      if (!r.subsystem_id) return '';
      const why = mayLead(r);
      if (why && !r.leads) return '';
      return `<label class="ppl-check"${why ? ` title="${esc(why)}"` : ''}><input type="checkbox" data-leads="${i}" ${r.leads ? 'checked' : ''} ${why ? 'disabled' : ''}>
        <span>Leads ${esc(org.subById.get(r.subsystem_id)?.name || 'a removed subsystem')} <span class="muted small">${isLead() ? '' : `Gives them the ${esc(roleLabel(lead))} role too.`}</span></span></label>`;
    }).join('')}`;
  const rolesHTML = () => `
    <div class="ppl-chips"><span class="os-tag">Member</span>${now.roles.map((k) => `<span class="os-tag os-tag-blue">${esc(roleLabel(k))}</span>`).join('')}</div>
    ${manage ? `<button type="button" class="btn btn-sm" data-roles aria-haspopup="dialog" ${locked ? `disabled title="${esc(locked)}"` : ''}>Change roles</button>
    <button type="button" class="link-btn" data-can aria-expanded="false">What can ${esc(self ? 'I' : nameOf(p).split(/\s+/)[0])} do?</button>
    ${locked ? `<p class="muted small">${esc(locked)}.</p>` : ''}<div data-can-list hidden></div>` : ''}`;
  const leavingHTML = () => {
    if (!manage || self || (locked && !former)) return '';
    if (former) {
      const alum = alums[p.id] === 'alum';
      return `<h3>${formerWord(alum)}</h3>
        <p class="muted small">${alum ? 'Graduated: can sign in to the Alumni page only. Their history is kept.' : 'Deactivated: no access. Their history is kept.'}</p>
        <div class="ppl-acts"><button type="button" class="btn" data-do="reactivate" data-reactivate="${esc(p.id)}">Reactivate</button>
          ${alum ? '<button type="button" class="btn" data-do="alum-off">Not an alum</button>' : '<button type="button" class="btn" data-do="alum-on" title="They graduated: they can sign in to the Alumni page">Mark as alum</button>'}
          ${iAmAdmin ? '<button type="button" class="btn btn-ghost danger-link" data-do="remove" data-permanent>Delete permanently…</button>' : ''}</div>`;
    }
    // deactivating takes their roles away, so the same rule as taking them off applies (042); 117: an approval rule names them
    const why = p.roles.map((r) => problems[r]).find(Boolean) || needed[p.id] || '';
    const off = why ? `disabled title="${esc(why)}"` : '';
    return `<h3>Leaving?</h3>
      <div class="ppl-acts"><button type="button" class="btn" data-hand-over>Hand over their work…</button>
        <button type="button" class="btn" data-do="graduate" data-graduate="${esc(p.id)}" ${off}>Graduated…</button>
        <button type="button" class="btn btn-ghost danger-link" data-do="deactivate" data-deactivate="${esc(p.id)}" ${off}>Deactivate…</button></div>
      ${why ? `<p class="muted small" ${needed[p.id] ? 'data-needed' : ''}>${esc(why)}</p>` : ''}`;
  };

  box.innerHTML = `<form method="dialog" class="ppl-form">
      <header class="ppl-who"><span class="os-avatar ppl-face" aria-hidden="true">${esc(initials(nameOf(p)))}</span>
        <div><h2>${esc(nameOf(p))}</h2><p class="muted small">${esc(p.email)} · joined ${esc(joined(p))}</p></div>
        <button type="button" class="btn btn-ghost" data-cancel aria-label="Close">×</button></header>
      <a href="${esc(`${appUrl('people/')}#/people/${encodeURIComponent(p.id)}`)}">Open their page</a>
      <div data-errors role="alert"></div>
      ${former ? '' : `<h3>Subsystems</h3><div data-places></div><h3>Roles</h3><div data-role-part>${rolesHTML()}</div>`}
      ${leavingHTML()}
      <footer class="ppl-foot">${former ? '<button type="button" class="btn" data-cancel>Close</button>'
        : '<button type="button" class="btn" data-cancel>Cancel</button><button type="button" class="btn btn-primary" data-save>Save</button>'}</footer>
    </form>`;
  const $ = (s) => box.querySelector(s);
  const errors = $('[data-errors]');
  /** Draws a part again and puts the cursor back on the same control (or the one after it). */
  const draw = (focus = '') => {
    if (former) return;
    $('[data-places]').innerHTML = placesHTML();
    $('[data-role-part]').innerHTML = rolesHTML();
    if (focus) ($(focus) || $('[data-add]'))?.focus();
  };
  let gone = false;
  const close = () => {
    if (gone) return;
    gone = true;
    removeEventListener('hashchange', close);
    box.remove();
    if (before?.isConnected) before.focus?.({ preventScroll: true });
    onClose();
  };
  const tryClose = async () => {
    if (!former && (rolesDirty() || placesDirty()) && !(await ask({ title: 'Close without saving?', text: `Your changes to ${nameOf(p)} will be lost.`, ok: 'Close without saving', cancel: 'Keep editing' }))) return;
    close();
  };
  const done = async (message) => {
    close();
    setFlash(message);
    await onDone(p);
  };
  const failed = (err) => {
    errors.innerHTML = errorBox(err);
    errors.scrollIntoView({ block: 'nearest' });
  };
  const acts = personActions({ people, done, failed });

  const pickRoles = async (button) => {
    const next = await openPicker(button, { label: `Roles for ${nameOf(p)}`, placeholder: 'Find a role', search: true, width: 300, multi: now.roles,
      options: rolesFor(p).map((r) => ({ value: r.key, label: r.label, off: offRole(r.key) })) });
    if (!next) return;
    now.roles = shownRoles(rolesFor(p).map((r) => r.key).filter((k) => next.includes(k)), auth.roles);
    settle();
    draw('[data-roles]');
  };
  const pickPlace = async (button) => {
    const has = (d, s) => now.places.some((r) => r.division_id === d && (r.subsystem_id || null) === (s || null));
    const options = org.divs.filter((d) => !d.archived_at && mayPlace({ division_id: d.id })).flatMap((d) => [
      ...org.subs.filter((s) => s.division_id === d.id && !s.archived_at && !has(d.id, s.id)).map((s) => ({ value: `s:${s.id}`, label: s.name, group: d.name })),
      ...(has(d.id, null) ? [] : [{ value: `d:${d.id}`, label: `${d.name} (whole division)`, group: d.name }]),
    ]);
    const v = await openPicker(button, { label: 'Add a subsystem', placeholder: 'Find a subsystem', search: true, options });
    if (!v) return;
    const id = v.slice(2);
    now.places.push(v[0] === 's' ? { division_id: org.subById.get(id).division_id, subsystem_id: id, main: !now.places.length, leads: false }
      : { division_id: id, subsystem_id: null, main: !now.places.length, leads: false });
    settle();
    draw('[data-add]');
  };
  const showCan = async (button) => {
    const list = $('[data-can-list]');
    list.hidden = !list.hidden;
    button.setAttribute('aria-expanded', String(!list.hidden));
    if (!list.hidden) await readCan();
  };
  const readCan = async () => {
    const list = $('[data-can-list]');
    list.innerHTML = '<p class="muted small">Loading…</p>';
    try {
      const [all, given] = await Promise.all([api.listPermissions(), api.listRolePermissions()]);
      const keys = new Set(given.filter((g) => g.role === 'member' || now.roles.includes(g.role) || (g.role === 'eboard' && auth.roles.some((r) => r.in_eboard && now.roles.includes(r.key)))).map((g) => g.permission));
      const can = all.filter((x) => keys.has(x.key));
      list.innerHTML = `<ul class="ppl-can">${can.map((x) => `<li title="${esc(x.description)}">${esc(x.label)}</li>`).join('') || '<li>What every member can: make requests, see all requests, and use the apps open to everyone.</li>'}</ul>`;
    } catch (err) {
      list.innerHTML = loadError(err, 'what they can do');
      againIn(list, readCan);
    }
  };
  const save = async (button) => {
    const [r, o] = [rolesDirty(), placesDirty()];
    if (!r && !o) return close();
    const lost = had.roles.filter((k) => !now.roles.includes(k));
    const names = lost.map(roleLabel).join(' and ');
    const gap = lost.length ? await acts.lastOne(p, lost) : '';
    if (gap && !(await ask({ title: `Take away the ${names} role anyway?`, text: gap, ok: 'Take it away', danger: true }))) return;
    if (self && lost.length && !(await ask({ title: `Remove your own ${names} role?`, text: "You'll lose what it lets you do right away.", ok: 'Remove my role', danger: true }))) return;
    // the boxes say who leads what, so it's sent as shown; nobody but an Admin sets it for themselves
    const setsLeads = isLead() && (!self || iAmAdmin);
    const items = now.places.map((x) => (x.subsystem_id ? { subsystem_id: x.subsystem_id, main: x.main, ...(setsLeads ? { leads: x.leads } : {}) } : { division_id: x.division_id, main: x.main }));
    button.disabled = true;
    errors.innerHTML = '';
    try {
      if (Number(config?.schemaVersion) >= 146) {
        const { error } = await supabase.rpc('person_save', { p_user: p.id, p_roles: r ? now.roles : null, p_items: o || (r && setsLeads) ? items : null });
        if (error) throw error;
      } else {   // the pages can be live a few minutes before the database update
        if (r) await api.setUserRoles(p.id, now.roles);
        const { error } = o || (r && setsLeads) ? await supabase.rpc('set_person_org', { p_user: p.id, p_items: items }) : {};
        if (error) throw error;
      }
      if (self && r) await auth.refresh(); // your menus and access change right away
    } catch (err) {
      button.disabled = false;
      return failed(err);
    }
    const leads = now.places.filter((x) => x.leads).map((x) => org.subById.get(x.subsystem_id)?.name);
    const places = now.places.map((x) => placeLabel(org, x)).join(', ');
    await done([
      r ? `${self ? 'You are' : `${nameOf(p)} is`} now: ${['Member', ...now.roles.map(roleLabel)].join(' + ')}.` : `Saved. ${self ? 'You are' : `${nameOf(p)} is`} in ${places || 'no subsystem'}.`,
      isLead() ? (leads.length ? `Leads ${leads.join(' and ')}.` : 'Leads no subsystem yet: open Edit to choose it.') : '',
    ].filter(Boolean).join(' '));
  };

  box.addEventListener('click', async (e) => {
    if (e.target === box) return tryClose();   // beside the panel
    const b = e.target.closest('button');
    if (!b || b.closest('.pm-pick')) return;
    const d = b.dataset;
    if ('cancel' in d) return tryClose();
    if ('add' in d) return pickPlace(b);
    if ('roles' in d) return pickRoles(b);
    if ('can' in d) return showCan(b);
    if ('save' in d) return save(b);
    if (d.main != null) return now.places.forEach((r, i) => (r.main = i === Number(d.main))), draw(`[data-off="${d.main}"]`);
    if (d.off != null) {
      const [out] = now.places.splice(Number(d.off), 1);
      if (out.main && now.places[0]) now.places[0].main = true;
      return draw('[data-add]');
    }
    if ('handOver' in d) {   // its own message has the Undo
      const again = () => onDone(p);
      if (!(await handOver(p.id, nameOf(p), { again }))) return;
      if (!rolesDirty() && !placesDirty()) close();   // what they changed here and haven't saved stays
      await again();
      return;
    }
    if (d.do) { errors.innerHTML = ''; await acts[d.do](p, b, config); }
  });
  box.addEventListener('change', (e) => {
    const i = e.target.dataset?.leads;
    if (i == null) return;
    now.places[i].leads = e.target.checked;
    if (e.target.checked && !isLead()) now.roles = givenRoles().map((r) => r.key).filter((k) => k === lead || now.roles.includes(k));
    draw(`[data-leads="${i}"]`);
  });
  box.addEventListener('submit', (e) => e.preventDefault());
  box.addEventListener('cancel', (e) => (e.preventDefault(), tryClose()));   // Esc
  addEventListener('hashchange', close);
  document.body.append(box);
  draw();
  box.showModal();
  (former ? $('.ppl-foot [data-cancel]') : $('[data-add]')).focus();
}
