/**
 * The CE Scope Map's data access (migration 162). Everyone on the team reads it; each change is a database function that
 * checks for a Chief Engineer or an Admin, keeps the change in the history and can be taken back.
 */
import { supabase } from '../supabase.js';

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (!error) return data;
  const err = new Error(error.message || 'Something went wrong.');
  err.code = error.code || '';
  err.conflict = error.code === 'OS409';   // someone else changed it first
  throw err;
}

export const scopeApi = {
  home: () => rpc('scope_home'),
  /** Newest first, 60 at a time: older than `before`, of one topic or of everything. */
  changes: (before = null, topic = null) => rpc('scope_changes', { p_before: before, p_topic: topic }),
  /** `set`: the parts that changed. `was`: what this page showed for them before. */
  save: (kind, id, set, was) => rpc('scope_save', { p_kind: kind, p_id: id, p_set: set, p_was: was }),
  add: (body) => rpc('scope_add', { p_body: body }),
  remove: (id) => rpc('scope_remove', { p_id: id }),
  check: (id, on, version) => rpc('scope_check', { p_id: id, p_on: on, p_version: version }),
  places: (places) => rpc('scope_places', { p_places: places }),
  undo: (change, later = false) => rpc('scope_undo', { p_change: change, p_later: later }),
};
