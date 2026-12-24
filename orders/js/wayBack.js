/**
 * "← Back to Dashboards" on a list that was opened from a number or a chart.
 *
 *   `<a href="#/projects/list?show=overdue"${from('Dashboards')}>7</a>`
 *
 * The click remembers where it came from (this tab only, sessionStorage), also across apps. The router calls showWayBack()
 * after every page: on the page that was opened it adds the link at the top, and going back returns to the same spot on
 * the page. Changing the list's filters keeps the link; opening the list from a menu takes it away.
 */
import { esc } from './ui.js';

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

/** An address without the item open beside it (?item=BAT-8). */
const address = (url) => {
  const [path, query = ''] = url.hash.split('?');
  const q = new URLSearchParams(query);
  q.delete('item');
  return `${url.pathname}${path}${q.size ? `?${q}` : ''}`;
};
const page = (a) => a.split('?')[0];

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const url = new URL(a.getAttribute('href'), location.href);   // (an <a> inside a chart has no plain .href)
  if (a.dataset.from) return write({ to: address(url), back: location.href, label: a.dataset.from, y: window.scrollY });
  const s = read();
  if (!s) return;
  if (a.hasAttribute('data-way-back')) return write({ ...s, going: true });
  const to = page(address(url));
  // the list opened from somewhere else, or from its own menu entry: that isn't the chart any more
  if (to === page(s.to) && (page(address(location)) !== to || !url.hash.includes('?'))) write(null);
}, true);

export function showWayBack() {
  const s = read();
  if (!s) return;
  const here = address(location);
  const back = address(new URL(s.back));
  if (s.going) {
    write(null);
    if (here === back) requestAnimationFrame(() => window.scrollTo(0, s.y));
    return;
  }
  const same = here === s.to || (page(here) === page(s.to) && page(s.to) !== page(back));
  const app = document.getElementById('app');
  if (same && app && !app.querySelector('[data-way-back]')) {
    app.insertAdjacentHTML('afterbegin', `<p class="os-back"><a href="${esc(s.back)}" data-way-back>← Back to ${esc(s.label)}</a></p>`);
  }
}
