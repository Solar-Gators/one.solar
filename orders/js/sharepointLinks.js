/**
 * SharePoint links and names, worked out from a file's own link (nothing is fetched). No database here, so
 * tests/sharepointLinks.test.mjs runs it in Node.
 */

/** True when `name` has the item key (like BP-42) as a whole word: BP-42 matches "BP-42 BOM.xlsx", not "BP-420". */
export function nameHasKey(name, key) {
  if (!name || !key) return false;
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9])${k}([^0-9]|$)`, 'i').test(name);
}

/* ---- links into SharePoint (built from a file's own link; nothing is fetched) ---- */

const SP_HOST = 'https://uflorida.sharepoint.com';

/** The file's SharePoint id (UniqueId) from its link: ?d=w<32 hex> or sourcedoc={…}. Same rule as sharepoint_uid_of(). */
export function uidOf(url) {
  const s = String(url || '');
  let m = /[?&]d=w([0-9a-f]{32})(?:&|$)/i.exec(s);
  if (m) return m[1].toLowerCase().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  m = /sourcedoc=(?:%7B|\{)([0-9a-f-]{36})(?:%7D|\})/i.exec(s);
  return m ? m[1].toLowerCase() : null;
}
/** The site a link is on, like https://uflorida.sharepoint.com/teams/SolarGators (sharing links too). */
export function siteOf(url) {
  const s = String(url || '');
  if (!s.startsWith(`${SP_HOST}/`)) return null;
  const m = /^\/(?::[a-z]:\/[a-z]\/)?(teams|sites)\/([^/?#]+)/i.exec(s.slice(SP_HOST.length));
  return m ? `${SP_HOST}/${m[1]}/${m[2]}` : null;
}

const OFFICE = ['docx', 'doc', 'xlsx', 'xlsm', 'xls', 'pptx', 'ppt'];
/**
 * SharePoint's own embeddable view of a file, or null when it has none (CAD, archives…). Word, Excel and
 * PowerPoint use Doc.aspx?action=embedview; PDFs use embed.aspx. Both open with the viewer's own UF sign-in.
 */
export function previewUrl({ link, uid, ext }) {
  const site = siteOf(link);
  const id = uid || uidOf(link);
  const t = String(ext || '').toLowerCase();
  if (!site || !id) return null;
  if (OFFICE.includes(t)) return `${site}/_layouts/15/Doc.aspx?sourcedoc=%7B${id}%7D&action=embedview`;
  if (t === 'pdf') return `${site}/_layouts/15/embed.aspx?UniqueId=${id}`;
  return null;
}
/** The channel's folder in the Documents library (from any of its files' links). */
export function channelFolderUrl(channel, sampleLink) {
  const site = siteOf(sampleLink);
  return site && channel ? `${site}/Shared%20Documents/${encodeURIComponent(channel)}` : null;
}
/** Where a file sits inside its channel ("CAD / Old"), for a second line under its name. */
export function whereIn(f) {
  const parts = String(f.folder_path || '').split('/').filter(Boolean);
  const at = parts.indexOf(f.channel);
  return (at >= 0 ? parts.slice(at + 1) : parts.slice(1)).join(' / ');
}
/** Previews are for laptops: on a phone they're too small to use and load a lot. */
export const roomForPreview = () => window.matchMedia?.('(min-width: 900px)').matches ?? false;
