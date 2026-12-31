/**
 * Who is in which CE division and subsystem (migration 056). Your own is changed in My account (the editor here);
 * other people's in People → Edit (personEdit.js): people managers change anyone, and people who can "Change people's
 * subsystems (own divisions)" change the divisions they're in themselves.
 * The database (set_person_org) decides who may change what; this page only offers what it would allow.
 */
import { supabase } from '../supabase.js';
import { auth } from '../auth.js';
import { esc, errorBox } from '../ui.js';
import { againIn, loadError } from '../tryAgain.js';

const ok = ({ data, error }) => {
  if (error) throw error;
  return data;
};

/** The divisions, subsystems and everyone's places. */
export async function loadOrg() {
  const [divs, subs, rows] = await Promise.all([
    supabase.from('org_divisions').select('id, name, sort, archived_at').order('sort').order('name').then(ok),
    supabase.from('org_subsystems').select('*').order('sort').order('name').then(ok),
    supabase.from('person_org').select('*').then(ok),
  ]);
  const org = { divs, subs, byUser: new Map(), divById: new Map(divs.map((d) => [d.id, d])), subById: new Map(subs.map((s) => [s.id, s])) };
  for (const r of rows) org.byUser.set(r.user_id, [...(org.byUser.get(r.user_id) || []), r]);
  for (const list of org.byUser.values()) sortPlaces(org, list);
  return org;
}

function sortPlaces(org, list) {
  const order = (r) => [r.main ? 0 : 1, org.divById.get(r.division_id)?.sort ?? 0, org.divById.get(r.division_id)?.name || '', r.subsystem_id ? org.subById.get(r.subsystem_id)?.sort ?? 0 : -1, org.subById.get(r.subsystem_id)?.name || ''];
  list.sort((a, b) => {
    const x = order(a), y = order(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
  return list;
}

/** "Electrical · BMS", or "Electrical (whole division)". */
export function placeLabel(org, r) {
  const d = org.divById.get(r.division_id)?.name || 'A removed division';
  return r.subsystem_id ? `${d} · ${org.subById.get(r.subsystem_id)?.name || 'a removed subsystem'}` : `${d} (whole division)`;
}

/** The key of the Subsystem Lead role (eval_seed_key in the database). */
export const leadRole = () => (auth.roles.find((r) => r.key === 'subsystem_lead') || auth.roles.find((r) => (r.label || '').trim().toLowerCase() === 'subsystem lead'))?.key;

/** What somebody who left is called, wherever a role would stand: the list, their Edit panel and their page. */
export const formerWord = (alum) => (alum ? 'Alum' : 'Former member');

/** The key of the Chief Engineer role, found the same way. */
export const ceRole = () => (auth.roles.find((r) => r.key === 'ce') || auth.roles.find((r) => (r.label || '').trim().toLowerCase() === 'chief engineer'))?.key;

/** Which divisions the signed-in person may change for this person: 'all', or a Set of division ids. */
export function editableFor(org, uid) {
  if (uid === auth.user?.id || auth.can('users.manage')) return 'all';
  if (!auth.can('people.subsystems')) return new Set();
  return new Set((org.byUser.get(auth.user?.id) || []).map((r) => r.division_id));
}
const mayEdit = (scope, divisionId) => scope === 'all' || scope.has(divisionId);

/** The chips and the "Add…" picker for one person. */
export function orgEditorHTML(org, uid, { compact = false } = {}) {
  const scope = editableFor(org, uid);
  const mine = org.byUser.get(uid) || [];
  const chips = mine.map((r, i) => {
    const can = mayEdit(scope, r.division_id);
    const name = esc(placeLabel(org, r));
    const sets = can && r.subsystem_id && 'leads' in r && org.leadRole?.has(uid) && (uid !== auth.user?.id || auth.hasRole('admin'));   // 115: never for yourself
    return `<span class="org-chip${r.main ? ' is-main' : ''}" title="${r.main ? 'Main subsystem' : ''}">${r.main ? '<span aria-hidden="true">★</span> ' : ''}${esc(placeLabel(org, r))}
      ${sets ? `<button type="button" class="org-x org-lead" data-org-lead="${i}" aria-pressed="${!!r.leads}" title="${r.leads ? 'Leads it. Press to stop' : 'Is in it, but doesn\'t lead it. Press to make them its lead'}" aria-label="Lead of ${name}">Lead</button>` : r.leads ? '<span class="org-lead" aria-label="Leads it">Lead</span>' : ''}
      ${can && !r.main && mine.length > 1 ? `<button type="button" class="org-x" data-org-main="${i}" title="Make this their main one" aria-label="Make ${esc(placeLabel(org, r))} the main one">☆</button>` : ''}
      ${can ? `<button type="button" class="org-x" data-org-remove="${i}" title="Remove" aria-label="Remove ${esc(placeLabel(org, r))}">×</button>` : ''}</span>`;
  }).join('');
  const has = (d, s) => mine.some((r) => r.division_id === d && (r.subsystem_id || null) === (s || null));
  const groups = org.divs.filter((d) => !d.archived_at && mayEdit(scope, d.id)).map((d) => {
    const opts = [!has(d.id, null) ? `<option value="d:${esc(d.id)}">${esc(d.name)} (whole division)</option>` : '']
      .concat(org.subs.filter((s) => s.division_id === d.id && !s.archived_at && !has(d.id, s.id)).map((s) => `<option value="s:${esc(s.id)}">${esc(s.name)}</option>`))
      .join('');
    return opts ? `<optgroup label="${esc(d.name)}">${opts}</optgroup>` : '';
  }).join('');
  const add = groups ? `<select class="org-add" data-org-add aria-label="Add a division or subsystem"><option value="">${compact ? 'Add…' : 'Add a subsystem…'}</option>${groups}</select>` : '';
  const empty = !mine.length ? `<span class="muted small">${scope === 'all' || (scope.size) ? 'None yet.' : 'None.'}</span>` : '';
  return `<div class="org-editor" data-org-editor="${esc(uid)}">${chips}${empty}${add}<span class="org-err" data-org-err></span></div>`;
}

/** Save someone's places, and read back what they are now. */
export async function saveOrg(org, uid, list) {
  ok(await supabase.rpc('set_person_org', { p_user: uid, p_items: list.map((r) => (r.subsystem_id ? { subsystem_id: r.subsystem_id, main: !!r.main, ...(r.says ? { leads: !!r.leads } : {}) } : { division_id: r.division_id, main: !!r.main })) }));
  const fresh = ok(await supabase.from('person_org').select('*').eq('user_id', uid));
  if (fresh.length) org.byUser.set(uid, sortPlaces(org, fresh)); else org.byUser.delete(uid);
}

/** Wire every editor in `root`. `onChange(uid)` runs after a save (e.g. to update a count). */
export function bindOrgEditors(root, org, onChange = () => {}) {
  const save = async (box, list) => {
    const uid = box.dataset.orgEditor;
    const err = box.querySelector('[data-org-err]');
    box.querySelectorAll('button, select').forEach((b) => (b.disabled = true));
    try {
      await saveOrg(org, uid, list);
      box.outerHTML = orgEditorHTML(org, uid, { compact: box.closest('[data-org-compact]') != null });
      onChange(uid);
    } catch (e) {
      box.querySelectorAll('button, select').forEach((b) => (b.disabled = false));
      if (err) err.innerHTML = errorBox(e);
    }
  };
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-org-remove], [data-org-main], [data-org-lead]');
    const box = btn?.closest('[data-org-editor]');
    if (!box) return;
    const list = (org.byUser.get(box.dataset.orgEditor) || []).map((r) => ({ ...r }));
    if (btn.dataset.orgLead != null) list.forEach((r, i) => { r.says = true; if (i === Number(btn.dataset.orgLead)) r.leads = !r.leads; });   // says: who leads what is being set, not only kept
    else if (btn.dataset.orgRemove != null) list.splice(Number(btn.dataset.orgRemove), 1);
    else list.forEach((r, i) => (r.main = i === Number(btn.dataset.orgMain)));
    save(box, list);
  });
  root.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-org-add]');
    const box = sel?.closest('[data-org-editor]');
    if (!box || !sel.value) return;
    const [kind, id] = sel.value.split(':');
    const list = (org.byUser.get(box.dataset.orgEditor) || []).map((r) => ({ ...r }));
    list.push(kind === 's' ? { division_id: org.subById.get(id).division_id, subsystem_id: id, main: !list.length } : { division_id: id, subsystem_id: null, main: !list.length });
    save(box, list);
  });
}

/** My account: your own divisions and subsystems. */
export async function accountOrgSection(el, config) {
  const box = el.querySelector('#org-card');
  if (!box) return;
  if (Number(config?.schemaVersion) < 56 || auth.isGuest || auth.isFormer) { box.remove(); return; }
  try {
    const org = await loadOrg();
    if (!org.divs.some((d) => !d.archived_at)) {
      box.innerHTML = '<h2>Division & subsystems</h2><p class="muted small">Your team hasn\'t listed its divisions and subsystems yet (Admin → Divisions & subsystems).</p>';
      return;
    }
    box.innerHTML = `<h2>Division & subsystems</h2>
      <p class="muted small">Which CE division and subsystems you work in. You can be in several; ★ is your main one. Solar Evals fills these in for you, and your CE and the team leads see them.</p>
      ${orgEditorHTML(org, auth.user.id)}`;
    bindOrgEditors(box, org);
  } catch (e) {
    box.innerHTML = `<h2>Division & subsystems</h2>${loadError(e, 'your division and subsystems')}`;
    againIn(box, () => accountOrgSection(el, config));
  }
}
