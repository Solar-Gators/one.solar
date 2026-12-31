/**
 * Accept several people who signed up, and put them in a subsystem: Today and People → Waiting to join. Nobody starts
 * ticked and there is no "everyone". Who may accept and who may place is decided by the database, as for one person:
 * each is accepted and then placed with the same functions, one after another, and whoever didn't work out is named.
 *
 *   const can = await tickable(db);                  // Map: id → true, 'unconfirmed' or 'removed'; null when it can't be told
 *   barHTML({ people, place, mayPlace })             // the line under the list: who is ticked, the subsystem, "Accept 4"
 *   await askWhere(db, person, { options, pick, done, words })   // after one "Accept": "… is on the team. Which subsystem?"
 *   await acceptSeveral(db, people, place, onStep)   // { accepted, failed: [{ person, why }], unplaced: [{ person, why }] }
 */
import { toast } from './toast.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nameOf = (p) => p.full_name || p.email;
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '');

/** Who of the people waiting can be ticked. If either half can't be read nobody can: better one by one than somebody by mistake. */
export async function tickable(db) {
  const [people, before] = await Promise.all([db.rpc('waiting_people', {}), db.rpc('waiting_removed_before', {})]).catch(() => [{ error: true }, {}]);
  if (people.error || before.error || !Array.isArray(people.data) || !Array.isArray(before.data)) return null;
  const removed = new Set(before.data.map((x) => x?.waiting_removed_before ?? x));
  return new Map(people.data.map((p) => [p.id, removed.has(p.id) ? 'removed' : p.email_confirmed === true ? true : 'unconfirmed']));
}

/** The box in front of a name. Someone who can't be ticked has one that says why. */
export function tickHTML(person, can, ticked) {
  const why = { unconfirmed: 'hasn\'t confirmed their email yet', removed: 'was removed before, so look at them on their own' }[can];
  return `<input type="checkbox" data-tick-person="${esc(person.id)}" aria-label="Tick ${esc(nameOf(person))}${why ? `: ${why}` : ''}"${why ? ` disabled title="${esc(`${nameOf(person)} ${why}`)}"` : ''}${ticked ? ' checked' : ''}>`;
}

/** The subsystems to choose from, for the site's dropdown. scope: 'all', or a Set of the divisions they may change. */
export const placeOptions = (divs, subs, scope) => [{ value: '', label: 'No subsystem yet' }, ...divs.filter((d) => !d.archived_at && (scope === 'all' || scope.has(d.id)))
  .flatMap((d) => subs.filter((s) => s.division_id === d.id && !s.archived_at).map((s) => ({ value: s.id, label: s.name, group: d.name })))];

export const barHTML = ({ people, place, mayPlace }) => `<div class="accept-bar" role="group" aria-label="Accept the people you ticked">
    <span class="accept-who muted small" role="status">${people.length ? esc(list(people.map(nameOf))) : 'Tick the people you know.'}</span>
    ${mayPlace ? `<button type="button" class="btn btn-sm" data-accept-place aria-haspopup="dialog" aria-expanded="false">Put them in: ${esc(place?.label || 'No subsystem yet')} <span aria-hidden="true">▾</span></button>` : ''}
    <button type="button" class="btn btn-sm btn-primary" data-accept-all ${people.length ? '' : 'disabled'}>Accept${people.length ? ` ${people.length}` : ''}</button></div>`;

const run = async (work) => {
  const { data, error } = await work.then((r) => r, (e) => ({ error: e }));
  if (error) throw error;
  return data;
};
const placesOf = async (db, person) => (await run(db.from('person_org').select('division_id, subsystem_id, main').eq('user_id', person.id))) || [];

/** Put somebody in a subsystem, next to where they are already: somebody else may have placed them, and that stays. */
async function putIn(db, person, place) {
  const has = await placesOf(db, person);
  if (has.some((r) => r.subsystem_id === place.value)) return;
  await run(db.rpc('set_person_org', { p_user: person.id, p_items: [
    ...has.map((r) => ({ ...(r.subsystem_id ? { subsystem_id: r.subsystem_id } : { division_id: r.division_id }), main: !!r.main })),
    { subsystem_id: place.value, main: !has.some((r) => r.main) }] }));
}

/**
 * One person was accepted: the message asks once for their subsystem, with the list. False when there is nothing to ask:
 * whoever accepted them may not place people (options), or somebody placed them already; the page says it its own way.
 * pick: the site's searchable list (orders/js/views/projects/pick.js, openPicker). done(place): after it was saved.
 */
export async function askWhere(db, person, { options = [], pick, done = () => {}, words = (e) => e?.message || 'Something went wrong.' }) {
  const places = options.filter((o) => o.value);
  if (!places.length || (await placesOf(db, person).catch(() => [null])).length) return false;
  toast(`${nameOf(person)} is on the team. Which subsystem?`, 'ok', { ask: { label: 'Pick a subsystem', run: async (button) => {
    const v = await pick(button, { label: `Put ${nameOf(person)} in`, options: places, search: true, placeholder: 'Type a subsystem' });
    const place = v && places.find((o) => o.value === v);
    if (!place) return;
    button.disabled = true;
    try {
      await putIn(db, person, place);
    } catch (why) {
      button.disabled = false;
      return toast(`${nameOf(person)} is on the team, but not in ${place.label} yet: ${words(why)}`, 'bad');
    }
    toast(`${nameOf(person)} is in ${place.label} now.`);
    await done(place);
  } } });
  return true;
}

/** place: { value, label } or null. onStep(n) is called before each person, for "Accepting 2 of 4…". */
export async function acceptSeveral(db, people, place, onStep = () => {}) {
  const done = { accepted: [], failed: [], unplaced: [] };
  for (const [i, person] of people.entries()) {
    onStep(i + 1);
    try {
      await run(db.rpc('accept_member', { p_user: person.id }));
      done.accepted.push(person);
    } catch (why) {
      done.failed.push({ person, why });
      continue;
    }
    if (!place?.value) continue;
    try {
      await putIn(db, person, place);
    } catch (why) {
      done.unplaced.push({ person, why });
    }
  }
  return done;
}

/** What to say: { said, problems }, both plain text. words(error): the page's own way of saying an error. */
export function acceptedWords({ accepted, failed, unplaced }, place, words = (e) => e?.message || 'Something went wrong.') {
  const inIt = accepted.filter((p) => !unplaced.some((u) => u.person === p));
  const placed = place?.value && inIt.length ? ` ${inIt.length === accepted.length ? (accepted.length === 1 ? 'They\'re' : 'They\'re all') : `${list(inIt.map(nameOf))} ${inIt.length === 1 ? 'is' : 'are'}`} in ${place.label}.` : '';
  return {
    said: accepted.length ? `${list(accepted.map(nameOf))} ${accepted.length === 1 ? 'is' : 'are'} on the team now.${placed}` : '',
    problems: [...failed.map((f) => `${nameOf(f.person)} wasn't accepted: ${words(f.why)}`),
      ...unplaced.map((u) => `${nameOf(u.person)} is on the team, but not in ${place.label} yet: ${words(u.why)}`)],
  };
}
