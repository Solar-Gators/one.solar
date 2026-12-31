/**
 * One "Filter" button on phones, the same in every app (Workbench lists, Requests, Solar Evals):
 *
 *   const sheet = filterSheet(bar, { key: 'requests', n: 2, done: 'Show 12 requests', clear: () => … });
 *   sheet?.set({ n, done });   // after a choice that doesn't redraw the page
 *
 * `bar` is the page's own toolbar, used as it is on a laptop. On a phone (760px or less) its search box moves above it,
 * next to a Filter button (n: how many choices are on), its quick buttons above both, and the rest of the bar opens from the bottom of the screen when
 * that's tapped. Nothing is copied, so the page's listeners keep working; listen on the search box itself, since it leaves
 * the bar. A page that redraws after each choice calls this again with the same `key`, and the sheet stays open.
 * Looks: shared/onesolar.css, "Filter sheet".
 */
const phone = matchMedia('(max-width: 760px)');
const MENUS = '.view-menu, .pm-filter-pop, .list-filter, .list-display';   // menus shown opened out in the sheet
let openKey = '';
let last = '';   // the control used last, to put the cursor back on after a redraw
let closeOpen = null;   // closes the sheet that's open
addEventListener('hashchange', () => (openKey = '', closeOpen = null));
document.addEventListener('keydown', (e) => {   // wherever the cursor is: a redraw can take it off the sheet
  if (e.key === 'Escape' && closeOpen && !document.querySelector('dialog[open]')) closeOpen();
});

/** Runs fn once a page drawn off screen is put on it (a redraw swaps the page in when it's ready). */
export const whenShown = (node, fn, tries = 100) => (node.isConnected ? fn() : tries && setTimeout(() => whenShown(node, fn, tries - 1), 20));

export function filterSheet(bar, { key, n = 0, done = 'Show the list', clear = null }) {
  if (!bar) return null;
  const search = bar.querySelector('input[type="search"]');
  const home = document.createComment('search');
  const quick = bar.querySelector(':scope > :is(.pm-quick, .list-views)');
  const row = document.createElement('div');
  row.className = 'fs-row';
  row.innerHTML = '<button type="button" class="btn fs-open" aria-haspopup="dialog"></button>';
  const button = row.firstChild;
  const back = document.createElement('div');
  back.className = 'fs-back';
  const head = document.createElement('div');
  head.className = 'fs-head';
  head.innerHTML = '<strong>Filter</strong><button type="button" class="link-btn" data-fs-clear>Clear</button>';
  head.lastChild.onclick = () => clear?.();
  const foot = document.createElement('button');
  foot.type = 'button';
  foot.className = 'btn btn-primary fs-done';
  // (listBar.js draws its views again after a choice: the ones there now)
  const quickNow = () => [bar.firstElementChild, row.previousElementSibling, ...bar.children].find((x) => x?.matches('.pm-quick, .list-views'));
  const texts = () => {
    button.textContent = n ? `Filter · ${n}` : 'Filter';
    button.classList.toggle('is-on', !!n);
    foot.textContent = done;
    head.lastChild.hidden = !clear || !n;
  };
  const show = (on) => {
    openKey = on ? key : '';
    closeOpen = on ? close : null;
    bar.classList.toggle('is-open', on);
    back.classList.toggle('is-open', on);
    button.setAttribute('aria-expanded', String(on));
  };
  const close = () => (show(false), button.focus());
  const name = (c) => c.dataset.filter || c.dataset.f || c.getAttribute('aria-label') || c.id;
  const flat = () => bar.classList.contains('fs-body') && bar.querySelectorAll(MENUS).forEach((d) => d.open || (d.open = true));
  const watch = new MutationObserver(flat);

  const up = () => {
    if (row.parentNode) return;
    const had = document.activeElement === search;
    bar.before(row, back);
    if (quick) row.before(quickNow() || quick);
    if (search) {
      search.before(home);
      row.prepend(search);
      if (had) search.focus();
    }
    // a dropdown without words beside it gets its name
    bar.querySelectorAll('select').forEach((s) => {
      if (s.closest('label')) return;
      const label = document.createElement('label');
      label.className = 'fs-f';
      label.innerHTML = '<span></span>';
      label.firstChild.textContent = s.getAttribute('aria-label') || '';
      s.before(label);
      label.append(s);
    });
    bar.prepend(head);
    bar.append(foot);
    bar.classList.add('fs-body');
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', 'Filter');
    flat();
    watch.observe(bar, { attributes: true, attributeFilter: ['open'], subtree: true });
    if (openKey !== key) return bar.classList.remove('is-open');
    show(true);
    whenShown(bar, () => ([...bar.querySelectorAll('select, input, button')].find((c) => last && name(c) === last) || bar.querySelector('select, input'))?.focus({ preventScroll: true }));
  };
  const down = () => {
    if (!row.parentNode) return;
    watch.disconnect();
    if (search) home.replaceWith(search);
    if (quick) bar.prepend(quickNow() || quick);
    row.remove();
    back.remove();
    head.remove();
    foot.remove();
    bar.querySelectorAll(MENUS).forEach((d) => (d.open = false));
    bar.classList.remove('fs-body', 'is-open');
    bar.removeAttribute('role');
    bar.removeAttribute('aria-label');
  };
  const fit = () => (phone.matches ? up() : down());
  const resized = () => (bar.isConnected ? fit() : phone.removeEventListener('change', resized));   // (the page may be drawn before it's put on screen)
  button.onclick = () => {
    show(true);
    bar.querySelector('select, input, button')?.focus({ preventScroll: true });
  };
  back.onclick = close;
  foot.onclick = close;
  bar.addEventListener('focusin', (e) => (last = name(e.target)));
  phone.addEventListener('change', resized);
  texts();
  fit();
  return { set: (next) => ((n = next.n ?? n), (done = next.done ?? done), texts()) };
}
