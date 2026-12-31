/**
 * The CE Scope Map's panel: a topic, a division or the rule of a place where Chief Engineers meet, to read or to change.
 * `M` (scopeMap.js) has the names; `form` is { id (null: a new topic), base: what the map says, set: what was typed, clash }.
 */
import { esc, fmtDate } from '../../ui.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { ICONS } from '../../../../shared/frame.js';
import { TONES, toneOf } from '../../../../shared/look.js';
import { CES, doing, keptOf } from '../../scope/shape.js';
import { M } from './scopeMap.js';

const icon = (n) => `<svg class="os-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[n] || ICONS.link}"></path></svg>`;
const WORD = { name: 'Name', short: 'Short label', owner: 'Owner', helps: 'Who helps', region: 'Place on the map', about: 'What it is', notes: 'Notes', confirm: 'Still to confirm', links: 'Links to documents', subs: 'Subsystems',
  rule: 'The rule', division: 'Division', color: 'Color', tagline: 'In a few words', mission: 'What it is responsible for' };
export const wordOf = (k, kind) => (k.startsWith('does.') ? `What ${M.ce(k.slice(5))?.name} does` : kind === 'rule' && k === 'about' ? 'What meets here' : WORD[k] || k);
/** A part in words, for before and after. */
export function valueWords(k, v) {
  if (v === null || v === undefined || v === '') return '';
  if (k === 'owner') return M.owner(v);
  if (k === 'helps') return v.map((c) => M.ce(c)?.name).join(', ');
  if (k === 'region') return M.region(v);
  if (k === 'subs') return v.map((s) => M.data.subs.get(s)?.name || 'A subsystem that is gone').join(', ');
  if (k === 'color') return TONES[toneOf(v) - 1]?.[1] || 'A color from before';
  if (k === 'division') return M.data.site.find((d) => d.id === v)?.name || 'A division that is gone';
  return Array.isArray(v) ? v.join('\n') : String(v);
}

const LISTS = ['links'];
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** What the form says differently from `base`: only those parts are saved, so two people don't get in each other's way. */
export function readForm(form, base) {
  const f = new FormData(form), set = {};
  const has = new Set([...form.elements].map((x) => x.name).filter(Boolean));
  for (const k of has) {
    let v, was = base[k];
    if (k === 'helps') {
      const owner = f.get('owner');
      v = owner === 'shared' ? [] : CES.filter((c) => c !== owner && f.getAll('helps').includes(c));
      was = CES.filter((c) => (was || []).includes(c));
    } else if (k === 'subs') { v = f.getAll('subs').sort(); was = [...(was || [])].filter((s) => M.data.subs.has(s)).sort(); }
    else if (LISTS.includes(k) || k.startsWith('does.')) { v = lines(String(f.get(k) || '').replace(/\r/g, '')); was ||= []; }
    else { v = String(f.get(k) ?? '').replace(/\r\n/g, '\n').trim(); was = String(was ?? '').trim(); if (k === 'color') was = was.toLowerCase(); }
    if (!same(v, was)) set[k] = k === 'division' && !v ? null : v;
  }
  return set;
}

const links = (list) => list.filter((l) => /^https?:\/\/[^\s"'<>\\]+$/i.test(l)).map((l) => `<a class="sm-link" href="${esc(l)}" target="_blank" rel="noopener noreferrer">${icon('link')}<span>${esc(decode(l))}</span></a>`).join('');
const decode = (l) => { try { const u = new URL(l); return `${u.hostname.replace(/^www\./, '')} › ${decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '')}`.replace(/ › $/, ''); } catch { return l; } };
const space = (s) => (s.space ? `<a class="sm-link" href="${esc(appUrl(`projects/#/projects/p/${encodeURIComponent(s.space)}`))}">${icon('projects')}<span>${esc(s.name)}<small>Its Space in Workbench</small></span><span class="go" aria-hidden="true">›</span></a>`
  : `<p class="sm-link is-plain">${icon('projects')}<span>${esc(s.name)}<small>No Space in Workbench yet</small></span></p>`);
const chiefs = (d) => d.chiefs.map((p) => `<a href="${esc(appUrl(`people/#/people/${p.id}`))}">${esc(p.name)}</a>`).join(', ') || '<span class="muted">No Chief Engineer in People yet</span>';

function topic(t, view) {
  const r = M.rule(t.region), edit = M.data.edit, subs = t.subs.map((s) => M.data.subs.get(s)).filter(Boolean);
  const jobs = doing(t);
  return [`<h2 class="sm-title">${esc(t.name)}</h2><div class="sm-own" data-ce="${esc(t.owner)}"><span class="k">Owner</span><span class="v sm-who">${M.dot(t.owner)}${esc(M.owner(t.owner))}</span>${M.ce(t.owner) ? `<span class="small">${chiefs(M.ce(t.owner))}</span>` : ''}${t.helps.length ? `<span class="small"><span class="muted">Helps:</span> ${esc(t.helps.map((c) => M.ce(c)?.name).join(', '))}</span>` : ''}</div>
    <p class="sm-checked${t.checked ? ' is-yes' : ''}">${t.checked ? `✓ Checked by ${esc(t.checked.by || 'a Chief Engineer')}, ${esc(fmtDate(t.checked.at))}` : 'Preliminary: no Chief Engineer has checked this yet.'}${edit ? `<button type="button" class="btn btn-sm" data-do="check">${t.checked ? 'Take the mark off' : 'Mark as checked'}</button>` : ''}</p>
    ${t.confirm ? `<div class="sm-warn"><b>Still to confirm.</b> <span class="sm-text">${esc(t.confirm)}</span></div>` : ''}
    <div class="sm-sec"><p class="sm-text">${esc(t.about) || '<span class="muted">Nobody has described this yet.</span>'}</p></div>
    ${jobs.length ? `<div class="sm-sec"><h3>Who does what</h3>${jobs.map((c) => `<div class="sm-does" data-ce="${c}"><b>${esc(M.ce(c)?.name)}</b><ul>${t[`does.${c}`].map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}</div>` : ''}
    ${r ? `<div class="sm-rule"><b>The rule where ${r.id === 'all' ? 'all four' : esc(M.region(r.id).replace(' + ', ' and '))} meet</b><span class="sm-text">${esc(r.rule)}</span></div>` : ''}
    ${t.notes ? `<div class="sm-sec"><h3>Notes</h3><p class="sm-text">${esc(t.notes)}</p></div>` : ''}
    ${t.links.length ? `<div class="sm-sec"><h3>Documents</h3>${links(t.links)}</div>` : ''}
    <div class="sm-sec"><h3>Subsystems</h3>${subs.map(space).join('') || `<p class="muted">${t.owner === 'shared' ? 'The whole car, so no single one.' : 'Not linked to a subsystem yet.'}</p>`}</div>
    <p class="small"><a href="#/scope/changes?of=${encodeURIComponent(t.id)}">Changes to this topic</a>${view === 'map' ? '' : ` · <a href="#/scope/map?topic=${encodeURIComponent(t.id)}">Show it on the map</a>`}</p>`,
  edit ? '<button type="button" class="btn" data-do="edit">Edit</button><button type="button" class="btn btn-ghost" data-do="remove">Remove from the map</button>' : ''];
}
function division(d) {
  const own = M.data.topics.filter((t) => t.owner === d.id), helps = M.data.topics.filter((t) => t.helps.includes(d.id));
  return [`<h2 class="sm-title">${esc(d.name)}</h2><div class="sm-own" data-ce="${d.id}"><span class="k">Chief Engineer</span><span class="v sm-who">${M.dot(d.id)}${chiefs(d)}</span><span class="small muted">Names come from People.</span></div>
    <div class="sm-sec"><p class="sm-text"><b>${esc(d.tagline)}</b></p><p class="sm-text">${esc(d.mission)}</p></div>
    <div class="sm-sec"><h3>Owns ${own.length}</h3><div class="sm-tags">${own.map(M.tag).join('')}</div></div><div class="sm-sec"><h3>Helps with ${helps.length}</h3><div class="sm-tags">${helps.map(M.tag).join('')}</div></div>
    <div class="sm-sec"><h3>Its subsystems</h3>${d.subs.map(space).join('') || `<p class="muted">${d.division ? 'None yet.' : 'This circle isn\'t linked to a division yet.'}</p>`}</div>`,
  M.data.edit ? '<button type="button" class="btn" data-do="edit">Edit</button>' : ''];
}
const ruleView = (r) => [`<h2 class="sm-title">${esc(r.name)}</h2><p class="sm-text">${esc(r.about)}</p><div class="sm-rule"><b>The rule</b><span class="sm-text">${esc(r.rule)}</span></div>${r.notes ? `<p class="sm-text">${esc(r.notes)}</p>` : ''}`, ''];

/** A division's color: one of the site's six, so it is the same everywhere. A color from before them stays until another is picked. */
function colors(t) {
  const now = toneOf(t.color), others = M.data.divisions.filter((d) => d.id !== t.id);
  const one = (hex, name, show, on) => {
    const by = others.filter((d) => toneOf(d.color) && toneOf(d.color) === toneOf(hex)).map((d) => d.name);
    return `<label><input type="radio" name="color" value="${esc(hex)}"${on ? ' checked' : ''}><span class="sm-tone" style="--swatch:${show}" aria-hidden="true"></span>${name}${by.length ? ` <span class="muted small">${esc(by.join(', '))}</span>` : ''}</label>`;
  };
  return `<fieldset class="field"><legend>Color</legend><div class="sm-checks">${TONES.map(([hex, name], i) => one(hex, name, `var(--tone-${i + 1})`, now === i + 1)).join('')}${!now && /^#[0-9a-f]{6}$/i.test(t.color) ? one(t.color.toLowerCase(), 'As it is now', t.color, true) : ''}</div>
    <span class="hint">The division has this color everywhere on the site. Green, red and orange are left out because they mean something.</span></fieldset>`;
}

function fields(kind, t, base) {
  const area = (k, hint = '', rows = 3) => `<div class="field"><label for="f-${k}">${esc(wordOf(k, kind))}</label><textarea id="f-${k}" name="${k}" rows="${rows}" maxlength="4000">${esc(Array.isArray(t[k]) ? t[k].join('\n') : t[k])}</textarea>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  const line = (k, max, hint = '', more = '') => `<div class="field"><label for="f-${k}">${esc(wordOf(k, kind))}</label><input id="f-${k}" name="${k}" maxlength="${max}" value="${esc(t[k])}" autocomplete="off"${more}>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  const pick = (k, list, hint = '') => `<div class="field"><label for="f-${k}">${esc(wordOf(k, kind))}</label><select id="f-${k}" name="${k}">${list.map(([v, n]) => `<option value="${esc(v)}"${(t[k] || '') === v ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  if (kind === 'rule') return line('name', 80, '', ' required') + area('about') + area('rule', '', 5) + area('notes');
  if (kind === 'division') return pick('division', [['', 'Not linked yet'], ...M.data.site.map((d) => [d.id, d.name])], 'Its name, its people and its subsystems come from there.') + line('tagline', 200) + area('mission', '', 7)
    + colors(t);
  const all = [t.owner, ...(t.helps || [])], jobs = CES.filter((c) => t.owner === 'shared' || all.includes(c)), kept = keptOf(t);
  // somebody unticked: what is written for them stays in the form as it is, so it is saved as it is and there again with the tick
  const stays = CES.filter((c) => !jobs.includes(c) && (kept.includes(c) || base[`does.${c}`]?.length)).map((c) => `<textarea name="does.${c}" hidden>${esc((t[`does.${c}`] || []).join('\n'))}</textarea>${kept.includes(c) ? `<div class="sm-kept"><b>${esc(wordOf(`does.${c}`))}</b><p class="hint">Kept, but not shown on the map: ${esc(M.ce(c)?.name)} doesn't own this and isn't ticked under “Who helps”. Tick it and the text is back.</p><ul>${t[`does.${c}`].map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}`).join('');
  return line('name', 80, '', ' required') + line('short', 30, 'For the map, only if the name is too long.')
    + pick('owner', [...M.data.divisions.map((d) => [d.id, `Chief Engineer, ${d.name}`]), ['shared', 'All four together']], 'One Chief Engineer answers for it.')
    + (t.owner === 'shared' ? '' : `<fieldset class="field"><legend>Who helps</legend><div class="sm-checks">${M.data.divisions.filter((d) => d.id !== t.owner).map((d) => `<label><input type="checkbox" name="helps" value="${d.id}"${t.helps?.includes(d.id) ? ' checked' : ''}>${M.dot(d.id)}${esc(d.name)}</label>`).join('')}</div></fieldset>`)
    + stays
    + pick('region', M.regions().map((r) => [r, M.region(r)]), 'You can also move its label on the map itself.') + area('about')
    + jobs.map((c) => area(`does.${c}`, 'One job on each line.')).join('')
    + (M.data.subs.size ? `<fieldset class="field"><legend>Subsystems</legend>${M.data.site.filter((d) => d.subs.length).map((d) => `<p class="sm-under-legend">${esc(d.name)}</p><div class="sm-checks">${d.subs.map((s) => `<label><input type="checkbox" name="subs" value="${s.id}"${t.subs?.includes(s.id) ? ' checked' : ''}>${esc(s.name)}</label>`).join('')}</div>`).join('')}</fieldset>` : '')
    + area('links', 'One address on each line, such as a SharePoint file.') + area('notes') + area('confirm', 'Leave empty once it is settled.');
}
function editing(kind, f) {
  const t = { ...f.base, ...Object.fromEntries(Object.entries(f.set || {}).filter(([, v]) => v !== undefined)) };
  const clash = f.clash?.length ? `<div class="sm-clash sm-warn" tabindex="-1" role="alert"><b>Somebody changed the same part while you were typing.</b> Yours is still in the form and isn't saved yet.
      ${f.clash.map((k) => `<p class="sm-part">${esc(wordOf(k, kind))}</p><div class="sm-diff"><div><small>On the map now</small>${esc(valueWords(k, f.base[k])) || '<span class="muted">Empty</span>'}</div><div class="is-new"><small>Yours</small>${esc(valueWords(k, t[k])) || '<span class="muted">Empty</span>'}</div></div><button type="button" class="btn btn-sm" data-theirs="${esc(k)}">Use theirs</button>`).join('')}
      <p>Save puts yours in its place; theirs stays under Changes.</p></div>` : '';
  return [`<h2 class="sm-title">${f.id ? `Edit: ${esc(f.base.name)}` : 'New topic'}</h2>${clash}${f.error ? `<div class="alert alert-error" role="alert">${esc(f.error)}</div>` : ''}
    <form data-form class="sm-form">${fields(kind, t, f.base)}<button type="submit" hidden></button></form>${f.base.checked ? '<p class="muted small">Saving other words takes the “checked” mark off, because nobody has checked those yet.</p>' : ''}`,
  `<button type="button" class="btn btn-primary" data-do="save">${f.id ? 'Save' : 'Add to the map'}</button><button type="button" class="btn" data-do="cancel">Cancel</button>`];
}

export function panelHtml(_, kind, x, form, view) {
  const [body, foot] = form ? editing(kind, form) : { topic, division, rule: ruleView }[kind](x, view);
  return `<aside class="peek sm-peek" aria-label="${esc(form && !form.id ? 'New topic' : x.name)}"><div class="peek-head"><span class="peek-title muted small">${{ topic: 'Topic', division: 'Division', rule: 'Where they meet' }[kind]}</span><button type="button" class="btn btn-sm btn-ghost" data-do="close" aria-label="Close">✕</button></div>
    <div class="peek-body">${body}</div>${foot ? `<div class="sm-foot">${foot}</div>` : ''}</aside>`;
}
