/**
 * The home screen's cards with the admins' changes: apps.js, plus what Admin → Home screen saved (settings "onesolar"). Home draws them, Help lists the
 * same names and lines. What somebody may open is decided by each app; this only reads `access`.
 */
import { APPS } from './apps.js';
import { safeHref } from '../shared/app-switcher.js';

/** Every card, with the admins' changes applied, in order. base: the card as it comes in apps.js. */
export function cardsOf(s = {}) {
  const links = (s.links || [])
    .filter((l) => l && l.id && safeHref(l.href))
    .map((l) => ({ id: l.id, name: l.name || 'Link', blurb: l.blurb || '', href: l.href, icon: l.icon || '🔗', access: 'public', section: 'links', added: true }));
  const all = [...APPS.filter((a) => a.access !== 'nobody'), ...links].map((a) => {
    const o = s.cards?.[a.id] || {};
    return { ...a, name: o.name || a.name, blurb: o.blurb ?? a.blurb, icon: o.icon || a.icon, section: o.section || a.section || 'apps', base: a };
  });
  const order = s.order || [];
  const rank = (id) => (order.includes(id) ? order.indexOf(id) : 1000 + all.findIndex((a) => a.id === id));
  return all.sort((a, b) => rank(a.id) - rank(b.id));
}

/** one.solar's own apps (no links, no tools) that a person on the team may open. can: a permission check. */
export const openApps = (s, can) => cardsOf(s).filter((a) => a.base.section === 'apps'
  && (a.access === 'public' || a.access === 'signedIn' || (Array.isArray(a.access) && a.access.some((p) => can(p)))));
