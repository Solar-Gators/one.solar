/**
 * What the home screen last showed this person, kept in the browser (localStorage) for the other apps: the sidebar and the app
 * switcher (app-switcher.js), an app's emoji (icons.js) and the search (command-palette.js). forget.js drops it for the next person.
 */
export const KEY = 'onesolar:apps';

/** Called by the home screen with the cards it shows (and your favourites, which go first) ; for the sidebar, its headings
 * and the apps admins took off it. `off`: every app the admins' settings don't show this person, also one they couldn't open
 * anyway; `names`: what admins call an app that isn't among the cards ({ id: name }). Both only for notOpen(). */
export function rememberApps(cards, favs = [], groups = null, hidden = [], { off = null, names = {} } = {}) {
  const list = cards
    .filter((c) => c.href)
    .map(({ id, name, icon, href, section }) => ({ id, name, icon, href, section }))
    .sort((a, b) => (favs.includes(b.id) - favs.includes(a.id)) || (favs.indexOf(a.id) - favs.indexOf(b.id)));
  try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), apps: list, favs, groups, hidden, off, names })); } catch {}
}
/** { off, names } as last remembered, for the search's "You don't have permission to view …". null: not known, and then it says nothing. */
export function notOpen() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(s?.off) ? { off: s.off, names: s.names || {} } : null; } catch { return null; }
}
/** Those two, from the home screen's settings. `sees(card)`: whether this person sees it there. */
export function notShown(cards, settings, sees) {
  const left = cards.filter((c) => !sees(c));
  const off = left.filter((c) => (settings.cards?.[c.id]?.show || 'default') !== 'default').map((c) => c.id);
  return { off, names: Object.fromEntries(left.filter((c) => !off.includes(c.id) && settings.cards?.[c.id]?.name).map((c) => [c.id, c.name])) };
}
