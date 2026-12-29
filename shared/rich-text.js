/**
 * Formatted text, the same in every app: how it's kept, shown and written.
 *
 * Kept as plain text with a few marks, so it still reads well in an email, a spreadsheet or the database:
 *   **bold**   *italic*   [text](https://…)   - list   1. numbered list   ## heading   (# bigger heading)
 *   ![what it shows](picture:<id> 320x213)   one of our own stored pictures (161, 164): never an address, so nothing else loads
 *
 *   formatText(text)   → safe HTML to show it. Everything is escaped first, so no HTML gets through.
 *   plainText(text)    → the words without the marks, for a table cell, a preview or an export.
 *   <textarea data-rich> → a box with a small toolbar that shows bold as bold while you type (startRichText, below).
 *
 * Pictures: only where the page asks for them, with formatText(text, { pictures: 'item:<id>' }) and <textarea data-pictures="item:<id>">
 * (or 'space:<id>', or 'text' outside Workbench); orders/js/textPictures.js does the rest. Anywhere else a picture reads "[picture: what it shows]".
 *
 * The textarea stays in the page and always holds the text, so forms, autosave and `box.value = …` work as usual.
 * formatText and plainText use no page, so Node can test them (tests/richText.test.mjs).
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const BULLET = /^\s*[-*•]\s+(\S.*)$/;
const NUMBER = /^\s*(\d{1,3})[.)]\s+(\S.*)$/;
const HEAD = /^\s*(#{1,3})\s+(\S.*)$/;

const PICTURE = /!\[([^[\]"\n]*)\]\(picture:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?: (\d{2,4})x(\d{2,4}))?\)/g;
const pictureWords = (alt) => (alt.trim() ? `[picture: ${alt.trim()}]` : '[picture]');
/** A picture's mark. The words lose what would end the mark early. */
export const pictureMark = ({ id, alt = '', width, height }) => `![${alt.replace(/"/g, "'").replace(/[[\]\s]+/g, ' ').trim().slice(0, 200)}](picture:${id}${width && height ? ` ${width}x${height}` : ''})`;
/** The picture itself has no address yet: textPictures.js looks it up, as the person who reads. `alt` is escaped already; "@" isn't a mention there. */
const pictureImg = (of, alt, id, w, h) => `<img data-picture="${id}" data-of="${esc(of)}" alt="${alt.replace(/@/g, '&#64;')}"${w && h ? ` width="${w}" height="${h}"` : ''}>`;

/** Marks inside one line that is already escaped. `editing`: a picture's mark stays as typed in a box that doesn't take pictures. */
function inline(s, { httpsOnly = false, pictures = '', editing = false } = {}) {
  const links = [];
  const keep = (href, text) => `\u0001${links.push(`<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`) - 1}\u0002`;
  const marks = (t) => t
    .replace(/\*\*(?=\S)(.*?\S)\*\*(?!\*)/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*]*?[^\s*])\*(?![*\w])/g, '$1<em>$2</em>');
  return marks(s
    .replace(/[\u0001\u0002]/g, '')
    .replace(PICTURE, (all, alt, id, w, h) => {
      if (!pictures && editing) return all;
      const img = pictures && pictureImg(pictures, alt, id, w, h);
      return `\u0001${links.push(!pictures ? pictureWords(alt).replace(/@/g, '&#64;') : editing ? img : `<button type="button" class="rt-pic" aria-label="${alt.trim() ? `${alt.replace(/@/g, '&#64;')}: see` : 'See'} the picture larger">${img}</button>`) - 1}\u0002`;
    })
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g, (all, text, href) => (httpsOnly && href.startsWith('http:') ? all : keep(href, marks(text))))
    .replace(/(^|[\s(])(https?:\/\/[^\s<]+)/g, (all, before, url) => {
      if (httpsOnly && url.startsWith('http:')) return all;
      const end = url.match(/(?:[.,;:!?)*]|&quot;|&#39;|&gt;)+$/)?.[0] || '';
      const href = url.slice(0, url.length - end.length);
      return `${before}${keep(href, href)}${end}`;
    }))
    .replace(/\u0001(\d+)\u0002/g, (_, n) => links[n]);
}

/**
 * Text as HTML: paragraphs (a blank line between), line breaks, lists, headings and the marks above. `httpsOnly`: http links stay text.
 * `pictures`: whose text it is ('item:<id>'), to show its pictures; without it they're words.
 */
export function formatText(text, options) {
  const out = [];
  let para = [];
  let list = null;   // { tag, start, items }
  const flush = () => {
    if (para.length) out.push(`<p>${para.join('<br>')}</p>`);
    if (list) out.push(`<${list.tag}${list.start > 1 ? ` start="${list.start}"` : ''}>${list.items.map((li) => `<li>${li}</li>`).join('')}</${list.tag}>`);
    para = [];
    list = null;
  };
  const add = (tag, item, start = 1) => {
    if (para.length || (list && list.tag !== tag)) flush();
    list ??= { tag, start, items: [] };
    list.items.push(item);
  };
  for (const line of esc(text).split(/\r\n?|\n/)) {
    const bullet = line.match(BULLET);
    const number = line.match(NUMBER);
    const head = line.match(HEAD);
    if (!line.trim()) flush();
    else if (head) (flush(), out.push(head[1].length === 1 ? `<h2>${inline(head[2], options)}</h2>` : `<h3>${inline(head[2], options)}</h3>`));
    else if (bullet) add('ul', inline(bullet[1], options));
    else if (number) add('ol', inline(number[2], options), Number(number[1]));
    else {
      if (list) flush();
      para.push(inline(line.trim(), options));
    }
  }
  flush();
  return out.join('');
}

/** The words only, on as many lines as before: no ** or ##, and a link as its text. */
export function plainText(text) {
  return String(text ?? '').split(/\r\n?|\n/).map((line) => line
    .replace(/^\s*#{1,3}\s+/, '')
    .replace(/^\s*[*•]\s+/, '- ')
    .replace(PICTURE, (all, alt) => pictureWords(alt))
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^\s)]+\)/g, '$1')
    .replace(/\*\*(?=\S)(.*?\S)\*\*(?!\*)/g, '$1')
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*]*?[^\s*])\*(?![*\w])/g, '$1$2')).join('\n');
}

// ---- the box you write in ------------------------------------------------------------------------------------

/** Text as the writing box holds it: one block per line, so what's saved keeps the same lines. */
export function editorHtml(text, pictures = '') {
  const inside = (s) => inline(s, { pictures, editing: true });
  let html = '';
  let open = '';
  const to = (tag, start = 1) => {
    if (open === tag) return;
    html += (open ? `</${open}>` : '') + (tag ? `<${tag}${start > 1 ? ` start="${start}"` : ''}>` : '');
    open = tag;
  };
  for (const line of esc(text).split(/\r\n?|\n/)) {
    const bullet = line.match(BULLET);
    const number = line.match(NUMBER);
    const head = line.match(HEAD);
    if (bullet) (to('ul'), (html += `<li>${inside(bullet[1]) || '<br>'}</li>`));
    else if (number) (to('ol', Number(number[1])), (html += `<li>${inside(number[2]) || '<br>'}</li>`));
    else if (head) (to(''), (html += head[1].length === 1 ? `<h2>${inside(head[2])}</h2>` : `<h3>${inside(head[2])}</h3>`));
    else (to(''), (html += `<div>${inside(line) || '<br>'}</div>`));
  }
  to('');
  return html;
}

const BLOCKS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TABLE', 'TBODY', 'THEAD', 'TR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'BODY']);
const SKIP = new Set(['STYLE', 'SCRIPT', 'TITLE', 'META', 'LINK', 'HEAD', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'SVG', 'SELECT', 'BUTTON']);

/** One line's pieces → text with marks. Pieces: { t, b, i, a }. Spaces stay outside the marks, so they still work. */
function lineText(runs) {
  const wrap = (s, mark) => {
    const [, before, body, after] = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return body ? `${before}${mark}${body}${mark}${after}` : s;
  };
  const group = (list, key, each) => {
    const out = [];
    for (const r of list) {
      const last = out[out.length - 1];
      if (last && last.v === r[key]) last.list.push(r);
      else out.push({ v: r[key], list: [r] });
    }
    return out.map((g) => each(g.v, g.list)).join('');
  };
  return group(runs, 'a', (href, linked) => {
    const text = group(linked, 'b', (b, bold) => {
      const s = group(bold, 'i', (i, part) => (i ? wrap(part.map((r) => r.t).join(''), '*') : part.map((r) => r.t).join('')));
      return b ? wrap(s, '**') : s;
    });
    if (!href || !text.trim()) return text;
    return text.trim() === href ? text : `[${text.replace(/[[\]]/g, '')}](${href.replace(/\s/g, '%20').replace(/\)/g, '%29')})`;
  });
}

/** What's in the box (or in something pasted) → text with marks. `pasted`: line ends in the HTML are only spaces. */
export function editorText(root, { pasted = false } = {}) {
  const out = [];
  let cur = null;
  const end = () => (cur && (out.push(cur.pre + lineText(cur.runs)), (cur = null)));
  const line = (ctx) => {
    cur ??= { pre: ctx.pre.now, runs: [] };
    ctx.pre.now = '';   // only the first line of a list item gets its mark
    return cur;
  };
  const visit = (node, ctx) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        const text = n.data.replace(/\u00a0/g, ' ').replace(/\u200b/g, '');
        if (pasted) {
          const t = text.replace(/\s+/g, ' ');
          if (t !== ' ' || cur) line(ctx).runs.push({ ...ctx.look, t });
        } else {
          text.split('\n').forEach((t, k) => {
            if (k) (line(ctx), end());
            if (t) line(ctx).runs.push({ ...ctx.look, t });
          });
        }
      } else if (n.nodeType === 1 && (!SKIP.has(n.tagName.toUpperCase()) || n.matches('button.rt-pic'))) {
        const tag = n.tagName;
        if (tag === 'IMG') {
          const { picture: id } = n.dataset;
          if (/^[0-9a-f-]{36}$/.test(id || '')) line(ctx).runs.push({ b: false, i: false, a: '', t: pictureMark({ id, alt: n.alt, width: n.getAttribute('width'), height: n.getAttribute('height') }) });
          continue;
        }
        if (tag === 'BR') {
          line(ctx);
          end();
          continue;
        }
        const weight = n.style?.fontWeight;
        const heading = /^H[1-6]$/.test(tag);
        const look = { ...ctx.look };
        if (!ctx.heading && !heading) {
          if (weight) look.b = weight === 'bold' || Number(weight) >= 600;
          else if (tag === 'B' || tag === 'STRONG') look.b = true;
          if (tag === 'I' || tag === 'EM' || n.style?.fontStyle === 'italic') look.i = true;
        }
        if (tag === 'A' && /^(https?:\/\/|mailto:)/i.test(n.getAttribute('href') || '')) look.a = n.getAttribute('href');
        if (!BLOCKS.has(tag)) {
          visit(n, { ...ctx, look });
          if (pasted && (tag === 'TD' || tag === 'TH') && cur) cur.runs.push({ ...ctx.look, t: '  ' });
          continue;
        }
        end();
        let pre = ctx.pre;
        if (tag === 'LI') {
          const list = n.parentElement;
          const nth = [...(list?.children || [])].filter((x) => x.tagName === 'LI').indexOf(n);
          pre = { now: list?.tagName === 'OL' ? `${(Number(list.getAttribute('start')) || 1) + nth}. ` : '- ' };
        } else if (heading) pre = { now: tag === 'H1' || tag === 'H2' ? '# ' : '## ' };
        const before = out.length;
        visit(n, { look, pre, heading: ctx.heading || heading });
        end();
        if (out.length === before && !pasted && (tag === 'DIV' || tag === 'P')) out.push('');
      }
    }
  };
  visit(root, { look: { b: false, i: false, a: '' }, pre: { now: '' }, heading: false });
  end();
  const lines = out.map((l) => l.replace(/\s+$/, '')).map((l) => (/^(-|\d{1,3}\.|##?)$/.test(l) ? '' : l));
  return pasted ? lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() : lines.join('\n');
}

const icon = (d) => `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">${d}</svg>`;
const TOOLS = [
  ['bold', 'Bold (Ctrl+B)', '<b aria-hidden="true">B</b>'],
  ['italic', 'Italic (Ctrl+I)', '<i aria-hidden="true">I</i>'],
  ['heading', 'Heading', '<b aria-hidden="true">H</b>'],
  ['insertUnorderedList', 'Bulleted list', icon('<path d="M6 4h8M6 8h8M6 12h8"/><path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" stroke-width="2.4"/>')],
  ['insertOrderedList', 'Numbered list', icon('<path d="M7 4h7M7 8h7M7 12h7"/><path d="M2 3l1-.6V6M2 10.2c.3-.7 1.8-.7 1.8.2 0 .7-1.8 1.4-1.8 2.2h1.9" stroke-width="1.1"/>')],
  ['link', 'Link', icon('<path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.6.6"/><path d="M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.6-.6"/>')],
];
let pictureKit = null;
/** The page's way to take pictures in a box with data-pictures (orders/js/textPictures.js): kit(box) → { tool, changed(), take(data) }. */
export const usePictures = (kit) => (pictureKit = kit);
const VALUE = () => Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
let made = 0;

/** Turn one textarea into a box with a toolbar. The textarea stays (out of sight) and keeps the text. */
export function enhance(ta) {
  if (ta.richEditor) return;
  const had = document.activeElement === ta;   // (moving it below drops the cursor)
  const { get, set } = VALUE();
  const id = `rt-${++made}`;
  const wrap = document.createElement('div');
  wrap.className = 'rt';
  wrap.innerHTML = `<div class="rt-bar" role="toolbar" aria-label="Formatting">${TOOLS.map(([cmd, label, face], n) =>
    `<button type="button" data-rt="${cmd}" title="${label}" aria-label="${label}" tabindex="${n ? -1 : 0}">${face}</button>`).join('')}<span class="rt-count" aria-live="polite"></span></div>
    <div class="rt-link" hidden><input type="text" inputmode="url" placeholder="Paste a link, e.g. https://ufl.edu" aria-label="Link address">
      <button type="button" class="btn btn-sm" data-rt-link-ok>Add link</button><button type="button" class="btn btn-sm btn-ghost" data-rt-link-off>Remove link</button></div>
    <div class="rt-area" id="${id}" role="textbox" aria-multiline="true" contenteditable="true" spellcheck="true"></div>`;
  ta.before(wrap);
  wrap.append(ta);
  const area = wrap.querySelector('.rt-area');
  const bar = wrap.querySelector('.rt-bar');
  const of = pictureKit && ta.dataset.pictures;
  if (of) bar.querySelector('.rt-count').insertAdjacentHTML('beforebegin', `<button type="button" data-rt="picture" title="Picture (or paste or drop one)" aria-label="Picture" tabindex="-1">${icon('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2.5 11.5l3.3-3.3 2.4 2.4 2-2 3.3 3.3"/><path d="M10.8 6h.01" stroke-width="2.2"/>')}</button>`);
  const linkRow = wrap.querySelector('.rt-link');
  const buttons = [...bar.querySelectorAll('button')];
  const count = wrap.querySelector('.rt-count');
  area.style.setProperty('--rows', Math.max(2, ta.rows || 2));
  area.dataset.placeholder = ta.placeholder || '';
  const name = ta.getAttribute('aria-label') || [...(ta.labels || [])].map((l) => l.textContent.trim()).join(' ') || ta.placeholder || 'Text';
  area.setAttribute('aria-label', name.replace(/\s+/g, ' ').slice(0, 120));
  if (ta.required) area.setAttribute('aria-required', 'true');
  for (const a of ['aria-describedby']) if (ta.hasAttribute(a)) area.setAttribute(a, ta.getAttribute(a));
  ta.classList.add('rt-src');
  ta.tabIndex = -1;
  ta.setAttribute('aria-hidden', 'true');

  const max = ta.maxLength > 0 ? ta.maxLength : 0;
  const check = () => {
    const n = get.call(ta).length;
    area.classList.toggle('is-empty', !area.textContent && !area.querySelector('li, h2, h3, img') && area.children.length < 2);
    const over = max && n > max;
    count.textContent = max && n > max * 0.9 ? `${n.toLocaleString('en-US')} of ${max.toLocaleString('en-US')}` : '';
    count.classList.toggle('is-over', !!over);
    ta.setCustomValidity(over ? `Too long: ${n - max} characters over.` : '');
  };
  let pics = null;
  const draw = () => {
    area.innerHTML = editorHtml(get.call(ta), of || '');
    check();
    pics?.changed();
  };
  const locked = () => {
    const off = ta.disabled || ta.readOnly;
    area.contentEditable = String(!off);
    area.setAttribute('aria-disabled', String(off));
    bar.hidden = off;
  };
  /** The box changed: the textarea gets the text and says so, as if it had been typed there. */
  const sync = () => {
    const text = editorText(area);
    if (text !== get.call(ta)) {
      set.call(ta, text);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    check();
    pics?.changed();
  };
  // `box.value = 'x'` (a cleared comment, a loaded note) shows in the box too
  Object.defineProperty(ta, 'value', { configurable: true, get: () => get.call(ta), set: (v) => {
    set.call(ta, v);
    draw();
  } });

  const range = () => {
    const s = getSelection();
    return s.rangeCount && area.contains(s.getRangeAt(0).commonAncestorContainer) ? s.getRangeAt(0) : null;
  };
  const toEnd = () => {
    const r = document.createRange();
    const last = area.lastElementChild || area;
    r.selectNodeContents(last.matches?.('ul, ol') ? last.lastElementChild || last : last);
    r.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  };
  const focus = () => {
    const had = range();
    area.focus({ preventScroll: false });
    if (!had) toEnd();
  };
  const at = (sel) => {
    const n = range()?.startContainer;
    const hit = (n?.nodeType === 1 ? n : n?.parentElement)?.closest(sel);
    return hit && area.contains(hit) ? hit : null;
  };
  const show = () => {
    if (!area.isConnected) return document.removeEventListener('selectionchange', show);
    if (!range()) return;
    const on = { heading: !!at('h2, h3'), link: !!at('a') };
    for (const b of buttons) {
      const cmd = b.dataset.rt;
      b.setAttribute('aria-pressed', String(cmd in on ? on[cmd] : (cmd !== 'bold' || !on.heading) && document.queryCommandState(cmd)));
    }
  };
  document.addEventListener('selectionchange', show);

  let saved = null;   // where the link goes, while its address is typed
  const closeLink = () => ((linkRow.hidden = true), (saved = null));
  const back = () => {
    area.focus();
    if (!saved) return;
    getSelection().removeAllRanges();
    getSelection().addRange(saved);
  };
  const run = (cmd) => {
    if (cmd === 'picture') return pics.choose();
    focus();
    if (cmd === 'link') {
      const a = at('a');
      saved = range()?.cloneRange() || null;
      if (a) (saved = document.createRange()).selectNodeContents(a);
      linkRow.hidden = false;
      linkRow.querySelector('[data-rt-link-off]').hidden = !a;
      const input = linkRow.querySelector('input');
      input.value = a?.getAttribute('href') || '';
      return input.focus();
    }
    if (cmd === 'heading') {
      if (at('li')) document.execCommand(at('ol') ? 'insertOrderedList' : 'insertUnorderedList');
      document.execCommand('formatBlock', false, at('h2, h3') ? 'div' : 'h3');
    } else if (!(cmd === 'bold' && at('h2, h3'))) document.execCommand(cmd);
    sync();
    show();
  };
  const addLink = () => {
    const typed = linkRow.querySelector('input').value.trim();
    if (!typed) return linkRow.querySelector('input').focus();
    const href = /^(https?:\/\/|mailto:)/i.test(typed) ? typed : /^[^\s/@]+@[^\s/@]+\.\w+$/.test(typed) ? `mailto:${typed}` : `https://${typed}`;
    if (/\s/.test(href)) return linkRow.querySelector('input').focus();
    back();
    const r = range();
    if (!r || r.collapsed) document.execCommand('insertHTML', false, `<a href="${esc(href)}">${esc(typed)}</a>&nbsp;`);
    else document.execCommand('createLink', false, href);
    closeLink();
    sync();
  };

  bar.addEventListener('mousedown', (e) => e.preventDefault());   // the cursor stays where it was
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rt]');
    if (b) run(b.dataset.rt);
  });
  bar.addEventListener('keydown', (e) => {   // one stop with Tab, then the arrow keys
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const n = (buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length;
    buttons.forEach((b, k) => (b.tabIndex = k === n ? 0 : -1));
    buttons[n].focus();
  });
  linkRow.addEventListener('keydown', (e) => {
    e.stopPropagation();   // Enter here must not send the form it's in, nor Esc close it
    if (e.key === 'Enter') (e.preventDefault(), e.target.matches('input') ? addLink() : e.target.click());
    else if (e.key === 'Escape') (e.preventDefault(), back(), closeLink());
  });
  for (const type of ['input', 'change']) linkRow.addEventListener(type, (e) => e.stopPropagation());
  linkRow.querySelector('[data-rt-link-ok]').onclick = addLink;
  linkRow.querySelector('[data-rt-link-off]').onclick = () => {
    back();
    document.execCommand('unlink');
    closeLink();
    sync();
  };

  area.addEventListener('input', (e) => {
    e.stopPropagation();
    // "- " or "1. " at the start of a line starts a list
    if (e.inputType === 'insertText' && e.data === ' ' && !at('li')) {
      const r = range();
      const text = r?.startContainer.nodeType === 3 ? r.startContainer.data.slice(0, r.startOffset).replace(/\u00a0/g, ' ') : '';
      const kind = /^[-*] $/.test(text) ? 'insertUnorderedList' : /^1[.)] $/.test(text) ? 'insertOrderedList' : '';
      if (kind && !r.startContainer.previousSibling) {
        for (let k = 0; k < text.length; k++) document.execCommand('delete');
        document.execCommand(kind);
      }
    }
    sync();
  });
  const put = (data) => {
    const html = data.getData('text/html');
    const plain = data.getData('text/plain');
    let text = html ? editorText(new DOMParser().parseFromString(html, 'text/html').body, { pasted: true }) : plain;
    if (!of) text = text.replace(PICTURE, (all, alt) => pictureWords(alt));   // this box doesn't take pictures
    if (!text) return;
    if (/[\r\n]/.test(text) || /[*#[]|https?:|^\s*([-•]|\d+[.)])\s/.test(text)) {
      const clean = editorHtml(text.replace(/\r\n?/g, '\n').replace(/\n+$/, ''), of || '');
      document.execCommand('insertHTML', false, /^<div>(?:(?!<div>).)*<\/div>$/.test(clean) ? clean.slice(5, -6) : clean);
    } else document.execCommand('insertText', false, text);
    sync();
  };
  if (of) pics = pictureKit({ ta, wrap, area, of, range, focus, sync });
  area.addEventListener('paste', (e) => {
    if (pics?.take(e, e.clipboardData)) return;
    if (!e.clipboardData || ![...e.clipboardData.types].some((t) => t.startsWith('text/'))) return;   // a picture: the page's own handling
    e.preventDefault();
    put(e.clipboardData);
  });
  area.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertFromDrop' && e.dataTransfer) (e.preventDefault(), put(e.dataTransfer));
    else if (/^format(Underline|StrikeThrough|FontColor|BackColor|FontName|Justify)/.test(e.inputType)) e.preventDefault();   // no mark for these
  });

  // pages listen to the textarea's keys and focus, so it hears about them. What it takes, the box doesn't do.
  for (const type of ['keydown', 'keyup']) {
    area.addEventListener(type, (e) => {
      e.stopPropagation();
      const copy = new KeyboardEvent(type, { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey,
        repeat: e.repeat, isComposing: e.isComposing, bubbles: true, cancelable: true, composed: true });
      if (!ta.dispatchEvent(copy)) return e.preventDefault();
      if (type === 'keydown' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && ['b', 'i'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        run(e.key.toLowerCase() === 'b' ? 'bold' : 'italic');
      }
    });
  }
  let onFocus = '';
  area.addEventListener('focus', () => {
    onFocus = get.call(ta);
    document.execCommand('defaultParagraphSeparator', false, 'div');
    document.execCommand('styleWithCSS', false, false);
    ta.dispatchEvent(new FocusEvent('focus'));
    ta.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  });
  area.addEventListener('blur', () => {
    if (get.call(ta) !== onFocus) ta.dispatchEvent(new Event('change', { bubbles: true }));
    ta.dispatchEvent(new FocusEvent('blur'));
    ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  for (const type of ['focusin', 'focusout']) area.addEventListener(type, (e) => e.stopPropagation());
  ta.addEventListener('focus', (e) => e.isTrusted && focus());   // box.focus(), its label, or "please fill this in"
  ta.addEventListener('input', () => check());
  ta.form?.addEventListener('reset', () => setTimeout(draw));
  new MutationObserver(locked).observe(ta, { attributes: true, attributeFilter: ['disabled', 'readonly'] });

  /** For "@" (orders/js/mentions.js): what's before the cursor on this line, and putting a name in its place. */
  ta.richEditor = {
    area,
    before() {
      const r = range();
      if (!r?.collapsed || document.activeElement !== area) return null;
      const block = at('div:not(.rt-area), li, h2, h3, p') || area;
      const upTo = document.createRange();
      upTo.selectNodeContents(block);
      upTo.setEnd(r.startContainer, r.startOffset);
      return upTo.toString().replace(/\u00a0/g, ' ');
    },
    replace(n, text) {
      area.focus();
      for (let k = 0; k < n; k++) getSelection().modify('extend', 'backward', 'character');
      document.execCommand('insertText', false, text);
      sync();
    },
  };
  draw();
  locked();
  if (had) focus();
}

let started = false;
/** Every <textarea data-rich> on the page, now and later, gets the toolbar. Call once per page. */
export function startRichText() {
  if (started) return;
  started = true;
  const find = (root) => {
    if (root.matches?.('textarea[data-rich]')) enhance(root);
    root.querySelectorAll?.('textarea[data-rich]').forEach(enhance);
  };
  find(document.body);
  new MutationObserver((changes) => changes.forEach((c) => c.addedNodes.forEach((n) => n.nodeType === 1 && n.isConnected && find(n)))).observe(document.body, { childList: true, subtree: true });
}
