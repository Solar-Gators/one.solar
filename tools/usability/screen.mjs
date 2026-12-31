/**
 * What somebody who can see is shown right now: the words on the screen and the things that look usable, each with a number.
 * Never anything the eyes don't get: hidden or covered parts, what is below the fold, names meant for screen readers, addresses.
 *
 * readScreen runs in the page (page.evaluate), so it can use nothing from outside itself. linesOf and changes are plain functions.
 */

/**
 * → { title, items, more }. An item is a control ({ n, kind, words, label, hint, state, point, box, … }) or a line of text ({ words, box, point }).
 * `known`: what this gave last time under that name, so a thing keeps its number on the next page too.
 * `named`, `under`, `size` fields are for the measurements (run.mjs measure); they are never shown to a tester.
 */
export function readScreen(known) {
  const W = innerWidth, H = innerHeight;
  const book = (window[Symbol.for('hands')] ||= { ids: new WeakMap(), els: new Map(), gone: new Map(known?.numbers), next: known?.next || 1 });
  const CONTROL = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=checkbox], [role=radio], [role=switch], [role=link], [role=combobox], [contenteditable=""], [contenteditable=true], [draggable=true]';
  const styles = new Map(), css = (e) => { let s = styles.get(e); if (!s) styles.set(e, s = getComputedStyle(e)); return s; };
  const alpha = (color) => { if (color === 'transparent') return 0; const m = color.match(/[\d.]+%?/g) || []; return /^(rgba|color|oklab|oklch|lab|hsla)/.test(color) && (m.length > 3) && /[,/]/.test(color) ? parseFloat(m[m.length - 1]) : 1; };
  const tidy = (s) => s.replace(/[\u200b\u00ad\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const shown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const modal = [...document.querySelectorAll(':modal')].pop();
  const inFront = (e) => !modal || modal.contains(e) || !!e.closest(':popover-open');

  /** The part of a rectangle that isn't cut off by the window or by what it stands in; null when nothing is left. */
  const clip = (e, r) => {
    let [l, t, rt, b] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(W, r.right), Math.min(H, r.bottom)];
    let pos = css(e).position;
    for (let a = e; a && a !== document.documentElement; a = a.parentElement) {
      const s = css(a);
      if (a !== e || !(e.matches('input, select, textarea'))) {
        const skip = pos === 'fixed' || (pos === 'absolute' && s.position === 'static' && a !== e);
        if (!skip && a !== document.body && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) {
          const c = a.getBoundingClientRect();
          if (s.overflowX !== 'visible') { l = Math.max(l, c.left); rt = Math.min(rt, c.right); }
          if (s.overflowY !== 'visible') { t = Math.max(t, c.top); b = Math.min(b, c.bottom); }
        }
        if (!skip && s.clipPath !== 'none' && /inset\((50|100)%/.test(s.clipPath)) return null;
        if (!skip && a !== e && s.position !== 'static') pos = s.position;
        if (s.position === 'fixed') break;
      }
    }
    return rt - l > 2 && b - t > 2 ? { left: l, top: t, right: rt, bottom: b, width: rt - l, height: b - t } : null;
  };
  const opaque = (e) => {
    const s = css(e);
    if (parseFloat(s.opacity) < 0.1) return false;
    if (/^(IMG|VIDEO|CANVAS)$/.test(e.tagName) || s.backgroundImage !== 'none') return true;
    const a = alpha(s.backgroundColor);
    if (a >= 0.5) return true;
    if (a < 0.1) return false;
    const r = e.getBoundingClientRect();   // the grey behind an open window: it dims everything
    return r.width >= W * 0.9 && r.height >= H * 0.9;
  };
  /** Is something in front of e here, that can't be looked through? */
  const covered = (e, x, y) => {
    for (const t of document.elementsFromPoint(x, y)) {
      if (t === e || e.contains(t) || t.contains(e)) return false;
      if (opaque(t)) return true;
    }
    return false;
  };
  const spots = (r) => [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75], [0.1, 0.5], [0.9, 0.5]].map(([a, b]) => [r.left + r.width * a, r.top + r.height * b]);
  const free = (e, r) => spots(r).filter(([x, y]) => !covered(e, x, y));

  // ---- words: every piece of text that can be read
  const pieces = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walk.nextNode());) {
    const e = node.parentElement;
    if (!node.data.trim() || !e || /^(SCRIPT|STYLE|NOSCRIPT|OPTION|TEMPLATE|TEXTAREA)$/.test(e.tagName) || !inFront(e) || !shown(e)) continue;
    const s = css(e);
    if (parseFloat(s.fontSize) < 5 || alpha(s.color) < 0.1) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    let all = 0, seen = 0, box = null;
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      all += r.width * r.height;
      const c = clip(e, r);
      if (!c || c.height < r.height * 0.55 || !free(e, c).length) continue;   // half a line of letters can't be read
      seen += c.width * r.height;
      box = box ? { left: Math.min(box.left, c.left), top: Math.min(box.top, c.top), right: Math.max(box.right, c.right), bottom: Math.max(box.bottom, c.bottom) } : { left: c.left, top: c.top, right: c.right, bottom: c.bottom };
    }
    if (!box || seen < all * 0.15) continue;
    let words = s.textTransform === 'uppercase' ? node.data.toUpperCase() : node.data;
    if (seen < all * 0.93) words = `${words.trim().slice(0, Math.max(1, Math.floor(words.trim().length * seen / all) - 1))}…`;
    pieces.push({ node, e, words, box });
  }

  // ---- things that look usable
  const found = [];
  for (const e of document.body.querySelectorAll('*')) {
    if (e.ownerSVGElement) continue;
    const is = e.matches(CONTROL);
    if (!is && !(css(e).cursor === 'pointer' && e.parentElement && css(e.parentElement).cursor !== 'pointer' && !e.closest(CONTROL))) continue;
    if (!inFront(e) || !shown(e)) continue;
    const r = clip(e, e.getBoundingClientRect());
    if (!r || r.width < 4 || r.height < 4) continue;
    const at = free(e, r);
    if (!at.length) continue;
    if (e.matches('[draggable=true]') && !is && !e.innerText?.trim()) continue;
    // where a click really lands on it; when a see-through thing lies over it, it lands there, as it would for anybody
    const hits = ([x, y]) => { const t = document.elementFromPoint(x, y); return t && (t === e || (e.contains(t) && t.closest(CONTROL) === e) || t.closest('label')?.control === e); };
    const point = at.find(hits) || at.find(([x, y]) => e.contains(document.elementFromPoint(x, y))) || at[0];
    found.push({ e, r, point, under: !at.some(hits) && !e.disabled });
  }
  // the words of a tick box or a field are its label: one thing, not two
  for (let i = found.length; i--;) { const l = found[i].e; if (l.tagName === 'LABEL' && l.control && found.some((f) => f.e === l.control)) found.splice(i, 1); }
  const controls = new Map(found.map((f) => [f.e, f]));
  const controlOf = (e) => { for (let a = e; a; a = a.parentElement) if (controls.has(a)) return a; return null; };
  const blockOf = (e) => { let a = e; while (a.parentElement && /^(inline|contents)/.test(css(a).display) && css(a).display === 'inline') a = a.parentElement; return a; };
  const labels = new Set();
  const join = (list) => { let out = '', last = null; for (const p of list) { const gap = last && (blockOf(last.e) !== blockOf(p.e) || /\s$/.test(last.words) || /^\s/.test(p.words) || p.box.left - last.box.right > 1.5 || p.box.top > last.box.bottom - 2); out += (gap ? ' ' : '') + p.words; last = p; } return tidy(out); };
  const wordsIn = (e) => join(pieces.filter((p) => e.contains(p.e)));
  const fields = 'input:not([type=button]):not([type=submit]):not([type=reset]):not([type=image]), select, textarea, [contenteditable=""], [contenteditable=true], [role=combobox]';

  const items = [];
  for (const f of found) {
    const { e, r } = f, type = (e.type || '').toLowerCase(), role = e.getAttribute('role');
    const field = e.matches(fields), tick = type === 'checkbox' || type === 'radio' || /^(checkbox|radio|switch|menuitemradio|menuitemcheckbox)$/.test(role);
    let kind = e.tagName === 'SELECT' ? 'drop-down' : type === 'radio' || role === 'radio' || role === 'menuitemradio' ? 'round button' : tick ? 'tick box' : /^(date|datetime-local|time|month|week)$/.test(type) ? `${type === 'time' ? 'time' : 'date'} box`
      : field ? 'box' : role === 'tab' ? 'tab' : e.tagName === 'A' || role === 'link' ? 'link' : /^(menuitem|option)/.test(role) ? 'choice' : e.tagName === 'BUTTON' || role === 'button' || /^(button|submit|reset)$/.test(type) ? 'button' : e.tagName === 'SUMMARY' ? 'fold-out' : 'area';
    let words = field ? '' : tidy(type && e.tagName === 'INPUT' ? e.value : wordsIn(e)), label = '', hint = '', value, lines;
    if (field || (tick && !words)) {
      const near = [...(e.labels || [])].filter((l) => pieces.some((p) => l.contains(p.e)));
      for (const id of (e.getAttribute('aria-labelledby') || '').split(/\s+/)) { const l = id && document.getElementById(id); if (l && pieces.some((p) => l.contains(p.e))) near.push(l); }
      const own = (p) => p.e !== e && !e.contains(p.e) && !(p.e.closest('select, button, a'));
      if (type === 'file') kind = 'button for a file';
      // in a table, what stands at the top of the column and the start of the row says what a tick box is for
      const cell = tick && !near.length && e.closest('td'), row = cell && cell.parentElement, tops = cell && cell.closest('table').tHead?.rows;
      const top = tops?.length ? tops[tops.length - 1].cells[cell.cellIndex] : null, start = row && row.cells[0] !== cell ? row.cells[0] : null;
      const both = [top, start].map((c) => (c ? join(pieces.filter((p) => c.contains(p.e))) : '')).filter(Boolean);
      if (near.length) {
        const mine = pieces.filter((p) => near.some((l) => l.contains(p.e)) && own(p));
        label = join(mine);
        mine.forEach((p) => labels.add(p));
      } else if (both.length) label = both.join(', ');
      else if (cell && start) label = '';
      else if (!e.placeholder) {   // no label of its own: what stands right before or above it is what people take for one
        const gap = (p) => { const left = r.left - p.box.right, up = r.top - p.box.bottom, side = tick ? p.box.left - r.right : -99; const row = p.box.bottom > r.top && p.box.top < r.bottom; const over = p.box.left < r.right && p.box.right > r.left; return row && left >= -2 && left < 60 ? left : row && side >= -2 && side < 40 ? side : over && up >= -2 && up < 26 ? up + 5 : Infinity; };
        const best = pieces.filter(own).map((p) => [gap(p), p]).filter(([g]) => g < Infinity).sort((a, b) => a[0] - b[0])[0];
        if (best) label = tidy(best[1].words);
      }
      if (e.tagName === 'SELECT' && (e.size > 1 || e.multiple)) {   // a list that is always open: its lines are on the screen
        kind = 'list to choose from';
        const high = e.options[0]?.getBoundingClientRect().height || 20, from = Math.round(e.scrollTop / high), all = [...e.options].filter((o) => !o.hidden);
        value = [...e.selectedOptions].map((o) => tidy(o.text)).join(', ');
        lines = all.slice(from, from + Math.max(1, Math.floor(r.height / high))).map((o) => tidy(o.text));
        if (all.length > from + lines.length) lines.push('…');
      } else if (e.tagName === 'SELECT') value = tidy(e.selectedOptions[0]?.text || '');
      else if (e.isContentEditable) {
        value = wordsIn(e);
        // the grey words a box draws itself; and words that are only out of view aren't "empty"
        const grey = (getComputedStyle(e, '::before').content.match(/^"([^]*)"$/) || [])[1] || '';
        if (!value) hint = tidy(e.innerText) ? 'what is in it is out of view, scroll to it' : tidy(grey);
      }
      else if (!tick && type !== 'file') { value = type === 'password' ? '•'.repeat(e.value.length) : e.value; hint = value ? '' : e.placeholder || ''; }
    }
    const state = [];
    if (e.disabled || e.getAttribute('aria-disabled') === 'true') state.push('grey');
    if (tick) state.push(e.checked || e.getAttribute('aria-checked') === 'true' ? 'ticked' : 'not ticked');
    else if (e.getAttribute('aria-selected') === 'true' || e.getAttribute('aria-pressed') === 'true' || (e.getAttribute('aria-current') || 'false') !== 'false') state.push('on');
    // a chip that is really the label of a round button nobody sees
    if (e.tagName === 'LABEL' && /^(radio|checkbox)$/.test(e.control?.type) && !controls.has(e.control)) { kind = e.control.type === 'radio' ? 'round button' : 'tick box'; state.push(e.control.checked ? 'ticked' : 'not ticked'); }
    if (e.getAttribute('aria-expanded') === 'true' || (e.tagName === 'SUMMARY' && e.parentElement.open)) state.push('open');
    const icon = !words && !label && !hint && value === undefined;
    // the same number as long as it is the same thing, also after the page has drawn it again
    const sig = `${kind}|${words}|${label}|${icon ? `${Math.round(r.left / 8)},${Math.round(r.top / 8)}` : ''}`;
    let n = book.ids.get(e);
    if (!n) {
      n = (book.gone.get(sig) || []).find((was) => !book.els.get(was)?.isConnected) || book.next++;
      book.ids.set(e, n);
    }
    book.els.set(n, e);
    if (!book.gone.get(sig)?.includes(n)) book.gone.set(sig, [...(book.gone.get(sig) || []), n]);
    const box = [r.left, r.top, r.width, r.height].map(Math.round), whole = e.getBoundingClientRect();
    const left = kind.endsWith('e box') && !tick ? [r.left + Math.min(16, r.width / 4), r.top + r.height / 2] : f.point;
    items.push({ e, n, kind, words, label, hint, value, lines, state, icon, box, point: left.map(Math.round), select: e.tagName === 'SELECT' || undefined,
      size: [Math.round(whole.width), Math.round(whole.height)], under: f.under || undefined, inline: kind === 'link' && css(e).display === 'inline' || undefined,
      named: !!(words || label || hint || e.getAttribute('aria-label') || e.title || e.labels?.length || e.getAttribute('aria-labelledby') || e.querySelector('title, img[alt]:not([alt=""])')) });
  }
  // ---- the other words, a block at a time
  const blocks = new Map();
  for (const p of pieces) {
    if (labels.has(p)) continue;
    const c = controlOf(p.e), b = blockOf(p.e);
    if (c && (c === b || c.contains(b) || css(c).display !== 'inline' || !c.matches('a'))) continue;   // a link inside a sentence is one of its words too
    if (!blocks.has(b)) blocks.set(b, []);
    blocks.get(b).push(p);
  }
  for (const [e, list] of blocks) {
    if (list.every((p) => controlOf(p.e))) continue;
    const words = join(list), box = list.reduce((a, p) => ({ left: Math.min(a.left, p.box.left), top: Math.min(a.top, p.box.top), right: Math.max(a.right, p.box.right), bottom: Math.max(a.bottom, p.box.bottom) }), list[0].box);
    if (words) items.push({ e: list[0].e, words, head: /^H[1-6]$/.test(e.tagName) || undefined, box: [box.left, box.top, box.right - box.left, box.bottom - box.top].map(Math.round), point: [Math.round((list[0].box.left + list[0].box.right) / 2), Math.round((list[0].box.top + list[0].box.bottom) / 2)] });
  }
  for (const e of document.querySelectorAll('img, canvas, video, svg')) {
    if (e.ownerSVGElement || !inFront(e) || !shown(e) || controlOf(e)) continue;
    const r = clip(e, e.getBoundingClientRect());
    if (r && r.width > 90 && r.height > 60 && free(e, r).length) items.push({ e, picture: true, words: '', box: [r.left, r.top, r.width, r.height].map(Math.round), point: [r.left + r.width / 2, r.top + r.height / 2].map(Math.round) });
  }
  items.sort((a, b) => (a.e === b.e ? 0 : a.e.compareDocumentPosition(b.e) & 4 ? -1 : 1));

  // ---- what scrolls
  const more = [];
  const root = document.scrollingElement;
  if (!modal && css(document.body).overflowY !== 'hidden' && css(document.documentElement).overflowY !== 'hidden') {
    if (root.scrollHeight - H - root.scrollTop > 12) more.push('The page goes on below.');
    if (root.scrollTop > 12) more.push('There is more above.');
  }
  for (const e of document.body.querySelectorAll('*')) {
    if (e.scrollHeight <= e.clientHeight + 12 || e.clientHeight < 60 || e.matches('textarea') || !/auto|scroll/.test(css(e).overflowY) || !inFront(e) || !shown(e) || !clip(e, e.getBoundingClientRect())) continue;
    const first = items.find((i) => e.contains(i.e) && (i.words || i.label));
    if (first && e.scrollTop + e.clientHeight < e.scrollHeight - 12) more.push(`The list with "${(first.words || first.label).slice(0, 40)}" goes on below.`);
  }
  return { title: document.title, items: items.map(({ e, ...i }) => i), more: [...new Set(more)].slice(0, 4), window: !!modal || undefined, known: { numbers: [...book.gone], next: book.next } };
}

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** One control in words: [12] button "New" (on). */
export function say(i) {
  if (i.picture) return '(a picture)';
  if (!i.n) return cut(i.words, 220);
  const name = i.words || i.label;
  const out = [`[${i.n}] ${i.kind}`];
  if (name) out.push(`"${cut(name, i.kind === 'area' ? 45 : 90)}"`);   // (what an area holds is listed below it)
  if (i.lines) out.push(`${i.lines.length ? `with ${cut(i.lines.map((l) => `"${l}"`).join(' | '), 600)}` : 'with nothing in it'}${i.value ? `, chosen: "${cut(i.value, 80)}"` : ''}`);
  else if (i.select) out.push(`shows "${cut(i.value, 50)}"`);
  else if (i.value) out.push(`contains "${cut(i.value, 80)}"`);
  else if (i.value === '') out.push(i.hint ? (i.hint.startsWith('what is in it') ? `(${i.hint})` : `(empty, in grey: ${cut(i.hint, 60)})`) : '(empty)');
  if (i.icon) out.push('without words, only a picture');
  else if (!name && !i.hint) out.push('without a name');
  if (i.state.length) out.push(`(${i.state.join(', ')})`);
  return out.join(' ');
}
const short = (i) => !i.n && !i.head && !i.picture && i.words.length <= 14;
/** The screen as lines: what stands side by side is on one line. */
export function linesOf(screen) {
  const lines = [];
  let last = null;
  for (const i of screen.items) {
    const [x, y, w, h] = i.box, mid = y + h / 2;
    const beside = last && mid > last.box[1] && mid < last.box[1] + last.box[3] && x >= last.box[0] + last.box[2] - 4 && lines[lines.length - 1].length < 260;
    if (beside) lines[lines.length - 1] += `   ${say(i)}`;
    // small things under each other (a calendar's days, a table's heads) are one line, or they would be half of what a tester reads
    else if (last && short(last) && short(i) && lines[lines.length - 1].length < 100) lines[lines.length - 1] += ` / ${say(i)}`;
    else lines.push(`${i.head ? '# ' : ''}${say(i)}`);
    last = i;
  }
  return lines.filter((l, k) => l !== lines[k - 1]);
}
/** Long stretches that were on the screen before are only named: a tester pays for every word. */
export function shorter(lines, before) {
  const was = new Set(before), out = [];
  for (let i = 0; i < lines.length;) {
    let k = i;
    while (k < lines.length && was.has(lines[k])) k++;
    if (k - i >= 5) out.push(`(${k - i} lines as before: ${lines[i].slice(0, 40)} … ${lines[k - 1].slice(0, 40)})`);
    else out.push(...lines.slice(i, k));
    if (k < lines.length) out.push(lines[k]);
    i = k + 1;
  }
  return out;
}
/** What is different between two screens. `whole`: so much that the whole screen is worth saying again. */
export function changes(before, after) {
  const was = new Set(before), is = new Set(after), fresh = after.filter((l) => !was.has(l)), gone = before.filter((l) => !is.has(l));
  return { fresh, gone, same: !fresh.length && !gone.length, whole: fresh.length > after.length * 0.6 };
}
/** The thing somebody means by a number or by words ("New", "New#2" = the second one). */
export function find(screen, what, kinds) {
  const text = String(what).trim();
  if (/^\[?\d+\]?$/.test(text)) { const n = Number(text.replace(/\D/g, '')); const hit = screen.items.find((i) => i.n === n); if (hit) return hit; if (!kinds) return null; }
  const [, words, nth] = text.match(/^(.*?)(?:#(\d+))?$/), want = words.toLowerCase();
  const names = (i) => [i.words, i.label, i.hint].filter(Boolean).map((s) => s.toLowerCase());
  const pool = kinds ? screen.items.filter(kinds) : screen.items;
  for (const list of [pool.filter((i) => i.n), pool.filter((i) => !i.n)]) for (const fits of [(s) => s === want, (s) => s.startsWith(want), (s) => s.includes(want)]) {
    const hits = list.filter((i) => names(i).some(fits));
    if (hits.length) return hits[(nth || 1) - 1] || null;
  }
  return null;
}
