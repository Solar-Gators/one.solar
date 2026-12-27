/**
 * Workbench → an item's SharePoint Files panel, and a Space's Files tab (B, trimmed down: nothing is created or
 * edited in one.solar). Files stay in SharePoint; what's shown comes from the SharePoint index (087–090).
 *
 *   Item:  files with the item's key in their name (like "BP-42 holder BOM.xlsx") are linked on their own;
 *          others are linked with "Link file" (search the index, or paste a link). Linked files are the
 *          item's SharePoint documents (pm_resources), so they also show under the Space's Files → Links.
 *   Space: the recent files of the channel(s) mapped to its subsystem (Admin → SharePoint channels).
 *
 * On a laptop, picking a file shows SharePoint's own small preview next to the list (Word, Excel, PowerPoint
 * and PDF). On a phone the list opens files in SharePoint and says previews are on a laptop.
 */
import { esc, fmtDate, askText } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { resourceIcon, fileTypeLabel, recognise } from '../../projects/links.js';
import { sp, previewUrl, whereIn, uidOf, channelFolderUrl, roomForPreview } from '../../sharepoint.js';
import { auth } from '../../auth.js';
import { formDialog, attempt, toast } from './kit.js';
import { addDocDialog, renderDocs } from './docs.js';

/** Documents that live in SharePoint / Teams show in the Files panel instead of "Links & files". */
export const isSpDoc = (r) => !!r && ['sharepoint', 'teams'].includes(r.provider) && r.kind !== 'folder';

const APP = { docx: 'Word', doc: 'Word', xlsx: 'Excel', xlsm: 'Excel', xls: 'Excel', pptx: 'PowerPoint', ppt: 'PowerPoint' };
const openLabel = (ext) => `Open in ${APP[String(ext || '').toLowerCase()] || 'SharePoint'}`;
const ago = (iso) => {
  if (!iso) return '';
  const d = (Date.now() - new Date(iso).getTime()) / 86400000;
  if (d < 1 / 24) return 'just now';
  if (d < 1) return `${Math.round(d * 24)} h ago`;
  if (d < 2) return 'yesterday';
  if (d < 7) return `${Math.floor(d)} d ago`;
  return fmtDate(iso);
};
/**
 * The naming tip: a file with the item's key in its name links to the item on its own. Shown big where it's needed
 * most (an item with no files yet), as one line once there are files, and in the picker for next time.
 */
export async function copyKey(key) {
  try {
    await navigator.clipboard.writeText(key);
    toast(`Copied ${key}. Put it in the file's name in SharePoint.`);
  } catch {
    askText({ title: `Copy ${key}`, label: "Copy this and put it in the file's name in SharePoint", value: key, ok: 'Done', readonly: true });
  }
}
const keyChip = (key) => `<code class="sp-key">${esc(key)}</code>`;
export const bigTip = (key) => `<div class="sp-tip"><span class="sp-tip-icon" aria-hidden="true">💡</span><div>
    <strong>Link files without clicking anything:</strong> put ${keyChip(key)} in the file's name in SharePoint, like ${keyChip(`${key} holder BOM.xlsx`)}. It shows up here on its own, usually within a few minutes.
    <div class="sp-tip-actions"><button type="button" class="btn btn-sm" data-sp-copy="${esc(key)}">Copy ${esc(key)}</button></div></div></div>`;
export const lineTip = (key, text) => `<p class="sp-tip-line"><span aria-hidden="true">💡</span> ${text.replace('{key}', keyChip(key))} <button type="button" class="sp-tip-copy" data-sp-copy="${esc(key)}">Copy</button></p>`;

/** One file as the panel shows it: { key, name, ext, where, link, uid, auto, unlinkId } */
const fromIndex = (f, extra = {}) => ({ key: `f:${f.item_id}`, name: f.name, ext: f.ext, where: [f.channel, whereIn(f)].filter(Boolean).join(' / '), link: f.link, uid: f.uid, modified: f.modified_at, ...extra });

function rowHtml(f, { selected, canUnlink, phone }) {
  const icon = resourceIcon({ kind: 'file', file_type: f.ext });
  const tail = f.when ? `<span class="sp-when muted small">${esc(f.when)}</span>` : f.auto ? `<span class="sp-tag sp-tag-auto" title="Its name has this item's key">Auto</span>`
    : canUnlink && f.unlinkId ? `<button type="button" class="btn btn-sm btn-ghost" data-sp-unlink="${esc(f.unlinkId)}" aria-label="Unlink ${esc(f.name)}">✕</button>` : '';
  return `<li class="sp-row${selected ? ' is-on' : ''}">
    ${phone ? `<a class="sp-row-main" href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">` : `<button type="button" class="sp-row-main" data-sp-pick="${esc(f.key)}" aria-pressed="${selected}">`}
      <span class="sp-icon" aria-hidden="true">${icon}</span>
      <span class="sp-text"><span class="sp-name">${esc(f.name)}</span><span class="sp-where">${esc(f.where || fileTypeLabel(f.ext))}</span></span>
    ${phone ? '<span class="sp-open" aria-hidden="true">↗</span></a>' : '</button>'}
    ${tail}</li>`;
}

function previewHtml(f) {
  if (!f) return '<div class="sp-preview-empty muted">Pick a file to preview it.</div>';
  const url = previewUrl(f);
  return `<div class="sp-preview-head"><strong class="sp-name" title="${esc(f.name)}">${esc(f.name)}</strong>
      <a class="btn btn-sm" href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">${esc(openLabel(f.ext))} ↗</a></div>
    ${url ? `<iframe class="sp-frame" src="${esc(url)}" title="Preview of ${esc(f.name)}" loading="lazy" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms allow-storage-access-by-user-activation"></iframe>
      <p class="muted small">Preview from SharePoint, with your UF sign-in. If it's blank, open the file instead.</p>`
    : `<div class="sp-preview-empty muted">No preview for ${esc(fileTypeLabel(f.ext) || 'this kind of file')}. Open it in SharePoint.</div>`}`;
}

/** A list of files with (on a laptop, when `preview`) a preview next to it; without one, each file opens in SharePoint. */
function fileList(box, list, { canUnlink = false, onUnlink, empty, emptyHtml = '', after = '', preview = true }) {
  const phone = !preview || !roomForPreview();
  let picked = phone ? null : list[0]?.key || null;
  const draw = () => {
    const sel = list.find((f) => f.key === picked) || null;
    box.innerHTML = list.length
      ? `<div class="sp-split${phone ? ' is-phone' : ''}"><ul class="sp-list">${list.map((f) => rowHtml(f, { selected: f.key === picked, canUnlink, phone })).join('')}</ul>
        ${phone ? '' : `<div class="sp-preview" aria-live="polite">${previewHtml(sel)}</div>`}</div>
        ${after}
        ${phone && preview ? '<p class="sp-phone-note muted small"><span aria-hidden="true">💻</span> Previews show on a laptop. Tap a file to open it in SharePoint.</p>' : ''}`
      : emptyHtml || `<p class="muted">${empty}</p>`;
  };
  box.onclick = async (e) => {
    const pick = e.target.closest('[data-sp-pick]');
    if (pick) {
      if (pick.dataset.spPick === picked) return;
      picked = pick.dataset.spPick;
      return draw();
    }
    const copy = e.target.closest('[data-sp-copy]');
    if (copy) return void copyKey(copy.dataset.spCopy);
    const un = e.target.closest('[data-sp-unlink]');
    if (un && onUnlink) onUnlink(un.dataset.spUnlink);
  };
  draw();
}

/**
 * The item's Files panel. ctx: { b, project, item, x (item extras: links, resources), mayLink, siteUrl, onChange }.
 */
export async function renderItemFiles(card, ctx) {
  const { b, project, item, x, mayLink, onChange } = ctx;
  const body = card.querySelector('[data-sp-body]');
  const countEl = card.querySelector('[data-sp-count]');
  const linkedDocs = x.links.map((l) => ({ l, r: x.resources.find((q) => q.id === l.resource_id) })).filter(({ r }) => isSpDoc(r));
  let auto = [];
  let known = [];
  try {
    [auto, known] = await Promise.all([sp.filesForKey(item.key), sp.byLinks(linkedDocs.map(({ r }) => r.url))]);
  } catch {
    body.innerHTML = '<p class="muted">SharePoint files couldn\'t be loaded.</p>';
    return;
  }
  const byLink = new Map(known.map((f) => [f.link, f]));
  const linked = linkedDocs.map(({ l, r }) => {
    const f = byLink.get(r.url);
    return f ? fromIndex(f, { key: `l:${l.id}`, unlinkId: l.id })
      : { key: `l:${l.id}`, name: r.title, ext: r.file_type, where: 'Linked from SharePoint', link: r.url, uid: uidOf(r.url), unlinkId: l.id };
  });
  const seen = new Set(linked.map((f) => f.link));
  const list = [...auto.filter((f) => !seen.has(f.link)).map((f) => fromIndex(f, { auto: true })), ...linked];
  if (countEl) countEl.textContent = list.length ? String(list.length) : '';
  fileList(body, list, {
    canUnlink: mayLink,
    emptyHtml: bigTip(item.key),
    after: lineTip(item.key, 'Name a file with {key} and it links here on its own.'),
    onUnlink: async (id) => (await attempt(() => pm.removeResourceLink(id), 'Unlinked. The file is still in SharePoint.')) && onChange(),
  });
  card.querySelector('[data-sp-link]')?.addEventListener('click', async () => {
    const changed = await linkFileDialog(b, project, item, ctx.siteUrl);
    if (changed) onChange();
  });
}

/** "Link a SharePoint file": search the index (this Space's channel first), link one, or paste a link. */
async function linkFileDialog(b, project, item, siteUrl) {
  const mine = await sp.channelsFor(project).catch(() => []);
  let scope = mine.length ? 'space' : 'all';
  let changed = false;
  let paste = false;
  await formDialog({
    title: 'Link a SharePoint file', submit: '',
    body: `<div class="field"><label for="sp-q" class="sr-only">Search</label><input id="sp-q" name="q" type="search" placeholder="Search file names" autocomplete="off"></div>
      ${mine.length ? `<div class="pm-seg sp-scope" role="tablist" aria-label="Where to look"><button type="button" role="tab" data-sp-scope="space">This space's channel</button><button type="button" role="tab" data-sp-scope="all">All channels</button></div>` : ''}
      <ul class="sp-list sp-pick" data-sp-results aria-live="polite"></ul>
      <p class="sp-paste">Can't find it? <button type="button" class="btn btn-sm btn-ghost" data-sp-paste>Paste a SharePoint link</button></p>
      ${lineTip(item.key, "Next time: put {key} in the file name and you won't need this.")}`,
    onOpen(form, dialog) {
      const out = form.querySelector('[data-sp-results]');
      let rows = [];
      let n = 0;
      const run = async () => {
        const mine2 = ++n;
        form.querySelectorAll('[data-sp-scope]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.spScope === scope)));
        try {
          rows = await sp.search(form.elements.q.value, { channels: scope === 'space' ? mine : null, limit: 25 });
        } catch (err) {
          rows = [];
          toast(err.message, 'bad');
        }
        if (mine2 !== n) return;
        out.innerHTML = rows.length ? rows.map((f) => `<li class="sp-row"><span class="sp-row-main"><span class="sp-icon" aria-hidden="true">${resourceIcon({ kind: 'file', file_type: f.ext })}</span>
            <span class="sp-text"><span class="sp-name">${esc(f.name)}</span><span class="sp-where">${esc([f.channel, whereIn(f)].filter(Boolean).join(' / '))}${f.modified_at ? ` · edited ${esc(ago(f.modified_at))}` : ''}</span></span></span>
            <button type="button" class="btn btn-sm" data-sp-add="${esc(f.item_id)}">Link</button></li>`).join('')
          : `<li class="muted sp-none">${form.elements.q.value.trim() ? 'No file has that in its name' : 'No files'}${scope === 'space' ? ' in this space\'s channel. Try All channels.' : '.'}</li>`;
      };
      let t;
      form.elements.q.oninput = () => (clearTimeout(t), (t = setTimeout(run, 200)));
      form.elements.q.onkeydown = (e) => e.key === 'Enter' && (e.preventDefault(), form.querySelector('[data-sp-add]')?.click());
      form.addEventListener('click', async (e) => {
        const s = e.target.closest('[data-sp-scope]');
        if (s) return void ((scope = s.dataset.spScope), run());
        const cp = e.target.closest('[data-sp-copy]');
        if (cp) return void copyKey(cp.dataset.spCopy);
        if (e.target.closest('[data-sp-paste]')) return void ((paste = true), dialog.close());
        const add = e.target.closest('[data-sp-add]');
        if (!add) return;
        const f = rows.find((r) => r.item_id === add.dataset.spAdd);
        const r = recognise(f.link, { siteUrl });
        add.disabled = true;
        const ok = await attempt(() => pm.addResource({ project_id: project.id, item_id: item.id, subsystem_id: null, url: f.link, title: f.name.replace(/\.[^.]{1,12}$/, ''),
          category: '', provider: 'sharepoint', kind: 'file', file_type: (f.ext || (r.ok ? r.file_type : '') || '').toLowerCase() }), `Linked ${f.name}.`);
        if (ok) {
          changed = true;
          dialog.close();
        } else add.disabled = false;
      });
      run();
    },
  });
  if (paste) changed = !!(await addDocDialog(b, project, { projectId: project.id, itemId: item.id }, { siteUrl })) || changed;
  return changed;
}

/** A Space's Files tab: the recent files of its channel(s), a search, and a button to the folder in SharePoint. */
export async function renderSpaceFiles(el, scope) {
  const { project } = scope;
  el.innerHTML = '<p class="muted">Loading files…</p>';
  let channels;
  try {
    channels = await sp.channelsFor(project);
  } catch {
    el.innerHTML = '<section class="card"><p class="muted">SharePoint files couldn\'t be loaded.</p></section>';
    return;
  }
  if (!channels.length) {
    // no channel: the links are what there is, so show them right here
    el.innerHTML = `<section class="card pm-nochannel"><p><strong>No SharePoint channel for this space yet.</strong></p>
      <p>Once ${project.subsystem_id ? 'this subsystem' : 'this division'}'s Teams channel is linked, its files show here by themselves. ${auth.can('site.admin') ? '<a href="../admin/#/admin/sharepoint">Link it in Admin</a>.' : 'Ask a site admin to link it.'} Until then, keep links to them here.</p></section><div data-links></div>`;
    return renderDocs(el.querySelector('[data-links]'), scope);
  }
  const [counts, sample] = await Promise.all([Promise.all(channels.map((c) => sp.count(c).catch(() => null))), sp.search('', { channels, limit: 1 }).catch(() => [])]);
  const total = counts.includes(null) ? null : counts.reduce((a, c) => a + c, 0);   // null: it couldn't be counted
  const one = channels.length === 1;
  const folder = one ? channelFolderUrl(channels[0], sample[0]?.link) : null;
  el.innerHTML = `<section class="card sp-files-tab">
    <div class="sp-head"><span class="muted"><span aria-hidden="true">📁</span> ${esc(channels.join(', '))}${total === null ? '' : ` · ${total.toLocaleString()} file${total === 1 ? '' : 's'}`}</span>
      ${folder ? `<a class="btn btn-sm" href="${esc(folder)}" target="_blank" rel="noopener noreferrer">Open channel folder ↗</a>` : ''}</div>
    <input type="search" data-sp-q placeholder="Search this channel's files" aria-label="Search this channel's files">
    <div data-sp-body></div>
    <p class="hint">The ${one ? 'channel\'s' : 'channels\''} most recently edited files, from SharePoint. Files open there with your UF sign-in; one.solar doesn't copy them.</p></section>`;
  const body = el.querySelector('[data-sp-body]');
  let n = 0;
  const load = async () => {
    const mine = ++n;
    const q = el.querySelector('[data-sp-q]').value;
    const rows = await sp.search(q, { channels, limit: 40 }).catch(() => null);
    if (mine !== n) return;
    if (!rows) return void (body.innerHTML = '<p class="muted">Files couldn\'t be loaded.</p>');
    // as in the mockup: where it sits, which item its name links it to, and when it was last edited
    const keyRe = new RegExp(`(?:^|[^A-Za-z0-9])(${project.key.replace(/[^A-Za-z0-9]/g, '')}-[0-9]+)(?![0-9])`, 'i');
    fileList(body, rows.map((f) => {
      const k = keyRe.exec(f.name || '')?.[1]?.toUpperCase();
      return { ...fromIndex(f), where: [one ? '' : f.channel, whereIn(f), k ? `linked to ${k}` : ''].filter(Boolean).join(' · '), when: ago(f.modified_at) };
    }), { preview: false, empty: q.trim() ? 'No file in this channel has that in its name.' : 'No files yet.' });
  };
  let t;
  el.querySelector('[data-sp-q]').oninput = () => (clearTimeout(t), (t = setTimeout(load, 250)));
  load();
}
