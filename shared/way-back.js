/**
 * "← Back to Dashboards" on a list that was opened from a number or a chart.
 *
 *   `<a href="#/projects/list?show=overdue"${from('Dashboards')}>7</a>`
 *
 * The click remembers where it came from (this tab only, sessionStorage), also across apps. The router calls showWayBack()
 * after every page: on the page that was opened it adds the link at the top, and going back returns to the same spot on
 * the page. Changing the list's filters keeps the link; opening the list from a menu takes it away.
 *
 * A setting opened from search results (Admin's box, or Ctrl/⌘ + K) offers "← Back to results for “stop emails”" the same
 * way: rememberResults() keeps the words, and going back shows the same results again.
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const KEY = 'onesolar:way-back';
export const from = (label) => ` data-from="${esc(label)}"`;

const read = () => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
};
const write = (v) => {
  try {
    if (v) sessionStorage.setItem(KEY, JSON.stringify(v));
    else sessionStorage.removeItem(KEY);
  } catch { /* private window: there's just no link back */ }
};

/** An address without the item open beside it (?item=BAT-8), or the spot to mark (?spot=). */
const address = (url) => {
  const [path, query = ''] = url.hash.split('?');
  const q = new URLSearchParams(query);
  q.delete('item');
  q.delete('spot');
  return `${url.pathname}${path}${q.size ? `?${q}` : ''}`;
};
const page = (a) => a.split('?')[0];

/** A search result is being opened. in: where the results were ('palette', or the page's own box). */
export function rememberResults({ to, words, in: where = 'box' }) {
  write({ to: address(new URL(to, location.href)), back: location.href, label: `results for “${words}”`, words, in: where, y: 0 });
}
const showResults = (s) => dispatchEvent(new CustomEvent(s.in === 'palette' ? 'onesolar:palette' : 'onesolar:results', { detail: s.words }));

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const url = new URL(a.getAttribute('href'), location.href);   // (an <a> inside a chart has no plain .href)
  if (a.dataset.from) return write({ to: address(url), back: location.href, label: a.dataset.from, y: window.scrollY });
  const s = read();
  if (!s) return;
  if (a.closest('.set-results')) return;   // settingsSearch.js calls rememberResults()
  if (a.hasAttribute('data-way-back')) {
    if (s.words && address(new URL(s.back)) === address(location)) {   // the results were on this very page
      e.preventDefault();
      write(null);
      a.closest('.os-back').remove();
      return showResults(s);
    }
    return write({ ...s, going: true });
  }
  const to = page(address(url));
  // the list opened from somewhere else, or from its own menu entry: that isn't the chart any more
  if (to === page(s.to) && (page(address(location)) !== to || !url.hash.includes('?'))) write(null);
}, true);

/**
 * Back to a page puts you where you were on it: with the browser's own Back and Forward, and with a link up to it (data-up,
 * "‹ Workbench"). Kept in memory, per address; a link that isn't one of these starts at the top as ever.
 */
const seen = new Map();
let returning = false, at = 0, atHash = location.hash;
window.navigation?.addEventListener?.('navigate', (e) => { if (e.navigationType === 'traverse') returning = true; });
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-up]');
  if (a && a.hash !== location.hash && !e.button && !e.ctrlKey && !e.metaKey && !e.shiftKey) returning = true;
}, true);
window.addEventListener('pageshow', () => { returning = false; });
window.addEventListener('hashchange', (e) => {   // (the page left is still the one on screen)
  const left = new URL(e.oldURL).hash || '#/projects';   // (Workbench opened without an address: its front page)
  seen.delete(left);
  seen.set(left, at);
  [at, atHash] = [0, location.hash];
});
window.addEventListener('scroll', () => { if (location.hash === atHash) at = window.scrollY; }, { passive: true });
/** The last address I was at that starts with this one (a Space, on the tab I left it on), or itself. */
export const lastAt = (href) => [...seen.keys()].reverse().find((h) => h === href || h.startsWith(`${href}/`) || h.startsWith(`${href}?`)) || href;
/** After a page is drawn at a new address. It may still be growing, so it tries for a moment, until the person moves. */
export function returnToPlace() {
  const y = returning && seen.get(location.hash);
  [returning, at] = [false, window.scrollY];
  if (!y) return;
  const hash = location.hash, until = Date.now() + 2000;
  let mine = true;
  const stop = () => { mine = false; };
  for (const k of ['wheel', 'touchstart', 'keydown', 'mousedown']) window.addEventListener(k, stop, { once: true, passive: true });
  const go = () => {
    if (!mine || location.hash !== hash) return;
    window.scrollTo(0, y);
    if (Math.abs(window.scrollY - y) > 2 && Date.now() < until) setTimeout(go, 60);
  };
  go();
}

export function showWayBack(app = document.getElementById('app')) {
  const s = read();
  if (!s) return;
  const here = address(location);
  const back = address(new URL(s.back));
  if (s.going) {
    write(null);
    if (here === back) requestAnimationFrame(() => (s.words ? showResults(s) : window.scrollTo(0, s.y)));
    return;
  }
  const same = here === s.to || (page(here) === page(s.to) && page(s.to) !== page(back));
  if (same && app && !app.querySelector('[data-way-back]')) {
    app.insertAdjacentHTML('afterbegin', `<p class="os-back"><a href="${esc(s.back)}" data-way-back>← Back to ${esc(s.label)}</a></p>`);
  }
}
