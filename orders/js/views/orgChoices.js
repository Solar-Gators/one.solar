/**
 * Orders → Settings → Dropdowns & rules: the Subsystem choices (135). They are the team's subsystems (Admin → Divisions
 * & subsystems), so this box doesn't rename them: it says which ones the form offers, keeps Orders' own extra choices
 * ("Other"), and lists the choices nobody has matched to a subsystem yet. A choice is linked when its name is a live
 * subsystem's, ignoring case and spaces, as in the database (os_name_key).
 */
import { supabase } from '../supabase.js';
import { esc, errorBox } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { toast } from '../../../shared/toast.js';
import { openPicker } from './projects/pick.js';

export const nameKey = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const ok = ({ data, error }) => {
  if (error) throw error;
  return data;
};
export const loadLinks = () => supabase.rpc('orders_subsystem_links').then(ok);

/** The form's choices, sorted out: offered / not offered subsystems, Orders' own, and not linked yet. */
export function sortChoices(form, org) {
  const divs = new Map(org.divs.map((d, i) => [d.id, { ...d, i }]));
  const seen = new Set();
  const subs = org.subs.filter((s) => !s.archived_at).sort((a, b) => (divs.get(a.division_id)?.i ?? 0) - (divs.get(b.division_id)?.i ?? 0) || (a.sort ?? 0) - (b.sort ?? 0))
    .filter((s) => !seen.has(nameKey(s.name)) && seen.add(nameKey(s.name)));
  const list = form.subsystems || [];
  const own = new Set((form.ownSubsystems || []).map(nameKey));
  const extra = list.filter((c) => !seen.has(nameKey(c)));
  return {
    team: subs.map((s) => ({ id: s.id, name: s.name, division: divs.get(s.division_id)?.name || '', choice: list.find((c) => nameKey(c) === nameKey(s.name)) || '' })),
    extra, unlinked: extra.filter((c) => !own.has(nameKey(c))),
  };
}

export function subsystemChoicesHTML(f, form, org, links) {
  const { team, extra, unlinked } = sortChoices(form, org);
  const undoable = links.filter((l) => l.undo);
  return `<div class="field orgc ${f.hidden ? 'is-hidden-field' : ''}" data-orgc>
    <span class="orgc-label">${esc(f.label)} <span class="muted">(Request)</span></span>
    <p class="hint">The team's subsystems. Rename, add or archive them in <a href="${esc(appUrl('admin/'))}#/admin/org">Divisions &amp; subsystems</a>, and this list follows.</p>
    ${unlinked.length ? `<div class="alert alert-warning orgc-new"><strong>Not linked yet</strong>
      <span>These choices match no subsystem by name. Pick which one each is, or keep it as Orders' own.</span>
      <ul>${unlinked.map((c) => `<li><b>${esc(c)}</b> <span class="orgc-acts"><button type="button" class="btn btn-sm" data-link="${esc(c)}" aria-haspopup="dialog">It's a subsystem…</button>
        <button type="button" class="btn btn-sm" data-own="${esc(c)}">Keep as its own</button></span></li>`).join('')}</ul></div>` : ''}
    ${undoable.length ? `<ul class="orgc-done muted small">${undoable.map((l) => `<li>${l.kind === 'own' ? `“${esc(l.old)}” is Orders' own.` : `“${esc(l.old)}” is ${esc(l.new)} now (${l.requests} request${l.requests === 1 ? '' : 's'}).`} <button type="button" class="link-btn" data-unlink="${esc(l.id)}">Undo</button></li>`).join('')}</ul>` : ''}
    <div class="orgc-team" role="group" aria-label="Subsystems the form offers">${team.map((t) => `<label class="inline-check"><input type="checkbox" data-offer="${esc(t.choice || t.name)}" ${t.choice ? 'checked' : ''}> ${esc(t.name)}</label>`).join('')}</div>
    <label for="dd-request-subsystem" class="sub-label">Orders' own extra choices <span class="muted">(one per line)</span></label>
    <textarea id="dd-request-subsystem" data-kind="request" data-key="subsystem" rows="${Math.min(6, Math.max(2, extra.length + 1))}" placeholder="Other">${esc(extra.join('\n'))}</textarea></div>`;
}

/** What Save stores: { subsystems, ownSubsystems }. Choices keep their place; new ones go last. */
export function readChoices(box, form, lines) {
  const was = form.subsystems || [];
  const typed = lines(box.querySelector('textarea').value);
  const ticked = [...box.querySelectorAll('[data-offer]')].filter((x) => x.checked).map((x) => x.dataset.offer);
  const teamKeys = new Set([...box.querySelectorAll('[data-offer]')].map((x) => nameKey(x.dataset.offer)));
  const all = [...ticked, ...typed.filter((c) => !ticked.some((t) => nameKey(t) === nameKey(c)))];
  const keys = new Set(all.map(nameKey));
  const kept = was.filter((c) => keys.has(nameKey(c)));
  const had = new Set(was.map(nameKey));
  const own = new Set((form.ownSubsystems || []).map(nameKey));
  return {
    subsystems: [...kept, ...all.filter((c) => !kept.some((k) => nameKey(k) === nameKey(c)))],
    ownSubsystems: typed.filter((c) => !teamKeys.has(nameKey(c)) && (own.has(nameKey(c)) || !had.has(nameKey(c)))),   // typed here on purpose: its own
  };
}

/** The buttons that act at once. `changed()` says whether something else on the page isn't saved yet; `again()` reads and draws the page. */
export function bindSubsystemChoices(el, org, { changed, again }) {
  const box = el.querySelector('[data-orgc]');
  box?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-link], [data-own], [data-unlink]');
    if (!btn) return;
    if (changed()) return void toast('Save your other changes on this page first.', 'bad');
    const choice = btn.dataset.link ?? btn.dataset.own;
    const undo = async (id) => {
      try { ok(await supabase.rpc('orders_unlink_subsystem', { p_change: Number(id) })); await again(); toast('Put back.'); } catch (err) { toast(err.message, 'bad'); }
    };
    if (btn.dataset.unlink) return undo(btn.dataset.unlink);
    let sub = null;
    if (btn.dataset.link != null) {
      const id = await openPicker(btn, { label: `Which subsystem is ${choice}?`, placeholder: 'Find a subsystem', search: true, width: 300,
        options: org.divs.filter((d) => !d.archived_at).flatMap((d) => org.subs.filter((s) => s.division_id === d.id && !s.archived_at).map((s) => ({ value: s.id, label: s.name, group: d.name }))) });
      if (!id) return;
      sub = org.subById.get(id);
    }
    btn.disabled = true;
    try {
      const id = ok(await supabase.rpc('orders_link_subsystem', { p_choice: choice, p_subsystem: sub?.id || null }));
      await again();
      toast(sub ? `${choice} is ${sub.name} now, on old requests too.` : `${choice} stays Orders' own choice.`, 'ok', { undo: () => undo(id) });
    } catch (err) {
      btn.disabled = false;
      box.querySelector('.alert-error')?.remove();
      box.insertAdjacentHTML('afterbegin', errorBox(err));
    }
  });
}
