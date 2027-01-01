/**
 * "Show alumni" (#/show/<work item>, 163): a lead turns a Workbench item into an idea on the public page. It starts from the item's own
 * title, words and pictures, always shows exactly what a stranger will see, and points out what usually shouldn't be public.
 * Nothing is public until they press the button. The database checks who may (sgaa_ask_of, sgaa_save_ask).
 */
import { esc } from './lib.js';
import { ideaHtml, helpAction, flagsIn, nameRule, takeOut, startFrom } from './idea.js';
import { cleanPicture } from './picture.js';
import { plainText } from '../shared/rich-text.js';
import { appUrl } from '../shared/onesolar.js';
import { ask } from '../shared/ask.js';

const LABELS = { title: 'Name', summary: 'What\'s cool about it?', why: 'Why it matters', blocker: 'What\'s in the way', body: 'More about it', missing: 'What would help?', fallback: 'If nobody can help by then' };
const TEXTS = Object.keys(LABELS);
const MUST = ['title', 'summary', 'missing'];   // what the page can't do without (sgaa_save_ask, 163); a draft can wait with them
const ASKS = { parts: 'A part or material', money: 'Money', expertise: 'Advice' };

/** The names that are never on the page, said in one list so nobody has to wonder. */
const staysInside = (item, files) => `<section class="card stay-inside"><h2>Stays inside the team</h2><ul>
  ${files.length ? `<li>Files: ${files.map((f) => esc(f)).join(', ')}</li>` : '<li>Files and links</li>'}
  <li>Orders and what they cost</li><li>Comments</li><li>Names: yours and everyone's</li><li>The item itself (${esc(item.key)})</li></ul></section>`;

/** ctx: { sb, rows, rpc, photoUrl, upload, touched, say, go, reload, releaseGuard, showError } from app.js */
export async function showPage(ctx, itemId) {
  const { sb, rows, rpc } = ctx;
  const [item] = /^[0-9a-f-]{36}$/.test(itemId || '') ? await rows(sb.from('pm_items').select('id, key, title, description, archived_at').eq('id', itemId)) : [];
  const have = item ? await rpc('sgaa_ask_of', { p_item: item.id }) : null;
  const back = item ? `<a class="back-link" href="${esc(appUrl(`projects/#/projects/item/${encodeURIComponent(item.key)}`))}">← ${esc(item.key)} · ${esc(item.title)}</a>` : '';
  if (!have) return { html: `${back}<div class="empty">Showing work to alumni is for the leads of its Space, Chief Engineers, Admins and the people who edit the Alumni page.</div>` };
  const [people, attached] = await Promise.all([rows(sb.from('profiles').select('full_name')), rows(sb.from('attachments').select('id, path, url, file_name, mime').eq('pm_item_id', item.id).order('created_at'))]);
  const names = nameRule(people.map((p) => p.full_name));
  const pics = attached.filter((a) => a.path && /^image\/(png|jpeg|gif|webp)/.test(a.mime || ''));
  if (pics.length) {
    const { data } = await sb.storage.from('attachments').createSignedUrls(pics.map((p) => p.path), 3600);
    for (const p of pics) p.href = (data || []).find((s) => s.path === p.path)?.signedUrl || '';
  }
  const start = have.need || { title: item.title, ...startFrom(plainText(item.description), names), kind: 'parts', subsystem: have.subsystem || '' };
  const first = !have.need;
  const live = have.need?.status === 'open';
  const met = have.need?.status === 'met';
  const box = (k, { rows: n = 0, max, hint = '', place = '' }) => `<div class="field"><label for="s-${k}">${LABELS[k]}${MUST.includes(k) ? ' <span class="req">*</span>' : ''}</label>${n
    ? `<textarea id="s-${k}" name="${k}" rows="${n}" maxlength="${max}" placeholder="${esc(place)}">${esc(start[k] || '')}</textarea>`
    : `<input id="s-${k}" name="${k}" maxlength="${max}" value="${esc(start[k] || '')}" placeholder="${esc(place)}">`}${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;

  const html = `${back}<div class="page-head"><div><h1>Show alumni</h1></div>${live ? '<span class="tag tag-s-open">Public</span>' : met ? '<span class="tag tag-s-met">Sorted</span>' : `<span class="tag tag-s-draft">${first ? 'Not shared yet' : 'Draft'}</span>`}</div>
  <div class="alert alert-info"><strong>The Alumni page is open to everyone on the internet.</strong> Only what is in the preview goes there, and only once you press the button.</div>
  ${item.archived_at ? '<div class="alert alert-warning">This item is archived, so it can only be a draft.</div>' : ''}
  <div class="show-cols">
    <form class="card" data-form="ask" novalidate>
      <fieldset class="field"><legend>Picture</legend><div class="pic-row" data-pics></div>
        <div class="hint">Look for faces, screens and prices in it: that can't be checked for you. Where and with what it was taken is removed.</div></fieldset>
      ${box('title', { max: 120, place: 'A wheel mount that weighs 40% less' })}
      ${box('summary', { rows: 2, max: 300, hint: 'One sentence. It comes first, before what you need.', place: 'The clever part, for someone who has never seen it' })}
      ${start.left?.length ? `<div class="alert alert-info" data-left>Left out from the item's description, because of a name, a price, a link or a file: ${start.left.length} sentence${start.left.length === 1 ? '' : 's'}. <button type="button" class="btn btn-sm" data-put-back>Put ${start.left.length === 1 ? 'it' : 'them'} back</button></div>` : ''}
      ${box('why', { rows: 2, max: 2000, place: 'What it does for the car, or for the team' })}
      <fieldset class="field"><legend>What kind of help?</legend><div class="ask-kinds">${Object.entries(ASKS).map(([k, l]) => `<label class="check"><input type="radio" name="kind" value="${k}"${(start.kind in ASKS ? start.kind : 'parts') === k ? ' checked' : ''}> ${l}</label>`).join('')}</div></fieldset>
      ${box('missing', { max: 160, hint: 'The one thing that is missing, in a few words.', place: 'One titanium bar, or a shop that can cut it' })}
      <div class="form-grid show-two">
        <div class="field"><label for="s-cost">About how much ($)</label><input id="s-cost" name="cost" inputmode="decimal" value="${esc(start.cost ?? '')}" placeholder="Optional"></div>
        <div class="field"><label for="s-by">Needed by</label><input id="s-by" name="neededBy" type="date" value="${esc(start.neededBy || '')}"></div>
      </div>
      <details class="field"${start.blocker || start.fallback || start.body ? ' open' : ''}><summary>More to say (optional)</summary>
        ${box('blocker', { rows: 2, max: 1000, place: 'Why we can\'t just make or buy it' })}
        ${box('fallback', { max: 300, place: 'We keep last year\'s, which is heavier' })}
        ${box('body', { rows: 4, max: 10000 })}</details>
      <div class="alert alert-warning" data-flags role="status" hidden></div>
      <div class="alert alert-error form-error" role="alert" hidden></div>
      <div class="form-actions">
        ${have.need ? `<button type="button" class="btn btn-ghost" data-off>${have.need.status === 'draft' ? 'Throw the draft away' : 'Take it off the page'}</button>` : ''}
        ${live ? '' : '<button type="button" class="btn" data-draft>Save as a draft</button>'}
        ${item.archived_at ? '' : `<button type="submit" class="btn btn-primary">${live ? 'Save on the Alumni page' : 'Put it on the Alumni page'}</button>`}
      </div>
    </form>
    <div class="show-side"><h2>Exactly what a stranger will see</h2><div class="show-preview" data-preview></div>${staysInside(item, attached.map((a) => a.file_name || a.url).filter(Boolean))}</div>
  </div>`;

  const after = (root) => {
    const form = root.querySelector('[data-form="ask"]');
    const el = (sel) => form.querySelector(sel);
    const value = () => Object.fromEntries(new FormData(form));
    const fine = new Set();
    // the picture: { path } is on the site already, { file, src } is a new one, waiting in this page until it is saved
    let pic = start.photo ? { path: start.photo, src: ctx.photoUrl(start.photo) } : null;
    if (start.photo) ctx.touched.add(start.photo);
    let changed = false;
    const mine = [];   // pictures chosen from the computer

    const flags = () => {
      const v = value();
      return flagsIn(Object.fromEntries(TEXTS.map((k) => [k, v[k]])), names).filter((f) => !fine.has(f.word));
    };
    const draw = () => {
      const v = value();
      const idea = { ...v, status: 'open', subsystem: start.subsystem, cost: String(v.cost || '').replace(/[$,\s]/g, '') };
      if (!Number.isFinite(Number(idea.cost))) idea.cost = '';
      root.querySelector('[data-preview]').innerHTML = `<div inert>${ideaHtml(idea, { photo: pic?.src || '', h: 'h3', action: helpAction(idea) })}</div>`;
      const list = flags();
      const box = el('[data-flags]');
      box.hidden = !list.length;
      box.innerHTML = `<strong>Before this goes on a public page</strong>${list.map((f, i) => `<div class="flag"><span>“${esc(f.word)}” in <em>${esc(LABELS[f.field])}</em> ${f.why}.</span>
        <span class="flag-do"><button type="button" class="btn btn-sm" data-out="${i}">Take it out</button> <button type="button" class="btn btn-sm btn-ghost" data-fine="${i}">It's fine</button></span></div>`).join('')}`;
    };
    const drawPics = () => {
      const all = [...(start.photo ? [{ src: ctx.photoUrl(start.photo), path: start.photo, label: 'The one on the page now' }] : []), ...pics.filter((p) => p.href).map((p) => ({ from: p.href, src: p.href, label: p.file_name })), ...mine];
      const on = (p) => pic && (p.path ? pic.path === p.path : p.from ? pic.from === p.from : pic.src === p.src);
      el('[data-pics]').innerHTML = `${all.map((p, i) => `<button type="button" class="pic" data-pic="${i}" aria-pressed="${!!on(p)}" aria-label="${esc(p.label)}"><img src="${esc(p.src)}" alt=""></button>`).join('')}
        <label class="pic pic-add">Choose a picture<input type="file" accept="image/*" data-own-pic hidden></label>${pic ? '<button type="button" class="btn btn-sm btn-ghost" data-no-pic>No picture</button>' : ''}`;
      el('[data-pics]').pics = all;
    };
    const wrong = (err) => { ctx.showError(err, form); };
    const take = async (from, extra) => {
      const file = await cleanPicture(from);
      pic = { file, src: URL.createObjectURL(file), ...extra };
      changed = true;
      return pic;
    };

    const save = async (status) => {
      el('.form-error').hidden = true;
      const left = status === 'open' ? flags() : [];
      if (left.length && !(await ask({ title: 'Put it on the public page like this?', text: `Still in the words: ${left.map((f) => `"${f.word}"`).join(', ')}.`, ok: 'Yes, put it on the page' }))) return;
      const buttons = [...form.querySelectorAll('.form-actions .btn')];
      buttons.forEach((b) => { b.disabled = true; });
      try {
        if (pic?.file && !pic.path) pic.path = await ctx.upload('needs', pic.file);
        const v = value();
        const id = await rpc('sgaa_save_ask', { p_item: item.id, p: { ...v, photo: pic?.path || '', subsystem: start.subsystem || '', status, seen: have.need?.seen || '' } });
        ctx.releaseGuard();
        ctx.say('success', status === 'open' ? 'It\'s on the Alumni page. You\'ll hear in your Inbox when someone offers to help.' : live || met ? 'It\'s off the Alumni page, and kept as a draft.' : 'Saved as a draft. Nobody outside the team can see it.');
        await ctx.reload();
        ctx.go(status === 'open' ? `#/need/${id}` : `#/show/${item.id}`);
      } catch (err) {
        wrong(err);
        buttons.forEach((b) => { b.disabled = false; });
      }
    };

    form.addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); save('open'); });
    form.addEventListener('input', () => { changed = true; draw(); });
    form.addEventListener('change', async (e) => {
      if (!e.target.matches('[data-own-pic]')) return;
      const file = e.target.files[0];
      if (!file) return;
      try {
        await take(file);
        mine.push({ src: pic.src, label: 'From your computer' });
        const own = pic;
        mine.at(-1).pic = own;
        drawPics();
        draw();
      } catch (err) { wrong(err); }
    });
    form.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      try {
        if (d.pic !== undefined) {
          const p = el('[data-pics]').pics[d.pic];
          if (p.pic) pic = p.pic;
          else if (p.path) pic = { path: p.path, src: p.src };
          else await take(p.from, { from: p.from });
          changed = true;
        } else if (d.noPic !== undefined) (pic = null, changed = true);
        else if (d.out !== undefined) {
          const f = flags()[d.out];
          const field = el(`[name="${f.field}"]`);
          // a name or a one-line answer has one sentence: only the word goes
          field.value = ['title', 'missing'].includes(f.field) ? field.value.replaceAll(f.word, '').replace(/\s+/g, ' ').trim() : takeOut(field.value, f.word);
          changed = true;
        } else if (d.fine !== undefined) fine.add(flags()[d.fine].word);
        else if (d.putBack !== undefined) {
          el('details').open = true;
          el('[name="body"]').value = [el('[name="body"]').value, ...start.left].filter(Boolean).join(' ');
          el('[data-left]').remove();
        } else if (d.draft !== undefined) return void save('draft');
        else if (d.off !== undefined) {
          const draft = have.need.status === 'draft';
          if (!(await ask({ title: draft ? 'Throw this draft away?' : 'Take it off the Alumni page?', text: 'The work item stays as it is.', ok: draft ? 'Throw it away' : 'Take it off', danger: true }))) return;
          await rpc('sgaa_share_from_projects', { p_project: null, p_item: item.id, p_on: false });
          ctx.releaseGuard();
          await ctx.sweep([start.photo, pic?.path]);
          location.href = appUrl(`projects/#/projects/item/${encodeURIComponent(item.key)}`);
          return;
        } else return;
        drawPics();
        draw();
      } catch (err) { wrong(err); }
    });
    drawPics();
    draw();
    // the first of the item's own pictures, if it has any: a start, like the words
    if (first && pics[0]?.href) take(pics[0].href, { from: pics[0].href }).then(() => { changed = false; drawPics(); draw(); }).catch(() => {});
    return { changed: () => changed };
  };
  return { html, after };
}
