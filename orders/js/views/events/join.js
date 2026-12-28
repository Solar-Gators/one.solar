/** Events → "Join on Teams" (149): the big button around the time of the event, a plain link before it. */
import { esc } from '../../ui.js';
import { teamsLinkOf, joinState, joinChangesIn, startsText, placeText, isTeamsLink } from '../../events/teams.js';

const out = (e, words, cls = '') => `<a href="${esc(teamsLinkOf(e))}" target="_blank" rel="noopener noreferrer"${cls ? ` class="${cls}"` : ''} data-join>${words}</a>`;

/** The button by itself, for a card. */
export const joinButton = (e) => (joinState(e) === 'button' ? out(e, 'Join on Teams', 'btn ev-join-btn') : '');

/** The place on an event's page: with a plain link until the button takes over. */
export const placeHtml = (e) => (joinState(e) === 'link' ? (e.location ? `${esc(e.location)}, or ${out(e, 'join on Teams')}` : out(e, 'Join on Teams')) : esc(placeText(e)));

const panel = (e) => (joinState(e) === 'button' ? `<section class="card ev-join" aria-label="Join on Teams"><div><strong>${esc(startsText(e))}</strong>
  <span class="muted">${esc(e.location ? `On Teams, or in ${e.location}` : 'On Teams')}</span></div>${out(e, 'Join on Teams', 'btn ev-join-btn')}</section>` : '');

/** Fills [data-join-panel] and [data-join-place] and keeps them right while the page stays open. */
export function bindJoin(el, e) {
  const box = el.querySelector('[data-join-panel]');
  const place = el.querySelector('[data-join-place]');
  let was = '';
  const draw = () => {
    const html = panel(e);
    // not while the button has the keyboard's attention: only the words around it change
    if (html !== was) {
      const focused = box.contains(document.activeElement);
      box.innerHTML = html;
      if (focused) box.querySelector('[data-join]')?.focus();
    }
    was = html;
    if (place && placeHtml(e) !== place.innerHTML) place.innerHTML = placeHtml(e);
    const wait = joinChangesIn(e);
    if (wait !== null) setTimeout(() => box.isConnected && draw(), Math.min(wait + 50, 3600e3));
  };
  draw();
}

const BAD = "That isn't a Teams meeting. In Teams, open the meeting and choose Copy link, then paste it here.";

/** The form's box. */
export const teamsField = (value, { id, span = 4 }) => `<div class="field span-${span}" data-teams><label for="${id}">Teams meeting link <span class="muted">(optional)</span></label>
  <input id="${id}" name="teams_link" type="text" inputmode="url" maxlength="1000" autocomplete="off" spellcheck="false" value="${esc(value || '')}" aria-describedby="${id}-says">
  <p class="hint" id="${id}-says" aria-live="polite" data-teams-says></p></div>`;

/** Says under the box whether it's a Teams meeting. Returns the check for saving: '' when it's fine, or what's wrong. */
export function bindTeamsField(form, what = 'event') {
  const input = form.querySelector('[data-teams] input');
  if (!input) return () => '';
  const says = form.querySelector('[data-teams-says]');
  const show = (typing) => {
    const v = input.value.trim();
    const ok = isTeamsLink(v);
    if (typing && v && !ok && !input.classList.contains('is-invalid')) return void (says.textContent = '');   // still being typed
    input.classList.toggle('is-invalid', !!v && !ok);
    input.setAttribute('aria-invalid', String(!!v && !ok));
    says.className = `hint${ok ? ' ev-teams-ok' : v ? ' ev-teams-bad' : ''}`;
    says.textContent = !v ? '' : ok ? `✓ This is a Teams meeting. Everyone who can see this ${what} gets a Join button.` : BAD;
  };
  input.addEventListener('input', () => show(true));
  input.addEventListener('paste', () => setTimeout(() => show(false)));
  input.addEventListener('change', () => show(false));
  if (input.value) show(false);
  return () => {
    show(false);
    const wrong = !!input.value.trim() && !isTeamsLink(input.value.trim());
    if (wrong) input.focus();
    return wrong ? BAD : '';
  };
}
