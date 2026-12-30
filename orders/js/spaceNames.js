/**
 * A Space's icon (its subsystem's, in its division's color) and name, for a list outside Workbench: a person's work, New season, the Inbox.
 * Inside Workbench it is spaceName and spaceLink in views/projects/kit.js.
 */
import { esc } from './ui.js';
import { supabase } from './supabase.js';
import { loadDivisionColors, subsystemTile } from '../../shared/look.js';

/** The HTML for these Spaces ({ id, name }), as a function of one of them. What can't be read keeps the icon its name asks for. */
export async function spaceNames(spaces) {
  const read = (q) => Promise.resolve(q).then(({ data }) => data || [], () => []);
  const ids = [...new Set(spaces.map((s) => s.id))];
  const [rows, subs] = ids.length ? await Promise.all([read(supabase.from('pm_projects').select('id, subsystem_id, division_id').in('id', ids)),
    read(supabase.from('org_subsystems').select('id, name, icon, division_id')), loadDivisionColors(supabase)]) : [[], []];
  return (s) => {
    const p = rows.find((x) => x.id === s?.id);
    return s ? `<span class="os-space">${subsystemTile(subs.find((x) => x.id === p?.subsystem_id) || { name: s.name, division_id: p?.division_id }, { size: 'sm' })}<span>${esc(s.name)}</span></span>` : '';
  };
}
