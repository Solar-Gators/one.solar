/**
 * Admin → one.solar → Banner & messages → "Sign-in page": the picture, title, text and links around the sign-in box, with a preview of the page
 * as it will be. Part of that page's form (adminPages.js): it draws the rows, keeps what's picked until Save, and gives back what to save.
 * What the page shows from it, and which links and pictures it takes: shared/sign-in-page.js. The database checks the same.
 */
import { esc } from '../ui.js';
import { setRow } from '../setRows.js';
import { readyFile, filesIn } from '../attachments.js';
import { addSignInPicture, signInPictureUrl } from '../signInPicture.js';
import { cardHtml } from './login.js';
import { appUrl } from '../../../shared/onesolar.js';
import { PICTURE_TYPES } from '../../../shared/logo-files.js';
import { STANDARD, MOST, signInLook, landingHtml, linkAddress, standIn } from '../../../shared/sign-in-page.js';
import { cleanPicture } from '../../../sgaa/picture.js';

const BIGGEST = 1024 * 1024;   // as the bucket
const back = (what, name) => `<button type="button" class="link-btn si-back" data-standard-of="${what}" aria-label="${esc(name)}: use the standard one">Use the standard one</button>`;
const SIZES = { laptop: [1280, 720], phone: [375, 667] };

/** The rows, before the message under the sign-in box; and after it the preview. */
export const signInRows = (appearance) => {
  const now = signInLook(appearance, signInPictureUrl);
  return [
    setRow({ name: 'Picture', line: 'Also on the Alumni page. Click it where it should never be cut off.', wide: true,
      control: `<div class="si-drop" data-drop><div class="si-photo"><img data-photo alt=""><button type="button" class="si-spot" data-spot-at></button></div>
        <div class="si-acts"><button type="button" class="btn btn-sm" id="signin-choose">Choose a picture</button><span class="muted small">or drop or paste one</span>${back('picture', 'Picture')}</div>
        <input type="file" id="signin-file" accept="${PICTURE_TYPES.join(',')},.heic,.heif" aria-label="Choose a picture" hidden><p class="si-note" role="status"></p></div>` }),
    setRow({ id: 'signin-alt', name: 'Picture description', line: 'For people who can\'t see it', wide: true,
      control: `<input id="signin-alt" type="text" maxlength="${MOST.alt}" value="${esc(now.alt)}" aria-describedby="signin-alt-line">` }),
    setRow({ id: 'signin-title', name: 'Title', wide: true,
      control: `<input id="signin-title" type="text" maxlength="${MOST.title}" value="${esc(now.title)}" placeholder="${esc(STANDARD.title)}">${back('title', 'Title')}` }),
    setRow({ id: 'signin-text', name: 'Text', wide: true,
      control: `<textarea id="signin-text" rows="2" maxlength="${MOST.text}" placeholder="${esc(STANDARD.text)}">${esc(now.text)}</textarea>${back('text', 'Text')}` }),
    setRow({ name: 'Links', line: 'A web address, or a page here like sgaa/', wide: true,
      control: `<ul class="si-links"></ul><div class="si-acts"><button type="button" class="btn btn-sm" data-link-add>+ Add a link</button>${back('links', 'Links')}</div>` }),
  ];
};
export const signInPreview = () => `<div class="si-preview"><div class="si-acts"><strong>Preview</strong>
    <div class="segmented" role="group" aria-label="Screen">${[['laptop', 'Laptop'], ['phone', 'Phone']].map(([v, l]) => `<button type="button" data-screen="${v}">${l}</button>`).join('')}</div>
    <div class="segmented" role="group" aria-label="Colors">${[['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<button type="button" data-shade="${v}">${l}</button>`).join('')}</div></div>
  <div class="si-frame"><iframe title="Preview of the sign-in page" sandbox="allow-same-origin" tabindex="-1" inert></iframe></div></div>`;

/**
 * Makes the rows work. message(): the text in the box for the message under the sign-in box.
 * → { value(): the settings to keep, or an error in words; uploads a picture that was picked; changed(): is something different from before }
 */
export function startSignInSettings(form, { config, message }) {
  const at = (sel) => form.querySelector(sel);
  const kept = config.appearance?.signIn || {};
  const first = signInLook(config.appearance, signInPictureUrl);
  const now = { name: first.own ? kept.picture : '', src: first.own ? first.src : '', file: null, x: first.at ? parseFloat(first.at) : null, y: first.at ? parseFloat(first.at.split(' ')[1]) : null, links: first.links.map((l) => ({ ...l })) };
  const [photo, spot, note, list] = ['[data-photo]', '[data-spot-at]', '.si-note', '.si-links'].map(at);
  const [alt, title, text] = ['#signin-alt', '#signin-title', '#signin-text'].map(at);

  // ---- what would be kept: only what isn't standard ----
  const plain = (box) => box.value.replace(/\s+/g, ' ').trim();
  const links = () => now.links.map((l) => ({ name: l.name.replace(/\s+/g, ' ').trim(), href: l.href.trim() })).filter((l) => l.name || l.href);
  function wanted() {
    const v = {};
    if (now.src) {
      v.picture = now.name;
      if (plain(alt)) v.alt = plain(alt);
    }
    if (now.x !== null) Object.assign(v, { x: now.x, y: now.y });
    if (plain(title) && plain(title) !== STANDARD.title) v.title = plain(title);
    if (plain(text) && plain(text) !== STANDARD.text) v.text = plain(text);
    const own = links().map((l) => ({ ...l, href: linkAddress(l.href) || l.href }));
    if (JSON.stringify(own) !== JSON.stringify(STANDARD.links)) v.links = own;
    return v;
  }

  // ---- the preview: the page's own HTML and styles, in a frame of the size of a screen ----
  const frame = at('.si-frame iframe');
  let [screen, shade] = ['laptop', document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'];
  const sheets = ['shared/onesolar.css', 'orders/css/styles.css'].map((f) => `<link rel="stylesheet" href="${esc(appUrl(f))}">`).join('');
  frame.srcdoc = `<!doctype html><html lang="en"><head><meta charset="utf-8">${sheets}</head><body class="signed-out"><main class="container"></main></body></html>`;
  function preview() {
    const doc = frame.contentDocument;
    const main = doc?.querySelector('main');
    const [w, h] = SIZES[screen];
    const k = Math.min(1, frame.parentElement.clientWidth / w, 500 / h);
    Object.assign(frame.style, { width: `${w}px`, height: `${h}px`, transform: `scale(${k})` });
    Object.assign(frame.parentElement.style, { height: `${h * k}px` });
    frame.parentElement.style.setProperty('--si-w', `${w * k}px`);
    form.querySelectorAll('[data-screen]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.screen === screen)));
    form.querySelectorAll('[data-shade]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.shade === shade)));
    if (!main) return;
    doc.documentElement.setAttribute('style', document.documentElement.getAttribute('style') || '');   // the team's accent color
    doc.documentElement.setAttribute('data-theme', shade);
    const look = signInLook({ signIn: { ...wanted(), ...(now.src ? { picture: now.name || 'picked' } : {}) } }, () => now.src);
    main.innerHTML = `<div class="os-landing">${landingHtml(look, appUrl, cardHtml({ ...config, appearance: { signInMessage: message() } }))}</div>`;
    main.querySelectorAll('input').forEach((i) => Object.assign(i, { type: 'text', readOnly: true, autocomplete: 'off' }));   // no password manager here
  }
  frame.addEventListener('load', () => (standIn(frame.contentDocument), preview()));
  const width = new ResizeObserver(() => (form.isConnected ? preview() : width.disconnect()));
  width.observe(at('.si-preview'));

  // ---- the rows ----
  function drawLinks(focus) {
    list.innerHTML = now.links.map((l, i) => {
      const of = esc(l.name || `link ${i + 1}`);
      return `<li data-link="${i}"><input type="text" data-of="name" value="${esc(l.name)}" maxlength="${MOST.name}" placeholder="Name" aria-label="Name of link ${i + 1}">
        <input type="text" inputmode="url" data-of="href" value="${esc(l.href)}" maxlength="${MOST.href}" placeholder="https://…" aria-label="Address of link ${i + 1}" spellcheck="false">
        <button type="button" class="icon-btn" data-do="-1" aria-label="Move ${of} up"${i ? '' : ' disabled'}>↑</button><button type="button" class="icon-btn" data-do="1" aria-label="Move ${of} down"${i < now.links.length - 1 ? '' : ' disabled'}>↓</button>
        <button type="button" class="icon-btn" data-do="0" aria-label="Remove ${of}">✕</button></li>`;
    }).join('');
    at('[data-link-add]').hidden = now.links.length >= MOST.links;
    if (focus) (list.querySelector(focus) || at('[data-link-add]')).focus();
  }
  function draw() {
    const src = now.src || appUrl(STANDARD.picture);
    if (photo.getAttribute('src') !== src) photo.src = src;
    const [x, y] = now.x === null ? (now.src ? [50, 50] : [STANDARD.x, STANDARD.y]) : [now.x, now.y];
    Object.assign(spot.style, { left: `${x}%`, top: `${y}%` });
    spot.setAttribute('aria-label', `What stays in view: ${Math.round(x)}% from the left, ${Math.round(y)}% from the top. Move it with the arrow keys.`);
    alt.disabled = !now.src;
    const v = wanted();
    for (const [what, own] of Object.entries({ picture: now.src || now.x !== null, title: v.title, text: v.text, links: v.links })) at(`[data-standard-of="${what}"]`).hidden = !own;
    preview();
  }
  const say = (words = '', bad = false) => { note.textContent = words; note.classList.toggle('is-bad', bad); };

  async function take(picked) {
    if (!picked) return;
    say('Making it smaller…');
    try {
      const { file, problem } = await readyFile(picked, { size: false });
      if (problem || !PICTURE_TYPES.includes(file.type)) throw new Error(problem && /HEIC/.test(problem) ? problem : `"${picked.name}" isn't a PNG, JPG or WebP picture.`);
      const small = await cleanPicture(file, { most: BIGGEST });
      if (now.file) URL.revokeObjectURL(now.src);
      Object.assign(now, { file: small, src: URL.createObjectURL(small), name: '', x: null, y: null });
      alt.value = '';
      say();
      draw();
    } catch (err) {
      say(err.message, true);
    }
  }
  const aim = (x, y) => (([now.x, now.y] = [x, y].map((n) => Math.round(Math.min(100, Math.max(0, n))))), draw());

  const file = at('#signin-file'), drop = at('[data-drop]');
  at('#signin-choose').addEventListener('click', () => file.click());
  file.addEventListener('change', () => take(file.files[0]).then(() => { file.value = ''; }));
  drop.addEventListener('dragover', (e) => (e.preventDefault(), drop.classList.add('is-over')));
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (e) => (e.preventDefault(), drop.classList.remove('is-over'), take(e.dataTransfer.files[0])));
  document.addEventListener('paste', function paste(e) {
    if (!form.isConnected) return document.removeEventListener('paste', paste);
    const [f] = e.target.closest?.('textarea, input, [contenteditable], dialog') ? [] : filesIn(e.clipboardData);   // (the Help text takes pictures of its own)
    if (f) e.preventDefault(), take(f);
  });
  photo.addEventListener('click', (e) => {
    const box = photo.getBoundingClientRect();
    aim(((e.clientX - box.left) / box.width) * 100, ((e.clientY - box.top) / box.height) * 100);
  });
  spot.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
    if (by) e.preventDefault(), aim(parseFloat(spot.style.left) + by[0], parseFloat(spot.style.top) + by[1]);
  });
  list.addEventListener('input', (e) => {
    const row = e.target.closest('[data-link]');
    now.links[row.dataset.link][e.target.dataset.of] = e.target.value;
  });
  form.addEventListener('input', draw);
  form.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.screen) screen = d.screen;
    else if (d.shade) shade = d.shade;
    else if (d.do !== undefined) {
      const i = Number(b.closest('[data-link]').dataset.link), by = Number(d.do);
      const [l] = now.links.splice(i, 1);
      if (by) now.links.splice(i + by, 0, l);
      const to = i + by, ends = to === 0 ? 1 : to === now.links.length - 1 ? -1 : by;
      drawLinks(by ? `[data-link="${to}"] [data-do="${ends}"]` : `[data-link="${Math.min(i, now.links.length - 1)}"] [data-do="0"]`);
    } else if (d.linkAdd !== undefined) {
      now.links.push({ name: '', href: '' });
      drawLinks(`[data-link="${now.links.length - 1}"] [data-of="name"]`);
    } else if (d.standardOf) {
      if (d.standardOf === 'picture') {
        if (now.file) URL.revokeObjectURL(now.src);
        Object.assign(now, { name: '', src: '', file: null, x: null, y: null });
        alt.value = STANDARD.alt;
        say();
      } else if (d.standardOf === 'title') title.value = STANDARD.title;
      else if (d.standardOf === 'text') text.value = STANDARD.text;
      else now.links = STANDARD.links.map((l) => ({ ...l })), drawLinks();
      ({ picture: at('#signin-choose'), title, text, links: at('[data-link-add]') })[d.standardOf].focus();
    } else return;
    draw();
  });
  drawLinks();
  draw();

  const was = JSON.stringify(wanted());
  return {
    changed: () => !!now.file || JSON.stringify(wanted()) !== was,
    async value() {
      for (const l of links()) {
        if (!l.name) throw new Error(`Give the link to ${l.href} a name.`);
        if (!linkAddress(l.href)) throw new Error(`The address of "${l.name}" has to start with https://, or be a page here like sgaa/.`);
      }
      if (now.file) Object.assign(now, { name: await addSignInPicture(now.file), file: null });
      return wanted();
    },
  };
}
