/**
 * One orange button on the screen. A page marks its own main button and the top bar takes it over (frame.js setMainAction):
 *   <a class="btn" href="#/new" data-main="New request" data-main-without="orders/#/new">+ New request</a>
 * The top bar then says "+ New request", and pressing it presses that button. So the page decides who sees it: somebody
 * who may not do it gets no button, and with it the plain "+ Create". On a phone the page's button stays, in white.
 * In an app with several things to make (Events, Inventory) the top bar says "+ New" instead and lists them, and this one is
 * pressed from there, unless it's something only this page does ("Start a count": no data-main-without).
 *   data-main-without   the entry of the top bar's list (CREATE in frame.js) that does the same
 * The mark is followed as the page redraws, and "+ Create" comes back when it's gone. Pages that call setMainAction
 * themselves are left alone.
 */
import { setMainAction } from './frame.js';

export function followMainAction(root) {
  let on = '';
  const button = () => root.querySelector('[data-main]');
  const look = () => {
    const b = button();
    const now = b ? `${b.dataset.main}|${b.dataset.mainWithout || ''}` : '';
    if (now === on) return;
    on = now;
    setMainAction(b && {
      label: b.dataset.main,
      where: document.querySelector('.topbar .brand-app')?.textContent || '',
      act: () => button()?.click(),   // the one there now: the page may have redrawn
      without: b.dataset.mainWithout ? [b.dataset.mainWithout] : [],
    });
  };
  new MutationObserver(look).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-main'] });
  look();
}
