/**
 * Watching, the same on every record page (migration 081, plumbing part 2). One panel for requests, sponsor cards
 * and Workbench items: who's watching (faces, each a link to their page), Watch / Unwatch for me, and, for people
 * allowed to, "+ Add" to add or remove other people with the searchable people picker. Each app keeps its own table
 * and its own messages; the database (os_watch_info / os_watch) decides who may do what.
 */
import { supabase } from './supabase.js';
import { auth } from './auth.js';
import { esc, initials, isDeleted } from './ui.js';
import { openPicker } from './views/projects/pick.js';
import { personHref } from './views/people.js';

function unwrap({ data, error }) {
  if (error) throw new Error(error.message || 'Something went wrong.');
  return data;
}

export const watchInfo = async (kind, id) => unwrap(await supabase.rpc('os_watch_info', { p_kind: kind, p_id: id }));
export const setWatch = async (kind, id, userId, on) => unwrap(await supabase.rpc('os_watch', { p_kind: kind, p_id: id, p_user: userId, p_on: on }));

let peopleCache = null;
const everyone = () => (peopleCache ||= supabase.from('profiles').select('id, full_name, email').order('full_name').then(unwrap).then((all) => all.filter((p) => !isDeleted(p)))
  .catch((e) => ((peopleCache = null), Promise.reject(e))));

/**
 * Fill `box` with the Watching panel. kind: 'request' | 'sponsor' | 'item'. `hint` says what watchers are told
 * (shown on the Watch button). `onChange` runs after a change, for pages that show watchers elsewhere too.
 * Shows nothing if the person can't see who's watching (or before migration 081).
 */
export async function watchPanel(box, { kind, id, hint = '', onChange = null } = {}) {
  if (!box) return;
  let info;
  try {
    info = await watchInfo(kind, id);
  } catch {
    box.innerHTML = '';
    return;
  }
  if (!box.isConnected) return;
  const draw = (error = '') => {
    const faces = info.watchers.map((w) => `<a class="os-avatar os-watch-face${w.id === auth.user?.id ? ' is-me' : ''}" href="${esc(personHref(w.id))}" title="${esc(w.name)}" aria-label="${esc(w.name)}">${esc(initials(w.name))}</a>`).join('');
    box.innerHTML = `<section class="os-rel os-watch" aria-label="Watching">
        <div class="os-rel-head"><h2 class="os-label">Watching${info.watchers.length ? ` <span class="os-count-n">${info.watchers.length}</span>` : ''}</h2>
          ${info.can_manage ? '<button type="button" class="link-btn os-rel-add" data-watch-add aria-haspopup="dialog">+ Add</button>' : ''}</div>
        <div class="os-watch-row">${faces || '<span class="muted small">Nobody yet.</span>'}
          <button type="button" class="btn btn-sm os-watch-btn" data-watch-me aria-pressed="${info.me}"${hint ? ` title="${esc(hint)}"` : ''}>${info.me ? 'Unwatch' : 'Watch'}</button></div>
        ${error ? `<p class="error-text small" role="alert">${esc(error)}</p>` : ''}
      </section>`;
  };
  const change = async (userId, on) => {
    try {
      await setWatch(kind, id, userId, on);
      info = await watchInfo(kind, id);
      draw();
      onChange?.(info);
    } catch (err) {
      draw(err.message);
    }
  };
  draw();
  box.addEventListener('click', async (e) => {
    if (e.target.closest('[data-watch-me]')) {
      e.target.closest('[data-watch-me]').disabled = true;
      return change(auth.user.id, !info.me);
    }
    const add = e.target.closest('[data-watch-add]');
    if (!add) return;
    let people;
    try {
      people = await everyone();
    } catch (err) {
      return draw(err.message);
    }
    const on = new Set(info.watchers.map((w) => w.id));
    const name = (p) => p.full_name || p.email;
    const options = [...people].sort((a, b) => Number(on.has(b.id)) - Number(on.has(a.id)) || name(a).localeCompare(name(b)))
      .map((p) => ({ value: p.id, label: name(p), hint: on.has(p.id) ? 'watching · pick to remove' : '',
        html: `<span class="pm-avatar" aria-hidden="true">${esc(initials(name(p)))}</span> ${esc(name(p))}${on.has(p.id) ? ' <span class="muted">✓</span>' : ''}`,
        group: on.has(p.id) ? 'Watching' : 'Add someone' }));
    const picked = await openPicker(add, { label: 'Add or remove watchers', options, search: true, placeholder: 'Find a person', width: 280 });
    if (picked) await change(picked, !on.has(picked));
  });
}
