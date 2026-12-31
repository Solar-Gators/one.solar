/** New item (wb-16): the kinds as tiles with a picture, a name and what each is for, and buttons that fill in the due date. */
import { esc } from '../../ui.js';
import { toDay, toISO, todayISO } from '../../projects/schedule.js';
import { kindTile, workKind } from '../../../../shared/look.js';

/** The kinds every Space starts with: name → [icon, what it means]. Any other kind shows its name. */
const MEANS = {
  task: ['task', 'One person, a few days'], bug: ['bug', 'Something is broken'], milestone: ['flag', 'A date that matters'],
  project: ['projects', 'Big work with items under it'], epic: ['projects', 'Big work with items under it'], subtask: ['under', 'A step of another item'],
};
const SHOWN = 5;   // the rest are under "More"

/** What people make most comes first: ordinary work, then dates, then what holds other work, then steps. */
export const tileOrder = (types) => {
  const rank = (t) => (t.is_milestone ? 1 : t.level === 1 ? 0 : t.level === 0 ? 2 : 2 + t.level);
  return types.map((t, n) => [t, n]).sort(([x, m], [y, n]) => rank(x) - rank(y) || m - n).map(([t]) => t);
};

/** The tiles, `on` chosen (one under "More" opens it). Read the choice from the radio buttons named "kind". Nothing to choose: ''. */
export function kindTiles(types, on) {
  if (types.length < 2) return '';
  const list = tileOrder(types);
  const open = list.findIndex((t) => t.id === on) >= SHOWN;
  const tile = (t, n) => {
    const [ico, means] = MEANS[t.name.trim().toLowerCase()] || [workKind(t), ''];
    return `<label class="pm-kind-tile"${n >= SHOWN && !open ? ' hidden' : ''}><input type="radio" name="kind" value="${esc(t.id)}"${t.id === on ? ' checked' : ''}>${kindTile(ico, { name: '' })}<strong>${esc(t.name)}</strong>${means ? ` <small>${means}</small>` : ''}</label>`;
  };
  const rest = list.length - SHOWN;
  return `<fieldset class="pm-kind-tiles"><legend class="sr-only">Kind</legend>${list.map(tile).join('')}</fieldset>
    ${rest > 0 && !open ? `<button type="button" class="btn btn-sm btn-ghost pm-kind-more" data-more-kinds>More (${rest})</button>` : ''}`;
}
/** done(id): a kind was chosen. */
export function bindKindTiles(form, done) {
  form.querySelectorAll('input[name="kind"]').forEach((n) => (n.onchange = () => done(n.value)));
  form.querySelector('[data-more-kinds]')?.addEventListener('click', (e) => {
    const more = form.querySelectorAll('.pm-kind-tile[hidden]');
    more.forEach((n) => (n.hidden = false));
    e.target.remove();
    more[0].querySelector('input').focus();
  });
}

/** "Friday" (this week's, today if it's Friday) and "In a week", as dates. */
export function soonDates(today = todayISO()) {
  const day = toDay(today);
  return [['Friday', toISO(day + ((5 - new Date(`${today}T12:00:00Z`).getUTCDay() + 7) % 7))], ['In a week', toISO(day + 7)]];
}
/** The two under a date field; `data-when` holds the day. */
export const soonButtons = () => `<div class="pm-soon">${soonDates().map(([word, iso]) => `<button type="button" class="pm-soon-day" data-when="${iso}" title="${esc(new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }))}">${word}</button>`).join('')}</div>`;
