/**
 * PLM Vault's data access (migration 128). Everyone on the team reads the folders; every change is a database function that
 * checks the person leads that subsystem (or is a Chief Engineer of its division, or an Admin).
 */
import { supabase } from '../supabase.js';
import { allPages } from '../api.js';

function unwrap({ data, error }) {
  if (!error) return data;
  const err = new Error(error.message || 'Something went wrong.');
  err.code = error.code || '';
  err.conflict = error.code === 'OS409'; // someone else changed it first
  throw err;
}
const rpc = async (name, args) => unwrap(await supabase.rpc(name, args));

export const vaultApi = {
  home: () => rpc('vault_home'),
  nodes: async () => unwrap(await allPages(() => supabase.from('vault_nodes').select('*').is('archived_at', null).order('sort').order('id'))),
  removed: async () => unwrap(await supabase.from('vault_nodes').select('*').not('archived_at', 'is', null).order('archived_at', { ascending: false }).limit(100)),
  addProject: ({ sub, car, name, folders, phases, copy }) =>
    rpc('vault_add_project', { p_sub: sub, p_program: car || null, p_name: name, p_folders: folders, p_phases: phases, p_copy: copy || null }),
  addFolders: (parent, names) => rpc('vault_add_folders', { p_parent: parent, p_names: names }),
  addFile: (parent, name, file) => rpc('vault_add_file', { p_parent: parent, p_name: name, p_file: file }),
  change: (node, name, file = null) => rpc('vault_change', { p_id: node.id, p_version: node.version, p_name: name, p_file: file }),
  setPhases: (node, phases, now) => rpc('vault_set_phases', { p_project: node.id, p_version: node.version, p_phases: phases, p_now: now }),
  move: (id, to) => rpc('vault_move', { p_id: id, p_to: to }),
  shift: (id, up) => rpc('vault_shift', { p_id: id, p_up: up }),
  remove: (id) => rpc('vault_remove', { p_id: id }),
  putBack: (id) => rpc('vault_put_back', { p_id: id }),
  saveView: (prefs) => rpc('vault_save_view', { p_prefs: prefs }),
};
