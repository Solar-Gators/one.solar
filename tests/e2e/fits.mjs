/** In the page: every visible thing that is cut off, runs off the page, or lies over another control. Put it in with page.evaluate(clipCheck). */
export const clipCheck = () => {
  const out = [], vw = document.documentElement.clientWidth;
  const shown = (e) => e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr-only, [aria-hidden="true"]');
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}`;
  const say = (kind, e, more = '') => out.push({ kind, what: name(e), text: (e.innerText || e.value || e.placeholder || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 70), more });
  if (document.documentElement.scrollWidth > vw + 1) say('page wider than the screen', document.documentElement, `${document.documentElement.scrollWidth} > ${vw}`);
  const own = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const control = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]';
  const all = [...document.querySelectorAll('body *')].filter((e) => (e.matches(control) || own(e)) && !e.closest('svg, script, style, option') && shown(e));
  for (const e of all) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (r.width < 2 || r.height < 2) continue;
    if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth && cs.display !== 'inline' && /hidden|clip/.test(cs.overflowX)) {
      if (cs.textOverflow !== 'ellipsis') say('its own text is cut', e, `${e.scrollWidth} > ${e.clientWidth}`);
      else if (!e.title && !e.closest('[title]')) say('shortened with … and no full name on hover', e);
    }
    if (e.matches('button, .btn') && cs.whiteSpace !== 'nowrap' && r.height > 60) say('a button on several lines', e, `${Math.round(r.height)} high`);
    for (let a = e.parentElement, fixed = cs.position === 'fixed'; a && a !== document.body && !fixed; a = a.parentElement) {
      const as = getComputedStyle(a), b = a.getBoundingClientRect(), x = as.overflowX;
      if (x !== 'visible' && (r.right > b.right + 1.5 || r.left < b.left - 1.5)) {
        say(/hidden|clip/.test(x) ? 'cut off by what it stands in' : 'only reachable by scrolling sideways', e, `${name(a)}: ${Math.round(Math.max(r.right - b.right, b.left - r.left))} px`);
        break;
      }
      if (as.position === 'fixed') break;
    }
  }
  /** Scrolled out of the list it is in (the side bar's apps): one scroll away, so what stands there now does not cover it. */
  const scrolledAway = (e, y) => {
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      const b = a.getBoundingClientRect();
      if (/auto|scroll/.test(getComputedStyle(a).overflowY) && a.scrollHeight > a.clientHeight + 1 && (y < b.top || y > b.bottom)) return true;
    }
    return false;
  };
  const controls = all.filter((e) => e.matches(control));
  for (const e of controls) {
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight || scrolledAway(e, y)) continue;
    const top = document.elementFromPoint(x, y);
    if (top && top !== e && !e.contains(top) && !top.contains(e) && !top.closest('label')?.contains(e)) say('something lies over it', e, `under ${name(top)}`);
  }
  return out;
};
