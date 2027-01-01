/**
 * The announcement banner (Admin → Banner & messages), the same in every app: for signed-in people, until its end date.
 *   showBanner(announcement, signedIn)   an app that has the settings already
 *   startBanner(db)                      an app that hasn't: reads them, as whoever is signed in
 * The box is #announcement; a page without one gets it under its top bar. Looks: shared/onesolar.css (.announcement).
 */
import { formatText } from './rich-text.js';
import { teamToday } from './look.js';

const TONES = ['info', 'warning', 'success', 'error'];

/** Its words and color now, or null. */
export function bannerNow(ann, today = teamToday()) {
  const text = String(ann?.text || '').trim();
  return !text || (ann.until && today > ann.until) ? null : { tone: TONES.includes(ann.tone) ? ann.tone : 'info', html: formatText(text) };
}

export function showBanner(ann, signedIn = true) {
  const now = signedIn ? bannerNow(ann) : null;
  let box = document.getElementById('announcement');
  if (!box) {
    if (!now) return;
    box = Object.assign(document.createElement('div'), { id: 'announcement' });
    box.setAttribute('role', 'status');
    document.querySelector('header').after(box);
  }
  box.hidden = !now;
  box.className = now ? `announcement announcement-${now.tone}` : 'announcement';
  box.innerHTML = now ? `<div class="container">${now.html}</div>` : '';
}

/** Never waited for, and never in the way: without an answer there's no banner. */
export async function startBanner(db) {
  try {
    const { data } = await db.from('app_settings').select('value').eq('key', 'appearance').maybeSingle();
    showBanner(data?.value?.announcement);
  } catch { /* offline */ }
}
