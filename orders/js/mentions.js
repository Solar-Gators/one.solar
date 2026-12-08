/**
 * "@" in a text box opens the searchable people picker; the person picked goes in as "@First Last ".
 * The database finds "@First Last" when the text is saved and tells that person (082 for Activity comments,
 * 093 for anything in a Workbench item).
 *
 *   bindMentions(root, { people: () => Promise<[{ id, full_name }]>, selector: 'textarea' })
 *
 * "x@y" (an email address) doesn't open it: the @ has to start a word.
 */
import { auth } from './auth.js';
import { esc, initials } from './ui.js';
import { openPicker } from './views/projects/pick.js';

export function bindMentions(root, { people, selector = 'textarea' }) {
  root.addEventListener('input', async (e) => {
    const ta = e.target;
    if (!ta.matches?.(selector) || !String(e.inputType || '').startsWith('insert') || !String(e.data || '').endsWith('@')) return;
    const at = ta.selectionStart;
    if (ta.value[at - 1] !== '@' || (at > 1 && /\S/.test(ta.value[at - 2]))) return;
    const list = await Promise.resolve().then(people).catch(() => []);
    const options = (list || []).filter((p) => p.full_name && p.id !== auth.user?.id)
      .map((p) => ({ value: p.full_name, label: p.full_name, html: `<span class="pm-avatar" aria-hidden="true">${esc(initials(p.full_name))}</span> ${esc(p.full_name)}` }));
    if (!options.length) return;
    const name = await openPicker(ta, { label: 'Mention someone', options, search: true, placeholder: 'Find a person' });
    ta.focus();
    if (!name) return;
    ta.setRangeText(`${name} `, at, at, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));   // anything that grows the box with its text
  });
}
