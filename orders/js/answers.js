/**
 * Files and pictures as answers to a question on a form (148): the request form and the item's own page draw them with the same box.
 * They're the item's attachments (attachments.field_key says which question), so they're uploaded once the item exists: on the request form
 * they wait in the page, and a form that's closed leaves nothing behind. On an item each one is saved as it's added, sized, named or moved.
 *
 *   Pictures   pasted (Ctrl+V anywhere on the form), dropped or chosen; each has a caption, its place, and a corner that sizes it
 *   Files      only the kinds the question takes (its options: STL, PDF…)
 */
import { esc } from './ui.js';
import { ask } from '../../shared/ask.js';
import { api } from './api.js';
import { pm } from './projects/api.js';
import { readyFile, sizeText } from './attachments.js';

const ENDS = { STL: ['stl'], '3MF': ['3mf'], STEP: ['step', 'stp'], DXF: ['dxf'], PDF: ['pdf'], Pictures: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif'] };
export const FILE_KINDS = [...Object.keys(ENDS), 'Other'];
export const isAnswer = (f) => f?.type === 'files' || f?.type === 'pictures';
const [MIN, MAX, STEP] = [80, 2000, 20];
const kindsOf = (f) => (f.type === 'pictures' ? ['Pictures'] : f.options);
export const takes = (f, name) => kindsOf(f).includes('Other') || kindsOf(f).some((k) => ENDS[k]?.includes(name.split('.').pop().toLowerCase()));
const nameOf = (e) => e.label || e.name;

/** The empty box, also what a preview shows. */
export const answerHtml = (f, id, { required = false } = {}) => `<div class="pm-answer" data-answer="${esc(f.key)}"><div data-list></div>
    <label class="attach-drop pm-answer-add"><input type="file" multiple id="${esc(id)}" ${required ? 'data-required' : ''} accept="${f.type === 'pictures' ? 'image/*' : kindsOf(f).includes('Other') ? '' : kindsOf(f).flatMap((k) => ENDS[k] || []).map((x) => `.${x}`).join(',')}">
      <span>${f.type === 'pictures' ? '<strong>Add pictures</strong> <span class="muted small pm-has-mouse">Paste with Ctrl+V, drop them here, or click to choose</span>'
        : `<strong>Choose a file</strong> <span class="muted small">${esc(kindsOf(f).join(', '))}, up to 10 MB</span>`}</span></label>
    <p class="field-error" data-problem role="alert" hidden></p></div>`;

/** What's being uploaded to an item, by item and question: it survives the page being drawn again. */
const onTheWay = new Map();

/**
 * Brings an answerHtml box to life. item: where the files go (null: they wait for send()). saved: the attachments already there.
 * → { f, el, add(files), send(item) → how many didn't make it, count(), clear() }
 */
export function answerBox(el, f, { item = null, saved = [], mayEdit = true, onChange = () => {} } = {}) {
  const pictures = f.type === 'pictures';
  const input = el.querySelector('input[type=file]');
  const list = [...saved].sort((a, b) => (a.place ?? 1e9) - (b.place ?? 1e9)).map((a) => ({ id: a.id, k: a.id, name: a.file_name, label: a.label, width: a.width, place: a.place, href: a.href, size: a.size,
    was: { label: a.label, width: a.width, place: a.place } }));
  let going = { list: [], draw: () => {} };
  const join = () => {
    const key = `${item.id}:${f.key}`;
    if (!onTheWay.has(key)) onTheWay.set(key, going);
    going = onTheWay.get(key);
    list.push(...going.list.filter((e) => !list.includes(e) && !list.some((q) => q.id && q.id === e.id)));
    going.draw = draw;
  };
  const problem = (text = '') => {
    const p = el.querySelector('[data-problem]');
    p.textContent = text;
    p.hidden = !text;
  };
  const required = () => input?.setCustomValidity('required' in input.dataset && !list.length ? `Add a file for "${f.name}".` : '');

  const state = (e) => (e.error ? `<p class="pm-answer-state is-bad" role="alert">${esc(e.id ? `Not saved: ${e.error}` : `Not uploaded: ${e.error}`)} <button type="button" class="btn btn-sm" data-retry>Try again</button></p>`
    : e.waiting ? '<p class="pm-answer-state" role="status">Uploading…<progress></progress></p>' : '');
  const tools = (e, i) => (!mayEdit ? '' : `<span class="pm-file-tools">${pictures && list.length > 1 ? `<button type="button" class="icon-btn" data-move="-1" ${i ? '' : 'disabled'} aria-label="Move ${esc(nameOf(e))} earlier" title="Move earlier">←</button>
      <button type="button" class="icon-btn" data-move="1" ${i < list.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(nameOf(e))} later" title="Move later">→</button>` : ''}
      <button type="button" class="icon-btn" data-off ${e.waiting ? 'disabled' : ''} aria-label="Remove ${esc(nameOf(e))}" title="Remove">✕</button></span>`);
  const picture = (e, i) => `<li class="pm-pic" data-k="${esc(e.k)}"><div class="pm-pic-frame${e.width ? ' is-sized' : ''}" ${e.width ? `style="width:${Number(e.width)}px"` : ''}>
        ${e.href ? `<a href="${esc(e.href)}" target="_blank" rel="noopener noreferrer" title="Open full size"><img src="${esc(e.href)}" alt="${esc(nameOf(e))}" draggable="false"></a>` : `<span class="pm-pic-none">${esc(e.name)} can't be shown</span>`}
        ${mayEdit && e.href ? `<span class="pm-pic-size" role="slider" tabindex="0" aria-label="Size of ${esc(nameOf(e))}" aria-valuemin="${MIN}" aria-valuemax="${MAX}" aria-valuenow="${Number(e.width) || 320}" title="Drag to resize, or use the arrow keys"></span>` : ''}</div>
      <div class="pm-pic-foot">${mayEdit ? `<input type="text" data-caption maxlength="120" value="${esc(e.label)}" placeholder="Caption (optional)" aria-label="Caption for ${esc(e.name)}">` : e.label ? `<span>${esc(e.label)}</span>` : ''}${tools(e, i)}</div>${state(e)}</li>`;
  const file = (e, i) => `<li class="pm-file" data-k="${esc(e.k)}"><span class="pm-doc-icon" aria-hidden="true">📄</span><span class="pm-file-text">${e.href ? `<a class="pm-file-name" href="${esc(e.href)}" target="_blank" rel="noopener noreferrer">${esc(nameOf(e))}</a>` : `<span class="pm-file-name">${esc(nameOf(e))}</span>`}
      <span class="muted small">${esc(sizeText(e.size))}</span>${state(e)}</span>${tools(e, i)}</li>`;
  function draw() {
    // the cursor stays in a caption that's being written while something else finishes
    const on = el.contains(document.activeElement) ? document.activeElement : null;
    const [k, what, at] = [on?.closest('[data-k]')?.dataset.k, on?.matches('[data-caption]') ? '[data-caption]' : on?.matches('.pm-pic-size') ? '.pm-pic-size' : on?.dataset.move ? `[data-move="${on.dataset.move}"]` : null, on?.selectionStart];
    el.querySelector('[data-list]').innerHTML = list.length ? `<ul class="${pictures ? 'pm-pics' : 'pm-files'}">${list.map(pictures ? picture : file).join('')}</ul>` : '';
    if (input) input.closest('label').hidden = !mayEdit;
    const again = k && what && el.querySelector(`[data-k="${CSS.escape(k)}"] ${what}`);
    if (again) (again.focus(), what === '[data-caption]' && again.setSelectionRange(at, at));
    required();
  }

  /** Makes the server match what's here: uploads it first if it isn't there yet. One at a time; a change made meanwhile is saved after. */
  async function save(e) {
    if (!item || e.busy) return;
    e.busy = true;
    const had = e.error;
    e.error = '';
    const isNew = !e.id;
    if (isNew) ((e.waiting = true), going.draw());
    try {
      if (isNew) {
        const was = { label: e.label, width: e.width, place: undefined };
        e.id = await api.uploadAttachment('item', item.id, e.file, was.label, (path) => pm.addFile(item.id, f.key, path, e.file, was.label, was.width));
        e.was = was;
        going.list = going.list.filter((q) => q !== e);
        if (had) number();   // the others went ahead of it
      }
      for (let turn = 0; turn < 20; turn++) {
        const { label, width, place } = e;
        if (label !== e.was.label) (await pm.nameFile(e.id, label), (e.was.label = label));
        else if (width !== e.was.width || (place ?? null) !== (e.was.place ?? null)) (await pm.setPicture(e.id, { ...(width ? { width } : {}), ...(place ? { place } : {}) }), Object.assign(e.was, { width, place }));
        else break;
      }
    } catch (err) {
      e.error = err.message;
    }
    e.busy = e.waiting = false;
    if (isNew || had || e.error) going.draw();
    if (isNew || had) onChange();
    if (isNew && had && !e.error) await line(list.filter((q) => q.id));
  }
  const number = () => list.forEach((q, n) => (q.place = (n + 1) * 1000));
  const line = async (some) => {
    for (const e of some) await save(e);   // in order, so they stay in order
  };

  async function add(files) {
    problem();
    const bad = [];
    const fresh = [];
    for (const picked of files) {
      if (!takes(f, picked.name)) {
        bad.push(`"${picked.name}" can't go here. This takes ${kindsOf(f).join(', ').replace('Pictures', 'pictures')}.`);
        continue;
      }
      const { file: ready, problem: why } = await readyFile(picked);
      if (!ready || (pictures && !/^image\/(png|jpeg|gif|webp)$/.test(ready.type))) bad.push(why || `"${picked.name}" isn't a picture this can show (PNG, JPEG, GIF or WebP).`);
      else fresh.push({ k: crypto.randomUUID(), file: ready, name: ready.name, size: ready.size, label: '', width: null, href: URL.createObjectURL(ready) });
    }
    if (bad.length) problem(bad.join(' '));
    if (!fresh.length) return;
    list.push(...fresh);
    if (item) (going.list.push(...fresh), fresh.forEach((e) => (e.waiting = true)));
    draw();
    onChange();
    el.querySelector(`[data-k="${fresh.at(-1).k}"]`)?.scrollIntoView({ block: 'nearest' });
    await line(fresh);
  }

  const at = (t) => list.find((e) => e.k === t.closest('[data-k]')?.dataset.k);
  input?.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    add(files);
  });
  el.addEventListener('click', async (ev) => {
    const t = ev.target.closest('button');
    const e = t && at(t);
    if (!e) return;
    if ('retry' in t.dataset) return void save(e);
    if (t.dataset.move) {
      const [i, j] = [list.indexOf(e), list.indexOf(e) + Number(t.dataset.move)];
      [list[i], list[j]] = [list[j], list[i]];
      if (item) number();
      draw();
      el.querySelector(`[data-k="${CSS.escape(e.k)}"] [data-move="${t.dataset.move}"]:not(:disabled), [data-k="${CSS.escape(e.k)}"] [data-move]:not(:disabled)`)?.focus();
      return void line(list.filter((q) => q.id));
    }
    if (!('off' in t.dataset)) return;
    if (e.id) {
      if (!(await ask({ title: `Remove "${nameOf(e)}"?`, ok: 'Remove', danger: true }))) return;
      try {
        await api.deleteAttachment(e.id);
      } catch (err) {
        return void problem(err.message);
      }
    } else URL.revokeObjectURL(e.href);
    list.splice(list.indexOf(e), 1);
    going.list = going.list.filter((q) => q !== e);
    draw();
    onChange();
  });
  el.addEventListener('input', (ev) => ev.target.matches('[data-caption]') && (at(ev.target).label = ev.target.value));
  el.addEventListener('change', (ev) => {
    if (!ev.target.matches('[data-caption]')) return;
    const e = at(ev.target);
    e.label = ev.target.value.trim();
    if (e.id) save(e);
  });
  el.addEventListener('keydown', (ev) => {
    if (ev.target.matches('[data-caption]') && ev.key === 'Enter') return void (ev.preventDefault(), ev.target.blur());   // never sends the form
    const step = ev.target.matches('.pm-pic-size') && { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP, Home: -MAX, End: MAX }[ev.key];
    if (!step) return;
    ev.preventDefault();
    size(ev.target, ev.target.parentElement.offsetWidth + step);
    const e = at(ev.target);
    clearTimeout(e.later);
    e.later = setTimeout(() => e.id && save(e), 500);
  });
  /** Never smaller than MIN or wider than the page; the picture keeps its shape by itself. */
  const size = (grip, to) => {
    const e = at(grip);
    e.width = Math.round(Math.max(MIN, Math.min(MAX, el.clientWidth, to)));
    grip.parentElement.classList.add('is-sized');
    grip.parentElement.style.width = `${e.width}px`;
    grip.setAttribute('aria-valuenow', e.width);
  };
  el.addEventListener('pointerdown', (ev) => {
    const grip = ev.target.closest('.pm-pic-size');
    if (!grip || ev.button) return;
    ev.preventDefault();
    grip.focus();
    grip.setPointerCapture(ev.pointerId);
    const [x, from] = [ev.clientX, grip.parentElement.offsetWidth];
    let moved = false;
    const move = (m) => ((moved = true), size(grip, from + m.clientX - x));
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', () => {
      grip.removeEventListener('pointermove', move);
      const e = at(grip);
      if (moved && e?.id) save(e);
    }, { once: true });
  });

  if (item) join();
  draw();
  return {
    f, el, add, problem, count: () => list.length,
    async send(to) {
      item = to;
      going.list.push(...list.filter((e) => !e.id));
      join();
      await line(list.filter((e) => !e.id));
      return list.filter((e) => !e.id).length;
    },
    clear: () => (list.splice(0), (going = { list: [], draw }), (item = null), problem(), draw()),
  };
}

/** Which box each pasted or dropped file goes in: the one it was dropped on, else the first that takes it. → the ones none takes */
export function giveFiles(boxes, files, target) {
  const on = boxes.find((x) => x.el.contains(target));
  const order = [...boxes].sort((x, y) => (y.f.type === 'pictures') - (x.f.type === 'pictures'));
  const rest = [];
  const got = new Map();
  for (const file of files) {
    const box = on || order.find((x) => takes(x.f, file.name));
    if (box) got.set(box, [...(got.get(box) || []), file]);
    else rest.push(file);
  }
  got.forEach((list, box) => box.add(list));
  return rest;
}

/** The file and picture questions of an item: the ones its form asks, in that order, then others that have files. */
export function answersOf(cfg, item, layout, files) {
  const all = cfg.fields.filter((f) => isAnswer(f) && !f.archived_at && (!f.type_ids.length || f.type_ids.includes(item.type_id)));
  const asked = layout.flatMap((s) => s.fields).map((q) => all.find((f) => `cf.${f.key}` === q.key)).filter(Boolean);
  return [...asked.map((f) => ({ f, asked: true })), ...all.filter((f) => !asked.includes(f) && files.some((a) => a.field_key === f.key)).map((f) => ({ f, asked: false }))];
}
