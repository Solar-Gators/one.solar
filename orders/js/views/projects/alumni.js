/**
 * Workbench → the Alumni page (052, 156). A lead of the Space, a Chief Engineer, an Admin or someone who edits the Alumni page can show a
 * work item to alumni: "Share with alumni…" in the item's ⋯ menu opens the "Show alumni" page (sgaa/show.js), which starts from the item's
 * words and always shows a preview first. Nobody else sees it, and the database checks it too (sgaa_ask_of). Once there is a draft or
 * a public idea, the item has a small card with where it stands and who offered to help. A whole Space that was shared earlier keeps its card.
 */
import { auth } from '../../auth.js';
import { esc } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { ask } from '../../../../shared/ask.js';
import { attempt } from './kit.js';

const STATUS = { draft: 'A draft. Nobody outside the team sees it.', open: 'On the Alumni page.', met: 'On the Alumni page, as sorted.' };

export const showAlumniHref = (itemId) => appUrl(`sgaa/#/show/${itemId}`);

/** What the item page needs: { may, card }. may: this person can show it to alumni. */
export async function itemAlumni(itemId) {
  const have = await pm.alumniAsk(itemId).catch(() => null);
  if (!have?.may) return { may: false, card: '' };
  const need = have.need;
  if (!need || !STATUS[need.status]) return { may: true, card: '' };
  const offers = (await pm.alumniOffers(need.id).catch(() => null))?.offers;
  const waiting = (offers || []).filter((o) => o.state === 'new').length;
  return { may: true, card: `<section class="card pm-side-card pm-alumni" data-alumni-card><h3>Shown to alumni</h3><p>${STATUS[need.status]}</p>
    ${offers ? `<p><a href="${esc(appUrl(`sgaa/#/offers/${need.id}`))}">${offers.length ? `${offers.length} offer${offers.length === 1 ? '' : 's'} to help${waiting ? `, ${waiting} to answer` : ''}` : 'No offers yet'}</a></p>` : ''}
    <p><a href="${esc(showAlumniHref(itemId))}">${need.status === 'draft' ? 'Finish it' : 'Change what they see'}</a></p></section>` };
}

/** A Space that is on the Alumni page: a card that says so and can take it off. '' for everything else. */
export async function spaceAlumniCard(projectId) {
  const shared = await pm.sharedWithAlumni(projectId).catch(() => null);
  if (!shared || !STATUS[shared.status]) return '';
  const edit = auth.can('sgaa.edit');
  return `<section class="card pm-alumni" data-alumni-card><h2>Shown to alumni</h2><p>${STATUS[shared.status]}</p>
    ${edit || shared.status !== 'draft' ? `<p><a href="${esc(appUrl(edit ? `sgaa/#/manage/needs/${shared.id}` : `sgaa/#/need/${shared.id}`))}">${edit ? 'Edit it' : 'See it'}</a></p>` : ''}
    <p><button type="button" class="btn btn-sm" data-alumni-stop>Stop sharing</button></p></section>`;
}

/** Wire the Space card's button; `done()` draws the page again. */
export function bindSpaceAlumni(root, projectId, done) {
  root.querySelector('[data-alumni-stop]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!(await ask({ title: 'Stop sharing with alumni?', text: 'It comes off the Alumni page.', ok: 'Stop sharing', danger: true }))) return;
    btn.disabled = true;
    const ok = await attempt(() => pm.stopSharingWithAlumni(projectId), 'No longer shared with alumni.');
    btn.disabled = false;
    if (ok) done();
  });
}
