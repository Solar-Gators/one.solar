/**
 * The search box at the top of Admin: type what you want in your own words, and the settings that fit appear under it, your
 * own first. The list and the forgiving matching are shared/settings-list.js and shared/find-words.js; Ctrl/⌘ + K finds the same.
 */
import { auth } from '../auth.js';
import { esc } from '../ui.js';
import { addFinder, findBox, searchFor } from '../findBox.js';
import { appUrl } from '../../../shared/onesolar.js';
import { findSettings } from '../../../shared/settings-list.js';
import { markWords } from '../../../shared/find-words.js';
import { noteSetting } from '../../../shared/spot.js';
import { rememberResults } from '../../../shared/way-back.js';

const LONG = 'Find a setting, in your own words: stop emails, who approves, rename a subsystem';

export const settingsSearch = ({ big = false } = {}) => findBox({ source: 'settings', label: 'Find a setting', placeholder: innerWidth < 720 || !big ? 'Find a setting' : LONG, big });

addFinder('settings', {
  rows: (q) => findSettings(q, { can: (p) => auth.can(p), member: auth.signedIn && !auth.isGuest }).map((s) => ({
    href: appUrl(s.href), attrs: `data-setting="${esc(s.id)}"`,
    html: `<em>${esc(s.app)}</em><b>${markWords(s.name, q)}</b><span>${markWords(s.line, q)}</span>`,
  })),
  none: (q) => `No setting you may change fits “${esc(q)}”. Try another word, or look through <a href="#/admin">All settings</a>.`,
  pick(row, box, e) {
    noteSetting(row.dataset.setting);
    // The page it opens can then offer the way back to these results.
    if (!(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) rememberResults({ to: row.href, words: box.querySelector('input').value.trim() });
  },
});

if (typeof document !== 'undefined') {
  addEventListener('onesolar:results', (e) => {
    const box = document.querySelector('[data-find-box="settings"]');
    if (box) searchFor(box, e.detail);
  });
}
