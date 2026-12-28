/**
 * Each page's code is fetched when that page is opened, not every page's on the first visit (router.js):
 *
 *   const { renderHome } = pageCode(() => import('./views/home.js'));
 *
 * makes renderHome a function that fetches its file first. renderHome.code() only fetches it (ahead of time), and says
 * when the file belongs to a newer one.solar than the one this tab is running, or '' when all is well. Write the
 * address out in full like that: tests/pageCode.test.mjs checks that the file is there and has that name.
 */
import * as versionCheck from '../../shared/version-check.js';

// Browsers keep a file for 10 minutes. Someone who had the home screen open just before an update still has the old
// version-check.js, without these two. Asking for them by name would then stop the whole app, so do without for that long.
const newerVersion = () => versionCheck.newerVersion?.() ?? Promise.resolve('');
export const reloadFresh = () => (versionCheck.reloadFresh ? versionCheck.reloadFresh() : location.reload());

export function pageCode(load, newer = newerVersion) {
  let file = null;   // kept once it's here; a failed one is forgotten, so the next try asks again
  const get = () => (file ||= fetchPage(load, newer).catch((err) => {
    file = null;
    throw err;
  }));
  return new Proxy({}, {
    get: (_, name) => Object.assign(async (...args) => (await get()).page[name](...args), { code: async () => (await get()).newer }),
  });
}

/** The file, and whether the site was updated since this tab opened (the answer normally arrives with the file; don't wait long for it). */
async function fetchPage(load, newer) {
  const asked = newer().catch(() => '');
  const page = await load();
  return { page, newer: await Promise.race([asked, new Promise((r) => setTimeout(r, 1000, ''))]) };
}
