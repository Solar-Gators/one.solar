/**
 * Settings pages as rows: the setting's name and one short line on the left, its control on the right, in named groups. The
 * longer explanation waits behind a small "?" next to the name.
 *
 *   setGroup('Who can sign up', [
 *     setRow({ id: 's-alumni', name: 'Alumni can use any address', line: 'They see nothing until…', help: '<p>…</p>', control: setSwitch({ id: 's-alumni', name: 'alumniCanSignUp', on: true }) }),
 *   ])
 */
import { auth } from './auth.js';
import { esc, moreMenu } from './ui.js';
import { appUrl } from '../../shared/onesolar.js';
import { maySee, settingById, settingHref, whereShown } from '../../shared/settings-list.js';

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

/** "Where this shows": links from a settings page to the pages a change shows up on ('' when the list has none for it). */
export function showsLine(id) {
  const places = whereShown(id, { can: (p) => auth.can(p) });
  return places.length ? `<p class="set-shows"><span>Where this shows</span>${places.map((x) => `<a href="${esc(appUrl(x.href))}"${x.latest ? ` data-latest="${esc(x.latest)}"` : ''}>${esc(x.name)}</a>`).join('')}</p>` : '';
}

/** The button on a page for whoever may change what's on it: a menu of [setting id, name, line, spot?]. Nobody else sees one. */
export function settingsButton(label, items) {
  const links = items.map(([id, name, line, spot]) => [settingById(id), name, line, spot]).filter(([s]) => maySee(s, { can: (p) => auth.can(p) }))
    .map(([s, name, line, spot]) => `<a href="${esc(appUrl(settingHref(spot ? { ...s, spot } : s)))}"><strong>${esc(name)}</strong><span>${esc(line)}</span></a>`);
  return moreMenu(links, label).replace('<details class="head-more">', '<details class="head-more set-menu">').replace(/>⋯<\/summary>/, `>${esc(label)} <span aria-hidden="true">▾</span></summary>`).replace('class="btn"', 'class="btn btn-sm"');
}

if (typeof document !== 'undefined') {
  // Settings that open on the page they change (the sponsor board): the link closes them and shows it
  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('.set-shows a');
    if (link && !e.ctrlKey && !e.metaKey && link.href === location.href) (e.preventDefault(), dispatchEvent(new HashChangeEvent('hashchange', { oldURL: location.href, newURL: location.href })));
  });
  // "Request page" opens the newest request there is
  document.addEventListener('click', async (e) => {
    const link = e.target.closest?.('a[data-latest="request"]');
    if (!link || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const { supabase } = await import('./supabase.js');
    const { data } = await supabase.from('requests').select('request_number').neq('status', 'Draft').order('created_at', { ascending: false }).limit(1);
    location.href = data?.[0] ? `${link.href}/${encodeURIComponent(data[0].request_number)}` : link.href;
  });
  document.addEventListener('click', (e) => {
    const q = e.target.closest?.('.set-q');
    if (!q) return;
    const help = q.closest('.set-about').querySelector('.set-help');
    help.hidden = !help.hidden;
    q.setAttribute('aria-expanded', String(!help.hidden));
  });
}
