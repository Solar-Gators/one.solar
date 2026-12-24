/**
 * "Hand over their work": someone is leaving (or has too much on), so all their open Workbench items go to other people
 * at once, a Space at a time. Opened from a person's page, and after Graduated or Deactivate in Admin → Users. Changes go
 * through the same rules as changing one item; anything that can't change is listed.
 */
import { esc } from '../ui.js';
import { auth } from '../auth.js';
import { pm } from '../projects/api.js';
import { loadBase, can, formDialog, peopleField, toast } from './projects/kit.js';

const mayMove = (b, projectId) => can(b, projectId, 'assign') || can(b, projectId, 'edit');

/** Could I hand over work in any of these Spaces? */
export async function mayHandOver(projectIds) {
  if (!auth.can('projects.view')) return false;
  const b = await loadBase().catch(() => null);
  return !!b && projectIds.some((id) => mayMove(b, id));
}

/** Resolves true once something was handed over. left: they've just been deactivated (says so, and is quiet with no work). */
export async function handOver(userId, name, { left = false } = {}) {
  let b;
  let items;
  try {
    b = await loadBase();
    ({ items } = await pm.searchAll({ filter: { all: [{ f: 'owner', v: userId }, { f: 'category', op: 'ne', v: 'done' }] }, sort: 'due' }, 1000));
  } catch (err) {
    if (!left) toast(`Their work couldn't be loaded: ${err.message}`, 'bad');
    return false;
  }
  const spaces = b.projects.map((p) => ({ p, items: items.filter((i) => i.project_id === p.id) })).filter((x) => x.items.length && mayMove(b, x.p.id));
  if (!spaces.length) {
    if (!left) toast('There\'s nothing here you can hand over.', 'bad');
    return false;
  }
  const total = spaces.reduce((n, s) => n + s.items.length, 0);
  const others = b.people.filter((p) => p.id !== userId).map((p) => p.id);
  const done = await formDialog({
    title: `Hand over ${esc(name)}'s work`, submit: 'Hand over', wide: true,
    body: `<p>${left ? `${esc(name)} still owns` : 'They own'} <strong>${total} open item${total === 1 ? '' : 's'}</strong> you can change. Pick who takes each space's items; leave a space empty to keep it as it is.</p>
      ${spaces.map(({ p, items: list }, n) => `<div class="field"><label for="ho-${n}">${esc(p.name)} <span class="muted">(${list.length})</span></label>
        ${peopleField(`to${n}`, `ho-${n}`, b, '', { blank: 'Nobody yet', among: others })}
        <div class="hint">${esc(list.slice(0, 3).map((i) => i.title).join(' · '))}${list.length > 3 ? ` · and ${list.length - 3} more` : ''}</div></div>`).join('')}`,
    async onSubmit(form) {
      const picks = spaces.map((s, n) => ({ ...s, to: form.elements[`to${n}`].value })).filter((s) => s.to);
      if (!picks.length) throw new Error('Pick at least one person, or press Cancel.');
      let changed = 0;
      const failed = [];
      for (const s of picks) {
        const res = await pm.bulkUpdate(s.items.map((i) => i.id), { owner_id: s.to });
        changed += res.changed;
        failed.push(...(res.failed || []));
      }
      return { changed, failed };
    },
  });
  if (!done) return false;
  toast(`Handed over ${done.changed} item${done.changed === 1 ? '' : 's'}.${done.failed.length ? ` ${done.failed.length} couldn't be changed: ${done.failed.slice(0, 3).map((f) => `${f.key || 'an item'} (${f.error})`).join('; ')}` : ''}`, done.failed.length ? 'bad' : 'ok');
  return done.changed > 0;
}
