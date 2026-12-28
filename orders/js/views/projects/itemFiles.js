/**
 * An item's "Files & links" card (134): one list for linked documents, uploaded files, links and folder paths, and one box to add any of
 * them. (The one.solar records above it are drawn by item.js, the SharePoint files below it by spFiles.js.)
 *
 *   One box:  a folder path is kept as text with "Copy path" (never a link: a browser can't open it); a one.solar link becomes a linked
 *             record; any other link a document. Files and photos are chosen, pasted or dropped anywhere on the item.
 *   Photos show as pictures. Everything can be renamed, because "IMG_2231.jpg" says nothing a month later.
 */
import { liveBox } from '../../keepTyping.js';
import { esc, fmtDate, askText } from '../../ui.js';
import { ask } from '../../../../shared/ask.js';
import { api } from '../../api.js';
import { pm } from '../../projects/api.js';
import { uploadFiles, kindText, sizeText, isImage } from '../../attachments.js';
import { readPasted, guessCategory } from '../../projects/links.js';
import { linkFromUrl } from '../../linkParse.js';
import { searchLinks, describeLinks } from '../../related.js';
import { docLink, docCategories, editDocDialog } from './docs.js';
import { attempt, toast } from './kit.js';

const nameOf = (a) => a.label || a.file_name || a.url || '';
const tools = (kind, id, name, { rename = true, remove = true } = {}) => `<span class="pm-file-tools">${rename ? `<button type="button" class="icon-btn" data-file-name="${kind}:${esc(id)}" title="Rename" aria-label="Rename ${esc(name)}">✎</button>` : ''}${
  remove ? `<button type="button" class="icon-btn" data-file-remove="${kind}:${esc(id)}" title="Remove" aria-label="Remove ${esc(name)}">✕</button>` : ''}</span>`;

/** The add box: one place to paste, and buttons for what can't be pasted. */
export const addBox = ({ mayEdit, records }) => `<form class="pm-file-add" data-file-add>
    <div class="pm-file-paste"><input type="text" name="what" data-typing="~item:what" maxlength="2000" autocomplete="off" spellcheck="false" placeholder="${mayEdit ? 'Paste a link or a folder path (C:\\…)' : 'Paste a link'}" aria-label="${mayEdit ? 'Paste a link or a folder path' : 'Paste a link'}">
      <button type="submit" class="btn btn-sm">Add</button></div>
    <p class="field-error" data-file-error role="alert" hidden></p>
    <div class="pm-file-more">${mayEdit ? '<label class="btn btn-sm btn-ghost pm-file-pick">Choose a file or photo<input type="file" multiple data-file-pick></label>' : ''}
      <button type="button" class="btn btn-sm btn-ghost" data-sp-link>Find a SharePoint file</button>
      ${mayEdit && records ? '<button type="button" class="btn btn-sm btn-ghost" data-add-ref="">Link an order, part, person…</button>' : ''}</div></form>`;

/**
 * Fills [data-files] in `card`. ctx: { project, item, x, docs (links to documents), mayEdit, mayName (documents), siteUrl, again (draw the
 * page again), onCount(how many) }. → { upload(files) }
 */
export function itemFiles(card, { project, item, x, docs, mayEdit, mayName, siteUrl, again, onCount }) {
  const box = card.querySelector('[data-files]');
  const linked = docs.map((l) => ({ l, r: x.resources.find((q) => q.id === l.resource_id) })).filter(({ r }) => r);
  let files = [];

  const row = (a) => {
    const about = [a.folder ? 'Folder path' : kindText(a), sizeText(a.size), a.uploaded_by_name, fmtDate(a.created_at)].filter(Boolean).join(' · ');
    const name = nameOf(a);
    return `<li class="pm-file" data-file="${esc(a.id)}"><span class="pm-doc-icon" aria-hidden="true">${a.folder ? '📁' : a.url ? '🔗' : '📄'}</span>
      <span class="pm-file-text">${a.href ? `<a class="pm-file-name" href="${esc(a.href)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>` : `<span class="pm-file-name">${esc(name)}</span>`}
        ${a.folder ? `<code class="pm-path">${esc(a.folder)}</code>` : ''}<span class="muted small">${esc(about)}${a.href || a.folder ? '' : ' · unavailable'}</span></span>
      ${a.folder ? `<button type="button" class="btn btn-sm" data-copy-path="${esc(a.id)}">Copy path</button>` : ''}${mayEdit ? tools('file', a.id, name) : ''}</li>`;
  };
  const photo = (a) => `<li class="pm-photo" data-file="${esc(a.id)}"><a href="${esc(a.href)}" target="_blank" rel="noopener noreferrer" title="${esc(`${nameOf(a)} · ${a.uploaded_by_name || ''} · ${fmtDate(a.created_at)}`)}"><img src="${esc(a.href)}" alt="${esc(nameOf(a))}" loading="lazy"></a>
      <span class="pm-photo-foot"><span class="pm-file-name">${esc(nameOf(a))}</span>${mayEdit ? tools('file', a.id, nameOf(a)) : ''}</span></li>`;
  const draw = () => {
    const photos = files.filter(isImage);
    const rest = files.filter((a) => !isImage(a));
    box.innerHTML = (photos.length ? `<ul class="pm-photos">${photos.map(photo).join('')}</ul>` : '')
      + (linked.length || rest.length ? `<ul class="pm-files">${linked.map(({ l, r }) => `<li class="pm-file"><span class="pm-file-text">${docLink(r)}</span>${tools('doc', l.id, r.title, { rename: mayName, remove: mayEdit })}</li>`).join('')}${rest.map(row).join('')}</ul>` : '');
    card.classList.toggle('has-files', files.some((a) => a.path));   // the SharePoint tip is for an item without files
    onCount(files.length + linked.length);
  };
  const refresh = async () => {
    files = (await api.listAttachments('item', item.id)) || [];
    draw();
  };
  const problem = (text = '') => {
    const p = card.querySelector('[data-file-error]');
    if (!p) return void (text && toast(text, 'bad'));
    p.textContent = text;
    p.hidden = !text;
  };

  const upload = async (list) => {
    if (!mayEdit) return void toast('Only people who can change this item can add files to it.', 'bad');
    const { done, problems } = await uploadFiles('item', item.id, list, { status: (t) => toast(t) });
    if (done) await refresh();
    if (problems.length) toast(`Not added: ${problems.join(' ')}`, 'bad');
    else if (done) toast(done === 1 ? 'Added to Files & links.' : `Added ${done} files to Files & links.`);
  };

  /** What was pasted decides what it becomes. Resolves true when it was added. */
  const addPasted = async (text) => {
    const r = readPasted(text, { siteUrl });
    if (r.type === 'no') throw new Error(r.error);
    if (!mayEdit && r.type !== 'link') throw new Error('Only people who can change this item can add that.');
    if (r.type === 'path') return void (await pm.addPath(item.id, r.path), await refresh(), toast('Folder path added.'));
    if (r.type === 'plain') return void (await api.addAttachmentLink('item', item.id, r.url), await refresh(), toast('Link added.'));
    if (r.type === 'record') {
      const p = linkFromUrl(text);
      const [hit] = p.id ? [...(((await describeLinks([{ kind: p.kind, ref_id: p.id }])).get(p.kind) || new Map()).values())]
        : (await searchLinks(p.kind, p.code)).filter((q) => String(q.code || '').toUpperCase() === p.code);
      if (!hit) throw new Error('That one.solar record doesn\'t exist, or you can\'t see it.');
      if (hit.id === item.id) throw new Error('That\'s this item.');
      await pm.addRef(item.id, p.kind, hit.id, '');
    } else {
      await pm.addResource({ project_id: project.id, item_id: item.id, subsystem_id: null, url: r.url, title: r.title, category: guessCategory(r), provider: r.provider, kind: r.kind, file_type: r.file_type });
    }
    await again();
    toast(r.type === 'link' ? `Added "${r.title}".${r.note ? ` ${r.note}` : ''}` : 'Linked.');   // the note: "this looks like an anyone-with-the-link share"
  };
  card.querySelector('[data-file-add]')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const [input, btn] = [e.target.elements.what, e.target.querySelector('[type=submit]')];
    if (btn.disabled) return;   // Enter twice adds it once
    problem();
    btn.disabled = true;
    try {
      await addPasted(input.value);
      input.value = '';
      const now = liveBox('~item:what');   // (the item was drawn again meanwhile)
      if (now) now.value = '';
    } catch (err) {
      problem(err.message);
    }
    btn.disabled = false;
  });
  card.querySelector('[data-file-pick]')?.addEventListener('change', async (e) => {
    const list = [...e.target.files];
    e.target.value = '';
    if (list.length) await upload(list);
  });

  box.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.copyPath) {
      const { folder } = files.find((a) => a.id === t.dataset.copyPath);
      try {
        await navigator.clipboard.writeText(folder);
        toast('Path copied. Paste it in the address bar of File Explorer or Finder.');
      } catch {
        askText({ title: 'Copy this path', label: 'Folder path', value: folder, ok: 'Done', readonly: true });
      }
      return;
    }
    const [kind, id] = (t.dataset.fileName || t.dataset.fileRemove || '').split(':');
    if (!id) return;
    if (kind === 'doc') {
      const { l, r } = linked.find((q) => q.l.id === id);
      if (t.dataset.fileRemove) return void ((await attempt(() => pm.removeResourceLink(l.id), 'Taken off this item. It\'s still in the Space\'s documents.')) && again());
      const cats = [...new Set([...docCategories(project), r.category].filter(Boolean))];
      return void ((await editDocDialog(r, cats)) && again());
    }
    const a = files.find((q) => q.id === id);
    if (t.dataset.fileRemove) {
      if (!(await ask({ title: `Remove "${nameOf(a)}"?`, ok: a.folder ? 'Remove path' : a.url ? 'Remove link' : 'Remove file', danger: true }))) return;
      if (await attempt(() => api.deleteAttachment(a.id).then(() => true))) await refresh();
      return;
    }
    const name = await askText({ title: 'Rename', label: 'Name', value: nameOf(a), required: false, placeholder: a.file_name || a.url || '',
      hint: a.folder ? 'The path itself stays the same.' : a.url ? 'The link itself stays the same.' : 'The file itself stays the same.' });
    if (name !== null && (await attempt(() => pm.nameFile(a.id, name === a.file_name ? '' : name).then(() => true)))) await refresh();
  });

  draw();
  refresh().catch((err) => {
    console.error(err);
    onCount(1);
    box.insertAdjacentHTML('beforeend', '<p class="muted">Files couldn\'t be loaded. Reload the page to try again.</p>');
  });
  return { upload };
}

/** Files or a photo in what's pasted or dropped; words win (Excel puts a picture next to the words it copies). */
export function filesIn(data) {
  const files = [...(data?.files || [])];
  if (!files.length || data.getData?.('text/plain')) return [];
  // a pasted screenshot is always called "image.png": say when it's from instead
  const when = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(':', '.');
  return files.map((f) => (/^image\.\w+$/.test(f.name) ? new File([f], `Photo ${when}.${f.name.split('.').pop()}`, { type: f.type }) : f));
}
