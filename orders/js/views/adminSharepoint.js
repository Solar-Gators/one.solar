/**
 * Admin → one.solar → SharePoint channels (089): which subsystem (or division) each channel folder in the
 * team's SharePoint belongs to, so a Space's Files tab shows the right files. New channels are guessed from
 * their name; an admin checks the guess here. "Hidden" keeps a channel's files out of one.solar for members.
 * Needs site.admin.
 */
import { supabase } from '../supabase.js';
import { esc, about } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { adminHeader } from './admin.js';
import { sp } from '../sharepoint.js';
import { loadError } from '../tryAgain.js';

export async function renderAdminSharepoint(el) {
  el.innerHTML = `${adminHeader('sharepoint', 'Which subsystem each SharePoint channel folder belongs to. A Space shows its subsystem\'s files under Files.')}<p class="muted">Loading…</p>`;
  let channels;
  let divisions;
  let subsystems;
  try {
    const one = (r) => {
      if (r.error) throw new Error(r.error.message);
      return r.data || [];
    };
    [channels, divisions, subsystems] = await Promise.all([
      sp.channels(),
      supabase.from('org_divisions').select('id, name, sort').is('archived_at', null).order('sort').order('name').then(one),
      supabase.from('org_subsystems').select('id, division_id, name, sort').is('archived_at', null).order('sort').order('name').then(one),
    ]);
  } catch (err) {
    el.innerHTML = `${adminHeader('sharepoint')}${loadError(err, 'the channels')}`;
    return;
  }
  const counts = await Promise.all(channels.map((c) => sp.count(c.folder).catch(() => null)));
  const divName = new Map(divisions.map((d) => [d.id, d.name]));
  const valueOf = (c) => (c.subsystem_id ? `s:${c.subsystem_id}` : c.division_id ? `d:${c.division_id}` : '');
  const options = (picked) => `<option value="">None</option>${divisions.map((d) => `<optgroup label="${esc(d.name)}">
      <option value="d:${esc(d.id)}" ${picked === `d:${d.id}` ? 'selected' : ''}>${esc(d.name)} (whole division)</option>
      ${subsystems.filter((s) => s.division_id === d.id).map((s) => `<option value="s:${esc(s.id)}" ${picked === `s:${s.id}` ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</optgroup>`).join('')}`;
  const guessedCount = channels.filter((c) => c.guessed && (c.subsystem_id || c.division_id)).length;

  el.innerHTML = `${adminHeader('sharepoint', 'Which subsystem each SharePoint channel folder belongs to. A Space shows its subsystem\'s files under Files.')}
    <section class="card">
      <h2>SharePoint channels</h2>
      ${about(`Each folder at the top of the team's SharePoint (one per Teams channel). New ones are guessed from their name${guessedCount ? `: <strong>${guessedCount} guess${guessedCount === 1 ? '' : 'es'}</strong> still to check` : ''}. <strong>Hidden</strong> keeps a channel's files out of one.solar for everyone but site admins. Changes save as you make them.`)}
      ${channels.length ? `<div class="table-wrap flat"><table class="table stack-mobile sp-channels" data-fit>
        <thead><tr><th>Channel folder</th><th>Subsystem or division</th><th class="num">Files</th><th>Hidden</th></tr></thead>
        <tbody>${channels.map((c, i) => `<tr data-folder="${esc(c.folder)}">
          <td class="cell-primary" data-label="">${esc(c.folder)} ${c.guessed && (c.subsystem_id || c.division_id) ? '<span class="chip-tone tone-amber" title="Guessed from the name. Pick the right one (or the same one) to confirm.">Guessed</span>' : ''}
            ${!c.guessed && c.updated_by_name ? `<div class="muted small">Set by ${esc(c.updated_by_name)}</div>` : ''}</td>
          <td data-label="Belongs to"><select data-sp-where aria-label="${esc(c.folder)}: subsystem or division">${options(valueOf(c))}</select>
            </td>
          <td class="num" data-label="Files">${counts[i] === null ? '—' : counts[i].toLocaleString()}</td>
          <td data-label="Hidden"><input type="checkbox" data-sp-hidden aria-label="Hide ${esc(c.folder)}" ${c.hidden ? 'checked' : ''}></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">No channels yet. They appear after the SharePoint sync has run.</p>'}
      <p class="hint">Private channels (like Chiefs and Leads) aren't synced. ${divName.size ? '' : 'Add divisions and subsystems under Divisions &amp; subsystems first.'}</p>
    </section>`;

  el.querySelectorAll('tr[data-folder]').forEach((tr) => {
    const save = async () => {
      const where = tr.querySelector('[data-sp-where]').value;
      const hidden = tr.querySelector('[data-sp-hidden]').checked;
      tr.querySelectorAll('select, input').forEach((x) => (x.disabled = true));
      try {
        await sp.setChannel(tr.dataset.folder, { division: where.startsWith('d:') ? where.slice(2) : null, subsystem: where.startsWith('s:') ? where.slice(2) : null, hidden });
        tr.querySelector('.tone-amber')?.remove();
        toast(`Saved ${tr.dataset.folder}.`);
      } catch (err) {
        toast(err.message, 'bad');
      } finally {
        tr.querySelectorAll('select, input').forEach((x) => (x.disabled = false));
      }
    };
    tr.querySelector('[data-sp-where]').onchange = save;
    tr.querySelector('[data-sp-hidden]').onchange = save;
  });
}
