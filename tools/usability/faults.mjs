/**
 * What is wrong with a page whoever looks at it: controls that are too small, that nothing names, that a see-through thing lies over, and
 * words that are hard to read. Runs in the page (page.evaluate), so it can use nothing from outside itself. What is cut off or
 * covered comes from tests/e2e/fits.mjs (clipCheck).
 */
export function readFaults() {
  const shown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr-only, .practice-mark, .os-skip, .brand-accent');
  const modal = [...document.querySelectorAll(':modal')].pop();
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && (!modal || modal.contains(e)) ? r : null; };
  const words = (e) => (e.innerText || e.value || e.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const what = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
  const small = [], unnamed = [];
  const controls = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch]')].filter((e) => shown(e) && seen(e));
  for (const e of controls) {
    const r = seen(e), label = e.labels?.[0] && seen(e.labels[0]);
    const inText = e.tagName === 'A' && getComputedStyle(e).display === 'inline';   // a link inside a sentence may be as high as its line
    if (!inText && (r.width < 24 || r.height < 24) && !(label && label.width >= 24 && label.height >= 24)) {
      // small, with room around it, is still easy to hit: 24 px from the middle of the next one (WCAG 2.5.8)
      const mid = (b) => [b.left + b.width / 2, b.top + b.height / 2], [x, y] = mid(r);
      const near = controls.find((o) => { if (o === e || o.contains(e) || e.contains(o)) return false; const b = o.getBoundingClientRect(); return Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom)) < 12; });
      if (near) small.push({ what: what(e), words: words(e), size: `${Math.round(r.width)} x ${Math.round(r.height)}`, next: words(near) || what(near) });
    }
    const name = words(e) || e.getAttribute('aria-label') || e.title || e.labels?.length || e.getAttribute('aria-labelledby') || [...e.querySelectorAll('img[alt], svg title')].some((x) => x.alt || x.textContent);
    if (!name) unnamed.push({ what: what(e), box: [r.left, r.top, r.width, r.height].map(Math.round) });
  }
  // ---- contrast, only where one plain colour lies behind the words
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = '#000'; paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const light = (c) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const faint = [], told = new Set();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walk.nextNode());) {
    const e = node.parentElement;
    if (node.data.trim().length < 2 || !e || !/[a-z0-9]/i.test(node.data) || told.has(e) || !shown(e) || !seen(e) || e.closest('svg, [disabled], [aria-disabled=true], option, script, style')) continue;
    told.add(e);
    const s = getComputedStyle(e), layers = [];
    let plain = true;
    for (let a = e; a; a = a.parentElement) {
      const c = getComputedStyle(a);
      if (c.backgroundImage !== 'none' || parseFloat(c.opacity) < 1) { plain = false; break; }
      const b = rgba(c.backgroundColor);
      if (b[3] > 0) layers.push(b);
      if (b[3] >= 0.99) break;
    }
    if (!plain) continue;
    const back = layers.reduceRight((under, top) => over(top, under), [255, 255, 255]), front = over(rgba(s.color), back);
    const [a, b] = [light(front), light(back)].sort((x, y) => y - x), ratio = (a + 0.05) / (b + 0.05);
    const px = parseFloat(s.fontSize), big = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700);
    if (ratio < (big ? 3 : 4.5) - 0.05) faint.push({ what: what(e), words: node.data.trim().replace(/\s+/g, ' ').slice(0, 60), ratio: Number(ratio.toFixed(1)) });
  }
  return { small, unnamed, faint };
}

/** In the page: is a window, menu or sheet open over it, and which sideways rows show that they go on (a cut thing at the edge, a scroll bar)? */
export function readLayers() {
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }), floats = (e) => /fixed|absolute/.test(getComputedStyle(e).position);
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}`;   // as clipCheck writes it
  const sheet = (e) => { const r = e.getBoundingClientRect(); return getComputedStyle(e).position === 'fixed' && r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.8 && getComputedStyle(e).pointerEvents !== 'none'; };
  const all = [...document.body.querySelectorAll('*')].filter((e) => !e.ownerSVGElement);
  const open = !!document.querySelector(':modal, :popover-open') || all.some((e) => seen(e) && ((e.matches('dialog[open], [role=menu], [role=listbox], [role=dialog], details[open] > :not(summary)') && floats(e)) || sheet(e)));
  const hinted = all.filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1 && seen(e)).filter((e) => {
    const b = e.getBoundingClientRect(), s = getComputedStyle(e), bar = e.offsetHeight - e.clientHeight - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth) > 2;
    // something with words or a picture that is cut by the edge, with enough of it to notice
    const over = (r) => r.width > 0 && r.height > 0 && ((r.left < b.right - 8 && r.right > b.right + 4) || (r.right > b.left + 8 && r.left < b.left - 4));
    return bar || [...e.querySelectorAll('*')].some((c) => c.matches('svg, img, canvas') ? over(c.getBoundingClientRect()) : !c.ownerSVGElement && [...c.childNodes].some((n) => { if (n.nodeType !== 3 || !n.data.trim()) return false; const range = document.createRange(); range.selectNodeContents(n); return [...range.getClientRects()].some(over); }));
  }).map(name);
  return { open, hinted };
}
/** What clipCheck found, without what is as it should be: the page behind an open window, and rows that visibly go on sideways. */
export const realCuts = (list, { open, hinted }) => list.filter((x) => !/os-skip/.test(x.what) && x.kind !== 'a button on several lines' && !(open && x.kind === 'something lies over it')
  && !(x.kind === 'only reachable by scrolling sideways' && hinted.some((h) => x.more.startsWith(`${h}: `))));
