/**
 * Projects: one work item. What's expected, when it's due, who's responsible, what's holding it up, which
 * documents matter and what "done" means, then the working parts: checklist, sub-items, dependencies, linked
 * documents and one.solar records, files, comments and the full history. Which fields show, and which are required,
 * comes from the project's form layout for this kind of item. Each person can pin fields to the top of the side panel
 * and hide empty ones (kept on this device). "Copy this item" makes a new one like it.
 */
import { esc, fmtDate, fmtDateTime, askText, takeFlash, setFlash, softReads, plainText } from '../../ui.js';
import { ask } from '../../../../shared/ask.js';
import { askStuck, saveStuck } from '../../easyMoves.js';
import { pm } from '../../projects/api.js';
import { auth } from '../../auth.js';
import { isProcess, PRIORITIES, DEP_KINDS, layoutFor, moveTo, fieldLabel, findMentions, relDay, newId, saidOf } from '../../projects/core.js';
import { evalFormula } from '../../projects/formula.js';
import { checklistOf, checklistSaver, checklistsUnsaved } from '../../projects/checklist.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { needsDatabase, loadBase, loadConfig, can, header, itemHref, projectHref, personName, avatar, typeBadge, statusChip, dueChip, rich, formDialog, attempt, toast, friendly,
  fieldInput, readFields, loadParents, ie, choiceChips, infoTip, waitWords, spaceField } from './kit.js';
import { bindInline, saveField, redrawItem, makeMove } from './inline.js';
import { itemTop, dependsPicture, whereItStands, around, holdLines, stepsFact } from './itemTop.js';
import { changeRow, commentRow, foldOlder } from '../../activity.js';
import { icon } from '../../../../shared/icons.js';
import { kindTile, workKind, ring } from '../../../../shared/look.js';
import { quickAdd, bindQuickAdd } from './quick.js';
import { noteRecentItem } from './command.js';
import { openPalette } from '../../../../shared/command-palette.js';
import { itemFiles, addBox } from './itemFiles.js';
import { partNeeds } from '../../orderForItem.js';
import { filesIn } from '../../attachments.js';
import { forText, choosePictures } from '../../textPictures.js';
import { answerHtml, answerBox, answersOf, giveFiles, isAnswer } from '../../answers.js';
import { renderItemFiles, isSpDoc } from './spFiles.js';
import { linkTypes, describeLinks, searchLinks, linkOption, linkedProjectItems } from '../../related.js';
import { linkFromUrl, exactFirst } from '../../linkParse.js';
import { recentItems } from './command.js';
import { closeAfter } from '../../peek.js';
import { orderRecord } from '../../recordPage.js';
import { api } from '../../api.js';
import { enterPosts, enterHint, touchKeyboard } from '../../enterPosts.js';
import { requestCard, requestTile, fileChips, quietField, besidesPicture } from './request.js';
import { itemAlumni, showAlumniHref } from './alumni.js';
import { watchPanel } from '../../watch.js';
import { lastAt } from '../../wayBack.js';
import { typingOn, typed, saved, clearSent } from '../../keepTyping.js';
import { onceOpen } from '../../once.js';
import { bindDay } from '../../dayBox.js';

const posting = new Set();   // items whose comment is being posted
const opened = new Set();    // "<item id>:<card>": empty cards opened here, so they stay open while the page is drawn again
const startedFrom = new Map();   // "<item id> <field>": what a text said when I began to change it
const PINS_SHOWN = 3;        // pinned comments before "Show all"

export async function renderItem(el, { config, params, rerender }) {
  const missing = needsDatabase(config);
  if (missing) return void (el.innerHTML = missing);
  const [b, item] = await Promise.all([loadBase(), pm.itemByKey(params.id.toUpperCase())]);
  if (!item) {
    el.innerHTML = `<section class="card no-access"><h1>No item "${esc(params.id)}"</h1><p>It doesn't exist, or it's in a Space you can't see.</p>
      <div class="form-actions">${/^[A-Z][A-Z0-9]*-\d+$/i.test(params.id) ? `<button type="button" class="btn" data-ask-access="works:${esc(params.id)}">Ask for access</button>` : ''}<a class="btn btn-primary" href="#/projects">My work</a></div></section>`;
    return;
  }
  if (item.key !== params.id.toUpperCase()) return void (location.hash = itemHref(item.key)); // it moved projects: its new name
  const project = b.projectById.get(item.project_id);
  noteRecentItem(item);
  const checks = checklistOf(item.id, () => itemChecks(item.id));
  const checksRead = checks.mark();
  const [cfg, x] = await Promise.all([loadConfig(b, project.id), pm.itemExtras(item.id)]);
  checks.take(x.checklist, checksRead);
  const type = cfg.typeById.get(item.type_id);
  const may = (cap) => can(b, project.id, cap);
  const collab = x.people.filter((p) => p.kind === 'collab').map((p) => p.user_id);
  const watchers = x.people.filter((p) => p.kind === 'watch').map((p) => p.user_id);
  const texts = `item:${item.id}`;   // whose pictures its texts show (161)
  const mayEdit = !item.archived_at && (may('edit') || (may('create') && (item.owner_id === b.me || item.reporter_id === b.me || collab.includes(b.me))));
  const pending = x.approvals.find((a) => a.status === 'pending');
  const lastDecision = x.approvals.find((a) => a.status === 'rejected');

  // the other ends of dependencies, and linked records, read with my own access
  const others = await pm.itemsByIds([...new Set([...x.depsIn.map((d) => d.from_item), ...x.depsOut.map((d) => d.to_item), item.parent_id].filter(Boolean))]);
  const otherById = new Map(others.map((o) => [o.id, o]));
  const invIds = x.refs.filter((r) => r.kind === 'inventory').map((r) => r.ref_id);
  const load = softReads();
  // Needed further down; asked now, with the rest.
  const mayAskAlumni = !item.archived_at && (mayEdit || may('edit') || auth.can('sgaa.edit'));
  const askAlumni = mayAskAlumni ? itemAlumni(item.id) : { may: false, card: '' };
  const [live, linkKinds, stock, reserved, partsUsed, relatedFrom] = await Promise.all([
    describeLinks(x.refs),                    // 068: every linked record as it is now, from its own app
    linkTypes().catch(() => []),
    pm.inventoryByIds(invIds).catch(() => []),
    load(pm.inventoryReserved(invIds), {}, 'what other items reserved, so parts may look more available than they are'),   // 061
    invIds.length ? load(pm.partsUsed(item.id), {}, 'which parts were used for this, so more may look needed than is') : {},   // 122
    load(linkedProjectItems('item', item.id), [], 'items that link here'),   // 069: items that marked this one as related
  ]);
  const fromLive = relatedFrom.length ? (await describeLinks(relatedFrom.map((o) => ({ kind: 'item', ref_id: o.id })))).get('item') || new Map() : new Map();
  const liveChip = (d) => (d ? `${d.status ? `<span class="chip-tone tone-${esc(d.tone || 'gray')}">${esc(d.status)}</span>` : ''}${d.detail ? ` <span class="muted small">${esc(d.detail)}</span>` : ''}` : '');
  // documents in SharePoint / Teams are listed with their preview (spFiles.js); other links (GitHub, Onshape…) with the item's own files
  const otherDocs = x.links.filter((l) => !isSpDoc(x.resources.find((q) => q.id === l.resource_id)));
  const kindLabel = (kind) => esc(linkKinds.find((k) => k.key === kind)?.label || kind);
  const mayUseParts = !item.archived_at && (auth.can('inventory.use') || auth.can('inventory.manage'));
  const needsOf = (r, o) => partNeeds(item, r, { available: Number(o?.available) || 0, reserved: Number(reserved[r.ref_id]?.total) || 0, used: Number(partsUsed[r.ref_id]) || 0 });
  /** The New request form, for this item (orderForItem.js). Anybody on the team may ask for parts; who can change the item can link them to it. */
  const mayOrder = mayEdit && linkKinds.length > 0 && item.category !== 'done';
  const orderHref = (part = '') => appUrl(`orders/#/new?item=${encodeURIComponent(item.key)}${part ? `&part=${encodeURIComponent(part)}` : ''}`);
  /** 061: an Inventory part's stock for this item: what it needs, and whether what's left after other open items is enough. */
  const partLine = (r, o) => {
    if (!o) return '<span class="muted small">(open Inventory to see stock)</span>';
    const unit = esc(o.unit || '');
    const { need, used, still, others, short } = needsOf(r, o);
    return `<span class="chip-tone tone-${short > 0 ? 'red' : Number(o.available) > 0 ? 'green' : 'amber'}">${esc(Number(o.available))} ${unit} available</span>`
      + (others > 0 ? ` <span class="muted small" title="${esc((reserved[r.ref_id]?.items || []).filter((q) => q.key !== item.key).map((q) => `${q.qty} for ${q.key ? `${q.key} ${q.title}` : q.project}`).join('\n'))}">${esc(others)} reserved for other items</span>` : '')
      + (used ? ` · <span class="chip-tone tone-${still === 0 ? 'green' : 'gray'}">Used ${esc(used)}${need === null ? ` ${unit}` : ` of ${esc(need)}`}</span>` : '')
      + (still !== null && !(used && !still) ? ` · needs <strong>${esc(still)}</strong> ${used ? 'more ' : ''}${unit}${short > 0 ? ` <span class="chip-tone tone-red">short by ${esc(short)}</span>` : ''}` : '')
      + (short > 0 && mayOrder ? ` <a class="btn btn-sm" href="${esc(orderHref(r.ref_id))}" aria-label="${esc(`Order ${short} ${o.name}`)}">Order ${esc(short)}</a>` : '')
      + (mayUseParts && Number(o.available) > 0 && (item.category !== 'done' || still) ? ` <button type="button" class="btn btn-sm${still ? '' : ' btn-ghost'}" data-use-part="${esc(r.id)}" aria-label="Use ${esc(o.name)}">Use</button>` : '')
      + (mayEdit ? ` <button type="button" class="btn btn-sm btn-ghost" data-ref-qty="${esc(r.id)}" data-qty="${esc(need ?? '')}">${need === null ? 'How many?' : 'Change'}</button>` : '');
  };
  // 113: a linked order that was rejected or cancelled, while the item still needs the part; its owner is told in the Inbox too
  const lost = item.category === 'done' || item.archived_at ? [] : x.refs.filter((r) => r.kind === 'order').map((r) => live.get('order')?.get(r.ref_id)).filter((d) => ['Rejected', 'Cancelled'].includes(d?.status));

  const read = (key) => {
    if (key.startsWith('cf.')) {
      const f = cfg.fields.find((q) => q.key === key.slice(3));
      if (!f || isAnswer(f)) return null;   // 148: files have a card of their own
      const v = f.type === 'formula' ? evalFormula(f.formula, item) : item.custom?.[f.key];
      if (v === undefined || v === null || v === '') return '';
      if (f.type === 'url') return `<a href="${esc(v)}" target="_blank" rel="noopener noreferrer">${esc(v.replace(/^https?:\/\//, '').slice(0, 60))}</a>`;
      if (['user', 'multiuser'].includes(f.type)) return esc([].concat(v).map((id) => personName(b, id)).join(', '));
      if (f.type === 'longtext' || f.type === 'richtext') return `<div class="pm-rich rt-text">${rich(v, texts)}</div>`;
      if (f.type === 'datetime') return esc(fmtDateTime(v));
      if (f.type === 'date') return esc(fmtDate(v));
      if (f.type === 'currency') return esc(Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
      if (f.type === 'duration') return `${esc(v)} h`;
      if (choiceChips(f, v)) return choiceChips(f, v);
      return esc(Array.isArray(v) ? v.join(', ') : v === true ? 'Yes' : v);
    }
    switch (key) {
      case 'priority': return esc(PRIORITIES.find(([k]) => k === item.priority)?.[1] || '');
      case 'owner': return item.owner_id ? `${avatar(b, item.owner_id)} ${esc(personName(b, item.owner_id))}` : '';
      case 'collaborators': return collab.map((id) => esc(personName(b, id))).join(', ');
      case 'division': return esc(b.divisionById.get(item.division_id)?.name || '');
      case 'subsystem': return esc(b.subsystemById.get(item.subsystem_id)?.name || '');
      case 'start_date': return item.start_date ? esc(fmtDate(item.start_date)) : '';
      case 'due_date': return dueChip(item);
      case 'estimate_hours': return item.estimate_hours === null ? '' : `${Number(item.estimate_hours)} h`;
      case 'progress': return `<progress max="100" value="${Number(item.progress)}"></progress> ${Number(item.progress)}%`;
      case 'parent': return otherById.get(item.parent_id) ? `<a href="${itemHref(otherById.get(item.parent_id).key)}">${esc(otherById.get(item.parent_id).key)} · ${esc(otherById.get(item.parent_id).title)}</a>` : '';
      case 'sprint': return esc(cfg.sprints.find((s) => s.id === item.sprint_id)?.name || '');
      case 'car': return b.programs.some((g) => !g.archived_at) ? esc(b.programs.find((g) => g.id === item.program_id)?.name || '') : null;   // 074; hidden with no car cycles
      case 'labels': return (item.labels || []).map((l) => `<span class="chip">${esc(l)}</span>`).join(' ');
      case 'vehicle': return esc(item.vehicle || '');
      default: return null; // description, acceptance and blocked have their own places on the page
    }
  };
  const editLayout = layoutFor(cfg, item.type_id, 'edit');
  const baseLayout = layoutFor(cfg, item.type_id, 'view').some((s) => s.fields.length) && cfg.layouts.some((l) => l.kind === 'view')
    ? layoutFor(cfg, item.type_id, 'view') : editLayout;
  // Every field the kind's form has is on the page and changes right here; one the "view" layout leaves out goes under "More".
  const onPage = new Set(baseLayout.flatMap((s) => s.fields.map((f) => f.key)));
  const leftOut = editLayout.flatMap((s) => s.fields).filter((f) => !onPage.has(f.key) && read(f.key) !== null);
  const viewLayout = leftOut.length ? [...baseLayout, { title: 'More', fields: leftOut }] : baseLayout;
  // quick pickers (the same as in lists and boards); every other field opens its own small editor in place (editInPlace)
  const INLINE = { owner: 'owner', priority: 'priority', start_date: 'start', due_date: 'due', estimate_hours: 'estimate', progress: 'progress' };
  const formulaKey = (k) => k.startsWith('cf.') && cfg.fields.find((f) => f.key === k.slice(3))?.type === 'formula';
  const inPlace = (k) => mayEdit && !INLINE[k] && !formulaKey(k);
  // a field is empty when there's nothing to show (an inline editor still counts as empty when the item has no value)
  const isEmpty = (k) => {
    if (k.startsWith('cf.')) return !read(k);
    const col = { owner: 'owner_id', start_date: 'start_date', due_date: 'due_date', estimate_hours: 'estimate_hours', priority: 'priority', parent: 'parent_id', sprint: 'sprint_id',
      division: 'division_id', subsystem: 'subsystem_id', vehicle: 'vehicle' }[k];
    if (k === 'collaborators') return !collab.length;
    if (k === 'labels') return !(item.labels || []).length;
    if (k === 'progress') return !Number(item.progress);
    return col ? item[col] === null || item[col] === undefined || item[col] === '' : !read(k);
  };
  const prefs = itemPrefs();
  const process = isProcess(cfg, type);   // 148: a request has a requester and a builder; its card (request.js) says who, when and what is next
  const sections = viewLayout.map((s) => ({ title: s.title, rows: s.fields.map((f) => [f.key, INLINE[f.key] && !item.archived_at ? ie(b, cfg, item, INLINE[f.key], f.key === 'owner' ? 'name' : f.key === 'due_date' && process ? 'date' : '') : read(f.key)]).filter(([, v]) => v !== null) }));
  const allRows = sections.flatMap((s) => s.rows);
  const all = !process || opened.has(`${item.id}:all`);
  if (!all) sections.splice(0, sections.length, { title: '', rows: allRows.filter(([k]) => !quietField(cfg, item, k)) });
  // who, when and how urgent are in the card under the title (itemTop.js), so not here too; nor a progress of 0% beside a checklist's own count
  const about = process ? besidesPicture(item.description) : item.description;
  const facts = process ? [] : ['owner', 'due_date', ...(item.priority === 'medium' ? [] : ['priority'])].map((k) => allRows.find(([q]) => q === k)).filter(Boolean);
  if (checks.steps().length && !Number(item.progress)) sections.forEach((s) => (s.rows = s.rows.filter(([k]) => k !== 'progress')));
  sections.forEach((s) => (s.rows = s.rows.filter((q) => !facts.includes(q))));
  const pinned = prefs.pinned.map((k) => allRows.find(([r]) => r === k)).filter((q) => q && !facts.includes(q));
  // C2: empty fields are folded away (unless you choose to see them), except ones you can fill in right here
  const foldable = (k) => !prefs.pinned.includes(k) && isEmpty(k) && (!(INLINE[k] && mayEdit) || k === 'estimate_hours' || k === 'progress');
  const emptyCount = allRows.filter((q) => !facts.includes(q) && foldable(q[0])).length;
  const askedAs = process ? layoutFor(cfg, item.type_id, 'create').flatMap((s) => s.fields) : [];
  const labelOf = (k) => (process && k === 'owner' ? 'Builder' : askedAs.find((q) => q.key === k)?.label || fieldLabel(k, cfg.fields));
  const dlRow = ([k, v]) => {
    const on = prefs.pinned.includes(k);
    const label = labelOf(k);
    // a value I can change: click it (or Enter) and it turns into its own input, saved on its own
    const value = inPlace(k)
      ? `<div class="pm-fv" data-edit-field="${esc(k)}" role="button" tabindex="0" title="Click to change" aria-label="${esc(`Change ${label}`)}">${v || '<span class="pm-fv-add">+ Add</span>'}</div>`
      : v || '<span class="muted">—</span>';
    return `<div data-row="${esc(k)}"><dt>${esc(label)} <button type="button" class="pm-pin${on ? ' is-on' : ''}" data-pin-field="${esc(k)}" aria-pressed="${on}" title="${on ? 'Unpin' : 'Pin to the top (on every item, for you)'}" aria-label="${on ? 'Unpin' : 'Pin'} ${esc(label)}">📌</button></dt><dd>${value}</dd></div>`;
  };
  const details = (pinned.length ? `<h3>Pinned fields</h3><dl class="pm-dl pm-pinned">${pinned.map(dlRow).join('')}</dl>` : '')
    + sections.map((s) => {
      const rows = s.rows.filter(([k]) => !prefs.pinned.includes(k) && !(prefs.hideEmpty && foldable(k)));
      return rows.length ? `<h3>${esc(s.title || 'Details')}</h3><dl class="pm-dl">${rows.map(dlRow).join('')}</dl>` : '';
    }).join('')
    + (emptyCount && all ? `<p class="pm-side-tools"><button type="button" class="btn btn-sm btn-ghost" data-hide-empty>${prefs.hideEmpty ? `Show ${emptyCount} empty field${emptyCount === 1 ? '' : 's'}` : 'Hide empty fields'}</button></p>` : '');

  // What comes first and what comes after, as a picture (itemTop.js). How they're linked is said only when it isn't the usual "starts after the first one finishes"
  const depWords = (d) => `${d.kind === 'FS' ? '' : DEP_KINDS[d.kind]}${d.lag_days ? `${d.kind === 'FS' ? '' : ', '}${d.lag_days > 0 ? '+' : ''}${d.lag_days} working day${Math.abs(d.lag_days) === 1 ? '' : 's'}` : ''}`;
  const depTools = (d) => (d.to_item === item.id && may('plan') ? `<button type="button" class="btn btn-sm btn-ghost pm-dep-del" data-unlink="${esc(d.id)}" aria-label="Remove this dependency">✕</button>` : '');
  const linked = x.depsIn.length + x.depsOut.length > 0;
  const eventRow = (e) => {
    const ch = e.data?.changes;
    const show = (k, v) => (v === null || v === undefined || v === '' ? 'nothing' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : k === 'owner_id' ? personName(b, v) : k === 'status_id' ? cfg.statusById.get(v)?.name || 'a status' : k === 'type_id' ? cfg.typeById.get(v)?.name || 'a type'
      : k === 'subsystem_id' ? b.subsystemById.get(v)?.name || 'a subsystem' : k === 'division_id' ? b.divisionById.get(v)?.name || 'a division' : k === 'sprint_id' ? cfg.sprints.find((s) => s.id === v)?.name || 'a sprint'
      : k === 'parent_id' ? otherById.get(v)?.key || 'another item' : Array.isArray(v) ? v.join(', ') || 'nothing' : String(v));
    const lines = ch ? Object.entries(ch).filter(([k, v]) => v.length === 2 && !(k === 'blocked' && ch.blocked_reason)).map(([k, [from, to]]) => `<li>${esc(k === 'blocked_reason' ? 'Waiting on' : k === 'actual_start' ? 'Started' : fieldLabel(k.replace(/_id$/, '').replace(/^estimate$/, 'estimate_hours'), cfg.fields))}: ${esc(show(k, from))} → <strong>${esc(show(k, to))}</strong></li>`).join('') : '';
    // blocked and its reason change together: say it the way people do
    const says = !ch?.blocked || Object.keys(ch).some((k) => !k.startsWith('blocked')) ? saidOf(e.summary) : ch.blocked[1] ? 'Marked it as blocked' : 'Marked it as not blocked any more';
    return changeRow({ kind: e.kind, when: e.created_at, html: `<strong title="${esc(e.actor_name || 'one.solar')}">${esc((e.actor_name || 'one.solar').split(' ')[0])}</strong> ${esc(String(says).replace(/^[A-Z](?=[a-z])/, (l) => l.toLowerCase()))}`,
      more: `${lines ? `<ul class="pm-changes">${lines}</ul>` : ''}${e.kind === 'status' && e.data?.comment ? `<blockquote>${esc(e.data.comment)}</blockquote>` : ''}${e.data?.note ? `<blockquote>${esc(e.data.note)}</blockquote>` : ''}` });
  };
  // Activity: comments and the history, newest first; "All" puts them in one list
  const commentTools = (c) => {
    if (c.deleted_at) return '';
    const mine = c.author_id === b.me && may('comment');
    return [mayEdit ? `<button type="button" data-pin="${esc(c.id)}" title="${c.pinned_at ? 'Take it off the top of this item' : 'Pin it to the top of this item'}">${c.pinned_at ? 'Unpin' : 'Pin'}</button>` : '',
      mine && !item.archived_at ? `<button type="button" data-edit-comment="${esc(c.id)}">Edit</button>` : '',
      mine || may('delete') ? `<button type="button" data-del-comment="${esc(c.id)}">Remove</button>` : ''].join('');
  };
  const said = (c) => commentRow({ name: c.author_id ? personName(b, c.author_id) : '', when: c.created_at, edited: c.edited_at, pinned: c.pinned_at && !c.deleted_at, gone: c.deleted_at, tools: commentTools(c),
    cls: `pm-feed-comment${c.deleted_at ? ' is-removed' : ''}`, attrs: `data-comment-id="${esc(c.id)}"`, html: `<div class="pm-rich rt-text" data-comment-body="${esc(c.id)}">${rich(c.body, texts)}</div>` });
  const liveComments = x.comments.filter((c) => !c.deleted_at);
  const newest = (list) => [...list].sort((a, z) => (a.created_at < z.created_at ? 1 : -1));
  // 139: pinned comments, newest first: what was measured or decided, without reading the whole conversation
  const pins = newest(liveComments.filter((c) => c.pinned_at));
  const pinRow = (c, n) => `<li${n >= PINS_SHOWN ? ' data-pin-more hidden' : ''}><div class="pm-rich rt-text">${rich(c.body, texts)}</div>
      <div class="pm-comment-tools"><span>${esc(c.author_id ? personName(b, c.author_id) : 'A rule')}, ${esc(fmtDate(c.created_at))}</span><button type="button" data-go-comment="${esc(c.id)}">See comment</button>${mayEdit ? `<button type="button" data-pin="${esc(c.id)}">Unpin</button>` : ''}</div></li>`;
  const feed = (tab) => {
    // in "All" the comments themselves are there: that someone commented, or pinned one, needs no line of its own
    const about = new Set(x.comments.map((c) => c.id));
    const list = tab === 'comments' ? x.comments : tab === 'history' ? x.events : [...x.comments, ...x.events.filter((e) => e.kind !== 'comment' || !about.has(e.data?.comment))];
    const comments = new Set(x.comments);
    const rows = foldOlder(newest(list).map((r) => ({ change: !comments.has(r), html: comments.has(r) ? said(r) : eventRow(r) })), `item:${item.id}`, { newestFirst: true });
    return rows || `<li class="os-line-none">${tab === 'history' ? 'No changes yet.' : 'No comments yet.'}</li>`;
  };
  let activityTab = 'comments';
  try { activityTab = localStorage.getItem('onesolar:pm-activity') || 'comments'; } catch { /* private window */ }
  const checkRow = (c) => `<li data-step="${esc(c.id)}"><label class="pm-check"><input type="checkbox" data-check="${esc(c.id)}" ${c.done ? 'checked' : ''} ${mayEdit ? '' : 'disabled'}> <span>${esc(c.text)}</span></label><span class="pm-next-mark" data-next-mark hidden>Next</span>
            ${mayEdit ? `<button type="button" class="btn btn-sm btn-ghost pm-check-del" data-check-del="${esc(c.id)}" aria-label="${esc(`Remove "${c.text}"`)}">✕</button>` : ''}</li>`;
  // an item's card at the top counts the steps already; a request's card doesn't
  const checkHead = (list) => (process && list.length ? `${ring(list.filter((c) => c.done).length, list.length, { size: 24, what: 'steps done' })}Checklist <span class="muted" aria-hidden="true">${list.filter((c) => c.done).length} of ${list.length}</span>` : 'Checklist');
  // 163: for the Space's leads, Chief Engineers, Admins and the Alumni page's editors: "Share with alumni…" in the ⋯ menu, and a small card once it is
  const alumni = await askAlumni;
  const iWatch = watchers.includes(b.me);
  const watchTitle = `${iWatch ? 'You\'re watching' : 'Watch'} (${watchers.length ? watchers.map((id) => personName(b, id)).join(', ') : 'nobody yet'})`;
  const [mayWait, mayAccept] = [mayEdit && !item.blocked && item.category !== 'done', item.category === 'done' && !item.accepted_at && may('approve')];
  const menu = [
    process ? '<button type="button" data-view-steps>How it works</button>' : '',
    process && mayWait ? '<button type="button" data-block="1">Waiting on…</button>' : '',
    process && mayAccept ? '<button type="button" data-accept="1">Review and accept</button>' : '',
    '<button type="button" data-copy-link>Copy link</button>',
    may('create') && !project.archived_at ? '<button type="button" data-copy-item>Copy this item</button>' : '',
    may('edit') && (may('archive') || item.created_by === b.me) && !item.archived_at ? '<button type="button" data-move-project>Move to another Space</button>' : '',
    alumni.may && !alumni.card ? '<button type="button" data-share-alumni>Share with alumni…</button>' : '',
    may('archive') ? `<button type="button" data-archive>${item.archived_at ? 'Restore' : 'Archive'}</button>` : '',
    may('delete') ? '<button type="button" class="pm-menu-danger" data-delete-item>Delete…</button>' : '',
  ].filter(Boolean).join('');

  // 139: a card with nothing in it is only a button in one row, until it's opened
  const cardOpen = (k) => opened.has(`${item.id}:${k}`);
  const shows = {
    checklist: checks.steps().length > 0 || cardOpen('checklist'),
    related: x.children.length + x.depsIn.length + x.depsOut.length > 0 || cardOpen('related'),
    files: x.refs.length + x.hiddenRefs.length + relatedFrom.length + x.links.length > 0 || cardOpen('files'),
  };
  const adds = !all ? [] : [mayEdit && !shows.checklist && ['checklist', 'Checklist'], may('create') && !item.archived_at && !shows.related && ['related', 'Sub-item'],
    may('plan') && !item.archived_at && !shows.related && ['dependency', 'Dependency'], (mayEdit || (may('create') && !item.archived_at)) && !shows.files && ['files', 'File or link'], mayOrder && !shows.files && ['order', 'Order a part']].filter(Boolean);

  // with dependencies and nothing under it yet, adding something under it is one button beside "+ Dependency"
  const under = x.children.length > 0 || cardOpen('related') || !linked;

  // Only looking: say why, and how to change that (118)
  const team = b.subsystemById.get(project.subsystem_id);
  const readOnly = mayEdit || may('transition') || item.archived_at || project.archived_at ? '' : `<div class="alert alert-info pm-readonly"><strong>You can look at this, but not change it.</strong> ${
    !b.myOrg ? `You haven't picked your subsystem yet${team ? `, and only people in ${esc(team.name)} change its work` : ''}. <a href="${esc(appUrl('account/'))}">Pick yours in My account</a>.`
      : team ? `Only people in ${esc(team.name)} change its work. ${may('comment') ? 'You can still leave a comment.' : ''}`
        : 'Only people who work in this Space change its work.'} <button type="button" class="btn btn-sm" data-ask-access="works:${esc(project.id)}">Ask to work here</button></div>`;

  el.innerHTML = `${takeFlash()}${load.note()}<a class="back-link" href="${esc(lastAt(projectHref(project.key)))}" data-up>‹ ${esc(project.name)}</a>
    ${header(`${process ? requestTile(type) : type ? kindTile(workKind(type), { name: type.name }) : ''} ${mayEdit ? `<span class="pm-title-edit" data-rename-title tabindex="0" role="button" title="Click to rename (E)">${esc(item.title)}</span>` : esc(item.title)}`,
      `<button type="button" class="pm-key pm-key-copy" data-copy-link title="Copy a link to ${esc(item.key)}">${esc(item.key)}</button> · ${esc(type?.name || '')}${item.program_id && b.programs.find((g) => g.id === item.program_id) ? ` · <span class="pm-item-car" title="The car cycle this is for">${esc(b.programs.find((g) => g.id === item.program_id).name)}</span>` : ''}
        ${item.archived_at ? '<span class="chip-tone tone-gray">Archived</span>' : ''}`,
      `${mayWait && !process ? '<button type="button" class="btn btn-ghost pm-wait-btn" data-block="1" title="Say who or what this is waiting on">Waiting on…</button>' : ''}
       <button type="button" class="btn btn-ghost pm-watch${iWatch ? ' is-on' : ''}" data-watch aria-pressed="${iWatch}" title="${esc(watchTitle)}" aria-label="${esc(watchTitle)}"><span aria-hidden="true">👁</span> ${watchers.length}</button>
       <details class="pm-more"><summary class="btn btn-ghost" aria-label="More">⋯</summary><div class="pm-more-pop">${menu}</div></details>`,
      { name: item.key, up: project.name, href: projectHref(project.key) })}
    ${process ? requestCard(b, cfg, item, { events: x.events, mayEdit, pending: !!pending, holdHtml: holdLines(b, item, around(x, otherById)) }) : itemTop(b, cfg, item, { rows: facts.map(([k]) => k), ownerWord: labelOf('owner'), steps: checks.steps(), x, otherById, pending: !!pending })}
    ${readOnly}
    ${pending ? `<div class="alert alert-info pm-approval"><strong>Waiting for approval:</strong> ${esc(personName(b, pending.requested_by))} asked for "${esc(cfg.transitions.find((t) => t.id === pending.transition_id)?.name || 'a move')}" ${esc(relDay(pending.requested_at))}.
        ${may('approve') ? `<span class="card-actions"><button type="button" class="btn btn-sm btn-primary" data-approve="${esc(pending.id)}">Approve</button><button type="button" class="btn btn-sm" data-reject="${esc(pending.id)}">Send back</button></span>` : ''}</div>` : ''}
    ${!pending && lastDecision && item.category !== 'done' && lastDecision.decided_at > (x.events.find((e) => e.kind === 'status')?.created_at || '') ? `<div class="alert alert-error"><strong>Not approved</strong> by ${esc(personName(b, lastDecision.decided_by))}: ${esc(lastDecision.note)}</div>` : ''}
    ${item.blocked ? `<div class="alert alert-error"><strong>⛔ Blocked.</strong> ${esc(item.blocked_reason ? waitWords(item) : 'No reason given.')}${mayEdit ? ` <span class="pm-wait-acts"><button type="button" class="btn btn-sm btn-ghost" data-block="1">${item.blocked_reason ? 'Change' : 'Say why'}</button><button type="button" class="btn btn-sm btn-ghost" data-block="0">Not blocked any more</button></span>` : ''}</div>` : ''}
    ${lost.map((d) => `<div class="alert alert-error"><strong>This part isn't coming:</strong> <a href="${esc(appUrl(d.path))}">${esc(d.code)}</a>${d.title ? ` (${esc(d.title)})` : ''} was ${esc(d.status.toLowerCase())}. ${esc(d.detail || '')}
        ${mayEdit ? '<div class="small">Order it again and link the new order, then remove the old one under Files &amp; links.</div>' : ''}</div>`).join('')}
    ${item.category === 'done' && (!process || item.accepted_at) ? `<div class="alert ${item.accepted_at ? 'alert-success' : 'alert-info'} pm-accept">${item.accepted_at
      ? `<strong>Finished and accepted.</strong> Reviewed by ${esc(personName(b, item.accepted_by))} on ${esc(fmtDate(item.accepted_at))}.${may('approve') ? ' <button type="button" class="btn btn-sm btn-ghost" data-accept="0">Withdraw</button>' : ''}`
      : `<strong>Finished${item.completed_at ? ` on ${esc(fmtDate(item.completed_at))}` : ''}.</strong> Not formally reviewed yet.${may('approve') ? ' <button type="button" class="btn btn-sm btn-primary" data-accept="1">Review and accept</button>' : ''}`}</div>` : ''}

    <div class="pm-item" data-record="860">
      <div class="pm-item-main" data-record-main>
        <section class="card" data-desc-card><h2>${process ? esc(labelOf('description')) : 'What\'s expected'} ${mayEdit && item.description ? '<button type="button" class="btn btn-sm btn-ghost" data-edit-desc>Edit</button>' : ''}</h2>
          <div data-desc>${about ? `<div class="pm-rich rt-text">${rich(about, texts)}</div>` : mayEdit ? '<button type="button" class="pm-fv-add" data-edit-desc>+ Say what needs to happen</button>' : '<p class="muted">No description yet.</p>'}</div>
          ${item.acceptance || (mayEdit && all) ? `<div class="pm-target${item.acceptance ? '' : ' is-empty'}" data-row="acceptance">${item.acceptance ? `<h3>${icon('target', 18)} Done means</h3>` : ''}${mayEdit
            ? `<div class="pm-fv pm-fv-block" data-edit-field="acceptance" role="button" tabindex="0" title="Click to change" aria-label="Change what done means">${item.acceptance ? `<div class="pm-rich rt-text">${rich(item.acceptance, texts)}</div>` : '<span class="pm-fv-add">+ Say what has to be true for this to count as done</span>'}</div>`
            : `<div class="pm-rich rt-text">${rich(item.acceptance, texts)}</div>`}</div>` : ''}</section>

        <section class="card pm-answers${process ? ' is-quiet' : ''}" data-answers hidden></section>

        ${pins.length ? `<section class="card pm-pins"><h2>${icon('tack', 18)}Pinned</h2><ul>${pins.map(pinRow).join('')}</ul>
          ${pins.length > PINS_SHOWN ? `<button type="button" class="btn btn-sm btn-ghost" data-pin-all>Show all ${pins.length}</button>` : ''}</section>` : ''}

        <section class="card" data-card="checklist" ${shows.checklist ? '' : 'hidden'}><h2 class="pm-check-head" data-check-count>${checkHead(checks.steps())}</h2>
          <ul class="pm-checklist">${checks.steps().map(checkRow).join('')}</ul>
          ${mayEdit ? `<form data-check-add="${esc(item.id)}" class="pm-inline-add"><input type="text" data-typing="~item:${item.id}:step" maxlength="300" placeholder="+ Add a step" aria-label="Add a checklist step"></form>` : ''}</section>

        <section class="card pm-related" data-card="related" ${shows.related ? '' : 'hidden'}><h2>${linked ? 'What it depends on' : 'Related work'}</h2>${linked ? dependsPicture(b, cfg, item, x, otherById, { words: depWords, tools: depTools }) : ''}
          ${under ? `<div data-under><h3>Under it ${x.children.length ? `<span class="muted">${x.children.filter((c) => c.category === 'done').length}/${x.children.length} done</span>` : ''}</h3>` : '<div data-under hidden><h3>Under it</h3>'}
          ${x.children.length ? `<ul class="pm-mini">${x.children.map((c) => `<li>${typeBadge(cfg.typeById.get(c.type_id))} <a href="${itemHref(c.key)}">${esc(c.key)} · ${esc(c.title)}</a> ${statusChip(cfg.statusById.get(c.status_id))} ${avatar(b, c.owner_id)}</li>`).join('')}</ul>` : ''}
          ${may('create') && !item.archived_at ? quickAdd(b, { project_id: project.id, parent_id: item.id, parent_type_id: item.type_id, division_id: item.division_id || undefined, subsystem_id: item.subsystem_id || undefined },
            { placeholder: '+ Add an item under this (Enter to add)', typing: `~item:${item.id}:under` }) : x.children.length ? '' : '<p class="muted">Nothing under it.</p>'}</div>
          <p class="pm-related-foot">${linked ? '' : '<span class="muted small">No dependencies.</span> '}${!under && may('create') && !item.archived_at ? '<button type="button" class="btn btn-sm btn-ghost" data-open-under>+ Item under this</button>' : ''}${may('plan') && !item.archived_at ? '<button type="button" class="btn btn-sm btn-ghost" data-add-dep>+ Dependency</button>' : ''}</p></section>

        <section class="card pm-links" data-card="files" ${shows.files ? '' : 'hidden'}><h2>Files &amp; links ${infoTip(`Everything this item needs, in one place: photos and files (10 MB each), links, folder paths, SharePoint files, and orders, parts or people from one.solar. Linking never moves, copies or changes the original. Saying how many of a part this needs reserves them in Inventory; Use takes them out of stock for this item. A SharePoint file with ${item.key} in its name shows up here on its own.`)}</h2>
          ${x.refs.length || relatedFrom.length || x.hiddenRefs.length ? `<ul class="pm-mini">${x.refs.map((r) => {
            const d = live.get(r.kind)?.get(r.ref_id);   // null when it's gone or this person can't see it
            const now = r.kind === 'inventory' ? partLine(r, stock.find((q) => q.id === r.ref_id))   // 061: stock and reservations
              : liveChip(lost.includes(d) ? { ...d, detail: '' } : d);   // why is said at the top
            const name = d?.path ? `<a href="${esc(appUrl(d.path))}">${esc(r.label)}</a>` : esc(r.label);
            return `<li><span class="chip">${kindLabel(r.kind)}</span> ${name} ${now} ${r.note ? `<span class="muted small">${esc(r.note)}</span>` : ''}
              ${mayEdit ? `<button type="button" class="btn btn-sm btn-ghost" data-unref="${esc(r.id)}" aria-label="Remove this link">✕</button>` : ''}</li>`;
          }).join('')}${x.hiddenRefs.map((r) => `<li><span class="chip">${kindLabel(r.kind)}</span> <span class="muted">Private record</span> <span class="muted small">you can't open it, or it was deleted</span>
              ${mayEdit ? `<button type="button" class="btn btn-sm btn-ghost" data-unref="${esc(r.id)}" aria-label="Remove this link">✕</button>` : ''}</li>`).join('')}${relatedFrom.map((o) => {   // 069: related from the other item (removed there)
            const d = fromLive.get(o.id);
            return `<li><span class="chip">${kindLabel('item')}</span> <a href="${itemHref(o.key)}">${esc(o.key)} · ${esc(o.title)}</a> ${liveChip(d)}</li>`;
          }).join('')}</ul>` : ''}
          <div data-files></div>
          <div class="sp-files" data-sp-body></div>
          ${mayEdit || may('create') ? addBox({ mayEdit, records: linkKinds.length, order: mayOrder ? orderHref() : '' }) : ''}</section>

        ${adds.length ? `<div class="pm-add-row" data-add-row><span class="muted small">Add</span> ${adds.map(([k, label]) => (k === 'order' ? `<a class="btn btn-sm" data-order-part href="${esc(orderHref())}">${label}</a>` : `<button type="button" class="btn btn-sm" data-open-card="${k}">+ ${label}</button>`)).join('')}</div>` : ''}

        <section class="card pm-activity-card" data-activity data-record-activity><div class="pm-activity-head"><h2>Activity</h2>
          <div class="pm-seg" role="tablist" aria-label="Show">${[['comments', `Comments${liveComments.length ? ` <span class="muted">${liveComments.length}</span>` : ''}`], ['history', `History <span class="muted">${x.events.length}</span>`], ['all', 'All']]
            .map(([k, l]) => `<button type="button" role="tab" data-activity-tab="${k}" class="${activityTab === k ? 'is-on' : ''}" aria-selected="${activityTab === k}">${l}</button>`).join('')}</div></div>
          ${may('comment') ? `<form data-comment class="pm-comment-form"><textarea data-typing="item:${item.id}:comment" rows="2" placeholder="Add a comment. Type @ to mention someone. (M)" aria-label="Comment" data-rich data-mentions data-pictures="${texts}" required></textarea>
            <div class="form-actions">${mayEdit ? '<label class="btn btn-ghost btn-sm pm-file-pick" title="Or paste or drop one. It goes in Files &amp; links.">Add a photo<input type="file" accept="image/*" multiple data-photo-pick></label>' : ''}${enterHint()}<button type="submit" class="btn btn-primary btn-sm">Comment</button></div></form>` : ''}
          <ul class="pm-feed os-line" data-feed>${feed(activityTab)}</ul></section>
      </div>
      <aside class="pm-item-side" data-record-side><section class="card pm-side-card">${details}
        ${all ? `<h3>People</h3><dl class="pm-dl"><div><dt>${process ? 'Requester' : 'Reporter'}</dt><dd>${esc(personName(b, item.reporter_id) || '—')}</dd></div></dl>
        <p class="muted small">Created ${esc(fmtDate(item.created_at))}. Last changed ${esc(fmtDateTime(item.updated_at))}.</p>` : `<dl class="pm-dl"><div><dt>Asked</dt><dd>${esc(fmtDate(item.created_at))}</dd></div></dl>`}
        ${process ? `<p class="pm-side-tools"><button type="button" class="btn btn-sm btn-ghost" data-show-all aria-expanded="${all}">${all ? 'Show less' : 'Show everything'}</button></p>` : ''}</section>
        <div class="card pm-side-card" data-watch-panel></div>${alumni.card}</aside>
    </div>`;
  orderRecord(el);
  // 081: the Watching panel every record page has; the 👁 count in the header follows it
  watchPanel(el.querySelector('[data-watch-panel]'), { kind: 'item', id: item.id, hint: 'Get told in your Inbox when this item changes', onChange: () => again() });
  // 139: files, links and folder paths, filled in after the page shows; SharePoint's (named with the key, or linked) under them
  const filesCard = el.querySelector('[data-card="files"]');
  const showCard = (k) => {
    const card = el.querySelector(`[data-card="${k}"]`);
    card.hidden = false;
    el.querySelectorAll(k === 'related' ? '[data-open-card="related"], [data-open-card="dependency"]' : `[data-open-card="${k}"]`).forEach((q) => (q.hidden = true));
    const row = el.querySelector('[data-add-row]');
    if (row && !row.querySelector('button:not([hidden])')) row.hidden = true;
    return card;
  };
  const someFiles = (n) => n && filesCard.hidden && showCard('files');
  // 148: a request's files and pictures, under the question they answer
  let questions = answersOf(cfg, item, layoutFor(cfg, item.type_id, 'create'), []);
  let boxes = [];
  const attached = api.listAttachments('item', item.id).then((list) => {
    questions = answersOf(cfg, item, layoutFor(cfg, item.type_id, 'create'), list || []).map((q) => ({ ...q, saved: (list || []).filter((a) => a.field_key === q.f.key) }));
    const shown = questions.filter((q) => (q.saved.length ? all || q.f.type === 'pictures' : mayEdit && q.asked));   // a request's files are in its card; "Show everything" has the boxes to change them
    const card = el.querySelector('[data-answers]');
    card.hidden = !shown.length;
    if (process) el.querySelector('[data-request-files]').innerHTML = fileChips(questions.filter(({ f }) => f.type === 'files').flatMap((q) => q.saved));
    card.innerHTML = shown.map(({ f }) => `<h2>${esc(f.name)}</h2>${answerHtml(f, `pm-answer-${f.key}`)}`).join('');
    // the pictures of a request from before 164 stay; new ones go in the description
    boxes = shown.map((q, i) => answerBox(card.querySelectorAll('[data-answer]')[i], q.f, { item, saved: q.saved, mayEdit, mayAdd: mayEdit && q.f.type !== 'pictures' })).filter((x) => x.f.type !== 'pictures');
    return list;
  });
  const files = itemFiles(filesCard, { project, item, x, docs: otherDocs, mayEdit, mayName: (may('create') || may('edit')) && !project.archived_at, siteUrl: config.siteUrl, again: () => again(), onCount: someFiles, onUpload: () => startsItself.get(item.id).run('file'), first: attached, elsewhere: (a) => questions.some(({ f }) => f.key === a.field_key) });
  renderItemFiles(filesCard, { b, project, item, x, mayLink: mayEdit || may('create'), siteUrl: config.siteUrl, onChange: () => again() }).then(someFiles);
  // a photo or file pasted or dropped anywhere on the item goes in Files & links (a drop would otherwise leave the page)
  const body = el.querySelector('.pm-item');
  const take = (e, data) => {
    const list = forText(e.target, data) ? [] : filesIn(data);   // over a text, a picture goes in the text (textPictures.js)
    if (!list.length) return;
    e.preventDefault();
    e.stopPropagation();
    const rest = mayEdit ? giveFiles(boxes, list, e.target) : list;
    if (rest.length) files.upload(rest);
  };
  // anywhere on the page, also when nothing has the focus
  document.addEventListener('paste', function paste(e) {
    if (!body.isConnected) document.removeEventListener('paste', paste, true);
    else if (e.target === document.body || el.contains(e.target)) take(e, e.clipboardData);
  }, true);
  body.addEventListener('dragover', (e) => e.dataTransfer?.types?.includes('Files') && (e.preventDefault(), body.classList.add('is-dropping')), true);
  body.addEventListener('dragleave', (e) => !body.contains(e.relatedTarget) && body.classList.remove('is-dropping'));
  body.addEventListener('drop', (e) => (body.classList.remove('is-dropping'), take(e, e.dataTransfer)), true);
  el.querySelector('[data-photo-pick]')?.addEventListener('change', (e) => {
    const list = [...e.target.files];
    e.target.value = '';
    if (list.length) files.upload(list);
  });

  // the page is drawn again after each change; the keyboard goes back to where it was
  let place = null;
  el.addEventListener('focusin', (e) => (place = placeOf(e.target)));
  const again = async () => {
    const stay = holdPlace();
    await rerender();
    backTo(place);
    stay();
  };
  const fresh = async (fn, done) => (await attempt(fn, done)) && again();
  startsItself.set(item.id, { item, run: async (why) => {
    if (item.owner_id !== b.me || item.category !== 'todo' || item.archived_at) return;
    const status0 = item.status_id;
    const moved = await pm.startByItself(item.id, why).catch(() => null);   // the step or file is saved either way
    if (!moved) return;
    // the page may have been drawn again meanwhile, with an item of its own
    const show = (now) => { const at = startsItself.get(item.id).item; Object.assign(at, now); if (el.isConnected) redrawItem(el, b, cfg, at); };
    show(moved);
    toast(`Moved to ${cfg.statusById.get(moved.status_id)?.name || 'In Progress'}, because you ${why === 'step' ? 'ticked a step' : 'added a file'}.`, 'ok', { undo: async () => {
      const back = await attempt(() => pm.undoMove(item.id), `Back to ${cfg.statusById.get(status0)?.name || 'where it was'}. It won't move by itself again.`);
      if (back) show(back);
    } });
  } });
  // the checklist: each tick or step is saved on its own, and only its own rows are drawn again, so nothing being typed is lost
  const checkBox = el.querySelector('[data-check-add] input');
  const drawChecks = () => {
    const list = checks.steps();
    const ul = el.querySelector('.pm-checklist');
    const next = list.find((c) => !c.done);
    const rows = new Map([...ul.children].map((li) => [li.dataset.step, li]));
    rows.forEach((li, id) => list.some((c) => c.id === id) || li.remove());
    list.forEach((c, i) => {
      let li = rows.get(c.id);
      if (!li) (li = document.createElement('template')).innerHTML = checkRow(c), (li = li.content.firstElementChild);
      li.querySelector('[data-check]').checked = c.done;
      li.classList.toggle('is-next', c === next);
      li.querySelector('[data-next-mark]').hidden = c !== next;
      if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null);
    });
    el.querySelector('[data-check-count]').innerHTML = checkHead(list);
    const top = el.querySelector('[data-top-steps]');
    if (!top) return;   // a request's card doesn't count steps
    top.innerHTML = stepsFact(list);
    top.hidden = !list.length;
  };
  let shown = false;
  checks.watch(() => {
    shown ||= el.isConnected;
    if (shown && !el.isConnected) return false;   // this page was replaced or closed
    drawChecks();
  });
  drawChecks();
  // change in place; then the page refreshes quietly (history, warnings) behind the new value
  bindInline(el, { b, itemOf: (id) => (id === item.id ? item : null), cfgOf: () => cfg, after: () => again() });
  // the path at the top: drawn again when the status changes here, and a step or the orange button moves the item
  const drawPath = () => {
    const [row, list] = [el.querySelector('[data-top-path]'), el.querySelector('[data-top-path] [data-ie="status"]')];
    row.innerHTML = whereItStands(b, cfg, item, { ready: !item.blocked && !around(x, otherById).before.length, pending: !!pending });
    const now = row.querySelector('[data-ie="status"]');   // the same button stays: its list may be open
    if (list && now?.dataset.ieLook === list.dataset.ieLook) now.replaceWith(list);
  };
  let shownAt = item.status_id;
  el.addEventListener('item-shown', () => !process && item.status_id !== shownAt && ((shownAt = item.status_id), drawPath()));
  el.addEventListener('click', (e) => {
    const to = e.target.closest('[data-top-path] [data-step], [data-move-to]');
    if (to) makeMove(to, { b, item, cfg, root: el, after: () => again() }, moveTo(cfg, item, to.dataset.step || to.dataset.moveTo, cfg.who));
  });
  bindQuickAdd(el, { b, done: again });
  // The boxes' names for keepTyping.js: what's in them moves over when the page is drawn again.
  const [titleBox, descBox, fieldBox] = [`~item:${item.id}:title`, `item:${item.id}:description`, (key, tag) => `${tag === 'TEXTAREA' ? '' : '~'}item:${item.id}:f:${key}`];
  const renameTitle = (node) => {
    const input = Object.assign(document.createElement('input'), { type: 'text', value: item.title, maxLength: 200, className: 'pm-title-input' });
    input.setAttribute('aria-label', 'Title');
    input.dataset.typing = titleBox;
    input.defaultValue = item.title;
    node.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const title = input.value.trim();
      if (!save || !title || title === item.title) return void input.replaceWith(node);
      node.textContent = title;
      input.replaceWith(node);
      if (!(await saveField({ b, item, cfg, root: el, after: () => again() }, { title }))) node.textContent = item.title;
    };
    input.addEventListener('keydown', (e) => (e.key === 'Enter' ? (e.preventDefault(), finish(true)) : e.key === 'Escape' ? finish(false) : null));
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('typing-moved', () => (done = true));
  };
  el.querySelector('[data-rename-title]')?.addEventListener('click', (e) => renameTitle(e.currentTarget));
  el.querySelector('[data-rename-title]')?.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), renameTitle(e.currentTarget)));
  /** What a text said when I began to change it (kept while the page is drawn again): if it says something else by now, saving asks first. */
  const began = (field, box) => {
    const key = `${item.id} ${field}`;
    if (!startedFrom.has(key) || !typingOn(box)) startedFrom.set(key, item[field] || '');
    return {
      end: () => startedFrom.delete(key),
      async mayReplace(sent) {
        const now = await pm.itemText(item.id, field).catch(() => null);   // no connection: the save itself says so
        if (now === null || now === sent || now === startedFrom.get(key)) return true;
        const words = plainText(now).replace(/\s+/g, ' ').trim();
        const yes = await ask({ title: 'Someone else changed this while you were writing',
          text: `It now says: "${words.length > 300 ? `${words.slice(0, 300)}…` : words}". Saving puts yours in its place.`, ok: 'Save mine', cancel: 'Keep writing' });
        if (yes) startedFrom.set(key, now);
        return yes;
      },
    };
  };
  const editDescription = () => {
    const box = el.querySelector('[data-desc]');
    const start = began('description', descBox);
    box.innerHTML = `<form class="pm-desc-form"><textarea rows="8" aria-label="What's expected" data-typing="${descBox}" data-rich data-mentions data-pictures="${texts}">${esc(item.description || '')}</textarea>
      <div class="hint">Type @ to mention someone. Ctrl+Enter saves, Esc cancels.</div>
      <div class="form-actions"><button type="button" class="btn btn-ghost" data-cancel-desc>Cancel</button><button type="submit" class="btn btn-primary">Save</button></div></form>`;
    const form = box.querySelector('form');
    const text = () => form.querySelector('textarea').value;   // (the box itself can be swapped: keepTyping.js)
    form.querySelector('textarea').focus();
    const done = () => (typed(descBox), start.end(), again());
    const save = async () => {
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      btn.textContent = 'Saving…';
      const sent = text();
      if ((await start.mayReplace(sent)) && (await saveField({ b, item, cfg, root: el, after: () => (saved(descBox, sent), start.end(), again()) }, { description: sent }))) return;
      btn.disabled = false;   // refused: what was typed stays, with the reason in the notice
      btn.textContent = 'Save';
    };
    form.onsubmit = (e) => (e.preventDefault(), save());
    form.addEventListener('keydown', (e) => !e.target.matches('textarea') ? null : (e.key === 'Enter' && (e.ctrlKey || e.metaKey) ? (e.preventDefault(), form.requestSubmit()) : e.key === 'Escape' && text() === (item.description || '') ? done() : null));
    form.querySelector('[data-cancel-desc]').onclick = async () => (text() === (item.description || '') || (await ask({ title: 'Throw away what you typed?', ok: 'Throw it away', cancel: 'Keep writing', danger: true }))) && done();
  };
  const commentBox = (id) => `item:${item.id}:c:${id}`;
  /** Change my own comment right where it is. */
  const editComment = (c) => {
    const at = el.querySelector(`[data-comment-body="${CSS.escape(c.id)}"]`);
    if (!at || at.querySelector('form')) return;
    const name = commentBox(c.id);
    at.innerHTML = `<form class="pm-desc-form"><textarea rows="3" aria-label="Your comment" data-typing="${name}" data-rich data-mentions data-pictures="${texts}" required>${esc(c.body)}</textarea>
      <div class="form-actions">${enterHint()}<button type="button" class="btn btn-ghost btn-sm" data-cancel>Cancel</button><button type="submit" class="btn btn-primary btn-sm">Save</button></div></form>`;
    const form = at.querySelector('form');
    const text = () => form.querySelector('textarea').value;
    form.querySelector('textarea').focus();
    const save = async () => {
      const [btn, sent] = [form.querySelector('[type=submit]'), text()];
      if (!sent.trim() || btn.disabled) return;
      btn.disabled = true;
      if (await attempt(() => pm.editComment(c.id, sent))) (saved(name, sent), again().then(() => backTo(`[data-edit-comment="${CSS.escape(c.id)}"]`)));
      btn.disabled = false;   // refused: what was typed stays, with the reason in the notice
    };
    form.onsubmit = (e) => (e.preventDefault(), e.stopPropagation(), save());
    form.querySelector('[data-cancel]').onclick = async () => (text() === c.body || (await ask({ title: 'Throw away what you typed?', ok: 'Throw it away', cancel: 'Keep writing', danger: true })))
      && (typed(name), (at.innerHTML = rich(c.body, texts)));
  };
  const reopenComments = () => liveComments.filter((c) => c.author_id === b.me && typingOn(commentBox(c.id))).forEach(editComment);
  /**
   * Change one field right where it shows: the value turns into that field's input (the same one the "new item"
   * form uses). A list, date or tick box saves as soon as it's changed (a typed date: once its year is whole); text saves with Enter (Ctrl+Enter in a
   * long box) or "Save". Esc puts it back. The save shows at once and the notice offers Undo.
   */
  const editInPlace = async (box) => {
    const key = box.dataset.editField;
    if (el.querySelector('.pm-ief')) return;   // one at a time
    const parents = key === 'parent' ? (await loadParents(project.id).catch(() => [])).filter((p) => {
      const pt = cfg.typeById.get(p.type_id);
      return pt && p.id !== item.id && (type.parent_type_ids?.length ? type.parent_type_ids.includes(pt.id) : pt.level < type.level);
    }) : [];
    const required = editLayout.flatMap((s) => s.fields).find((f) => f.key === key)?.required;
    const holder = document.createElement('form');
    holder.className = 'pm-ief';
    holder.noValidate = true;
    holder.innerHTML = `${fieldInput(key, { b, cfg, item, parents, collaborators: collab }, { required: !!required })}
      <div class="pm-ief-actions"><button type="submit" class="btn btn-sm btn-primary">Save</button><button type="button" class="btn btn-sm btn-ghost" data-ief-cancel>Cancel</button>
        <span class="muted small">Enter saves · Esc cancels</span></div>`;
    const words = holder.querySelector('textarea, input:is([type="text"], [type="number"], [type="url"], :not([type]))');
    const name = words && !holder.querySelector('.pm-people') ? fieldBox(key, words.tagName) : '';
    const start = key === 'acceptance' ? began(key, name) : null;   // (before the box is on the page)
    if (name) words.dataset.typing = name;
    box.hidden = true;
    box.after(holder);
    const input = holder.querySelector('input:not([type=hidden]), select, textarea, summary');
    if (input?.tagName === 'SUMMARY') input.parentElement.open = true;
    else input?.focus();
    const close = () => (name && typed(name), start?.end(), holder.remove(), (box.hidden = false), box.focus());
    let busy = false;
    const save = async () => {
      if (busy) return;
      if (!holder.checkValidity()) return holder.reportValidity();
      const patch = readFields(holder, cfg);
      const sent = name && holder.querySelector('[data-typing]')?.value;
      if (patch.custom) patch.custom = { ...(item.custom || {}), ...patch.custom };
      busy = true;
      holder.querySelectorAll('button').forEach((x) => (x.disabled = true));
      if ((!start || (await start.mayReplace(sent))) && (await saveField({ b, item, cfg, root: el, after: () => (name && saved(name, sent), start?.end(), again()) }, patch))) return;
      busy = false;   // refused: what was typed stays, with the reason in the notice
      holder.querySelectorAll('button').forEach((x) => (x.disabled = false));
    };
    holder.onsubmit = (e) => (e.preventDefault(), save());
    holder.querySelector('[data-ief-cancel]').onclick = close;
    holder.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), close());
      else if (e.key === 'Enter' && e.target.tagName === 'TEXTAREA' && (e.ctrlKey || e.metaKey)) (e.preventDefault(), holder.requestSubmit());
    });
    // a pick saves at once; typing waits for Enter or Save
    holder.addEventListener('change', (e) => {
      const one = (e.target.matches('select:not([multiple]), input[type=checkbox], .pm-people') && !e.target.closest('.pm-multi, .pm-checks') && key !== 'blocked')
        && !(e.target.matches('.pm-people') && e.target.dataset.multi === '1');   // several people: add them all, then Save
      if (one) save();
    });
    const day = holder.querySelector('input[type=date]');
    if (day) bindDay(day, save);
  };
  el.addEventListener('click', (e) => {
    const box = e.target.closest('[data-edit-field]');
    if (box && !e.target.closest('a')) editInPlace(box);
  });
  el.addEventListener('keydown', (e) => {
    const box = e.target.closest?.('[data-edit-field]');
    if (box && (e.key === 'Enter' || e.key === ' ') && e.target === box) (e.preventDefault(), editInPlace(box));
  });
  const copyLink = async () => {
    const url = location.href.split('#')[0] + itemHref(item.key);
    try { await navigator.clipboard.writeText(url); toast(`Link to ${item.key} copied.`); } catch { askText({ title: 'Copy this link', label: `Link to ${item.key}`, value: url, ok: 'Done', readonly: true }); }
  };
  // Item-page keys (shown under "?"): A assign to me, M comment, S status, E rename, . the search
  const keys = (e) => {
    if (!el.isConnected) return document.removeEventListener('keydown', keys);
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    if (document.querySelector('dialog[open], .pm-pick, .pm-cmd, .pm-ief, .os-pal:not([hidden])')) return;
    const k = e.key.toLowerCase();
    if (k === 'a' && mayEdit && item.owner_id !== b.me) (e.preventDefault(), saveField({ b, item, cfg, root: el, after: again }, { owner_id: b.me }));
    else if (k === 'm' && may('comment')) {
      e.preventDefault();
      const area = el.querySelector('[data-comment] textarea');
      area.scrollIntoView({ block: 'center' });
      area.focus();
    } else if (k === 's') { const s = el.querySelector('[data-top-path] [data-ie="status"]'); if (s) (e.preventDefault(), s.click()); else if (process) (e.preventDefault(), el.querySelector('[data-make-move]')?.focus()); }
    else if (k === 'e') { const t = el.querySelector('[data-rename-title]'); if (t) (e.preventDefault(), renameTitle(t)); }
    else if (e.key === '.') (e.preventDefault(), openPalette());
  };
  document.addEventListener('keydown', keys);
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    if (t.closest('.pm-more-pop')) t.closest('details')?.removeAttribute('open');
    if (d.activityTab) {
      activityTab = d.activityTab;
      try { localStorage.setItem('onesolar:pm-activity', activityTab); } catch { /* fine */ }
      el.querySelectorAll('[data-activity-tab]').forEach((x) => { x.classList.toggle('is-on', x === t); x.setAttribute('aria-selected', String(x === t)); });
      el.querySelector('[data-feed]').innerHTML = feed(activityTab);
      reopenComments();   // one that was being changed is still open, with its words
      return;
    }
    if (d.openCard) {
      if (d.openCard === 'dependency') return void ((await depDialog(b, item)) && again());
      opened.add(`${item.id}:${d.openCard}`);
      return void showCard(d.openCard).querySelector('input:not([type=hidden])')?.focus();
    }
    if (d.openUnder !== undefined) {
      opened.add(`${item.id}:related`);
      const box = el.querySelector('[data-under]');
      (box.hidden = false), t.remove();
      return void box.querySelector('input:not([type=hidden])')?.focus();
    }
    if (d.editComment) return void editComment(liveComments.find((c) => c.id === d.editComment));
    if (d.pin) {
      const on = !liveComments.find((c) => c.id === d.pin).pinned_at;
      return void fresh(() => pm.pinComment(d.pin, on), on ? 'Pinned to the top of this item.' : 'Unpinned. The comment is still in Activity.');
    }
    if (d.pinAll !== undefined) return void (el.querySelectorAll('[data-pin-more]').forEach((q) => (q.hidden = false)), t.remove());
    if (d.goComment) {
      if (activityTab === 'history') el.querySelector('[data-activity-tab="comments"]').click();
      const at = el.querySelector(`[data-comment-id="${CSS.escape(d.goComment)}"]`);
      at.scrollIntoView({ block: 'center' });
      at.classList.add('is-found');
      return;
    }
    if (d.copyLink !== undefined) return void copyLink();
    if (d.block) {
      if (d.block === '0') return void saveField({ b, item, cfg, root: el, after: again }, { blocked: false, blocked_reason: '' });
      const said = await askStuck(pm.rpc, item, { title: `${item.key} can't go on`, ok: item.blocked ? 'Save' : 'Mark as blocked', required: false, placeholder: 'Alex, until Friday',
        hint: 'It shows in red here and on its card, until someone says it isn\'t blocked any more.' });
      if (!said) return;
      if (said.who) return void fresh(() => saveStuck(pm.rpc, item.id, said), 'Asked. They find it in their Inbox.');
      return void saveField({ b, item, cfg, root: el, after: again }, { blocked: true, blocked_reason: said.why });
    }
    if (d.shareAlumni !== undefined) return void (location.href = showAlumniHref(item.id));
    if (d.pinField) return void (togglePin(d.pinField), again());
    if (d.hideEmpty !== undefined) return void (setItemPrefs({ ...itemPrefs(), hideEmpty: !itemPrefs().hideEmpty }), again());
    if (d.copyItem !== undefined) {
      const made = await copyDialog(b, cfg, item, checks.steps());
      if (made) toast(`Made ${made.key}, a copy of ${item.key}.`, 'ok', { undoLabel: 'Open it', undo: () => (location.hash = itemHref(made.key)) });
      return;
    }
    if (d.showAll !== undefined) return void (opened[all ? 'delete' : 'add'](`${item.id}:all`), again());
    if (d.viewSteps !== undefined) return void import('./workflowEditor.js').then((m) => m.showWorkflow(b, cfg, item));
    if (d.addPicture !== undefined) return void (editDescription(), choosePictures(el.querySelector('[data-desc] textarea')));
    if (d.makeMove) return void makeMove(t, { b, item, cfg, root: el, after: () => again() }, cfg.transitions.find((q) => q.id === d.makeMove));
    if (d.editDesc !== undefined) editDescription();
    else if (d.watch !== undefined) fresh(() => pm.watch(item.id, !watchers.includes(b.me)));
    else if (d.deleteItem !== undefined) {
      const count = await attempt(() => pm.deleteItem(item.id, true));
      if (!count) return;
      const under = count.items - 1;
      const ok = await formDialog({ title: `Delete ${esc(item.key)}?`, submit: 'Delete', danger: true,
        body: `<p><strong>${esc(item.title)}</strong>${under ? ` and the <strong>${under} item${under === 1 ? '' : 's'} under it</strong>` : ''} will be deleted, with ${under ? 'their' : 'its'} comments, history, checklist, links and files.</p>
          <p class="muted">You (and anyone who can delete in this Space) can put it back from <a href="${esc(appUrl('inbox/#/deleted'))}">Recently deleted</a> for 90 days. To keep it but get it out of the way, use Archive instead.</p>`,
        onSubmit: () => pm.deleteItem(item.id) });
      if (!ok) return;
      if (el.closest('.peek')) closeAfter();   // back to the board or list it was opened from
      else location.hash = lastAt(projectHref(project.key));
      toast(`Deleted ${item.key}${under ? ` and ${under} item${under === 1 ? '' : 's'} under it` : ''}.`, 'ok', { undo: async () => {
        if (await attempt(() => api.undoDelete('work_item', item.id).then(() => true), `${item.key} is back.`)) location.hash = itemHref(item.key);
      } });
    } else if (d.archive !== undefined) (await ask(item.archived_at ? { title: `Restore ${item.key}?`, ok: 'Restore' } : { title: `Archive ${item.key} and everything under it?`, text: 'It can be restored.', ok: 'Archive' })) && fresh(() => pm.archiveItem(item.id, !item.archived_at));
    else if (d.approve || d.reject) {
      const note = d.reject ? await askText({ title: 'Send it back', label: 'Why isn\'t it approved?', ok: 'Send back', multiline: true }) : '';
      if (d.reject && !note) return;
      fresh(() => pm.decideApproval(d.approve || d.reject, !!d.approve, note), d.approve ? 'Approved.' : 'Sent back.');
    } else if (d.accept !== undefined) fresh(() => pm.accept(item.id, d.accept === '1'), d.accept === '1' ? 'Accepted.' : 'Acceptance withdrawn.');
    else if (d.checkDel) checks.remove(d.checkDel);
    else if (d.unlink) fresh(() => pm.unlink(d.unlink));
    else if (d.addDep !== undefined) (await depDialog(b, item)) && again();
    else if (d.addRef !== undefined) (await refDialog(item, d.addRef || null)) && again();
    else if (d.unref) fresh(() => pm.removeRef(d.unref));
    else if (d.usePart) {
      const r = x.refs.find((q) => q.id === d.usePart);
      t.disabled = true;   // a second tap doesn't open a second one
      const { usePartFor, qty, newOpId } = await import('../inventory/kit.js');
      const done = await attempt(() => usePartFor(r.ref_id, { id: item.id, key: item.key, title: item.title, still: needsOf(r).still }).then((v) => v || 'cancelled'));
      t.disabled = false;
      if (!done || done === 'cancelled') return;
      await again();
      const o = stock.find((q) => q.id === r.ref_id);
      toast(`Used ${qty(done.qty, o)} of ${o.name}. ${qty(done.available, o)} left in stock.`, 'ok', {
        undo: () => fresh(() => pm.undoPartUse(newOpId(), done.op), 'Undone: back in stock.') });
    }
    else if (d.refQty) {
      const v = await askText({ title: 'How many does this need?', label: 'Quantity', required: false, ok: 'Save', value: d.qty,
        hint: "The whole amount, counting any already used. What isn't used yet is reserved in Inventory until this item is done. Leave it empty to reserve none.",
        check: (t) => (Number(t) > 0 ? '' : 'Enter a quantity above 0, or leave it empty.') });
      if (v === null) return;
      const n = v.trim() === '' ? null : Number(v);
      fresh(() => pm.setRefQty(d.refQty, n), n === null ? 'Not reserved.' : 'Reserved.');
    }
    else if (d.delComment) (await ask({ title: 'Remove this comment?', ok: 'Remove comment', danger: true })) && fresh(() => pm.editComment(d.delComment, null));
    else if (d.moveProject !== undefined) {
      const moved = await moveDialog(b, item);
      if (moved) {
        setFlash(`${item.key} is now ${moved.key}. Its history, comments and documents came with it.`);
        location.hash = itemHref(moved.key);
      }
    }
  });
  el.addEventListener('change', (e) => {
    if (e.target.dataset.check) checks.tick(e.target.dataset.check, e.target.checked);
  });
  // comments: Enter posts (what's changed in one, too), Shift+Enter starts a new line
  enterPosts(el, '[data-comment] textarea, [data-comment-body] textarea', (box) => box.form.requestSubmit());
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target.matches('[data-check-add]')) {
      const text = checkBox.value.trim();
      checkBox.value = '';
      if (text) checks.add(text);
    } else if (e.target.matches('[data-comment]')) {
      const body = e.target.querySelector('textarea').value.trim();
      if (!body || posting.has(item.id)) return;   // a double tap posts it once, also when the page is drawn again meanwhile
      posting.add(item.id);
      const sent = e.target.querySelector('textarea').value;
      let first = false;
      const ok = await attempt(() => pm.comment(item.id, body, findMentions(body, b.people)).catch((err) => { first = !!err.firstTry; throw err; }));
      posting.delete(item.id);   // if it wasn't saved, what they wrote is still there to send again
      if (first) return void again();   // an earlier try is posted: show it, and keep what's in the box now
      if (!ok) return;
      clearSent(`item:${item.id}:comment`, sent);
      await again();
      // ready for the next one, unless they've gone on to another box (or a phone's keyboard would come up)
      if (!touchKeyboard() && !document.activeElement?.closest?.('input, textarea, select, [contenteditable="true"], dialog, .pm-pick')) itemRoot().querySelector('[data-comment] textarea')?.focus({ preventScroll: true });
    }
  });

  // An editor that was open when the page was drawn again (or when the sign-in expired): open here too.
  onceOpen(`item:${item.id}:comment`);
  if (may('comment') && !item.archived_at) reopenComments();
  if (mayEdit) {
    if (typingOn(descBox)) editDescription();
    const title = typingOn(titleBox) && el.querySelector('[data-rename-title]');
    if (title) renameTitle(title);
    const field = [...el.querySelectorAll('[data-edit-field]')].find((x) => typingOn(fieldBox(x.dataset.editField, 'TEXTAREA')) || typingOn(fieldBox(x.dataset.editField, 'INPUT')));
    if (field) editInPlace(field);
  }
}

/**
 * 151: what to do when the owner ticks a step or adds a file to an item that hasn't started (item id → { item, run }, set each time
 * its page is drawn). The database decides: a move that asks for anything, or that they can't make, doesn't happen.
 */
const startsItself = new Map();
/** Saves this item's checklist and says what went wrong; it outlives the page, so it looks for the box when it needs it. */
function itemChecks(itemId) {
  let left = [];   // steps that weren't added and aren't back in the box
  const saver = checklistSaver(async (c) => {
    const now = await pm.saveCheck(itemId, c);
    if (c.kind === 'tick' && c.done) startsItself.get(itemId)?.run('step');   // not waited for: the tick is saved
    return now;
  }, {
    refused(err, c) {
      const box = document.querySelector(`[data-check-add="${CSS.escape(itemId)}"] input`);
      if (c.kind === 'add' && box && !box.value) box.value = c.text;
      else if (c.kind === 'add') left.push(`"${c.text}"`);
      toast(`${left.length ? `Not added: ${left.join(', ')}. ` : ''}${friendly(err)}`, 'bad');
      if (!saver.unsaved()) left = [];
    },
    waiting: () => toast('Couldn\'t reach one.solar. The checklist isn\'t saved yet; it keeps trying while one.solar is open.', 'bad'),
    gone: () => toast('Someone else removed that step.', 'bad'),
  });
  return saver;
}
// A checklist change still on its way when the tab closes: the browser asks first.
window.addEventListener('beforeunload', (e) => { if (checklistsUnsaved()) { e.preventDefault(); e.returnValue = ''; } });

/** Where the item shows: in the panel beside a board or list, or as its own page. */
const itemRoot = () => document.querySelector('.peek-page') || document.getElementById('app');
/**
 * Before the item is drawn again: remembers the card being used (or the first one in sight) and where it is on the screen.
 * Call the answer after: that card is back there, also when files or pictures above it come in later, until the person moves.
 */
function holdPlace() {
  const CARDS = '[data-card], [data-desc-card], [data-activity], .pm-side-card, .page-header';
  const nameOf = (n) => (n.dataset.card ? `[data-card="${n.dataset.card}"]` : ['[data-desc-card]', '[data-activity]', '.pm-side-card', '.page-header'].find((s) => n.matches(s)));
  const box = itemRoot().closest('.peek-body'), cards = [...itemRoot().querySelectorAll(CARDS)].filter((n) => n.offsetParent);
  const top = box ? box.getBoundingClientRect().top : 0;
  const card = document.activeElement?.closest?.(CARDS) || cards.find((n) => n.getBoundingClientRect().bottom > top + 40);
  if (!card || !itemRoot().contains(card)) return () => {};
  const name = nameOf(card), was = card.getBoundingClientRect().top;
  return () => {
    const root = itemRoot();
    const fix = () => {
      const now = root.querySelector(name), by = now?.offsetParent ? now.getBoundingClientRect().top - was : 0;
      if (Math.abs(by) > 1) (box || window).scrollBy({ top: by, behavior: 'instant' });
    };
    const grows = new ResizeObserver(fix), moves = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    const stop = () => { grows.disconnect(); moves.forEach((k) => window.removeEventListener(k, stop, true)); };
    fix();
    grows.observe(root);
    moves.forEach((k) => window.addEventListener(k, stop, { capture: true, passive: true }));
    setTimeout(stop, 2000);
  };
}

/** A way to find this control again once the page has been drawn again. */
function placeOf(node) {
  if (node.closest('[data-comment]')) return '[data-comment] textarea';
  const t = node.closest('[data-ie], [data-edit-field], button, summary, input, a[href]');
  if (!t) return null;
  const at = [...t.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'name' || a.name === 'href');
  return at.length ? t.tagName.toLowerCase() + at.map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('') : null;
}
function backTo(place) {
  if (!place || document.activeElement !== document.body || document.querySelector('dialog[open], .pm-pick')) return;
  if (place.startsWith('[data-comment]') && !matchMedia('(pointer: fine)').matches) return;   // don't bring up a phone's keyboard
  const seen = (where) => [...itemRoot().querySelectorAll(where)].find((n) => n.offsetParent !== null);
  (seen(place) || (/data-(move-to|step|make-move)=/.test(place) && (seen('.pm-top-do button, [data-request] .btn-primary') || seen('[data-request] [data-make-move]'))))?.focus?.({ preventScroll: true });   // moved: on to the next move
}

/**
 * A box to type in, with what it finds in a list under it. The first one is picked, and Enter in the box takes it, as in the search on
 * top; pressed before the answer is there, it waits for it. `search()` fills the list. Gives back a way to look again now.
 */
function findsInto(form, q, list, search) {
  let timer = null, busy = null, seq = 0;
  const run = () => {
    clearTimeout(timer);
    timer = null;
    const mine = ++seq;
    return (busy = search(() => mine === seq).then(() => { if (list.options.length && list.selectedIndex < 0) list.selectedIndex = 0; })
      .catch((err) => toast(err.message, 'bad')).finally(() => { if (mine === seq) busy = null; }));
  };
  q.oninput = () => (clearTimeout(timer), (timer = setTimeout(run, 250)));
  q.onkeydown = async (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    while (timer || busy) await (timer ? run() : busy);
    if (q.isConnected) form.requestSubmit();
  };
  return run;
}
/** Items for what was typed: its title or number has it, then one that has another form of the words ("welding": "Weld the frame"), then what's written in it. */
async function findItems(q) {
  const [page, near] = await Promise.all([pm.search({ q, limit: 20, sort: 'updated', dir: 'desc' }), searchLinks('item', q).catch(() => [])]);
  const keys = near.map((r) => r.code).filter((k) => !page.items.some((i) => i.key === k));
  const more = keys.length ? (await pm.search({ filter: { f: 'key', op: 'in', v: keys }, limit: 20 })).items.sort((a, c) => keys.indexOf(a.key) - keys.indexOf(c.key)) : [];
  return [...page.items.filter((i) => !i.found), ...more, ...page.items.filter((i) => i.found)];
}

/** Find another item (any project I can see) and say which way the dependency goes. */
function depDialog(b, item) {
  let found = [];
  return formDialog({
    title: `Add a dependency to ${esc(item.key)}`, submit: 'Add',
    body: `<div class="field"><label for="dep-q">Find the other item</label><input id="dep-q" type="search" placeholder="Title or key, in any Space you can see" autocomplete="off">
        <select name="other" size="6" required aria-label="Matching items"></select></div>
      <fieldset class="pm-section"><legend>Which comes first?</legend>
        <label class="pm-check"><input type="radio" name="dir" value="in" checked> ${esc(item.key)} waits on the other item</label>
        <label class="pm-check"><input type="radio" name="dir" value="out"> The other item waits on ${esc(item.key)}</label></fieldset>
      <div class="form-grid"><div class="field span-2"><label for="dep-kind">How</label><select id="dep-kind" name="kind">
          <option value="FS">Starts after the first one finishes (most common)</option><option value="SS">Starts after the first one starts</option>
          <option value="FF">Finishes after the first one finishes</option><option value="SF">Finishes after the first one starts</option></select></div>
        <div class="field span-2"><label for="dep-lag">Gap (working days)</label><input id="dep-lag" name="lag" type="number" value="0" min="-365" max="365"><div class="hint">Negative means they can overlap by that much.</div></div></div>`,
    onOpen(form) {
      const box = form.querySelector('#dep-q');
      findsInto(form, box, form.elements.other, async (current) => {
        const q = box.value.trim();
        const rows = q ? (await findItems(q).catch((err) => (toast(`The search didn't work: ${err.message}`, 'bad'), []))).filter((i) => i.id !== item.id) : [];
        if (!current()) return;   // they kept typing
        found = rows;
        form.elements.other.innerHTML = found.map((i) => `<option value="${esc(i.id)}">${esc(i.key)} · ${esc(i.title)} (${esc(b.projectById.get(i.project_id)?.name || '')})</option>`).join('');
      });
    },
    onSubmit(form) {
      const other = form.elements.other.value;
      const inbound = form.elements.dir.value === 'in';
      return pm.link({ from: inbound ? other : item.id, to: inbound ? item.id : other, kind: form.elements.kind.value, lag_days: Number(form.elements.lag.value) || 0 });
    },
  });
}

/** Link a record from another one.solar app (any kind in the link registry, 068): search, pick, optional note. */
/**
 * Link a record from another app, or a related item (V1: one button, the kind picked inside). Kinds the person's role
 * can't use (the app's own rule, checked by the database) aren't offered.
 */
export async function refDialog(item, first) {
  const all = await linkTypes().catch(() => []);
  const usable = (await Promise.all(all.map((t) => searchLinks(t.key, '').then(() => t, () => null)))).filter(Boolean);
  if (!usable.length) return toast('Your role can\'t link any kind of record here.', 'bad'), null;
  let kind = usable.some((t) => t.key === first) ? first : usable[0].key;
  const typeOf = () => usable.find((t) => t.key === kind);
  return formDialog({
    title: 'Link a record', submit: 'Link it',
    body: `<div class="field"><span class="small muted" id="ref-kind-label">What kind</span>
        <span role="tablist" class="pm-seg" aria-labelledby="ref-kind-label">${usable.map((t) => `<button type="button" role="tab" data-ref-kind="${esc(t.key)}" aria-selected="${t.key === kind}">${esc(t.label)}</button>`).join('')}</span></div>
      <div class="field"><label for="ref-q">Find it</label><input id="ref-q" type="search" placeholder="${esc(typeOf().search_hint)}" autocomplete="off">
        <div class="hint" data-ref-hint>Type to search, type its number (like ${esc(item.key)}), or paste a one.solar link.</div>
        <select name="ref" size="6" required aria-label="Matches"></select></div>
      <div class="field"><label for="ref-note">Note (optional)</label><input id="ref-note" name="note" type="text" maxlength="300" placeholder="${esc(typeOf().note_hint)}"></div>`,
    onOpen(form) {
      const q = form.querySelector('#ref-q');
      const hint = form.querySelector('[data-ref-hint]');
      const pick = (key) => {
        kind = key;
        form.querySelectorAll('[data-ref-kind]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.refKind === key)));
        q.placeholder = typeOf().search_hint;
        form.querySelector('#ref-note').placeholder = typeOf().note_hint;
      };
      const search = findsInto(form, q, form.elements.ref, async (current) => {
        const text = q.value.trim();
        let rows = [];
        let note = 'Type to search, type its number, or paste a one.solar link.';
        const pasted = linkFromUrl(text);
        if (pasted) {
          // a pasted link: go to its kind and show just that record
          if (!usable.some((t) => t.key === pasted.kind)) note = 'Your role can\'t link that kind of record.';
          else {
            pick(pasted.kind);
            rows = pasted.id ? [...(((await describeLinks([{ kind: pasted.kind, ref_id: pasted.id }])).get(pasted.kind) || new Map()).values())]
              : (await searchLinks(pasted.kind, pasted.code).catch(() => [])).filter((r) => String(r.code || '').toUpperCase() === pasted.code);
            note = rows.length ? 'Found the record that link points to.' : 'That link\'s record doesn\'t exist, or you can\'t see it.';
          }
        } else if (text) {
          rows = exactFirst(await searchLinks(kind, text).catch((err) => (toast(err.message, 'bad'), [])), text);
        } else if (kind === 'item') {
          // nothing typed: the items opened lately on this device
          const keys = recentItems().map((r) => r.key).filter((k) => k !== item.key);
          rows = keys.length ? (await pm.search({ filter: { f: 'key', op: 'in', v: keys }, limit: 8 }).catch(() => ({ items: [] }))).items
            .sort((a, c) => keys.indexOf(a.key) - keys.indexOf(c.key)).map((i) => ({ id: i.id, code: i.key, title: i.title })) : [];
          if (rows.length) note = 'Recently viewed. Type to search for others.';
        }
        if (!current()) return;
        rows = rows.filter((r) => !(kind === 'item' && r.id === item.id));
        hint.textContent = note;
        form.elements.ref.innerHTML = rows.map((r) => `<option value="${esc(r.id)}">${esc(linkOption(r))}</option>`).join('');
      });   // (an exact number match comes first)
      form.querySelectorAll('[data-ref-kind]').forEach((btn) => (btn.onclick = () => {
        pick(btn.dataset.refKind);
        if (linkFromUrl(q.value)) q.value = '';
        search();
        q.focus();
      }));
      q.addEventListener('paste', () => setTimeout(search, 0));
      search();
      q.focus();
    },
    onSubmit: (form) => pm.addRef(item.id, kind, form.elements.ref.value, form.elements.note.value.trim()),
  });
}

/** Move to another project: pick the project, then what kind of item it becomes there. */
async function moveDialog(b, item) {
  const targets = b.projects.filter((p) => p.id !== item.project_id && !p.archived_at && can(b, p.id, 'create'));
  if (!targets.length) return toast('There\'s no other Space you can add items to.', 'bad'), null;
  const shapes = new Map();
  const typesOf = async (id) => shapes.get(id) || shapes.set(id, (await pm.shapes([id])).types.filter((t) => !t.archived_at)).get(id);
  return formDialog({
    title: `Move ${esc(item.key)} to another Space`, submit: 'Move it',
    body: `<p class="muted">It gets the other Space's next number; its old name still opens it. History, comments, checklist, documents and links come along. Items under it stay here.
        Custom fields the other Space doesn't have are kept in the history only.</p>
      <div class="field">${spaceField(b, targets, { id: 'mv-project' })}</div>
      <div class="field"><label for="mv-type">It becomes a</label><select id="mv-type" name="type" required></select></div>`,
    onOpen(form) {
      const fill = async () => (form.elements.type.innerHTML = (await typesOf(form.elements.project.value)).map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join(''));
      form.elements.project.onchange = fill;
      fill();
    },
    onSubmit: (form) => pm.moveItem(item.id, { project_id: form.elements.project.value, type_id: form.elements.type.value }),
  });
}

// ---- per-person item page settings (this device): pinned fields, hide empty ones ----------------------------
const PREFS = 'pm.itemPrefs';
function itemPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}');
    return { pinned: Array.isArray(p.pinned) ? p.pinned.slice(0, 20) : [], hideEmpty: p.hideEmpty !== false };   // C2: hidden unless you show them
  } catch {
    return { pinned: [], hideEmpty: true };
  }
}
function setItemPrefs(p) {
  try {
    localStorage.setItem(PREFS, JSON.stringify(p));
  } catch { /* private window: it just isn't kept */ }
}
function togglePin(key) {
  const p = itemPrefs();
  p.pinned = p.pinned.includes(key) ? p.pinned.filter((k) => k !== key) : [...p.pinned, key];
  setItemPrefs(p);
}

/**
 * Copy an item: a new one in the same project with the same kind, fields and (if ticked) checklist and parent.
 * It starts in the first status, with you as its reporter; comments, history, files and links aren't copied.
 */
function copyDialog(b, cfg, item, checklist) {
  return formDialog({ title: `Copy ${esc(item.key)}`, submit: 'Make the copy',
    body: `<div class="field"><label for="cp-title">Title</label><input id="cp-title" name="title" type="text" maxlength="200" required value="${esc(`Copy of ${item.title}`.slice(0, 200))}"></div>
      <label class="pm-check"><input type="checkbox" name="checklist" ${checklist.length ? 'checked' : 'disabled'}> The checklist (${checklist.length} step${checklist.length === 1 ? '' : 's'}, unticked)</label>
      ${item.parent_id ? '<label class="pm-check"><input type="checkbox" name="parent" checked> Under the same parent</label>' : ''}
      <label class="pm-check"><input type="checkbox" name="dates"> The same start and due dates</label>
      <p class="hint">Fields, owner, priority, labels and the description come along. Comments, history, files and links don't. It starts in the first status.</p>`,
    onOpen: (f) => f.elements.title.select(),
    onSubmit: (f) => pm.createItem(newId(), {
      project_id: item.project_id, type_id: item.type_id, title: f.elements.title.value.trim(),
      description: item.description || '', acceptance: item.acceptance || '', priority: item.priority, owner_id: item.owner_id || null,
      division_id: item.division_id || null, subsystem_id: item.subsystem_id || null, vehicle: item.vehicle || '', estimate_hours: item.estimate_hours,
      labels: item.labels || [], custom: item.custom || {}, program_id: item.program_id || null,
      ...(f.elements.parent?.checked ? { parent_id: item.parent_id } : {}),
      ...(f.elements.dates.checked ? { start_date: item.start_date, due_date: item.due_date } : {}),
      checklist: f.elements.checklist.checked ? checklist.map((c) => c.text) : [],
    }),
  });
}
