/**
 * Where pictures in texts are kept (migrations 161 and 164), for textPictures.js. `of` says whose text it is:
 *   'item:<id>', 'space:<id>'   Workbench: the picture is one of the item's (or Space's) attachments
 *   'text'                      every other app: it waits as mine until its text is saved, then belongs to that text (os_text_pictures)
 * The path has the picture's id, so sending it again after a lost connection is still one.
 */
import { supabase } from './supabase.js';
import { auth } from './auth.js';

const files = () => supabase.storage.from('attachments');
function unwrap({ data, error }) {
  if (error) throw new Error(error.message || 'Something went wrong.');
  return data;
}
const ending = (file) => ({ 'image/jpeg': 'jpg' })[file.type] || file.type.split('/')[1];

export async function addPicture(of, id, file) {
  const [kind, owner = auth.user?.id] = of.split(':');
  const path = `${{ item: 'picture', space: 'space', text: 'mine' }[kind]}/${owner}/${id}.${ending(file)}`;
  const up = await files().upload(path, file, { contentType: file.type, upsert: false });
  if (up.error && !/exists/i.test(up.error.message)) throw new Error(/security|unauthorized/i.test(up.error.message) ? 'You can\'t add pictures here.' : up.error.message);
  if (kind !== 'text') return unwrap(await supabase.rpc('pm_add_picture', { p_kind: kind, p_owner: owner, p_picture: id, p_path: path, p_file_name: file.name, p_size: file.size, p_mime: file.type }));
  unwrap(await supabase.rpc('os_add_picture', { p_picture: id, p_path: path, p_file_name: file.name, p_size: file.size, p_mime: file.type }));
  tidy();
}

let tidied = false;
/** Once a visit, after adding one: my pictures nothing has used for 30 days go. */
async function tidy() {
  if (tidied) return;
  tidied = true;
  try {
    const paths = unwrap(await supabase.rpc('os_unused_pictures'));
    if (paths?.length) await files().remove(paths);
  } catch { /* next time */ }
}

const LINK_LASTS = 50 * 60 * 1000;   // signed for an hour
const signedNow = new Map();         // path → { href, at }
/** Addresses for files by their paths, in one question: Map(path → address). One asked for again soon keeps its address, so nothing loads twice. */
export async function signedLinks(paths) {
  const ask = [...new Set(paths)].filter((p) => !(Date.now() - signedNow.get(p)?.at < LINK_LASTS));
  if (ask.length) for (const s of unwrap(await files().createSignedUrls(ask, 3600))) if (s.signedUrl) signedNow.set(s.path, { href: s.signedUrl, at: Date.now() });
  return new Map(paths.map((p) => [p, signedNow.get(p)?.href || '']));
}

/** Where to load pictures from, for an hour: [[of, picture], …] → Map('of picture' → address). The text's own first; else one kept elsewhere that I can open. */
export async function pictureLinks(list) {
  const ids = (some) => [...new Set(some.map(([, id]) => id))];
  const got = [];
  const work = ids(list.filter(([of]) => of !== 'text'));
  for (let n = 0; n < work.length; n += 100) got.push(...unwrap(await supabase.from('attachments').select('picture, path, pm_item_id, pm_project_id').in('picture', work.slice(n, n + 100)).order('created_at')));
  const rest = ids(list).filter((id) => !got.some((a) => a.picture === id));
  for (let n = 0; n < rest.length; n += 100) got.push(...unwrap(await supabase.rpc('os_picture_paths', { p_pictures: rest.slice(n, n + 100) })));
  if (!got.length) return new Map();
  const signed = await files().createSignedUrls([...new Set(got.map((a) => a.path))], 3600);
  if (signed.error) throw new Error(signed.error.message);
  const href = new Map(signed.data.map((s) => [s.path, s.signedUrl]));
  return new Map(list.map(([of, id]) => {
    const all = got.filter((a) => a.picture === id);
    return [`${of} ${id}`, href.get((all.find((a) => (a.pm_item_id || a.pm_project_id) === of.split(':')[1]) || all[0])?.path) || ''];
  }));
}
