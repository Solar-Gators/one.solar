/**
 * Events → "Add to calendar": one event, or several from My schedule and the sign-up sheet. Saves a calendar file made
 * in this page (events/ics.js), or opens Google Calendar filled in. There's no Outlook link: Microsoft doesn't document
 * one and it has stopped working before; Outlook opens the file.
 */
import { esc } from '../../ui.js';
import { siteUrl } from '../../supabase.js';
import { whenText } from '../../events/core.js';
import { teamsLinkOf } from '../../events/teams.js';
import { calendarFile, googleLink } from '../../events/ics.js';
import { formDialog, toast, eventHref, downloadFile, safeName } from './kit.js';

/** An event (or shift) as the calendar gets it: title, time, place, Teams link and its address here. Never the notes. */
export const calendarItem = (e, { tentative = false } = {}) => ({
  id: e.id, title: e.title, starts_at: e.starts_at, ends_at: e.ends_at, location: e.location, updated_at: e.updated_at, teams: e.cancelled_at ? '' : teamsLinkOf(e), tentative,
  url: `${siteUrl()}${eventHref(e.id)}`,
});

const HOW = `<details class="ev-cal-how"><summary>What do I do with the file?</summary><ul>
  <li><strong>iPhone, Mac, Outlook on a computer:</strong> open it, then add or save.</li>
  <li><strong>Outlook on the web:</strong> Calendar → Add calendar → Upload from file.</li>
  <li><strong>Google Calendar on a computer:</strong> Settings → Import &amp; export → Import.</li></ul></details>`;

export async function addToCalendar(items) {
  const one = items.length === 1 ? items[0] : null;
  const saved = await formDialog({
    title: one ? 'Add to calendar' : 'Add to my calendar',
    submit: 'Save calendar file',
    body: `${one ? `<p><strong>${esc(one.title)}</strong><br><span class="muted">${esc(whenText(one))}${one.location ? ` · ${esc(one.location)}` : ''}</span></p>`
      : `<div class="ev-cal-list" role="group" aria-label="What to add">${items.map((x) => `<label class="pm-check"><input type="checkbox" name="item" value="${esc(x.id)}" checked>
        <span>${esc(x.title)}<br><span class="muted small">${esc(whenText(x))}</span></span></label>`).join('')}</div>`}
      <p class="ev-cal-warn"><strong>Later changes don't follow.</strong> If a time or place changes in one.solar, your calendar keeps the old one. Save the file and add it again to update it.</p>
      ${one ? `<p><a class="btn btn-sm" href="${esc(googleLink(one))}" target="_blank" rel="noopener noreferrer" data-google>Open in Google Calendar</a></p>
        <p class="hint">That link gives Google the title, time and place, and the event's address here${one.teams ? ', but not the Teams link' : ''}. Using it twice adds it twice.</p>` : ''}
      ${HOW}`,
    onSubmit: (f) => {
      const ids = new Set([...f.querySelectorAll('[name=item]:checked')].map((i) => i.value));
      const picked = one ? items : items.filter((x) => ids.has(x.id));
      if (!picked.length) throw new Error('Tick at least one.');
      downloadFile(`${picked.length === 1 ? safeName(picked[0].title) : 'my-solar-gators-schedule'}.ics`, calendarFile(picked), 'text/calendar');
    },
  });
  if (saved) toast('Calendar file saved. Open it to add it to your calendar.');
}
