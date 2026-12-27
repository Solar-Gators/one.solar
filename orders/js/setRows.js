/**
 * Settings pages as rows: the setting's name and one short line on the left, its control on the right, in named groups. The
 * longer explanation waits behind a small "?" next to the name.
 *
 *   setGroup('Who can sign up', [
 *     setRow({ id: 's-alumni', name: 'Alumni can use any address', line: 'They see nothing until…', help: '<p>…</p>', control: setSwitch({ id: 's-alumni', name: 'alumniCanSignUp', on: true }) }),
 *   ])
 */
import { esc } from './ui.js';

/** One setting. `id`: its control's id (its name is the label). `line` and `help` are HTML. `wide`: a control that needs the room, like a text box. */
export const setRow = ({ id = '', name, line = '', help = '', control = '', wide = false, spot = '' }) => `<div class="set-row${wide ? ' is-wide' : ''}"${spot ? ` data-spot="${esc(spot)}"` : ''}>
  <div class="set-about"><div class="set-name">${id ? `<label for="${esc(id)}">${esc(name)}</label>` : `<strong>${esc(name)}</strong>`}${help ? `<button type="button" class="set-q" aria-expanded="false" aria-label="More about: ${esc(name)}" title="More about this">?</button>` : ''}</div>
    ${line ? `<p class="set-line"${id ? ` id="${esc(id)}-line"` : ''}>${line}</p>` : ''}${help ? `<div class="set-help" hidden>${help}</div>` : ''}</div>
  <div class="set-control">${control}</div></div>`;

/** Rows under a heading. */
export const setGroup = (title, rows, { spot = '', id = '', about = '' } = {}) => {
  const list = rows.filter(Boolean);
  return list.length ? `<section class="set-section"${id ? ` id="${esc(id)}"` : ''}${spot ? ` data-spot="${esc(spot)}"` : ''}><h2>${esc(title)}</h2>${about ? `<p class="set-line">${about}</p>` : ''}${list.join('')}</section>` : '';
};

/** An on/off switch: a real tick box, drawn as a switch. */
export const setSwitch = ({ id, name = '', on = false, off = false, attrs = '' }) => `<input type="checkbox" role="switch" class="set-switch" id="${esc(id)}"${name ? ` name="${esc(name)}"` : ''}${on ? ' checked' : ''}${off ? ' disabled' : ''} aria-describedby="${esc(id)}-line"${attrs ? ` ${attrs}` : ''}>`;

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const q = e.target.closest?.('.set-q');
    if (!q) return;
    const help = q.closest('.set-about').querySelector('.set-help');
    help.hidden = !help.hidden;
    q.setAttribute('aria-expanded', String(!help.hidden));
  });
}
