/**
 * Space updates (101): "On track / At risk / Off track" and a few words, on a Space's Overview and its card in Spaces.
 * Everyone who can see the Space reads them; people who manage it post them. Older ones are kept.
 */
import { esc, fmtDateTime, plainText } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { relDay, standupText, firstNames } from '../../projects/core.js';
import { todayISO } from '../../projects/schedule.js';
import { can, formDialog, rich, toast } from './kit.js';
import { icon } from '../../../../shared/icons.js';

export const HEALTH = { on_track: ['On track', 'green', 'check'], at_risk: ['At risk', 'amber', 'clock'], off_track: ['Off track', 'red', 'stop'] };
const STALE_DAYS = 14;
const chip = (health) => `<span class="chip-tone tone-${HEALTH[health][1]}">● ${HEALTH[health][0]}</span>`;
const when = (u) => `<span class="muted small" title="${esc(fmtDateTime(u.created_at))}">${esc(relDay(localDay(u.created_at)))}</span>`;
const localDay = (at) => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const old = (at) => Date.now() - Date.parse(at) > STALE_DAYS * 864e5;

/** On a Space's card: how it's going, from its newest update; "Update missing" after two weeks without one. */
export function updateChip(space, u) {
  if (space.archived_at) return '';
  if (u && !old(u.created_at)) return `<span class="chip-tone tone-${HEALTH[u.health][1]} pm-with-ico" title="${esc(`Update from ${relDay(localDay(u.created_at))}`)}">${icon(HEALTH[u.health][2], 13)}${HEALTH[u.health][0]}</span>`;
  return u || old(space.created_at) ? `<span class="chip pm-with-ico" title="${esc(u ? `The last one was ${relDay(localDay(u.created_at))}` : 'None yet')}">${icon('clock', 13)}Update missing</span>` : '';
}
/** … and its words. */
export function updateWords(space, u) {
  if (space.archived_at || !u || old(u.created_at)) return '';
  const text = plainText(u.body);
  return text && `<p class="pm-upd-text">${esc(text.length > 140 ? `${text.slice(0, 140).trimEnd()}…` : text)}</p>`;
}

/** The card at the top of a Space's Overview ('' when there's nothing to read and nothing you could post). */
export function updateCard(b, project, updates) {
  const [u, ...earlier] = updates;
  const may = can(b, project.id, 'configure') && !project.archived_at;
  if (!u && !may) return '';
  const entry = (x) => `${chip(x.health)} <span class="muted small">${esc(x.author_name || 'Someone')} ·</span> ${when(x)}<div class="rt-text">${rich(x.body, `space:${project.id}`)}</div>`;
  return `<section class="card pm-wide pm-upd" aria-label="Space update"><div class="pm-upd-main">
      ${u ? entry(u) : '<strong>No updates yet</strong><p class="muted">Say how this Space is doing, so nobody has to ask.</p>'}
      ${earlier.length ? `<details><summary>Earlier updates (${earlier.length})</summary><ul>${earlier.map((x) => `<li>${entry(x)}</li>`).join('')}</ul></details>` : ''}</div>
    ${may ? '<button type="button" class="btn" data-post-update>Post an update</button>' : ''}</section>`;
}

export function bindUpdateCard(el, project, updates, done) {
  el.querySelector('[data-post-update]')?.addEventListener('click', async () => {
    if (await askUpdate(project, updates[0], { title: `Update for ${esc(project.name)}`, label: 'What changed, and what do you need?', hint: 'Everyone who can see this Space can read it.' })) done();
  });
}

/** The update's own window; true once it's posted. text: what's already written in it. */
async function askUpdate(project, last, { title, label, hint, text = '', cancel = '' }) {
  const ok = await formDialog({ title, submit: 'Post', cancel,
    body: `<fieldset class="pm-health"><legend class="sr-only">How is it going?</legend>${Object.entries(HEALTH).map(([k, [label, tone]]) => `<label><input type="radio" name="health" value="${k}" required ${last?.health === k ? 'checked' : ''}>
        <span class="pm-health-dot is-${tone}" aria-hidden="true"></span> ${label}</label>`).join('')}</fieldset>
      <div class="field"><label for="upd-body">${esc(label)}</label><textarea id="upd-body" name="body" rows="${text ? 8 : 4}" data-rich data-pictures="space:${esc(project.id)}" required maxlength="4000">${esc(text)}</textarea>
        <div class="hint">${esc(hint)}</div></div>`,
    onSubmit: (f) => {
      if (!f.elements.health.value) throw new Error('Pick On track, At risk or Off track.');
      if (!f.elements.body.value.trim()) throw new Error('Write a line about what changed or what you need.');
      return pm.postSpaceUpdate(project.id, f.elements.health.value, f.elements.body.value);
    } });
  if (ok) toast('Update posted.');
  return !!ok;
}

/**
 * The stand-up is over (151): for people who may post, the Space's update opens already written from its items. Nothing is posted
 * unless they press Post. It covers the whole Space, whatever the Board's filters say.
 */
export async function updateAfterStandup(b, scope) {
  const { project } = scope;
  const over = () => toast('Stand-up done.');
  if (!project || project.archived_at || !can(b, project.id, 'configure')) return over();
  let text, last;
  try {
    const [updates, { items }] = await Promise.all([pm.spaceUpdates(project.id),
      pm.searchAll({ project: project.id, cars: scope.only, filter: { any: [{ f: 'category', op: 'ne', v: 'done' }, { f: 'completed', op: 'last', v: 60 }] }, sort: 'rank' }, 2000)]);
    last = updates[0];
    const kind = (i) => scope.cfgOf(i)?.typeById.get(i.type_id);
    const firsts = new Set(scope.cfgOf({ project_id: project.id })?.workflows.map((w) => scope.statuses.filter((s) => s.workflow_id === w.id && s.category === 'doing').sort((x, y) => x.sort - y.sort)[0]?.id));
    text = standupText(items.filter((i) => kind(i)?.level !== 0), { since: last?.created_at || new Date(Date.now() - STALE_DAYS * 864e5).toISOString(), today: todayISO(), nameOf: firstNames(b.people),
      statusOf: (i) => ({ name: scope.statuses.find((s) => s.id === i.status_id)?.name || 'In progress', first: firsts.has(i.status_id) }) });
  } catch (err) {
    console.error(err);
    return over();
  }
  await askUpdate(project, last, { title: 'Stand-up done. Post this as the update?', cancel: 'Don\'t post', text: text.slice(0, 4000),
    label: last ? 'What changed since the last update' : 'What changed in the last two weeks', hint: 'Written from the board. Change anything. Everyone who can see this Space can read it.' });
}
