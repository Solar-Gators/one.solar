/**
 * One orange button on the screen. A page marks its own main button and the top bar takes it over (frame.js setMainAction):
 *   <a class="btn" href="#/new" data-main="New request" data-main-without="orders/#/new">+ New request</a>
 * The top bar then says "+ New request", and pressing it presses that button. So the page decides who sees it: somebody
 * who may not do it gets no button, and with it the plain "+ Create". On a phone the page's button stays, in white.
 * In an app with several things to make (Events, Inventory) the top bar says "+ New" instead and lists them, and this one is
 * pressed from there, unless it's something only this page does ("Start a count": no data-main-without).
 *   data-main-without   the entry of the top bar's list (CREATE in frame.js) that does the same
 *   data-main-alone     the only thing to do here ("Ask to work here"): no plus and no list beside it
 *   data-main-plain     it makes nothing new ("Copy as text"): no plus
 *   data-main-also      (on other buttons) something else this page makes: it goes in the list under the arrow, by this name
 * The mark is followed as the page redraws, and "+ Create" comes back when it's gone. Pages that call setMainAction
 * themselves are left alone.
 */
import { setMainAction } from './frame.js';

/** What a page's marked buttons say, for setMainAction: null when none is its main one. */
export function pageAction(root) {
  const button = () => root.querySelector('[data-main]'), b = button();   // (looked up again when pressed: the page may have redrawn)
  return b && { label: b.dataset.main, where: document.querySelector('.topbar .brand-app')?.textContent || '', act: () => button()?.click(),
    alone: b.dataset.mainAlone !== undefined, plain: b.dataset.mainPlain !== undefined, without: b.dataset.mainWithout ? [b.dataset.mainWithout] : [], also: alsoHere(root) };
}
/** What else this page makes: [{ label, act }], for the list under the arrow. */
export const alsoHere = (root) => [...root.querySelectorAll('[data-main-also]')].map(({ dataset: { mainAlso: label } }) => (
  { label, act: () => [...root.querySelectorAll('[data-main-also]')].find((n) => n.dataset.mainAlso === label)?.click() }));

export function followMainAction(root) {
  let on = '';
  const look = () => {
    const a = pageAction(root);
    const now = a ? JSON.stringify([a.label, a.without, a.also.map((x) => x.label)]) : '';
    if (now === on) return;
    on = now;
    setMainAction(a);
  };
  new MutationObserver(look).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-main', 'data-main-also'] });
  look();
}
