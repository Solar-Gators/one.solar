/**
 * The SharePoint file index (087–090): names, folders and links of the files in the team's SharePoint
 * Documents library, kept up to date by the private sync. Files stay in SharePoint; one.solar only reads the
 * index, links to the original, and (on a laptop) shows SharePoint's own embedded preview.
 *
 * Members read the index (files in hidden channels are left out by the database). Files that were deleted
 * or that a re-scan no longer finds ("gone") are never shown.
 */
import { supabase } from './supabase.js';
import { nameHasKey } from './sharepointLinks.js';

export { nameHasKey, uidOf, siteOf, previewUrl, channelFolderUrl, whereIn, roomForPreview } from './sharepointLinks.js';

export const LIBRARY = 'Documents';
const COLS = 'item_id, name, ext, folder_path, link, uid, channel, modified_at';

const unwrap = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data || [];
};
/** For ilike: the person's text matched literally. */
const like = (s) => `%${String(s).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const files = () => supabase.from('sharepoint_files').select(COLS).eq('library', LIBRARY).eq('is_folder', false).neq('last_change', 'deleted').neq('last_change', 'gone');

export const sp = {
  /** Files whose name has the item key: linked to that item on their own. */
  async filesForKey(key) {
    if (!key) return [];
    const rows = unwrap(await files().ilike('name', like(key)).order('modified_at', { ascending: false, nullsFirst: false }).limit(50));
    return rows.filter((f) => nameHasKey(f.name, key));
  },
  /** Search by name; `channels` limits it (null: every channel). */
  async search(q, { channels = null, limit = 30 } = {}) {
    let req = files();
    if (q && q.trim()) req = req.ilike('name', like(q.trim()));
    if (channels) {
      if (!channels.length) return [];
      req = req.in('channel', channels);
    }
    return unwrap(await req.order('modified_at', { ascending: false, nullsFirst: false }).limit(limit));
  },
  /** How many files a channel has. */
  async count(channel) {
    const { count, error } = await supabase.from('sharepoint_files').select('item_id', { count: 'exact', head: true })
      .eq('library', LIBRARY).eq('channel', channel).eq('is_folder', false).neq('last_change', 'deleted').neq('last_change', 'gone');
    if (error) throw new Error(error.message);
    return count || 0;
  },
  /** The index's files with these links (to find a pasted document's preview). */
  async byLinks(links) {
    const clean = [...new Set(links.filter(Boolean))].slice(0, 50);
    return clean.length ? unwrap(await files().in('link', clean)) : [];
  },
  channels: async () => unwrap(await supabase.from('sharepoint_channels').select('*').eq('library', LIBRARY).order('folder')),
  /** The channels a Space's files come from: its subsystem's, or (a division-wide space) its division's. */
  async channelsFor(project) {
    if (!project?.subsystem_id && !project?.division_id) return [];
    let req = supabase.from('sharepoint_channels').select('folder').eq('library', LIBRARY).eq('hidden', false);
    req = project.subsystem_id ? req.eq('subsystem_id', project.subsystem_id) : req.eq('division_id', project.division_id).is('subsystem_id', null);
    return unwrap(await req.order('folder')).map((c) => c.folder);
  },
  setChannel: async (folder, { division = null, subsystem = null, hidden = false }) => {
    const { error } = await supabase.rpc('sharepoint_channel_set', { p_library: LIBRARY, p_folder: folder, p_division: division, p_subsystem: subsystem, p_hidden: hidden });
    if (error) throw new Error(error.message);
  },
};
