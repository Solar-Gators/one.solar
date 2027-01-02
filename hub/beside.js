/**
 * Today: a request or a part opens beside the page, as from every list (orders/js/peek.js). Today has its own light code, so what
 * that needs comes with the first one pointed at, and a click before it's there waits for it.
 */
import { appUrl } from '../shared/onesolar.js';
import { inList, ownRecord } from '../orders/js/ownRecord.js';
import { folderOf, appOf } from '../orders/js/appMode.js';

/** The look of the record's page, before Today's own so that one still decides here. */
const look = () => new Promise((ok, no) => {
  document.querySelector('link[href*="hub.css"]').before(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: appUrl('orders/css/styles.css'), onload: ok, onerror: no }));
});

async function fetchAll(page, redraw) {
  const [{ auth }, { api }, { takeSettings }, peek, { startRichText }, { startPageLogos }] = await Promise.all([import('../orders/js/auth.js'), import('../orders/js/api.js'),
    import('../orders/js/config.js'), import('../orders/js/peek.js'), import('../shared/rich-text.js'), import('../orders/js/logoPages.js'), look()]);
  const config = takeSettings({}, await auth.init(() => {}, () => api.getSettings()));
  startRichText();
  startPageLogos(auth.user.id);
  peek.bindPeekLists(page, { config, rerender: redraw });
  return peek;
}

/** page: what the lists are in; redraw: loads Today again, after something was done beside it. */
export function openBeside(page, redraw) {
  let coming = null, ready = false;
  const get = () => (coming ||= fetchAll(page, redraw).then((peek) => ((ready = true), peek), () => void (coming = null)));
  const recordAt = (e) => {
    const a = e.target.closest?.('a[href*="#/"]');
    return a && inList(a, ownRecord(a.getAttribute('href'))) && /^#\/(requests|inventory\/items)\/[^/?]+$/.test(ownRecord(a.getAttribute('href'))) ? a : null;
  };
  for (const type of ['pointerover', 'focusin']) page.addEventListener(type, (e) => recordAt(e) && get(), { passive: true });
  page.addEventListener('click', async (e) => {
    if (ready || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || matchMedia('(max-width: 760px)').matches) return;
    const a = recordAt(e);
    if (!a) return;
    e.preventDefault();
    if (await get()) a.click();
    else location.assign(a.href);   // its code didn't come: its own page
  });
  // a link in the panel goes to a page of its app; Today has no such pages
  addEventListener('hashchange', () => {
    const path = /^#(\/[^?]*)/.exec(location.hash)?.[1];
    if (path) location.replace(`${appUrl(`${folderOf(appOf(path) || 'orders')}/`)}${location.hash}`);
  });
  if (history.state?.panel) get().then((peek) => peek?.reopen());   // Back to Today, with one open
}
