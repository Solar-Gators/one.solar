import { test as base } from '@playwright/test';
import { sql } from './helpers.mjs';

/**
 * The fits* tests: nothing cut off, off the page or covered. They have two sizes.
 *   short (the default, and what GitHub runs): the main pages and every page that was once broken, at a width where it was.
 *   FITS=full: every page, window, menu, person and width, in dark too. Run it before a release that changes layouts.
 */
export const FULL = process.env.FITS === 'full';
/**
 * In the short run the tests of a file share one browser with its made-up team (filling it takes longer than looking), each on a
 * page of its own; after a failure Playwright starts a new one. In the full run every test has its own.
 * Playwright runs one file after another in the same process, and this file is read only once there: `file` says whose team it is.
 */
let file, shared, team;
export const test = base.extend({
  page: async ({ page, browser }, use, info) => {
    if (FULL) { await use(page); return; }
    if (file !== info.file) {
      await shared?.close();
      [file, shared, team] = [info.file, null, null];
    }
    shared ||= await browser.newContext();
    const mine = await shared.newPage();
    await use(mine);
    await mine.close();
  },
});
const SESSION = 'sg-orders-fake-session';
/** Who is signed in, and how many people the made-up team has. */
const teamNow = async (page) => {
  const session = await page.evaluate((k) => localStorage.getItem(k), SESSION), me = session && JSON.parse(session).user?.id;
  if (!me) return null;
  const [{ people, here }] = await sql(page, 'select count(*)::int as people, coalesce(bool_or(id = $1), false) as here from profiles', [me]);
  return here ? { session, people } : null;
};
/** Fills the made-up team and signs somebody in. When this browser has that team already: only signs the same person in again. */
export async function once(page, make) {
  if (!FULL && team) {
    // (before the app starts, and only this once: later pages may sign somebody else in, or out)
    await page.addInitScript(([k, s]) => { if (location.protocol !== 'about:' && !sessionStorage.fitsIn) { sessionStorage.fitsIn = '1'; localStorage.setItem(k, s); } }, [SESSION, team.session]);
    await page.goto('/account/');
    await page.locator('h1').first().waitFor();
    if ((await teamNow(page))?.people >= team.people) return;
    // the team isn't (all) there: start again with an empty browser
    await page.goto('about:blank');
    await (await page.context().newCDPSession(page)).send('Storage.clearDataForOrigin', { origin: new URL(test.info().project.use.baseURL).origin, storageTypes: 'all' });
  }
  team = null;
  await make();
  team = await teamNow(page);
  if (!team) throw new Error('The made-up team was filled, but whoever is signed in is not in it.');
}

/** The widths a page is looked at. `short` is { page's name: its widths in the short run }; a page that isn't in it gives [] there: skip it. */
export const widthsOf = (short, name, all) => (FULL ? all : short[name] || []);

/**
 * Opens one page after another, for the short run: inside the same app it follows the address as a link does, instead of loading
 * the site and its database again (that is most of the time). `from` is the address before it, or null to load it new: at the
 * start, after a window or a menu was opened, and when somebody else signed in.
 */
export async function goTo(page, path, landmark, from) {
  const [app, hash] = path.split('#');
  if (!FULL && hash && from?.split('#')[0] === app && from !== path) {
    // what is there now belongs to the page before: the new page has drawn its own
    await page.evaluate((h) => { document.querySelectorAll('body *').forEach((e) => e.setAttribute('data-fits-old', '')); location.hash = h; }, hash);
    const there = await page.locator(`:is(${landmark}):not([data-fits-old])`).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
    if (there) { await page.waitForTimeout(400); return; }
  }
  await page.goto('about:blank');
  await page.goto(path);
  await page.locator(landmark).first().waitFor();
  await page.waitForTimeout(500);
}

/** In the page: every visible thing that is cut off, runs off the page, or lies over another control. Put it in with page.evaluate(clipCheck). */
export const clipCheck = () => {
  const out = [], vw = document.documentElement.clientWidth;
  const shown = (e) => e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr-only, [aria-hidden="true"]');
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}`;
  const say = (kind, e, more = '') => out.push({ kind, what: name(e), text: (e.innerText || e.value || e.placeholder || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 70), more });
  if (document.documentElement.scrollWidth > vw + 1) say('page wider than the screen', document.documentElement, `${document.documentElement.scrollWidth} > ${vw}`);
  const own = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const control = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]';
  const all = [...document.querySelectorAll('body *')].filter((e) => (e.matches(control) || own(e)) && !e.closest('svg, script, style, option') && shown(e));
  for (const e of all) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (r.width < 2 || r.height < 2) continue;
    if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth && cs.display !== 'inline' && /hidden|clip/.test(cs.overflowX)) {
      if (cs.textOverflow !== 'ellipsis') say('its own text is cut', e, `${e.scrollWidth} > ${e.clientWidth}`);
      else if (!e.title && !e.closest('[title]')) say('shortened with … and no full name on hover', e);
    }
    if (e.matches('button, .btn') && cs.whiteSpace !== 'nowrap' && r.height > 60) say('a button on several lines', e, `${Math.round(r.height)} high`);
    for (let a = e.parentElement, fixed = cs.position === 'fixed'; a && a !== document.body && !fixed; a = a.parentElement) {
      const as = getComputedStyle(a), b = a.getBoundingClientRect(), x = as.overflowX;
      if (x !== 'visible' && (r.right > b.right + 1.5 || r.left < b.left - 1.5)) {
        if (vw < 700 && a.matches('nav.page-tabs')) break;   // a phone's row of tabs slides
        say(/hidden|clip/.test(x) ? 'cut off by what it stands in' : 'only reachable by scrolling sideways', e, `${name(a)}: ${Math.round(Math.max(r.right - b.right, b.left - r.left))} px`);
        break;
      }
      if (as.position === 'fixed') break;
    }
  }
  /** Scrolled out of the list it is in (the side bar's apps): one scroll away, so what stands there now does not cover it. */
  const scrolledAway = (e, y) => {
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      const b = a.getBoundingClientRect();
      if (/auto|scroll/.test(getComputedStyle(a).overflowY) && a.scrollHeight > a.clientHeight + 1 && (y < b.top || y > b.bottom)) return true;
    }
    return false;
  };
  const controls = all.filter((e) => e.matches(control));
  for (const e of controls) {
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight || scrolledAway(e, y)) continue;
    const top = document.elementFromPoint(x, y);
    // under a phone's bottom bar, with more of the page still to scroll to: one swipe away
    if (top?.closest('nav.os-tabs') && !e.closest('nav.os-tabs') && getComputedStyle(e).position !== 'fixed'
      && document.documentElement.scrollHeight - innerHeight - scrollY >= r.bottom - top.closest('nav.os-tabs').getBoundingClientRect().top) continue;
    if (top && top !== e && !e.contains(top) && !top.contains(e) && !top.closest('label')?.contains(e)) say('something lies over it', e, `under ${name(top)}`);
  }
  return out;
};
