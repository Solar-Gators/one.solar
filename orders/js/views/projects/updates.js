/**
 * Space updates (101): "On track / At risk / Off track" and a few words, on a Space's Overview and its card in Spaces.
 * Everyone who can see the Space reads them; people who manage it post them. Older ones are kept.
 */
import { esc, fmtDateTime, renderRichText, plainText } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { relDay } from '../../projects/core.js';
import { can, formDialog, toast } from './kit.js';

export const HEALTH = { on_track: ['On track', 'green'], at_risk: ['At risk', 'amber'], off_track: ['Off track', 'red'] };
const STALE_DAYS = 14;
const chip = (health) => `<span class="chip-tone tone-${HEALTH[health][1]}">● ${HEALTH[health][0]}</span>`;
const when = (u) => `<span class="muted small" title="${esc(fmtDateTime(u.created_at))}">${esc(relDay(localDay(u.created_at)))}</span>`;
const localDay = (at) => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const old = (at) => Date.now() - Date.parse(at) > STALE_DAYS * 864e5;

/** The line on a Space's card: its newest update, or "Update missing" after two weeks without one. */
export function updateLine(space, u) {
  if (space.archived_at) return '';
  if (!u || old(u.created_at)) {
    return u || old(space.created_at) ? `<div class="pm-upd-line"><span class="chip-tone tone-gray">○ Update missing</span> <span class="muted small">${u ? `last one ${esc(relDay(localDay(u.created_at)))}` : 'none yet'}</span></div>` : '';
  }
  const text = plainText(u.body);
  return `<div class="pm-upd-line">${chip(u.health)} ${when(u)}<div class="pm-upd-text">${esc(text.length > 140 ? `${text.slice(0, 140).trimEnd()}…` : text)}</div></div>`;
}

/** The card at the top of a Space's Overview ('' when there's nothing to read and nothing you could post). */
export function updateCard(b, project, updates) {
  const [u, ...earlier] = updates;
  const may = can(b, project.id, 'configure') && !project.archived_at;
  if (!u && !may) return '';
  const entry = (x) => `${chip(x.health)} <span class="muted small">${esc(x.author_name || 'Someone')} ·</span> ${when(x)}<div class="rt-text">${renderRichText(x.body)}</div>`;
  return `<section class="card pm-wide pm-upd" aria-label="Space update"><div class="pm-upd-main">
      ${u ? entry(u) : '<strong>No updates yet</strong><p class="muted">Say how this space is doing, so nobody has to ask.</p>'}
      ${earlier.length ? `<details><summary>Earlier updates (${earlier.length})</summary><ul>${earlier.map((x) => `<li>${entry(x)}</li>`).join('')}</ul></details>` : ''}</div>
    ${may ? '<button type="button" class="btn" data-post-update>Post an update</button>' : ''}</section>`;
}

export function bindUpdateCard(el, project, updates, done) {
  el.querySelector('[data-post-update]')?.addEventListener('click', async () => {
    const ok = await formDialog({ title: `Update for ${esc(project.name)}`, submit: 'Post',
      body: `<fieldset class="pm-health"><legend class="sr-only">How is it going?</legend>${Object.entries(HEALTH).map(([k, [label, tone]]) => `<label><input type="radio" name="health" value="${k}" required ${updates[0]?.health === k ? 'checked' : ''}>
          <span class="pm-health-dot is-${tone}" aria-hidden="true"></span> ${label}</label>`).join('')}</fieldset>
        <div class="field"><label for="upd-body">What changed, and what do you need?</label><textarea id="upd-body" name="body" rows="4" data-rich required maxlength="4000"></textarea>
          <div class="hint">Everyone who can see this space can read it.</div></div>`,
      onSubmit: (f) => {
        if (!f.elements.health.value) throw new Error('Pick On track, At risk or Off track.');
        if (!f.elements.body.value.trim()) throw new Error('Write a line about what changed or what you need.');
        return pm.postSpaceUpdate(project.id, f.elements.health.value, f.elements.body.value);
      } });
    if (ok) (toast('Update posted.'), done());
  });
}
