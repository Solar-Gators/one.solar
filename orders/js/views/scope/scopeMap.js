/**
 * CE Scope Map: #/scope/map, /list, /rules ("Where two meet") and /changes; ?topic=, ?division= or ?rule= opens one beside it.
 * Who owns what on the car. Everyone on the team looks; Chief Engineers and Admins change it (162), and every change can be
 * taken back. Phones open on the list. The panel and its forms: panel.js. The drawing's sums: ../../scope/shape.js.
 */
import { esc, fmtDate, fmtDateTime, moreMenu } from '../../ui.js';
import { quickButton } from '../../viewBar.js';
import { ask } from '../../../../shared/ask.js';
import { toast } from '../../../../shared/toast.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { findIn } from '../../../../shared/find-words.js';
import { friendlyMessage } from '../../messages.js';
import { guardLeaving, askLeave, releaseGuard } from '../../leaveGuard.js';
import { scopeApi } from '../../scope/api.js';
import { colorRule, toneOf } from '../../../../shared/look.js';
import { OLD_KEY, readOld, differs } from '../../scope/oldCopy.js';
import { CES, doing, VIEW, CIRCLES, PLATES, cesOf, labelOf, widthOf, regionAt, tidy, nearest, middle } from '../../scope/shape.js';
import { panelHtml, readForm, wordOf, valueWords } from './panel.js';
import { appTitle } from '../../../../shared/icons.js';

const phone = () => matchMedia('(max-width: 759px)').matches;
const HEX = /^#[0-9a-f]{6}$/i;

/** What the person chose, kept while they go between the tabs. */
const S = { q: '', quick: '', group: 'owner', at: 0, move: false, form: null };
let data = null, now = null;   // the map as last read; the page on screen

/** The database's answer, easier to use: topics, rules and divisions with their id and version beside their words. */
function shape(home) {
  const of = (kind) => home.records.filter((r) => r.kind === kind).map((r) => ({ ...r.body, id: r.id, version: r.version }));
  const site = new Map(home.divisions.map((d) => [d.id, d]));
  const divisions = CES.map((id) => of('division').find((d) => d.id === id)).filter(Boolean).map((d) => ({ ...d, name: site.get(d.division)?.name || d.name, subs: site.get(d.division)?.subs || [], chiefs: home.chiefs[d.id] || [], color: HEX.test(d.color) ? d.color : '#6b7a8c' }));
  const topics = of('topic').map((t) => ({ short: '', about: '', notes: '', confirm: '', ...t, helps: t.helps || [], subs: t.subs || [], links: t.links || [] })).sort((a, b) => a.name.localeCompare(b.name));
  return { at: Date.now(), home, edit: home.edit, mine: home.mine, last: home.last, site: home.divisions, topics, rules: of('rule'), divisions,
    subs: new Map(home.divisions.flatMap((d) => d.subs.map((s) => [s.id, { ...s, division: d.name }]))) };
}
async function load(fresh) {
  if (!data || fresh || Date.now() - data.at > 30000) data = shape(await scopeApi.home());
  return data;
}

// ---- names, used by the panel too ----
export const M = {
  get data() { return data; },
  ce: (id) => data.divisions.find((d) => d.id === id),
  topic: (id) => data.topics.find((t) => t.id === id),
  rule: (id) => data.rules.find((r) => r.id === id),
  everyone: (t) => (t.owner === 'shared' ? CES : [t.owner, ...t.helps]),
  owner: (id) => (id === 'shared' ? 'All four Chief Engineers' : M.ce(id) ? `Chief Engineer, ${M.ce(id).name}` : 'Nobody yet'),
  dot: (id) => (id === 'shared' || id === 'all' ? '<i class="sm-dot is-all"></i>' : `<i class="sm-dot" data-ce="${esc(id)}"></i>`),
  region: (k) => (k === 'all' ? 'All four' : cesOf(k).map((c) => M.ce(c)?.name).join(' + ')),
  regions: () => [...CES, ...data.rules.map((r) => r.id)],
  tag: (t) => `<button type="button" class="sm-tag" data-ce="${esc(t.owner)}" data-topic="${esc(t.id)}">${M.dot(t.owner)}${esc(labelOf(t))}</button>`,
};

const words = (t) => [t.short, t.notes, ...doing(t).flatMap((c) => t[`does.${c}`]), ...t.subs.map((s) => data.subs.get(s)?.name), ...M.everyone(t).map((c) => M.ce(c)?.name)].filter(Boolean);
/** The topics a search finds, best first. */
const find = (q) => findIn(data.topics, q, (t) => ({ name: t.name, words: words(t), line: t.about }), { every: true }).map((x) => x.item);
const QUICK = {
  mine: ['My division', (t) => M.everyone(t).some((c) => data.mine.includes(c)), () => data.mine.length],
  confirm: ['To confirm', (t) => t.confirm, () => true],
  unchecked: ['Not checked yet', (t) => !t.checked, () => data.edit && S.quick === 'unchecked'],
  nosub: ['No subsystem yet', (t) => !t.subs.length && t.owner !== 'shared', () => data.edit],
};

export async function renderScope(el, ctx) {
  if (Number(ctx.config.schemaVersion) < 162) {
    el.innerHTML = '<section class="card no-access"><h1>The CE Scope Map is being moved</h1><p>The database needs an update first. Try again in a few minutes.</p></section>';
    return;
  }
  const query = ctx.params.query;
  let view = ctx.params.parts[0] || (phone() ? 'list' : 'map');
  let open = ['topic', 'division', 'rule'].map((kind) => query.get(kind) && { kind, id: query.get(kind) }).find(Boolean) || null;
  if (S.form && !(open && S.form.kind === open.kind && (S.form.id || 'new') === open.id)) S.form = null;
  await load();
  if (open?.id === 'new' && !S.form) open = null;
  if (open && open.id !== 'new' && !M[open.kind === 'division' ? 'ce' : open.kind](open.id)) await load(true);   // a link to something just added
  if (view !== 'map' || !data.edit) S.move = false;
  const of = query.get('of') || null;   // Changes: of one topic
  let log = null, more = false, opener = null, drag = null, dragged = false, shown = new Set();
  const old = () => { try { return data.edit ? readOld(localStorage.getItem(OLD_KEY)) : null; } catch { return null; } };

  el.classList.add('scope-page');
  el.innerHTML = '<style data-colors></style><div data-head></div><div data-body></div><div data-panel></div><p class="sr-only" role="status" data-say></p>';
  const $ = (s) => el.querySelector(s), $$ = (s) => [...el.querySelectorAll(s)];
  const say = (text) => ($('[data-say]').textContent = text);
  const href = (v, more = '') => `#/scope/${v}${more}`;

  // ---- what's shown ----
  const passes = () => { const hit = S.q ? new Set(find(S.q).map((t) => t.id)) : null, f = QUICK[S.quick]?.[1]; return new Set(data.topics.filter((t) => (!hit || hit.has(t.id)) && (!f || f(t))).map((t) => t.id)); };

  function drawHead() {
    $('[data-colors]').textContent = data.divisions.map((d) => colorRule(`[data-ce="${d.id}"]`, '--ce', d.color)).join('')
      + `.sm-dot.is-all{background:conic-gradient(${data.divisions.map((d, i) => `${toneOf(d.color) ? `var(--tone-${toneOf(d.color)})` : d.color} ${i * 25}% ${i * 25 + 25}%`).join(',')})}`;
    const checked = data.topics.filter((t) => t.checked).length, copy = old();
    $('[data-head]').innerHTML = `<div class="page-header"><div><h1${view === 'map' ? '' : ` data-crumb="${{ list: 'List', rules: 'Where two meet', changes: 'Changes', old: 'The old copy' }[view]}"`}>${appTitle('scope', 'CE Scope Map')}</h1></div>
      <div class="card-actions">${data.edit ? (checked < data.topics.length ? `<button type="button" class="btn${S.quick === 'unchecked' ? ' is-on' : ''}" data-main="Check topics" data-main-plain data-do="toCheck">Check topics</button><button type="button" class="btn" data-main-also="New topic" data-do="new">+ New topic</button>`
        : '<button type="button" class="btn" data-main="New topic" data-do="new">+ New topic</button>') : ''}${moreMenu([
        data.edit && '<button type="button" data-do="move">Move labels on the map</button>', data.edit && '<button type="button" data-do="tidy">Tidy up all labels</button>',
        '<button type="button" data-do="who">Who can change it</button>', '<button type="button" data-do="print">Print or save as PDF</button>'])}</div></div>
      ${checked < data.topics.length ? `<p class="sm-prelim" role="note"><b>Not checked yet.</b> ${checked} of ${data.topics.length} topics.</p>` : ''}
      ${copy && view !== 'old' ? `<p class="sm-note">This browser still has a copy from the old page${copy.savedAt && !Number.isNaN(Date.parse(copy.savedAt)) ? `, saved ${esc(fmtDate(copy.savedAt))}` : ''}. It was never anywhere else. <a href="${href('old')}">See what's in it</a></p>` : ''}
      <nav class="page-tabs" aria-label="CE Scope Map">${[['map', 'Map'], ['list', 'List'], ['rules', 'Where two meet'], ['changes', 'Changes']].map(([k, n]) => `<a href="${href(k)}"${view === k ? ' class="active" aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`;
  }
  const count = (k) => data.topics.filter(QUICK[k][1]).length;
  const bar = (extra = '') => `<div class="sm-bar"><div class="sm-quick" role="group" aria-label="Show only">${Object.keys(QUICK).filter((k) => QUICK[k][2]()).map((k) => quickButton(QUICK[k][0], { n: count(k), on: S.quick === k, attrs: `data-quick="${k}"` })).join('')}</div>
    <div class="sm-find"><input type="search" data-q placeholder="Find a topic, a part or a job" aria-label="Find on the map" role="combobox" aria-expanded="false" aria-controls="sm-hits" autocomplete="off" spellcheck="false" value="${esc(S.q)}"><div class="sm-hits" id="sm-hits" role="listbox" aria-label="Topics" hidden></div></div>${extra}</div>`;

  /** Where a label goes; one at the edge stays whole. */
  const spot = (t) => `left:${(((Math.max(VIEW.x + widthOf(t) / 2 + 4, Math.min(VIEW.x + VIEW.w - widthOf(t) / 2 - 4, t.x)) - VIEW.x) / VIEW.w) * 100).toFixed(2)}%;top:${(((t.y - VIEW.y) / VIEW.h) * 100).toFixed(2)}%`;
  const ask1 = (t) => (t.confirm ? '<span class="sm-ask" title="Still to confirm" aria-label="still to confirm">?</span>' : '');
  const chips = () => data.topics.map((t) => `<button type="button" class="sm-chip${shown.has(t.id) ? '' : ' is-dim'}${S.q && shown.has(t.id) ? ' is-hit' : ''}${open?.id === t.id ? ' is-open' : ''}" data-ce="${esc(t.owner)}" data-of="${M.everyone(t).join(' ')}" data-topic="${esc(t.id)}" style="${spot(t)}"
      title="${esc(`${t.name}: ${M.owner(t.owner)}`)}" aria-label="${esc(`${t.name}, ${M.owner(t.owner)}${t.confirm ? ', still to confirm' : ''}`)}">${M.dot(t.owner)}${esc(labelOf(t))}${ask1(t)}</button>`).join('');
  const stage = (labels) => `<svg viewBox="${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}" aria-hidden="true">${CIRCLES.map((c) => `<ellipse class="sm-lobe" data-ce="${c.ce}" data-division="${c.ce}" cx="${c.cx}" cy="${c.cy}" rx="${c.rx}" ry="${c.ry}" transform="rotate(${c.rotate} ${c.cx} ${c.cy})"/>`).join('')}
      ${data.divisions.map((d) => `<text class="sm-plate" data-ce="${d.id}" data-division="${d.id}" text-anchor="middle" x="${PLATES[d.id][0]}" y="${PLATES[d.id][1]}">${esc(d.name)}</text>`).join('')}</svg>${labels}`;
  const lastLine = () => (data.last ? `<a href="${href('changes')}">${data.last.start ? esc(data.last.text) : `Last changed ${esc(fmtDate(data.last.at))} by ${esc(data.last.by)}`}</a>` : '');
  const mapBody = () => `${bar()}${S.move ? '<div class="sm-note"><span><b>Moving labels.</b> Drag one, or use the arrow keys. Where it lands says whose circles it is in; its owner stays the same.</span><button type="button" class="btn btn-sm" data-do="move">Done</button></div>' : ''}
    <div class="sm-legend">${data.divisions.map((d) => `<button type="button" data-division="${d.id}">${M.dot(d.id)}${esc(d.name)}</button>`).join('')}<span class="sm-who">${M.dot('shared')}All four</span><span class="muted">The dot is who owns it. <span class="sm-ask">?</span> still to confirm.</span></div>
    <p class="muted small sm-phonetip">Slide sideways to see the whole map, or use List.</p>
    <div class="sm-scroll" tabindex="0" role="region" aria-label="The map"><div class="sm-stage${S.move ? ' is-moving' : ''}">${stage(`<div data-chips>${chips()}</div>`)}</div></div>
    <div class="sm-under"><span>${data.topics.length} topics</span>${lastLine()}</div>`;

  const rows = (list) => list.map((t) => `<button type="button" class="sm-row" data-topic="${esc(t.id)}"><b>${M.dot(t.owner)}<span>${esc(t.name)}</span>${ask1(t)}</b><span class="d">${esc(t.about)}</span>
    <span class="h">${S.group !== 'owner' ? esc(t.owner === 'shared' ? 'All four' : M.ce(t.owner)?.name) : t.helps.length ? `<span class="muted">Helps:</span> ${esc(t.helps.map((c) => M.ce(c)?.name).join(', '))}` : ''}</span>
    <span class="s">${t.subs.length ? esc(t.subs.map((s) => data.subs.get(s)?.name).filter(Boolean).join(', ')) : '<span class="muted">No subsystem</span>'}</span></button>`).join('');
  function groups(list) {
    if (S.group === 'sub') return [...data.subs.values()].map((s) => [esc(s.name), list.filter((t) => t.subs.includes(s.id))]).concat([['No subsystem yet', list.filter((t) => !t.subs.length)]]);
    if (S.group === 'region') return M.regions().map((r) => [esc(M.region(r)), list.filter((t) => t.region === r)]);
    return [...CES, 'shared'].map((c) => [`${M.dot(c)}${esc(M.owner(c))}`, list.filter((t) => t.owner === c)]);
  }
  const listInner = () => groups(data.topics.filter((t) => shown.has(t.id))).filter((g) => g[1].length).map(([n, l]) => `<section class="sm-list"><h2>${n} <span class="muted">${l.length}</span></h2>${rows(l)}</section>`).join('')
    || `<p class="empty">${data.topics.length ? 'Nothing matches. Clear the search or the filter.' : 'Nothing is on the map yet.'}</p>`;
  const listBody = () => `${bar(`<label class="sm-group">Group by <select data-group>${[['owner', 'Owner'], ['sub', 'Subsystem'], ['region', 'Place on the map']].map(([v, n]) => `<option value="${v}"${S.group === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`)}<div data-list>${listInner()}</div><div class="sm-under"><span></span>${lastLine()}</div>`;

  const ruleCard = (r, buttons = true) => `<section class="card" id="rule-${esc(r.id)}"><div class="card-head"><h2>${r.id === 'all' ? M.dot('shared') : cesOf(r.id).map(M.dot).join('')}${esc(r.name)}</h2>${data.edit && buttons ? `<button type="button" class="btn btn-sm" data-rule="${esc(r.id)}" aria-label="Edit the rule for ${esc(r.name)}">Edit</button>` : ''}</div><p class="sm-text">${esc(r.about)}</p>
    <div class="sm-rule"><b>The rule</b><span class="sm-text">${esc(r.rule)}</span></div>${r.notes ? `<p class="muted sm-text">${esc(r.notes)}</p>` : ''}<div class="sm-tags">${data.topics.filter((t) => t.region === r.id).map(M.tag).join('')}</div></section>`;
  const rulesBody = () => `<p class="muted">The rule for each place where Chief Engineers meet.</p><div class="sm-rules">${data.rules.map((r) => ruleCard(r)).join('')}</div>`;

  function diff(c) {
    const kind = c.kind, keys = Object.keys(c.after || {}).filter((k) => !['x', 'y', 'removed', 'checked'].includes(k));
    if (!keys.length) return '';
    return `<details class="sm-more"><summary>What changed</summary>${keys.map((k) => `<p class="sm-part">${esc(wordOf(k, kind))}</p><div class="sm-diff"><div><small>Before</small>${esc(valueWords(k, c.before[k])) || '<span class="muted">Empty</span>'}</div><div class="is-new"><small>After</small>${esc(valueWords(k, c.after[k])) || '<span class="muted">Empty</span>'}</div></div>`).join('')}</details>`;
  }
  const changesBody = () => `${of ? `<p class="sm-note"><span>Only changes to <b>${esc(M.topic(of)?.name || 'a topic that was removed')}</b>.</span> <a href="${href('changes')}">Show all changes</a></p>` : ''}
    <section class="card sm-logcard"><ul class="sm-log">${log.map((c) => `<li><div><span>${esc(c.text)}</span><small>${c.kind === 'start' ? '' : `${esc(c.by || 'Someone')} · `}${esc(fmtDateTime(c.at))}</small>${diff(c)}</div>${c.undone ? `<span class="muted small">Taken back${c.undone_by ? ` by ${esc(c.undone_by)}` : ''}</span>` : c.back || c.kind === 'start' || !data.edit ? '' : `<button type="button" class="btn btn-sm" data-undo="${c.id}" aria-label="Undo: ${esc(c.text)}">Undo</button>`}</li>`).join('')
      || '<li class="muted">No changes yet.</li>'}</ul></section>${more ? '<p><button type="button" class="btn" data-do="older">Show older changes</button></p>' : ''}
    <p class="muted small">Every change stays here, with who made it and when.${data.edit ? ' Undo takes back only that change.' : ''}</p>`;

  function oldBody() {
    const copy = old();
    if (!copy) return '<p class="empty">There is no copy from the old page in this browser.</p>';
    const list = differs(copy, data.home.records);
    return `<h2>What this browser kept from the old page</h2><p class="muted">The old page saved changes only in the browser they were made in. These parts say something else than the map does now. Open one to see it filled in, and save it only if the map should say that.</p>
      <section class="card sm-logcard"><ul class="sm-log">${list.map((x, i) => `<li><div><span>${esc(x.name || M.ce(x.id)?.name)}</span><small>${x.id ? `Different: ${esc(Object.keys(x.set).map((k) => wordOf(k, x.kind).toLowerCase()).join(', '))}` : 'Not on the map now'}</small></div><button type="button" class="btn btn-sm" data-old="${i}">Open it</button></li>`).join('') || '<li class="muted">Nothing in it is different from the map now.</li>'}</ul></section>
      <p class="form-actions"><button type="button" class="btn" data-do="oldsave">Download the copy</button><button type="button" class="btn btn-ghost" data-do="olddrop">Delete the copy</button></p>`;
  }

  function draw() {
    shown = passes();
    drawHead();
    $('[data-body]').innerHTML = { map: mapBody, list: listBody, rules: rulesBody, changes: changesBody, old: oldBody }[view]();
    if (!(S.form && $('[data-form]'))) drawPanel();   // a form that's open stays as it was typed
  }
  /** Typing in the search: only what it changes, so the box keeps the cursor. */
  function refresh() {
    shown = passes();
    if ($('[data-chips]')) $('[data-chips]').innerHTML = chips();
    if ($('[data-list]')) $('[data-list]').innerHTML = listInner();
  }
  const mark = (text, q) => { const i = text.toLowerCase().indexOf(q.trim().toLowerCase().split(/\s+/)[0]); return i < 0 ? null : [text, i]; };
  function why(t) {   // the line it was found in, when it isn't the name
    const w = S.q.trim().split(/\s+/)[0] || '';
    const line = mark(t.name, w) ? null : [t.about, ...doing(t).flatMap((c) => t[`does.${c}`]), t.notes].map((x) => mark(x, w)).find(Boolean);
    if (!line) return esc(M.owner(t.owner));
    const [text, i] = line, a = Math.max(0, i - 26);
    return `${esc(M.owner(t.owner))} · ${a ? '…' : ''}${esc(text.slice(a, i))}<mark>${esc(text.slice(i, i + w.length))}</mark>${esc(text.slice(i + w.length, i + w.length + 40))}`;
  }
  function hits() {
    const box = $('#sm-hits'), q = $('[data-q]');
    if (!box) return;
    const list = S.q ? find(S.q).slice(0, 8) : [];
    S.at = Math.min(S.at, Math.max(0, list.length - 1));
    box.hidden = !S.q || document.activeElement !== q;
    q.setAttribute('aria-expanded', String(!box.hidden));
    if (list.length && !box.hidden) q.setAttribute('aria-activedescendant', `sm-hit-${S.at}`); else q.removeAttribute('aria-activedescendant');
    box.innerHTML = list.map((t, i) => `<div role="option" id="sm-hit-${i}" data-topic="${esc(t.id)}" aria-selected="${i === S.at}">${M.dot(t.owner)}<b>${esc(t.name)}</b><small>${why(t)}</small></div>`).join('') || '<p class="muted">Nothing matches. Try another word, like “brake” or “antenna”.</p>';
    box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  // ---- the panel ----
  const formNow = () => { const f = $('[data-form]'); return f ? readForm(f, S.form.base) : S.form?.set || {}; };
  const dirty = () => !!S.form && (S.form.id ? Object.keys(formNow()).length > 0 : ['name', 'about', 'notes'].some((k) => formNow()[k]));
  function drawPanel({ focus = false } = {}) {
    const box = $('[data-panel]'), was = box.querySelector('.peek-body')?.scrollTop || 0;
    const x = S.form ? S.form.base : open && M[open.kind === 'division' ? 'ce' : open.kind](open.id);
    if (open && !x) {
      box.innerHTML = `<aside class="peek sm-peek" aria-label="Not on the map"><div class="peek-head"><span class="peek-title"></span><button type="button" class="btn btn-sm btn-ghost" data-do="close" aria-label="Close">✕</button></div><div class="peek-body"><p>This topic isn't on the map any more. <a href="${href('changes', `?of=${encodeURIComponent(open.id)}`)}">Its changes</a> say who removed it${data.edit ? ', and Undo there brings it back' : ''}.</p></div></aside>`;
      return;
    }
    if (!open) return void (box.innerHTML = '');
    box.innerHTML = panelHtml(M, open.kind, x, S.form, view);
    if (!focus) { const p = box.querySelector('.peek'); p.style.animation = 'none'; box.querySelector('.peek-body').scrollTop = was; }
    else (S.form ? box.querySelector('input, select, textarea') : box.querySelector('[data-do="close"]'))?.focus({ preventScroll: true });
    el.querySelectorAll('.sm-chip').forEach((c) => c.classList.toggle('is-open', c.dataset.topic === open?.id));
  }
  const mayLeave = async () => !dirty() || (await askLeave());
  /** Open one beside the page: a step of its own in the history, so Back closes it. */
  async function show(kind, id, form = null) {
    if (!(await mayLeave())) return;
    if (!open) opener = document.activeElement?.dataset?.topic ? `[data-topic="${CSS.escape(document.activeElement.dataset.topic)}"]` : null;
    const to = href(view, `?${kind}=${encodeURIComponent(id)}${of ? `&of=${encodeURIComponent(of)}` : ''}`);
    if (open) history.replaceState(history.state, '', to); else history.pushState({ ...history.state }, '', to);
    open = { kind, id };
    S.form = form;
    drawPanel({ focus: true });
  }
  async function close(sure = false) {
    if (!sure && !(await mayLeave())) return;
    S.form = null;
    releaseGuard();
    guard();
    open = null;
    history.replaceState({ ...history.state }, '', href(view, of ? `?of=${encodeURIComponent(of)}` : ''));
    drawPanel();
    el.querySelectorAll('.sm-chip.is-open').forEach((c) => c.classList.remove('is-open'));
    (opener && $(`[data-body] ${opener}`))?.focus({ preventScroll: true });
    opener = null;
  }
  const guard = () => guardLeaving(el, dirty);

  // ---- changes ----
  /** After anything was saved: read it again, draw, and offer Undo. */
  async function saved(change, text) {
    await load(true).catch(() => {});
    if (view === 'changes') await readLog();
    if (!el.isConnected) return;
    draw();
    toast(text, 'ok', change ? { undo: () => undo(change) } : {});
  }
  const went = (err) => toast(friendlyMessage(err), 'bad');
  let busy = null;
  const next = new Set();
  /**
   * One change at a time: a second click while the first is on its way does nothing. With a name (a form's Save, a moved label) it
   * waits for its turn; the same name waits only once.
   */
  async function once(fn, name = '') {
    if (busy && (!name || next.has(name))) return;
    next.add(name);
    while (busy) await busy.done;
    next.delete(name);
    if (!el.isConnected) return;
    let end;
    busy = { done: new Promise((r) => (end = r)) };
    try { await fn(); } catch (err) {
      if (err.conflict) { await load(true).catch(() => {}); if (view === 'changes') await readLog().catch(() => {}); if (el.isConnected && !S.form) draw(); }
      went(err);
    } finally { busy = null; end(); }
  }
  const undo = (change) => once(async () => {
    let r;
    try { r = await scopeApi.undo(change); } catch (err) {
      if (!/changed again/.test(err.message)) throw err;
      if (!(await ask({ title: 'Take back the later changes too?', text: 'This part was changed again since then. Going back to how it was before also takes those changes back.', ok: 'Take them all back' }))) return;
      r = await scopeApi.undo(change, true);
    }
    await saved(null, r.change ? 'Taken back' : 'It already says that');
  });

  async function save() {
    const f = S.form, form = $('[data-form]');
    if (!form.reportValidity()) return;
    const set = readForm(form, f.base);
    const bad = (set.links || []).find((l) => !/^https?:\/\/[^\s"'<>\\]+$/i.test(l));
    f.set = set;
    if (bad) { f.error = `“${bad.slice(0, 60)}” isn't a web address. It starts with https://`; drawPanel(); return $('[data-form] [name="links"]').focus(); }
    if (open.kind === 'topic' && (!f.id || set.region)) {
      const t = { ...f.base, ...set, id: f.id || 'new' };
      if (!f.id || set.region) Object.assign(set, nearest(t, middle(t.region), t.region, data.topics));
    }
    if (f.id && !Object.keys(set).length) return toast('Nothing is different yet');
    const button = $('[data-do="save"]');
    button.disabled = true;
    try {
      if (!f.id) {
        const r = await scopeApi.add({ ...Object.fromEntries(['name', 'short', 'owner', 'region'].map((k) => [k, f.base[k]])), ...set });
        S.form = null;
        open = { kind: 'topic', id: r.id };
        history.replaceState(history.state, '', href(view, `?topic=${r.id}`));
        return void (await saved(r.change, `Added ${set.name}`));
      }
      const was = Object.fromEntries(Object.keys(set).map((k) => [k, f.base[k] ?? null]));
      const r = await scopeApi.save(open.kind, f.id, set, was);
      S.form = null;
      await saved(r.change, r.change ? 'Saved' : 'It already says that');
    } catch (err) {
      button.disabled = false;
      if (!err.conflict) { f.error = friendlyMessage(err); return drawPanel(); }
      // somebody was quicker: what they wrote next to what's typed here, and saving again is a choice
      await load(true).catch(() => {});
      const theirs = M[open.kind === 'division' ? 'ce' : open.kind](f.id);
      if (!theirs) { f.error = friendlyMessage(err); return drawPanel(); }
      delete set.x; delete set.y;
      f.clash = Object.keys(set).filter((k) => JSON.stringify(theirs[k] ?? '') !== JSON.stringify(f.base[k] ?? '') && JSON.stringify(theirs[k] ?? '') !== JSON.stringify(set[k]));
      f.base = theirs;
      f.set = set;
      f.error = '';
      drawPanel();
      $('.sm-clash')?.focus();
    }
  }

  const drop = ({ id }, x, y) => once(async () => {
    const t = M.topic(id);   // as it is by now
    if (!t) return;
    const region = regionAt(x, y);
    if (!region || !M.regions().includes(region)) {
      refresh();
      return void toast(region ? 'There is no rule for exactly those circles, so it went back' : 'Labels stay inside the circles, so it went back');
    }
    const at = nearest({ ...t, x, y }, { x, y }, region, data.topics);
    const set = { ...at, ...(region === t.region ? {} : { region }) }, was = { x: t.x, y: t.y, ...(set.region ? { region: t.region } : {}) };
    Object.assign(t, set);
    refresh();
    $(`[data-chips] [data-topic="${CSS.escape(t.id)}"]`)?.focus({ preventScroll: true });
    const r = await scopeApi.save('topic', t.id, set, was);
    const text = set.region ? `${t.name} is in ${M.region(region)} now` : `Moved ${t.name}`;
    say(text);
    await saved(r.change, text);
    $(`[data-chips] [data-topic="${CSS.escape(t.id)}"]`)?.focus({ preventScroll: true });
  }, `move ${id}`);

  async function readLog(older = false) {
    const got = await scopeApi.changes(older ? log.at(-1).id : null, of);
    log = older ? [...log, ...got] : got;
    more = got.length === 60;
  }

  const newForm = (set = {}) => {
    const owner = data.mine[0] || CES[0];
    return { id: null, base: { name: '', short: '', owner, helps: [], region: owner, about: '', notes: '', confirm: '', links: [], subs: [] }, set };
  };
  const DO = {
    close: () => close(),
    new: () => show('topic', 'new', newForm()),
    toCheck: () => { S.quick = 'unchecked'; if (['map', 'list'].includes(view)) draw(); else location.hash = href(phone() ? 'list' : 'map'); },   // the topics nobody checked yet
    edit: () => { S.form = { id: open.id, kind: open.kind, base: M[open.kind === 'division' ? 'ce' : open.kind](open.id), set: {} }; drawPanel({ focus: true }); },
    async cancel() { if (!(await mayLeave())) return; if (!S.form.id || open.kind === 'rule') return close(true); S.form = null; drawPanel({ focus: true }); },
    save: () => once(async () => S.form && save(), 'save'),
    move: () => { if (view !== 'map') { S.move = true; location.hash = href('map'); return; } S.move = !S.move; draw(); if (S.move) $('.sm-scroll').scrollIntoView({ block: 'nearest' }); },
    tidy: () => once(async () => { const r = await scopeApi.places(tidy(data.topics)); await saved(r.change, r.change ? 'All labels tidied up' : 'They are tidy already'); }),
    remove: () => once(async () => {
      const t = M.topic(open.id), r = await scopeApi.remove(t.id);
      await close(true);
      await saved(r.change, `Removed ${t.name} from the map`);
    }),
    check: () => once(async () => {
      const t = M.topic(open.id), r = await scopeApi.check(t.id, !t.checked, t.version);
      await saved(r.change, t.checked ? 'Not checked any more' : 'Marked as checked');
    }),
    older: async () => { await readLog(true).catch(went); draw(); },
    who: () => ask({ title: 'Who can change the map', text: `Chief Engineers, for as long as they hold the role, and Admins. The other Chief Engineers on a topic are told in their Inbox, and every change can be taken back. Everyone on the team can look.\n\n${data.divisions.map((d) => `• ${d.name}: ${d.chiefs.map((p) => p.name).join(', ') || 'no Chief Engineer in People yet'}`).join('\n')}`, ok: 'Close', cancel: '' }),
    print() {
      const box = document.createElement('div');
      box.className = 'sm-print';
      box.innerHTML = `<h1>CE Scope Map</h1><p>${data.topics.some((t) => !t.checked) ? 'Not checked yet. ' : ''}Printed ${esc(fmtDate(new Date().toISOString()))}.</p><div class="sm-stage">${stage(chips().replaceAll(' is-dim', ''))}</div>
        ${[...CES, 'shared'].map((c) => { const l = data.topics.filter((t) => t.owner === c); return l.length ? `<h2>${M.dot(c)}${esc(M.owner(c))}</h2>${M.ce(c) ? `<p>${esc(M.ce(c).mission || '')}</p>` : ''}${l.map((t) => `<section><h3>${esc(t.name)}</h3><p>${esc(t.about)}${t.helps.length ? ` <i>Helps: ${esc(t.helps.map((x) => M.ce(x)?.name).join(', '))}.</i>` : ''}</p>${doing(t).map((x) => `<p><b>${esc(M.ce(x)?.name)}:</b> ${esc(t[`does.${x}`].join('; '))}</p>`).join('')}${t.notes ? `<p>${esc(t.notes)}</p>` : ''}${t.confirm ? `<p><b>Still to confirm:</b> ${esc(t.confirm)}</p>` : ''}</section>`).join('')}` : ''; }).join('')}
        <h2>Where they meet</h2>${data.rules.map((r) => `<section><h3>${esc(r.name)}</h3><p>${esc(r.about)}</p><p><b>The rule:</b> ${esc(r.rule)}</p>${r.notes ? `<p>${esc(r.notes)}</p>` : ''}</section>`).join('')}`;
      el.append(box);
      el.classList.add('is-printing');
      const root = document.documentElement, theme = root.dataset.theme;
      root.dataset.theme = 'light';   // on paper, also when the screen is dark
      const done = () => { box.remove(); el.classList.remove('is-printing'); if (theme) root.dataset.theme = theme; else delete root.dataset.theme; };
      addEventListener('afterprint', done, { once: true });
      window.print();
    },
    oldsave() {
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([localStorage.getItem(OLD_KEY)], { type: 'application/json' })), download: 'ce-scope-map-old-copy.json' });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    async olddrop() {
      if (!(await ask({ title: 'Delete this browser\'s copy?', text: 'It is the only one, and it can\'t be brought back. The map itself stays as it is.', ok: 'Delete the copy', danger: true }))) return;
      localStorage.removeItem(OLD_KEY);
      location.hash = href('map');
      toast('The copy is deleted');
    },
  };

  // ---- hands ----
  el.addEventListener('click', (e) => {
    const at = (k) => e.target.closest(`[data-${k}]`)?.dataset[k];
    if (dragged) return void (dragged = false);
    let v;
    if ((v = at('do'))) return void DO[v]?.();
    if ((v = at('undo'))) return void undo(Number(v));
    if ((v = at('theirs'))) { delete S.form.set[v]; const set = formNow(); delete set[v]; S.form.set = set; S.form.clash = S.form.clash.filter((k) => k !== v); return drawPanel(); }
    if ((v = at('quick'))) { S.quick = S.quick === v ? '' : v; draw(); return $(`[data-quick="${v}"]`)?.focus({ preventScroll: true }); }
    if ((v = at('old'))) {
      const x = differs(old(), data.home.records)[Number(v)];
      return void show(x.kind, x.id || 'new', x.id ? { id: x.id, kind: x.kind, base: M[x.kind === 'division' ? 'ce' : 'topic'](x.id), set: x.set } : newForm(M.regions().includes(x.set.region) ? x.set : { ...x.set, region: undefined }));
    }
    if ((v = at('topic'))) { if (S.move && e.target.closest('.sm-chip')) return; $('#sm-hits')?.setAttribute('hidden', ''); return void show('topic', v); }
    if ((v = at('rule'))) return void show('rule', v, data.edit ? { id: v, kind: 'rule', base: M.rule(v), set: {} } : null);
    if ((v = at('division')) && !S.move) return void show('division', v);
  });
  el.addEventListener('input', (e) => {
    if (!e.target.matches('[data-q]')) return;
    S.q = e.target.value.trim();
    S.at = 0;
    refresh();
    hits();
  });
  el.addEventListener('focusin', (e) => e.target.matches('[data-q]') && S.q && hits());
  el.addEventListener('focusout', (e) => e.target.matches('[data-q]') && setTimeout(() => { if (el.isConnected && document.activeElement !== $('[data-q]')) hits(); }, 150));
  el.addEventListener('change', (e) => {
    if (e.target.matches('[data-group]')) { S.group = e.target.value; refresh(); }
    // who owns it and who helps decide which boxes there are
    if (e.target.matches('[data-form] [name="owner"], [data-form] [name="helps"]')) {
      const { name, value } = e.target;
      S.form.set = formNow();
      drawPanel();
      if (name === 'helps' && !e.target.checked && $(`textarea[name="does.${value}"]`)?.value) say(`${wordOf(`does.${value}`)}: kept, but not shown on the map until ${M.ce(value)?.name} is ticked again.`);
      $(`[data-form] [name="${name}"]${name === 'helps' ? `[value="${value}"]` : ''}`)?.focus({ preventScroll: true });
    }
  });
  el.addEventListener('submit', (e) => { e.preventDefault(); DO.save(); });
  let nudge = null;   // a label being moved with the arrow keys
  const settle = () => { if (!nudge) return; const { t, x, y, timer } = nudge; clearTimeout(timer); nudge = null; drop(t, x, y); };
  el.addEventListener('keydown', (e) => {
    if (e.target.matches('[data-q]')) {
      const n = $$('#sm-hits [role="option"]').length;
      if (['ArrowDown', 'ArrowUp'].includes(e.key) && n) { e.preventDefault(); S.at = (S.at + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; hits(); }
      if (e.key === 'Enter') { e.preventDefault(); $(`#sm-hit-${S.at}`)?.click(); }
      if (e.key === 'Escape' && S.q) { e.stopPropagation(); e.target.value = S.q = ''; refresh(); hits(); }
    }
    const chip = S.move && e.target.closest('.sm-chip'), way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (chip && way) {
      e.preventDefault();
      const t = M.topic(chip.dataset.topic), by = e.shiftKey ? 40 : 8;
      if (nudge && nudge.t !== t) settle();
      clearTimeout(nudge?.timer);
      nudge = { t, x: (nudge?.x ?? t.x) + way[0] * by, y: (nudge?.y ?? t.y) + way[1] * by, timer: setTimeout(settle, 900) };
      chip.style.cssText = spot({ ...t, x: nudge.x, y: nudge.y });
    }
  });
  // pointing at a circle or a division's name brings its topics forward
  el.addEventListener('pointerover', (e) => {
    if (S.q || S.quick || drag || e.pointerType === 'touch') return;
    const c = e.target.closest('[data-division]')?.dataset.division;
    $$('[data-chips] .sm-chip').forEach((x) => x.classList.toggle('is-dim', !!c && !x.dataset.of.split(' ').includes(c)));
  });
  el.addEventListener('mousedown', (e) => e.target.closest('#sm-hits') && e.preventDefault());   // the box keeps the cursor until a topic is chosen
  el.addEventListener('pointerdown', (e) => {
    const c = S.move && e.button === 0 && e.target.closest('[data-chips] .sm-chip');
    if (!c) return;
    const t = M.topic(c.dataset.topic);
    drag = { c, t, x: e.clientX, y: e.clientY, k: VIEW.w / $('.sm-stage').getBoundingClientRect().width };
    c.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < (drag.to ? 0 : 4)) return;
    drag.c.classList.add('is-dragged');
    drag.to = { x: Math.round(drag.t.x + (e.clientX - drag.x) * drag.k), y: Math.round(drag.t.y + (e.clientY - drag.y) * drag.k) };
    drag.c.style.cssText = spot({ ...drag.t, ...drag.to });
  });
  const release = (keep) => () => {
    if (!drag) return;
    const { c, t, to } = drag;
    drag = null;
    c.classList.remove('is-dragged');
    if (!to) return;
    dragged = true;
    setTimeout(() => (dragged = false), 60);
    if (keep) drop(t, to.x, to.y); else refresh();
  };
  el.addEventListener('pointerup', release(true));
  el.addEventListener('pointercancel', release(false));

  if (view === 'changes') await readLog();
  draw();
  guard();
  now = {
    el,
    key(e) {
      if (e.key === 'Escape' && open && !document.querySelector('dialog[open], .head-more[open]')) { e.preventDefault(); close(); }
      if (e.key === '/' && !e.target.closest?.('input, textarea, select, [contenteditable]') && $('[data-q]')) { e.preventDefault(); $('[data-q]').focus(); }
    },
    /** Back on this tab after a while: what the others changed meanwhile. Not while something is being typed or moved. */
    async again() {
      if (S.form || drag || nudge || busy || Date.now() - data.at < 30000) return;
      const q = document.activeElement === $('[data-q]');
      try { await load(true); if (view === 'changes') await readLog(); } catch { return; }   // no connection: it stays as it is
      if (el.isConnected && !S.form && !drag && !q) draw();
    },
  };
}

const here = (fn) => (e) => now?.el.isConnected && fn(e);
document.addEventListener('keydown', here((e) => !e.defaultPrevented && now.key(e)));
document.addEventListener('visibilitychange', here(() => document.visibilityState === 'visible' && now.again()));

