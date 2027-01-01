/**
 * one.solar "Recently deleted" (inbox/#/deleted; migration 083): everything deleted in the last 90 days that you
 * could put back, from every app, in one list (os_recently_deleted). The database decides what each person sees:
 * the Treasurer requests deleted for good (188), Sponsors and Finances editors their deleted cards and rows, event hosts their events, people who may delete in
 * a Workbench Space its items, evaluation assigners deleted evaluations. "Put back" restores it as it was.
 */
import { supabase } from '../supabase.js';
import { esc, fmtDateTime, errorBox } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { toast } from '../../../shared/toast.js';

const APP_NAMES = { orders: 'Orders', projects: 'Workbench', events: 'Events', evals: 'Solar Evals', sponsors: 'Sponsors', inventory: 'Inventory', finances: 'Finances' };

function unwrap({ data, error }) {
  if (error) throw new Error(error.message || 'Something went wrong.');
  return data;
}

/** Where a restored thing lives now (null: no page of its own). */
function pathOf(row, out) {
  if (out?.path) return out.path;
  if (row.app === 'sponsors' && out?.record_id) return `sponsors/#/sponsors/${out.record_id}`;
  if (row.app === 'finances') return 'finances/';
  if (row.app === 'evals') return 'evals/';
  return null;
}

let filter = 'all';

export async function renderOsDeleted(el, { rerender }) {
  const rows = unwrap(await supabase.rpc('os_recently_deleted', {})) || [];
  const apps = [...new Set(rows.map((r) => r.app))];
  const shown = rows.filter((r) => filter === 'all' || r.app === filter);
  const chip = (key, label, n) => `<button type="button" class="os-chip" data-filter="${esc(key)}" aria-pressed="${filter === key}">${esc(label)}${n ? ` <span class="os-chip-n">${n}</span>` : ''}</button>`;
  el.innerHTML = `
    <span hidden data-crumb="Recently deleted"></span>
    <div class="page-header"><div><h1>Recently deleted</h1>
      <p class="subtitle">What was deleted in the last 90 days that you can put back, from every app. It comes back as it was, with its history, comments and files.</p></div></div>
    ${rows.length > 1 && apps.length > 1 ? `<div class="os-inbox-filters" role="group" aria-label="Show">${chip('all', 'All', rows.length)}${apps.map((a) => chip(a, APP_NAMES[a] || a, rows.filter((r) => r.app === a).length)).join('')}</div>` : ''}
    <div data-errors></div>
    ${shown.length ? `<div class="table-wrap"><table class="table stack-mobile" data-fit>
      <thead><tr><th>What</th><th>Name</th><th>Deleted</th><th>By</th><th><span class="sr-only">Put back</span></th></tr></thead>
      <tbody>${shown.map((r) => `<tr>
        <td data-label="What"><span class="muted small">${esc(APP_NAMES[r.app] || r.app)}</span> · ${esc(r.what)}</td>
        <td data-label="Name"><strong>${esc(r.label || 'Untitled')}</strong>${r.season ? ` <span class="muted small">${esc(r.season)}</span>` : ''}${r.why ? `<div class="muted small">${esc(r.why)}</div>` : ''}</td>
        <td class="nowrap" data-label="Deleted">${esc(fmtDateTime(r.deleted_at))}</td>
        <td data-label="By">${esc(r.deleted_by_name || '—')}</td>
        <td data-label="">${r.blocked ? `<span class="muted small">${esc(r.blocked)}</span>` : `<button type="button" class="btn btn-sm" data-restore="${esc(r.source)}:${esc(r.id)}">Put back</button>`}</td>
      </tr>`).join('')}</tbody></table></div>`
      : '<div class="empty"><h2>Nothing to put back</h2><p class="muted">Nothing you could restore was deleted in the last 90 days.</p></div>'}`;

  el.onclick = async (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) {
      filter = f.dataset.filter;
      return rerender();
    }
    const btn = e.target.closest('[data-restore]');
    if (!btn) return;
    const [source, id] = btn.dataset.restore.split(':');
    const row = rows.find((r) => r.source === source && String(r.id) === id);
    btn.disabled = true;
    try {
      const out = source === 'eval'
        ? unwrap(await supabase.rpc('eval_restore', { p_deletion: id }))
        : unwrap(await supabase.rpc('restore_deleted_record', { p_id: Number(id) }));
      const path = pathOf(row, out);
      toast(`${row.label || 'It'} is back.${out?.note ? ` ${out.note}` : ''}`, 'ok', path ? { undo: () => { location.href = appUrl(path); }, undoLabel: 'Open' } : {});
      await rerender();
    } catch (err) {
      btn.disabled = false;
      el.querySelector('[data-errors]').innerHTML = errorBox(err);
    }
  };
}
