/**
 * The season button beside a page's title: which season is showing, and a menu to open another one. Every line is a link with the
 * season in its address, so Back, a reload and a link sent to someone stay in that season.
 *   h1.after(…seasonButton({ season, now }))
 *   bindSeasonMenu(el, { seasons, season, now, href: (season) => …, about: async (season) => [line under its name, money, line under that] })
 */
import { esc } from './ui.js';

export const seasonButton = ({ season, now }) => `<button type="button" class="season-btn" data-season-menu aria-haspopup="true" aria-expanded="false" aria-label="${esc(`Season: ${season}${season === now ? ', this season' : ', which has ended'}. Open another season`)}"><strong>${esc(season)}</strong>${season === now ? ' <span>this season</span>' : ''} <span aria-hidden="true">▾</span></button>`;

export function bindSeasonMenu(el, { seasons, season, now, href, about }) {
  const btn = el.querySelector('[data-season-menu]');
  let pop = null;
  const close = (back = false) => {
    if (!pop) return;
    pop.remove();
    pop = null;
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', away);
    removeEventListener('hashchange', gone);
    if (back) btn.focus();
  };
  const gone = () => close();
  const away = (e) => !pop?.contains(e.target) && !btn.contains(e.target) && close();
  const line = (s, words = ['', '', '']) => `<span><strong>${esc(s)}</strong><span class="muted">${words[0]}</span></span><span><span>${words[1]}</span><span class="muted">${words[2]}</span></span><span aria-hidden="true">${s === season ? '✓' : ''}</span>`;
  btn.addEventListener('click', () => {
    if (pop) return close();
    pop = document.createElement('nav');
    pop.className = 'season-menu';
    pop.setAttribute('aria-label', 'Seasons');
    pop.innerHTML = seasons.map((s) => `<a href="${esc(href(s))}" data-season="${esc(s)}"${s === season ? ' aria-current="true"' : ''}>${line(s, [s === now ? 'This season' : 'Ended', '', ''])}</a>`).join('');
    btn.after(pop);
    btn.setAttribute('aria-expanded', 'true');
    pop.querySelector('[aria-current]')?.focus();
    const mine = pop;
    // one after another: each season is a few reads, and this one's are there already
    (async () => {
      for (const s of [season, ...seasons.filter((x) => x !== season)]) {
        if (pop !== mine) return;
        const words = await about(s).catch(() => null);
        if (words) mine.querySelector(`[data-season="${CSS.escape(s)}"]`).innerHTML = line(s, words);
      }
    })();
    pop.addEventListener('click', (e) => {
      const a = e.target.closest('a');
      if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey) close(a.dataset.season === season);
    });
    pop.addEventListener('keydown', (e) => {
      const items = [...pop.querySelectorAll('a')];
      const at = items.indexOf(document.activeElement);
      if (e.key === 'Escape') (e.preventDefault(), close(true));
      else if (e.key === 'ArrowDown') (e.preventDefault(), items[(at + 1) % items.length].focus());
      else if (e.key === 'ArrowUp') (e.preventDefault(), items[(at - 1 + items.length) % items.length].focus());
      else if (e.key === 'Tab') close();
    });
    document.addEventListener('mousedown', away);
    addEventListener('hashchange', gone);
  });
}

/** On every page and panel of a season that ended: says so in the site's warning color, with the way back. */
export const endedBand = ({ season, now, href, small = false }) => `<div class="season-band${small ? ' is-small' : ''}"${small ? '' : ' role="status"'}>
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3 2 20.5h20L12 3Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 10v5M12 17.4v.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
  <span>You're looking at <strong>${esc(season)}</strong>, which has ended.</span>${small ? '' : `<a class="btn btn-sm" href="${esc(href)}" data-this-season>Back to ${esc(now)}</a>`}</div>`;
