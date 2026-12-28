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
