/** The Timeline with an item open beside it (peek.js): its bar stays in view left of the panel, and the chart goes back where it was after. */
import { relisted } from '../../peek.js';

/**
 * `barOf(address)`: the bar of an item. `st`: the Timeline's state (scroll, beside). Returns what to call once the chart is on the page,
 * scrolled to its place.
 */
export function keepBeside(el, scroller, st, barOf) {
  el.addEventListener('peek', (e) => {
    const panel = document.querySelector('.peek');
    const go = (to) => (scroller.scrollLeft = st.scroll = Math.max(0, to));
    if (!e.detail || !panel) {
      scroller.style.paddingRight = '';
      // back where it was, unless they've moved the chart themselves meanwhile
      if (st.beside && Math.abs(scroller.scrollLeft - st.beside.to) < 2) go(st.beside.from);
      st.beside = null;
      return;
    }
    const box = scroller.getBoundingClientRect();
    const under = Math.max(0, Math.min(box.width, box.right - panel.offsetLeft));   // this much of the chart is behind the panel
    scroller.style.paddingRight = `${under}px`;   // so the chart can scroll that much further
    const from = st.beside?.from ?? scroller.scrollLeft;
    const bar = barOf(e.detail);
    const room = box.width - under;
    if (bar && room > 60) {
      const [l, r] = [bar.offsetLeft, bar.offsetLeft + bar.offsetWidth];
      const at = scroller.scrollLeft;
      if (l < at || r > at + room) go(r - l + 24 < room ? (l < at ? l - 12 : r - room + 12) : l - 12);
    }
    st.beside = { from, to: scroller.scrollLeft };
  });
  return () => relisted(el);
}
