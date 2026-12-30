/**
 * Pictures inside texts: Workbench's (161) and every other app's (164).
 *
 * The text keeps only a mark with the picture's id (shared/rich-text.js); the file is in the same private storage as every attachment
 * (pictureStore.js). A page that has such texts imports this file, which switches it on.
 *
 *   rich(text, 'item:<id>')                    shows the pictures; a click opens one big
 *   <textarea data-rich data-pictures="item:<id>">   takes them: pasted, dropped where the cursor goes, or chosen. 'space:<id>': the
 *                                              item isn't made yet, or it's the Space's own text; 'text': any other app's text
 *
 * A picture is in the text at once and uploads behind it. It has its id from the start, so nothing in the text changes when it arrives:
 *   - Save, or Enter in a comment, waits for it, then goes on by itself (a box that saves another way asks picturesReady first);
 *   - closing the tab meanwhile makes the browser ask; going to another page of the app lets it finish;
 *   - one that didn't make it says so under the box, with "Try again".
 */
import { esc } from './ui.js';
import { addPicture, pictureLinks } from './pictureStore.js';
import { filesIn, readyFile } from './attachments.js';
import { usePictures, pictureMark } from '../../shared/rich-text.js';

const [MIN, MAX, STEP, FIRST] = [40, 2000, 20, 480];
const SHOWN = /^image\/(png|jpeg|gif|webp)$/;
const LINK_LASTS = 50 * 60 * 1000;   // signed for an hour

// ---- showing them ---------------------------------------------------------------------------------------------------
const links = new Map();   // "item:<id> <picture>" → { href, at }
const mine = new Map();    // picture → { of, file, href, state: 'waiting' | 'failed' | 'done', why, promise }: added in this tab
const keyOf = (img) => `${img.dataset.of} ${img.dataset.picture}`;

let asked = null;
/** Gives every picture on the page that has none its address, all in one question. */
function show() {
  asked ??= Promise.resolve().then(async () => {
    asked = null;
    const wait = new Map();
    for (const img of document.querySelectorAll('img[data-picture]:not([src]):not([data-asked])')) {
      const [here, had] = [mine.get(img.dataset.picture), links.get(keyOf(img))];
      if (here) img.src = here.href;
      else if (had && Date.now() - had.at < LINK_LASTS) img.src = had.href;
      else {
        img.dataset.asked = '';
        wait.set(keyOf(img), [...(wait.get(keyOf(img)) || []), img]);
      }
    }
    if (!wait.size) return;
    let found = new Map();
    let lost = false;
    try {
      found = await pictureLinks([...wait.keys()].map((k) => k.split(' ')));
    } catch {
      lost = true;
    }
    for (const [key, imgs] of wait) {
      const href = found.get(key);
      if (href) links.set(key, { href, at: Date.now() });
      for (const img of imgs) href ? (img.src = href) : missing(img, lost);
    }
  });
}
function missing(img, lost = false) {
  const words = lost ? 'This picture didn\'t load. Click to try again.' : 'This picture was removed, or it\'s kept where you can\'t look.';
  img.classList.add('is-missing');
  img.title = words;
  const box = img.closest('.rt-pic');
  if (!box) return;
  box.classList.add('is-missing');
  box.dataset.note = `${img.alt ? `${img.alt}. ` : ''}${words}`;
  box.toggleAttribute('data-again', lost);
  box.setAttribute('aria-label', box.dataset.note);
}
const again = (img) => {
  links.delete(keyOf(img));
  img.removeAttribute('src');
  delete img.dataset.asked;
  img.classList.remove('is-missing');
  img.closest('.rt-pic')?.classList.remove('is-missing');
  show();
};

function openBig(img) {
  const dialog = document.createElement('dialog');
  dialog.className = 'rt-view';
  dialog.setAttribute('aria-label', img.alt || 'Picture');
  dialog.innerHTML = `<img src="${esc(img.src)}" alt="${esc(img.alt)}"><div class="rt-view-foot">${img.alt ? `<span>${esc(img.alt)}</span>` : ''}
    <a href="${esc(img.src)}" target="_blank" rel="noopener noreferrer">Full size</a><button type="button" class="btn btn-sm" autofocus>Close</button></div>`;
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => !e.target.closest('a, .rt-view-foot > span') && dialog.close());
  document.body.append(dialog);
  dialog.showModal();
}

// ---- making them smaller, and sending them ----------------------------------------------------------------------------
const readBitmap = (file) => createImageBitmap(file).catch(() => null);
/** A picked file, if it can be a picture in a text: { file, width, height } or { problem }. */
async function pictureFile(picked) {
  const { file: ready, problem } = await readyFile(picked, { size: false });
  if (problem) return { problem };
  const bitmap = SHOWN.test(ready.type) && await readBitmap(ready);
  if (!bitmap) return { problem: `"${picked.name}" isn't a picture this can show (PNG, JPEG, GIF or WebP).` };
  const { width, height } = bitmap;
  bitmap.close();
  return { file: ready, width, height };
}
/** A big photo at a size that still fills a screen; small ones, and moving ones (GIF), as they are. */
export async function smaller(ready) {
  const bitmap = await readBitmap(ready);
  const { width, height } = bitmap;
  const scale = Math.min(1, (ready.type === 'image/jpeg' ? 1600 : 2000) / Math.max(width, height));   // a photo; a screenshot has small words in it
  let file = ready;
  if (ready.type !== 'image/gif' && (scale < 1 || ready.size > 600 * 1024)) {
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(width * scale), height: Math.round(height * scale) });
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const type = ready.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';   // (a browser that can't write WebP makes a PNG)
    const blob = await new Promise((done) => canvas.toBlob(done, type, 0.82));
    if (blob && blob.size < ready.size) file = new File([blob], ready.name, { type: blob.type });
  }
  bitmap.close();
  if (file.size > 10 * 1024 * 1024) throw new Error(`"${ready.name}" is over 10 MB.`);
  return file;
}

function send(id) {
  const p = mine.get(id);
  p.state = 'waiting';
  p.promise = (async () => addPicture(p.of, id, (p.small ||= await smaller(p.file))))().then(() => ((p.state = 'done'), delete p.file, delete p.small), (err) => ((p.state = 'failed'), (p.why = err.message)));
  tell();
  p.promise.then(tell);
}
const boxes = new Set();   // what redraws a box's note and faded pictures
const tell = () => boxes.forEach((box) => (box.area.isConnected ? box.changed() : boxes.delete(box)));
const reading = new Map();   // box → a picture just given to it, for the moment before it's in the text
const within = (area) => [reading.get(area), ...[...new Set([...area.querySelectorAll('img[data-picture]')].map((i) => i.dataset.picture))].map((id) => mine.get(id))].filter((p) => p && p.state !== 'done');

/** Waits for the pictures in these boxes. True: they're all there. */
async function arrived(areas) {
  for (let left = areas().flatMap(within); left.some((p) => p.state === 'waiting'); left = areas().flatMap(within)) await Promise.all(left.map((p) => p.promise));
  return !areas().flatMap(within).length;
}
/** For a box that isn't saved by a form: true once its pictures are there. */
export const picturesReady = (box) => (box.richEditor ? arrived(() => [box.richEditor.area]) : true);

// Save waits. The form is sent again when they're there: by then it may be another one (the page was drawn again around the same box).
const holding = new WeakSet();
window.addEventListener('submit', async (e) => {
  const areas = [...e.target.querySelectorAll('.rt-area')];
  if (!areas.flatMap(within).length) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (areas.some((a) => holding.has(a))) return;
  areas.forEach((a) => holding.add(a));
  tell();
  const ok = await arrived(() => areas);
  areas.forEach((a) => holding.delete(a));
  tell();
  const form = areas.find((a) => a.isConnected)?.closest('form');
  if (!form) return;
  if (ok) form.requestSubmit(form.contains(e.submitter) ? e.submitter : undefined);
  else form.querySelector('.rt-pic-note [data-again]')?.focus();
}, true);
window.addEventListener('beforeunload', (e) => {
  if (reading.size || [...mine.values()].some((p) => p.state === 'waiting')) (e.preventDefault(), (e.returnValue = ''));
});

// ---- the box you write in -------------------------------------------------------------------------------------------
const ours = (data) => /<img[^>]+data-picture=/.test(data?.getData?.('text/html') || '');   // one of our own, copied or dragged: its mark goes along
/** The pictures in what's pasted or dropped; [] when it's words, other files, or one of ours. */
const picturesIn = (data) => {
  if (ours(data)) return [];
  const files = filesIn(data);
  return files.length && files.every(isPicture) ? files : [];
};
/** For a page that takes files pasted or dropped anywhere on it: is this one for the text it's over? */
export const forText = (target, data) => ours(data) || !!(target?.closest?.('.rt-area[data-takes]') && picturesIn(data).length);
export const isPicture = (file) => /^image\/(?!svg)/.test(file.type) || /\.hei[cf]$/i.test(file.name);
const boxOf = (ta) => [...boxes].find((b) => b.area === ta?.richEditor?.area);
/** Puts pictures in this text, where the cursor is, else at its end. */
export const givePictures = (ta, files) => boxOf(ta)?.give(files);
/** Opens the file picker for this text's pictures. */
export const choosePictures = (ta) => boxOf(ta)?.choose();

usePictures(({ ta, wrap, area, of, range, focus, sync }) => {
  area.dataset.takes = '';
  wrap.insertAdjacentHTML('beforeend', `<div class="rt-pic-tools" hidden><span class="rt-pic-size" role="slider" tabindex="0" aria-valuemin="${MIN}" aria-valuemax="${MAX}" aria-label="Size of the picture" title="Drag to resize, or use the arrow keys"></span>
      <span class="rt-pic-acts"><button type="button" class="btn btn-sm" data-describe>Describe</button><button type="button" class="btn btn-sm" data-off>Remove</button></span></div>
    <div class="rt-link rt-pic-words" hidden><input type="text" maxlength="200" placeholder="What does it show?" aria-label="What the picture shows, read aloud to people who can't see it">
      <button type="button" class="btn btn-sm" data-words-ok>Done</button></div>
    <div class="rt-pic-note" role="status" hidden></div><input type="file" accept="image/*" multiple hidden data-pic-file>`);
  const [tools, words, note, file] = ['.rt-pic-tools', '.rt-pic-words', '.rt-pic-note', '[data-pic-file]'].map((s) => wrap.querySelector(s));
  const grip = tools.querySelector('.rt-pic-size');
  let picked = null;   // the picture the tools are on
  let saved = null;    // where the cursor was, while a file is chosen
  let problem = '';

  /** The most a picture can be here: as wide as the text. */
  const room = () => Math.min(MAX, area.clientWidth - 20);
  const place = () => {
    tools.hidden = !picked?.isConnected || !area.contains(picked) || !area.isContentEditable;
    if (tools.hidden) return void (picked = null);
    const [a, p, w] = [area, picked, wrap].map((n) => n.getBoundingClientRect());
    const [top, bottom] = [Math.max(p.top, a.top), Math.min(p.bottom, a.bottom)];
    tools.classList.toggle('is-away', bottom - top < 12);   // scrolled out of the box
    Object.assign(tools.style, { left: `${p.left - w.left - wrap.clientLeft}px`, top: `${top - w.top - wrap.clientTop}px`, width: `${p.width}px`, height: `${Math.max(0, bottom - top)}px` });
    grip.setAttribute('aria-valuenow', Math.round(p.width));
  };
  const select = (img) => {
    const r = document.createRange();
    r.selectNode(img);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  };
  const pick = (img) => {
    picked = img;
    place();
  };
  /** Changes go in as an edit, so Ctrl+Z takes them back. */
  const swap = (img, change) => {
    const next = { id: img.dataset.picture, alt: img.alt, width: img.getAttribute('width'), height: img.getAttribute('height'), ...change };
    const at = document.activeElement;
    area.focus({ preventScroll: true });
    select(img);
    insert(next, img.src);
    pick(range()?.startContainer.childNodes?.[range().startOffset - 1] || [...area.querySelectorAll(`img[data-picture="${next.id}"]`)].at(-1));
    if (picked) select(picked);   // still the one chosen
    if (at && at !== area && at !== document.body) at.focus({ preventScroll: true });
  };
  const insert = ({ id, alt, width, height }, src) => {
    const img = document.createElement('img');
    Object.assign(img.dataset, { picture: id, of });
    img.alt = /^!\[(.*)\]\(/.exec(pictureMark({ id, alt }))[1];
    if (width) img.setAttribute('width', width);
    if (height) img.setAttribute('height', height);
    if (src) img.setAttribute('src', src);
    document.execCommand('insertHTML', false, img.outerHTML);
    sync();
  };
  const changed = () => {
    show();
    area.querySelectorAll('img[data-picture]').forEach((i) => i.classList.toggle('is-waiting', !!mine.get(i.dataset.picture) && mine.get(i.dataset.picture).state !== 'done'));
    const left = within(area);
    const failed = left.filter((p) => p.state === 'failed');
    const waiting = left.length - failed.length;
    const some = (n) => (n === 1 ? 'a picture' : `${n} pictures`);
    const text = failed.length ? `${failed.length === 1 ? 'A picture didn\'t' : `${failed.length} pictures didn't`} upload: ${failed[0].why}` : waiting ? `Uploading ${some(waiting)}…${holding.has(area) ? ' It saves by itself right after.' : ''}` : problem;
    if (note.dataset.text !== text) {
      note.dataset.text = text;
      note.hidden = !text;
      note.classList.toggle('is-bad', !!failed.length || (!waiting && !!problem));
      note.innerHTML = `${waiting && !failed.length ? '<progress></progress> ' : ''}<span>${esc(text)}</span>${failed.length ? ' <button type="button" class="btn btn-sm" data-again>Try again</button>' : ''}`;
    }
    place();
  };
  function add(files) {
    const now = { state: 'waiting' };
    now.promise = put(files).finally(() => {
      if (reading.get(area) === now) reading.delete(area);
      changed();
    });
    reading.set(area, now);
  }
  async function put(files) {
    const at = range()?.cloneRange() || saved;
    saved = null;
    const bad = [];
    const ready = [];
    for (const f of files) {
      const p = await pictureFile(f);
      if (p.problem) bad.push(p.problem);
      else ready.push(p);
    }
    problem = bad.join(' ');
    if (!area.isConnected || !ready.length) return;
    area.focus({ preventScroll: true });
    if (at && area.contains(at.commonAncestorContainer) && !range()) (getSelection().removeAllRanges(), getSelection().addRange(at));
    else focus();
    for (const p of ready) {
      const id = crypto.randomUUID();
      const width = Math.max(MIN, Math.min(p.width, FIRST, Math.max(MIN, room())));
      mine.set(id, { of, file: p.file, href: URL.createObjectURL(p.file) });
      send(id);
      insert({ id, alt: '', width, height: Math.max(10, Math.round((width * p.height) / p.width)) }, mine.get(id).href);
    }
  }

  area.addEventListener('click', (e) => {
    const img = e.target.closest('img[data-picture]');
    if (img && area.isContentEditable) (select(img), pick(img));
    else if (picked) pick(null);
  });
  // chosen with the keyboard: Shift and an arrow over it, then Tab goes to its size
  document.addEventListener('selectionchange', function look() {
    if (!area.isConnected) return boxes.delete(box), document.removeEventListener('selectionchange', look);   // its page is gone: let it go
    const r = range();
    if (!r) return;
    const inside = r.collapsed ? null : r.cloneContents();
    const imgs = inside?.querySelectorAll('img[data-picture]') || [];
    const one = imgs.length === 1 && !inside.textContent.trim() && [...area.querySelectorAll(`img[data-picture="${imgs[0].dataset.picture}"]`)].find((i) => r.intersectsNode(i));
    if ((one || null) !== picked) pick(one || null);
  });
  area.addEventListener('load', place, true);
  area.addEventListener('scroll', place);
  new ResizeObserver(place).observe(area);
  area.addEventListener('dragover', (e) => e.dataTransfer?.types?.includes('Files') && e.preventDefault());

  const size = (to) => {
    const width = Math.round(Math.max(MIN, Math.min(Math.max(MIN, room()), to)));
    const shape = (picked.naturalHeight && picked.naturalWidth) ? picked.naturalHeight / picked.naturalWidth : picked.height / picked.width;
    Object.assign(picked, { width, height: Math.max(10, Math.round(width * shape)) });
    place();
  };
  /** What was tried out on the picture becomes the edit. */
  const settle = (was) => {
    const [width, height] = [picked.getAttribute('width'), picked.getAttribute('height')];
    if (String(was.width) === width) return;
    Object.assign(picked, was);
    swap(picked, { width, height });
    if (picked && picked.getAttribute('width') !== width) (Object.assign(picked, { width, height }), sync());   // the text box was closed for typing already: keep the size all the same
  };
  grip.addEventListener('pointerdown', (e) => {
    if (e.button || !picked) return;
    e.preventDefault();
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    const [x, was] = [e.clientX, { width: picked.width, height: picked.height }];
    const move = (m) => size(was.width + m.clientX - x);
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', () => (grip.removeEventListener('pointermove', move), picked && settle(was)), { once: true });
  });
  let [later, before] = [0, null];
  const settleKeys = () => {
    clearTimeout(later);
    const was = before;
    before = null;   // (settling moves the focus, which asks again)
    if (was && picked) settle(was);
  };
  tools.addEventListener('keydown', (e) => {
    e.stopPropagation();   // not the form's Enter or Esc
    if (e.key === 'Escape') return void (e.preventDefault(), settleKeys(), area.focus(), pick(null), getSelection().collapseToEnd());
    if (e.target !== grip) return;
    const step = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP, Home: -MAX, End: MAX }[e.key];
    if (e.key === 'Delete' || e.key === 'Backspace') (e.preventDefault(), off());
    if (!step || !picked) return;
    e.preventDefault();
    before ||= { width: picked.width, height: picked.height };
    size(picked.width + step);
    sync();   // sent before the edit below is made: the new size goes with it
    clearTimeout(later);
    later = setTimeout(settleKeys, 500);
  });
  grip.addEventListener('blur', () => setTimeout(settleKeys));   // once the focus is where it was going
  const off = () => {
    before = null;
    area.focus({ preventScroll: true });
    select(picked);
    document.execCommand('delete');
    pick(null);
    sync();
  };
  tools.addEventListener('mousedown', (e) => e.target.closest('button') && e.preventDefault());   // the picture stays chosen
  tools.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t || !picked) return;
    settleKeys();
    if ('off' in t.dataset) return off();
    words.hidden = false;
    words.picture = picked;
    const input = words.querySelector('input');
    input.value = picked.alt;
    input.focus();
  });
  const described = (keep) => {
    const img = words.picture;
    if (words.hidden) return;
    words.hidden = true;
    area.focus({ preventScroll: true });
    if (keep && img.isConnected && img.alt !== words.querySelector('input').value.trim()) swap(img, { alt: words.querySelector('input').value });
  };
  words.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' || e.key === 'Escape') (e.preventDefault(), described(e.key === 'Enter'));
  });
  for (const type of ['input', 'change']) words.addEventListener(type, (e) => e.stopPropagation());
  words.querySelector('[data-words-ok]').onclick = () => described(true);
  note.addEventListener('click', (e) => e.target.closest('[data-again]') && area.querySelectorAll('img[data-picture]').forEach((i) => mine.get(i.dataset.picture)?.state === 'failed' && send(i.dataset.picture)));
  for (const type of ['input', 'change']) file.addEventListener(type, (e) => e.stopPropagation());
  file.addEventListener('change', () => {
    const list = [...file.files];
    file.value = '';
    if (list.length) add(list);
  });

  const box = {
    area, changed, give: add,
    choose: () => ((saved = range()?.cloneRange() || saved), file.click()),
    /** Takes a pasted or dropped picture. False: it's something else. */
    take(e, data) {
      const list = area.isContentEditable ? picturesIn(data) : [];
      if (!list.length) return false;
      e.preventDefault();
      e.stopPropagation();
      add(list);
      return true;
    },
  };
  area.addEventListener('drop', (e) => {
    if (!picturesIn(e.dataTransfer).length) return;
    const p = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    const at = p ? new Range() : document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (p) at.setStart(p.offsetNode, p.offset);
    if (at && area.contains(at.startContainer)) (area.focus({ preventScroll: true }), getSelection().removeAllRanges(), getSelection().addRange(at));
    box.take(e, e.dataTransfer);
  });
  boxes.add(box);
  return box;
});

// ---- the page -------------------------------------------------------------------------------------------------------
document.addEventListener('click', (e) => {
  const box = e.target.closest?.('.rt-pic');
  if (!box) return;
  e.preventDefault();
  e.stopPropagation();   // not "click to change this text"
  const img = box.querySelector('img');
  if (!box.classList.contains('is-missing')) img.src && openBig(img);
  else if ('again' in box.dataset) again(img);
}, true);
// an address that ran out while the page was open: once more, then say so
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!img.matches?.('img[data-picture][src]')) return;
  if (img.dataset.tried) return missing(img, true);
  img.dataset.tried = '1';
  again(img);
}, true);
new MutationObserver(() => document.querySelector('img[data-picture]:not([src]):not([data-asked])') && show()).observe(document.body, { childList: true, subtree: true });
show();
