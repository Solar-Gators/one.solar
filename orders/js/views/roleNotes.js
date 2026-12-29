/**
 * Notes for a role (116), account/#/account?notes=treasurer (a lead's: ?notes=subsystem_lead.<subsystem id>): what the next
 * person needs to know, in four optional boxes. Whoever has the role writes this season's; whoever just handed it over can
 * finish theirs for 30 days. Earlier notes stay below. Who may read and write is decided by the database (role_notes_of, save_role_note).
 */
import { api } from '../api.js';
import { esc, fmtDate, errorBox, renderRichText, setFlash, takeFlash } from '../ui.js';
import { guardLeaving, releaseGuard } from '../leaveGuard.js';
import '../textPictures.js';   // pictures in its texts

const BOXES = [
  ['unfinished', "What's half finished", 'e.g. The quote for the new battery cells is waiting on the vendor'],
  ['yearly', 'What comes up every year, and when', 'e.g. September: ask the department for this year\'s budget'],
  ['contacts', 'Who to talk to outside the team', 'e.g. Who at the department answers purchasing questions, and how to reach them'],
  ['differently', "What I'd do differently", 'e.g. Start asking sponsors in June, not August'],
];

export const notesHref = (role, sub) => `#/account?notes=${encodeURIComponent(role)}${sub ? `.${sub}` : ''}`;

const read = (n) => BOXES.filter(([k]) => n[k]).map(([k, label]) => `<h4>${esc(label)}</h4><div class="rt-text">${renderRichText(n[k], { pictures: 'text' })}</div>`).join('');

export async function renderRoleNotes(el, { role: key, handed = false, rerender }) {
  const [role, sub = ''] = key.split('.');
  const d = await api.roleNotes(role, sub);
  const now = d.holders.length ? `${d.holders.join(' and ')} ${d.holders.length === 1 ? 'has' : 'have'} this role now.` : 'Nobody has this role now.';
  // someone new comes to read first: their own boxes wait behind one click
  const open = !!d.mine || !d.holds || !d.notes.length;
  const boxes = `<form id="role-note" novalidate>
      ${BOXES.map(([k, label, hint]) => `<div class="field"><label for="rn-${k}">${esc(label)}</label>
        <textarea id="rn-${k}" name="${k}" data-rich data-pictures="text" rows="3" maxlength="10000" placeholder="${esc(hint)}">${esc(d.mine?.[k] || '')}</textarea></div>`).join('')}
      <div id="rn-errors"></div>
      <div class="form-actions"><button type="submit" class="btn btn-primary">Save notes</button>${handed ? '<a class="btn" href="#/account">Not now</a>' : ''}
        ${d.mine ? `<span class="muted small">Saved ${fmtDate(d.mine.written_at)}</span>` : ''}</div>
    </form>`;
  el.innerHTML = `${takeFlash()}
    <div class="page-header"><div><h1>Notes: ${esc(d.label)}</h1>
      <p class="subtitle"><a href="#/account">Back to My account</a>${d.holds && d.notes.length ? ' · <a href="../help/#/help">Your first week</a>' : ''}</p></div></div>
    <div class="account-page">
      ${d.may_write ? `<section class="card">
        <h2>${d.holds ? 'Your notes' : 'Your notes for whoever has it now'}${d.season ? `, ${esc(d.season)}` : ''}</h2>
        <p class="muted small">${d.holds ? 'For whoever has this role after you. ' : `${esc(now)} You can finish these until ${fmtDate(d.until)}. `}Every box is optional.${d.notes.length ? ' Earlier notes stay, so only write what\'s new.' : ''}
          Only whoever has this role, now or later, and Admins can read them. <strong>No passwords here:</strong> those belong in the team's password manager.</p>
        ${open ? boxes : `<details class="ns-more"><summary>Write your own notes</summary>${boxes}</details>`}</section>` : ''}
      ${d.notes.length || !d.may_write ? `<section class="card" id="role-notes-before">
        <h2>${d.all ? (d.may_write ? 'Notes from before' : 'Everyone\'s notes') : 'Your notes'}</h2>
        ${d.may_write ? '' : `<p class="muted small">${esc(now)}</p>`}
        ${d.notes.map((n) => `<article class="role-note"><h3>${esc([n.season, n.by].filter(Boolean).join(' · '))} <span class="muted small">${fmtDate(n.at)}</span></h3>${read(n)}</article>`).join('')
          || '<p>Nobody has written notes for this role yet.</p>'}</section>` : ''}
    </div>`;

  const form = el.querySelector('#role-note');
  if (!form) return;
  let dirty = false;
  guardLeaving(form, () => dirty);
  form.addEventListener('input', () => (dirty = true));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('[type="submit"]');
    const errors = form.querySelector('#rn-errors');
    errors.innerHTML = '';
    if (!form.checkValidity()) return void (errors.innerHTML = errorBox(new Error('One box is too long: each holds 10,000 characters.')));
    button.disabled = true;
    try {
      await api.saveRoleNote(role, sub, Object.fromEntries(new FormData(form)), d.mine?.written_at);
      releaseGuard();
      setFlash('Notes saved.');
      if (handed) location.hash = '#/account';
      else await rerender();
    } catch (err) {
      errors.innerHTML = errorBox(err);
      button.disabled = false;
    }
  });
}
