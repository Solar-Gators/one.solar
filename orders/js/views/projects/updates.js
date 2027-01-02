/**
 * Space updates (101): "On track / At risk / Off track" and a few words, on a Space's Overview (with how much is done) and its card in Spaces.
 * Everyone who can see the Space reads them; people who manage it post them. Older ones are kept.
 */
import { esc, fmtDateTime, plainText } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { relDay, standupText, firstNames } from '../../projects/core.js';
import { todayISO } from '../../projects/schedule.js';
import { can, formDialog, rich, toast } from './kit.js';
import { icon } from '../../../../shared/icons.js';
import { limit } from '../../../../shared/limits.js';
import { face, ring } from '../../../../shared/look.js';

export const HEALTH = { on_track: ['On track', 'green', 'check'], at_risk: ['At risk', 'amber', 'clock'], off_track: ['Off track', 'red', 'stop'] };
const MARKS = { on_track: 'check', at_risk: 'alert', off_track: 'cross' };   // on the Overview, where many stand in a row
const MANY = 12;   // how many of them show at once
const chip = (health) => `<span class="chip-tone tone-${HEALTH[health][1]} pm-with-ico">${icon(MARKS[health], 12)}${HEALTH[health][0]}</span>`;
const localDay = (at) => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const old = (at) => Date.now() - Date.parse(at) > limit('update_missing') * 864e5;

/** Is it time for one? Never for a while (limits.js): then its card says "Update missing", and its Overview asks for it. */
export const updateDue = (space, u) => !space.archived_at && old((u || space).created_at);

/** On a Space's card: how it's going, from its newest update; "Update missing" when there was none for a while (limits.js), for the people who can post one. */
export function updateChip(space, u, mayPost = true) {
  if (space.archived_at) return '';
  if (u && !old(u.created_at)) return `<span class="chip-tone tone-${HEALTH[u.health][1]} pm-with-ico" title="${esc(`Update from ${relDay(localDay(u.created_at))}`)}">${icon(HEALTH[u.health][2], 13)}${HEALTH[u.health][0]}</span>`;
  return mayPost && (u || old(space.created_at)) ? `<span class="chip pm-with-ico" title="${esc(u ? `The last one was ${relDay(localDay(u.created_at))}` : 'None yet')}">${icon('clock', 13)}Update missing</span>` : '';
}
/** … and its words. */
export function updateWords(space, u) {
  if (space.archived_at || !u || old(u.created_at)) return '';
  const text = plainText(u.body);
  return text && `<p class="pm-upd-text">${esc(text.length > 140 ? `${text.slice(0, 140).trimEnd()}…` : text)}</p>`;
}

/**
 * The card on top of a Space's Overview: how much is done, the newest update, and the last ones as marks (they open to be read).
 * '' when nothing is done or said yet and you couldn't post either.
 */
export function howCard(b, project, updates, { done, total }) {
  const [u] = updates;
  const may = can(b, project.id, 'configure') && !project.archived_at;
  if (!u && !may && !total) return '';
  const who = (x) => { const name = x.author_name || 'Someone'; return `<span class="pm-how-who">${face(name, { size: 'sm', alone: false })} <span title="${esc(`${name}, ${fmtDateTime(x.created_at)}`)}">${esc(name.split(/\s+/)[0])}, ${esc(relDay(localDay(x.created_at)))}</span></span>`; };
  const entry = (x) => `<div class="pm-how-line">${chip(x.health)} ${who(x)}</div><div class="rt-text">${rich(x.body, `space:${project.id}`)}</div>`;
  const last = updates.slice(0, MANY).reverse();   // oldest first, so the newest stands at the end
  const mark = (x) => `<i class="pm-how-mark tone-${HEALTH[x.health][1]}" title="${esc(`${HEALTH[x.health][0]}, ${relDay(localDay(x.created_at))}`)}">${icon(MARKS[x.health], 12)}</i>`;
  return `<section class="card pm-wide pm-how pm-upd" aria-label="How it's going">
    ${total ? `<div class="pm-how-ring" title="${done} of ${total} items done">${ring(done, total, { size: 92, what: 'items done' })}<b aria-hidden="true">${Math.floor((done / total) * 100)}%<small>done</small></b></div>` : ''}
    <div class="pm-how-main">${u ? entry(u) : `<p class="muted">No updates yet.</p>`}
      ${updates.length > 1 ? `<details><summary><span>Last ${last.length} updates</span><span class="sr-only">, oldest first: ${last.map((x) => HEALTH[x.health][0]).join(', ')}. Read them.</span><span class="pm-how-marks" aria-hidden="true">${last.map(mark).join('')}</span></summary>
        <ul>${updates.slice(1).map((x) => `<li>${entry(x)}</li>`).join('')}</ul></details>` : ''}</div>
    ${may ? `<button type="button" class="btn" data-post-update data-main${updateDue(project, u) ? '' : '-also'}="Post update">Post update</button>` : ''}</section>`;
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
    text = standupText(items.filter((i) => kind(i)?.level !== 0), { since: last?.created_at || new Date(Date.now() - limit('update_missing') * 864e5).toISOString(), today: todayISO(), nameOf: firstNames(b.people),
      statusOf: (i) => ({ name: scope.statuses.find((s) => s.id === i.status_id)?.name || 'In progress', first: firsts.has(i.status_id) }) });
  } catch (err) {
    console.error(err);
    return over();
  }
  await askUpdate(project, last, { title: 'Stand-up done. Post this as the update?', cancel: 'Don\'t post', text: text.slice(0, 4000),
    label: last ? 'What changed since the last update' : 'What changed in the last two weeks', hint: 'Written from the board. Change anything. Everyone who can see this Space can read it.' });
}
