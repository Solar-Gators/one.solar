/**
 * Pictures for logos (Admin → Logos and icons, and the window that changes one): making a chosen file small, reading list.csv, and
 * saying what adding many at once will do before anything is changed. The drawing is in orders/js/views/adminLogos.js.
 */
import { LOGO_ICONS, logoKey } from './logos.js';

const SIZE = 128;            // twice the biggest tile
const MOST = 40_000;         // bytes; the database takes 60,000
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** A chosen, dropped or pasted file → { src: 'data:image/…' } made small enough, or { problem }. */
export async function logoPicture(file) {
  const not = { problem: `"${file.name || 'That file'}" isn't a PNG, JPG or WebP picture.` };
  if (!PICTURE_TYPES.includes(file.type)) return not;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return not;
  const k = Math.min(1, SIZE / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bitmap.width * k)), height: Math.max(1, Math.round(bitmap.height * k)) });
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const png = canvas.toDataURL('image/png');   // keeps what is see-through
  const small = [png, canvas.toDataURL('image/webp', 0.9)].find((s) => s.length * 0.75 <= MOST) || canvas.toDataURL('image/webp', 0.7);
  return { src: small };
}

/** Text with commas → rows of cells; "…" around a cell with a comma, "" for a quote in it. */
function cells(text) {
  const rows = [[]];
  let cell = '', quoted = false;
  const s = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const end = () => (rows.at(-1).push(cell.trim()), (cell = ''));
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) c === '"' ? (s[i + 1] === '"' ? (cell += '"', i++) : (quoted = false)) : (cell += c);
    else if (c === '"' && !cell.trim()) (cell = ''), (quoted = true);
    else if (c === ',') end();
    else if (c === '\n') end(), rows.push([]);
    else cell += c;
  }
  end();
  return rows.filter((r) => r.some(Boolean));
}
const several = (s) => (s || '').split(';').map((x) => x.trim()).filter(Boolean);
/** list.csv → [{ name, file, icon, also, kinds, dark, letters, color }]. Its first line names the columns: name,file,icon,also,kind,dark,letters,color, in any order. */
export function readRows(text) {
  const [head = [], ...rows] = cells(text);
  const at = Object.fromEntries(head.map((h, i) => [h.toLowerCase(), i]));
  if (at.name === undefined || (at.file === undefined && at.icon === undefined)) throw new Error('The first line of the list has to name its columns: name,file,icon,also,kind,dark,letters,color');
  const of = (r, col) => r[at[col]] || '';
  return rows.map((r) => ({ name: of(r, 'name'), file: of(r, 'file'), icon: of(r, 'icon').toLowerCase(), also: several(of(r, 'also')),
    kinds: several(of(r, 'kind')).map((k) => k.toLowerCase()), dark: /^(yes|y|true|1|x)$/i.test(of(r, 'dark')), letters: of(r, 'letters'), color: of(r, 'color').toLowerCase() }));
}

/**
 * What adding a list would do. files: the names of the chosen pictures. now: the Admin list as it is (os_logo_all).
 * → { rows: [{ …row, look, does: new | change | same | problem, why, was }], spare: pictures no line mentions }
 */
export function planImport(list, files, now) {
  const have = new Map(files.map((f) => [f.toLowerCase(), f]));
  const logos = new Map(now.logos.flatMap((l) => [l.name, ...l.also].map((n) => [logoKey(n), l])));
  const bare = new Map(now.none.map((x) => [logoKey(x.name), x]));
  const used = new Set();   // every spelling in this list so far
  const rows = list.map((r) => {
    const keys = [...new Set([r.name, ...r.also].map(logoKey))];
    const was = logos.get(logoKey(r.name));
    const twice = keys.some((k) => used.has(k)), other = keys.map((k) => logos.get(k)).find((l) => l && l !== was);
    const look = r.file ? 'picture' : r.icon ? 'icon' : 'letters';
    const why = !r.name ? 'No name.' : twice ? 'This name is in the list twice.' : other ? `One of its names belongs to ${other.name}.`
      : r.file ? (!have.has(r.file.toLowerCase()) ? `${r.file} isn't among the files you chose.` : '')
        : look === 'letters' ? (!r.letters && !r.color ? 'No picture, no icon and no letters.' : r.letters.length > 4 ? 'Four letters at most.' : r.color && !/^#[0-9a-f]{6}$/.test(r.color) ? `"${r.color}" isn't a color like #0021a5.` : '')
          : !LOGO_ICONS.some(([i]) => i === r.icon) ? `There is no icon called "${r.icon}".` : '';
    if (!why) keys.forEach((k) => used.add(k));
    const kinds = r.kinds.length ? r.kinds : was || bare.get(logoKey(r.name))?.kinds || ['vendor'];
    // what was joined by hand stays joined
    const also = [...r.also, ...(was?.also || []).filter((a) => !keys.includes(logoKey(a)))];
    const same = was && look !== 'picture' && was.look === look && was.icon === r.icon && (was.letters || '') === r.letters && (was.color || '') === r.color && also.length === was.also.length;
    return { ...r, also, kinds: Array.isArray(kinds) ? kinds : [], file: have.get(r.file.toLowerCase()) || r.file, look, was, why, does: why ? 'problem' : same ? 'same' : was ? 'change' : 'new' };
  });
  const named = new Set(rows.map((r) => r.file));
  return { rows, spare: files.filter((f) => !named.has(f)) };
}
