/**
 * The "⋯" menu: what a page or a row can do besides its main action. Looks: .head-more in onesolar.css.
 */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * One page header everywhere: the name on the left; on the right one main button, then this "⋯" with the rest.
 * items: buttons or links as HTML (blank ones are skipped). They keep their ids, so a page wires them as usual.
 */
export function moreMenu(items, label = 'More actions') {
  const list = items.filter(Boolean);
  return list.length ? `<details class="head-more"><summary class="btn" aria-label="${esc(label)}" title="${esc(label)}">⋯</summary><div class="head-more-pop">${list.join('')}</div></details>` : '';
}
if (typeof document !== 'undefined') {
  let openedAt = 0;   // how far down the page was at the click: a browser tells about a scroll a moment late, also one from before it
  document.addEventListener('click', (e) => { if (e.target.closest?.('details.head-more > summary')) openedAt = scrollY; }, true);
  // picking something, a click elsewhere, or Esc closes it
  document.addEventListener('click', (e) => document.querySelectorAll('details.head-more[open]').forEach((d) => {
    if (!d.contains(e.target) || e.target.closest('.head-more-pop')) d.open = false;
  }));
  // placed against the window, so a scrolling table or tab row can't cut it off
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.matches?.('details.head-more') || !d.open) return;
    document.querySelectorAll('details.head-more[open]').forEach((x) => { if (x !== d) x.open = false; });
    const pop = d.querySelector('.head-more-pop');
    const r = d.querySelector('summary').getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${r.bottom + 4 + pop.offsetHeight > innerHeight ? Math.max(8, r.top - pop.offsetHeight - 4) : r.bottom + 4}px`;
  }, true);
  addEventListener('scroll', () => Math.abs(scrollY - openedAt) > 1 && document.querySelectorAll('details.head-more[open]').forEach((d) => { d.open = false; }), { passive: true });
  document.addEventListener('keydown', (e) => {
    const d = e.key === 'Escape' && document.querySelector('details.head-more[open]');
    if (d) (d.open = false, d.querySelector('summary').focus());
  });
}
