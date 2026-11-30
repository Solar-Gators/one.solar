/**
 * Events (076): "Anyone on the team with the link".
 *   linkBox / bindLinkBox: on an event, poll or schedule page, its organizers see the invite link with Copy and
 *   "New link" (the old one stops working; people who already joined stay).
 *   renderJoin: where the link goes (#/events/join/<secret>). A team member who opens it (signing in first if
 *   needed) is added, then taken to the event, poll or schedule.
 */
import { esc, setFlash } from '../../ui.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { ev } from '../../events/api.js';
import { eventHref, pollHref, scheduleHref, formDialog, toast, friendly } from './kit.js';

export const joinUrl = (token) => `${appUrl('events/')}#/events/join/${encodeURIComponent(token)}`;
const HREF = { event: eventHref, poll: pollHref, schedule: scheduleHref };

/** kind: 'event' | 'poll' | 'schedule'. note: a line under it (e.g. "Works once it's published"). */
export const linkBox = (kind, id, note = '') => `<section class="card ev-link-box" data-link-box data-kind="${esc(kind)}" data-id="${esc(id)}">
  <div class="ev-link-head"><h2>Invite link</h2><span class="muted small">Anyone on the team who opens it is ${kind === 'event' ? 'invited' : 'asked'}. Share it in Slack, GroupMe, an email…</span></div>
  <div class="ev-link-row">
    <input type="text" class="ev-link-url" data-link-url readonly value="Loading…" aria-label="Invite link">
    <button type="button" class="btn btn-sm btn-primary" data-link-copy disabled>Copy link</button>
    <button type="button" class="btn btn-sm btn-ghost" data-link-new disabled>New link</button>
  </div>
  ${note ? `<p class="hint">${esc(note)}</p>` : ''}
</section>`;

export async function bindLinkBox(root) {
  const box = root.querySelector('[data-link-box]');
  if (!box) return;
  const { kind, id } = box.dataset;
  const input = box.querySelector('[data-link-url]');
  const buttons = box.querySelectorAll('button');
  const show = (token) => {
    input.value = joinUrl(token);
    buttons.forEach((b) => (b.disabled = false));
  };
  try {
    show(await ev.inviteLink(kind, id));
  } catch (e) {
    input.value = friendly(e);
    return;
  }
  input.addEventListener('focus', () => input.select());
  box.querySelector('[data-link-copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      toast('Invite link copied');
    } catch {
      input.focus();
      toast('Couldn\'t copy: select the link and copy it.', 'bad');
    }
  });
  box.querySelector('[data-link-new]').addEventListener('click', async () => {
    let token = null;
    const ok = await formDialog({ title: 'Make a new link?', submit: 'New link',
      body: '<p>The link you shared stops working. People who already joined stay invited.</p>',
      onSubmit: async () => { token = await ev.inviteLink(kind, id, true); } });
    if (ok && token) {
      show(token);
      toast('New link made: share this one');
    }
  });
}

export async function renderJoin(el, ctx) {
  if (Number(ctx.config.schemaVersion) < 76) {
    el.innerHTML = `<section class="card no-access"><h1>Invite links aren't set up yet</h1>
      <p>The database needs the update <code>supabase/migrations/076_invite_links.sql</code>. Ask an Admin.</p></section>`;
    return;
  }
  el.innerHTML = '<section class="card ev-join"><p class="muted">Opening your invite…</p></section>';
  try {
    const r = await ev.joinLink(ctx.params.id);
    setFlash(r.joined ? `You're in: "${r.title}".` : `You were already on "${r.title}".`);
    location.replace(HREF[r.kind](r.id));
  } catch (e) {
    el.innerHTML = `<section class="card no-access ev-join"><h1>This invite link didn't work</h1>
      <p>${esc(friendly(e))}</p><a class="btn" href="#/events">My schedule</a></section>`;
  }
}
