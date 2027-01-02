/**
 * People: the one list of everyone (it was three: People, Admin → Users, Admin → Divisions & people).
 * Everybody on the team sees who is in what and who leads it, and can filter by division, subsystem, role and when
 * people joined. People who may change others also get Edit (personEdit.js), who needs attention (waiting to join,
 * no subsystem yet, signed up again after being removed, leads to check), former members, and behind "⋯" the removed
 * people and the role changes.
 *
 * The filters are in the address, so a view can be linked to: #/people?subsystem=<id>, ?show=waiting, ?view=az …
 * What each person may read or change is decided in the database; the parts below aren't even asked for without the right.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { supabase } from '../supabase.js';
import { about, esc, errorBox, fmtDate, initials, isDeleted, moreMenu, setFlash, softReads, takeFlash } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { filterSheet } from '../../../shared/filter-sheet.js';
import { bindViewBar, filtersOn, quickButton, sayView, viewBar, viewField } from '../viewBar.js';
import { ceRole, editableFor, formerWord, leadRole, loadOrg, saveOrg } from './peopleOrg.js';
import { describeRoleChange, givenRoles, isFormer, isGuest, mayEdit, nameOf, openPersonEdit, personActions, roleLabel, rolesShown } from './personEdit.js';
import { rejoinedFlag } from '../access.js';
import { face, kindTile, loadDivisionColors, subsystemIcon } from '../../../shared/look.js';
import { appTitle, icon } from '../../../shared/icons.js';
import { toast } from '../../../shared/toast.js';
import { takeAhead } from '../ahead.js';
import { limit } from '../../../shared/limits.js';
import { shownRoles } from '../../../shared/positions.js';
import { askLimit, limitsReady } from '../limitRows.js';
import { seasonOn } from '../financeMath.js';
import { friendlyMessage } from '../messages.js';
import { openPicker } from './projects/pick.js';
import { tickable, tickHTML, placeOptions, barHTML, askWhere, acceptSeveral, acceptedWords } from '../../../shared/accept-several.js';

const PAGE = 50;           // A to Z shows this many at a time
const KEYS = ['division', 'subsystem', 'role', 'joined', 'who', 'show', 'view', 'letter'];
let query = '';            // kept while going to a person's page and back
let notAccepted = null;    // { ids, place, problems }: who stays ticked, and why, when the page is drawn again after "Accept 4"

/** The season someone joined in, "2026-2027". */
const yearOf = (p) => seasonOn(new Date(p.accepted_at || p.created_at).toLocaleDateString('en-CA'));
const monthYear = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const many = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
/** "Today", "Yesterday" or the date someone signed up. */
const askedWhen = (iso) => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : fmtDate(iso);
};

export async function renderPeople(el, ctx) {
  const { config, rerender } = ctx;
  const manage = auth.can('users.manage');
  const iAmAdmin = auth.hasRole('admin');
  const load = softReads();
  const [all, org, removed, changes, alums, problems, needed, canTick] = await Promise.all([
    takeAhead('people', api.listProfiles).then((everyone) => everyone.filter((p) => !isDeleted(p))),   // 142: only the name is left of a deleted account
    load(loadOrg(), { divs: [], subs: [], byUser: new Map(), divById: new Map(), subById: new Map() }, 'divisions and subsystems'),
    manage ? load(takeAhead('removed', api.listRemovedPeople), [], 'who was removed') : [],
    manage ? load(api.listRoleChanges(), [], 'the role changes') : [],
    manage ? load(api.listAlumStatuses(), {}, 'who is an alum') : {},
    manage && !iAmAdmin ? api.roleChangeProblems(givenRoles().map((r) => r.key)).catch(() => ({})) : {},
    manage && !iAmAdmin ? api.approverLeavingProblems().catch(() => ({})) : {},
    manage && auth.can('people.accept') ? tickable(supabase) : null,
  ]);
  const lead = leadRole();
  const ce = ceRole();
  loadDivisionColors(supabase);   // not waited for: a division is slate until they're here
  const places = (p) => org.byUser.get(p.id) || [];
  const led = (p) => places(p).filter((r) => r.leads);
  const placeOf = (r) => ({ division: org.divById.get(r.division_id), subsystem: org.subById.get(r.subsystem_id) });
  const asked = (p) => alums[p.id] === 'pending';   // alumni sign-ups are approved on the alumni hub (052)

  const former = manage ? all.filter(isFormer) : [];
  const guests = manage ? all.filter((p) => isGuest(p)) : [];
  // someone with no role at all only shows to people who can give them one
  const team = all.filter((p) => !isFormer(p) && !isGuest(p) && (manage || p.roles.length));
  org.leadRole = new Set(team.filter((p) => p.roles.includes(lead)).map((p) => p.id));
  const flagged = manage ? all.filter((p) => rejoinedFlag(p, removed)) : [];
  const mayPlace = auth.can('people.subsystems') || manage;
  const settled = (p) => Date.now() - new Date(p.accepted_at || p.created_at) > limit('no_subsystem') * 864e5;
  const unplaced = mayPlace ? team.filter((p) => !places(p).length && settled(p)) : [];
  // 115: leads of several subsystems nobody confirmed (before 115 a lead led every one they were in), or of none at all
  const several = manage ? team.filter((p) => led(p).length > 1 && led(p).some((r) => !r.leads_by_name) && (p.id !== auth.user.id || iAmAdmin)) : [];
  const leadless = manage ? team.filter((p) => org.leadRole.has(p.id) && !led(p).length) : [];

  // ---- What's asked for ----
  const S = Object.fromEntries(KEYS.map((k) => [k, ctx.params?.query?.get(k) || '']));
  if (S.show === 'none') Object.assign(S, { show: '', division: 'none' });   // an old address
  if (!mayPlace) S.show = '';
  if (!manage) Object.assign(S, { who: '', show: S.show === 'unplaced' ? 'unplaced' : '' });
  const remember = () => {
    const q = new URLSearchParams(KEYS.filter((k) => S[k]).map((k) => [k, S[k]]));
    const spot = new URLSearchParams(location.hash.split('?')[1]).get('spot');   // a setting being opened: spot.js takes it from here
    if (spot) q.set('spot', spot);
    history.replaceState(history.state, '', `#/people${q.size ? `?${q}` : ''}`);
  };
  let shownMax = PAGE;

  // ---- Accept several (nobody starts ticked; only who didn't work out stays ticked) ----
  const left = notAccepted;
  notAccepted = null;
  const ticked = new Set((left?.ids || []).filter((id) => canTick?.get(id) === true));
  let putIn = left?.place || null;
  const places_ = placeOptions(org.divs, org.subs, editableFor(org, ''));
  const tickedPeople = () => guests.filter((p) => ticked.has(p.id));
  const anyToTick = () => guests.some((p) => canTick?.get(p.id) === true);
  const acceptBar = () => barHTML({ people: tickedPeople(), place: putIn, mayPlace: places_.length > 1 });

  const roles = auth.roles.filter((r) => !['member', 'guest', 'alumni'].includes(r.key));   // the E-board too: here it is a group to look for
  const years = [...new Set(team.map(yearOf))].sort().reverse();
  const liveDivs = org.divs.filter((d) => !d.archived_at || d.id === S.division);
  const subOptions = () => liveDivs.filter((d) => !S.division || S.division === 'none' || d.id === S.division).map((d) => {
    const subs = org.subs.filter((s) => s.division_id === d.id && (!s.archived_at || s.id === S.subsystem));
    return subs.length ? `<optgroup label="${esc(d.name)}">${subs.map((s) => `<option value="${esc(s.id)}" ${s.id === S.subsystem ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</optgroup>` : '';
  }).join('');
  const option = (value, label, now) => `<option value="${esc(value)}" ${value === now ? 'selected' : ''}>${esc(label)}</option>`;

  const matches = (p) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);   // every word, in any order: "chassis lead"
    if (S.division === 'none' ? places(p).length : S.division && !places(p).some((r) => r.division_id === S.division)) return false;
    if (S.subsystem && !places(p).some((r) => r.subsystem_id === S.subsystem)) return false;
    if (S.role && !(S.role === 'any' ? p.roles.some((k) => roles.some((r) => r.key === k)) : p.roles.includes(S.role))) return false;
    if (S.joined && yearOf(p) !== S.joined) return false;
    const about_ = [p.full_name, p.email, ...places(p).flatMap((r) => [placeOf(r).division?.name, placeOf(r).subsystem?.name, r.leads ? 'lead' : '']),
      ...rolesShown(p).filter((k) => k !== 'member' && k !== 'guest').map(roleLabel)].join(' ').toLowerCase();
    return words.every((w) => about_.includes(w));
  };
  /** Who the list is about, before the filters. A search finds former members too. */
  const pool = () => {
    if (S.show === 'waiting') return guests;
    if (S.show === 'unplaced') return unplaced;
    if (S.show === 'again') return flagged;
    if (S.show === 'leads') return [...several, ...leadless];
    if (S.who === 'former') return former;
    const plain = !S.division && !S.subsystem && !S.role && !S.joined;
    return query.trim() && plain ? [...team, ...former] : team;
  };

  // ---- Rows ----
  const tag = (label, blue = false) => `<span class="os-tag${blue ? ' os-tag-blue' : ''}">${esc(label)}</span>`;
  /** Only roles that say something: no "Member"; "Lead" stands for Subsystem Lead where they lead. */
  const tags = (p) => {
    if (isFormer(p)) return tag(formerWord(alums[p.id] === 'alum'));
    if (asked(p)) return `${tag('Asked to join as an alum')} <a class="ppl-above" href="${esc(appUrl('sgaa/#/manage/alumni'))}">Review</a>`;
    const mine = roles.filter((r) => rolesShown(p).includes(r.key) && !(r.key === lead && led(p).length));
    return `${mine.sort((a, b) => (b.key === ce) - (a.key === ce)).map((r) => tag(r.label, r.key === ce)).join('')}`;
  };
  /** The same in words, for under a name. */
  const rolesOf = (p) => roles.filter((r) => rolesShown(p).includes(r.key) && !(r.key === lead && led(p).length)).sort((a, b) => (b.key === ce) - (a.key === ce)).map((r) => r.label);
  const elsewhere = (p, here) => places(p).filter((r) => r !== here).map((r) => {
    const { division, subsystem } = placeOf(r);
    return `also ${r.leads ? 'leads ' : ''}${subsystem?.name || division?.name || 'a removed subsystem'}`;
  }).join(', ');
  const placeHTML = (r) => {
    const { division, subsystem } = placeOf(r);
    return `${esc([division?.name, subsystem?.name].filter(Boolean).join(' · ') || 'A removed subsystem')}${r.leads ? ' <strong class="ppl-lead">Lead</strong>' : ''}`;
  };
  const flagHTML = (p) => {
    const f = rejoinedFlag(p, removed);
    return !f ? '' : `<div class="rejoined-flag ppl-above"><span class="flag-text">⚠ ${esc(removedWhen(f))}. Signed up again ${esc(fmtDate(p.created_at))}.</span>
      <span class="flag-actions"><button type="button" class="btn btn-sm" data-do="let-back">Let them back in</button>${iAmAdmin ? '<button type="button" class="btn btn-sm btn-danger" data-do="remove">Remove again</button>' : ''}</span></div>`;
  };
  const removedWhen = (r) => `Removed ${fmtDate(r.removed_at)}${r.removed_by_name ? ` by ${r.removed_by_name}` : ''}${r.note ? `: “${r.note}”` : ''}`;
  const actionsHTML = (p) => {
    if (isGuest(p) && manage) {
      return `${asked(p) ? '' : canTick?.get(p.id) === 'unconfirmed' ? '<span class="muted small">Email not confirmed yet</span>' : auth.can('people.accept') ? '<button type="button" class="btn btn-sm" data-do="accept" data-accept>Accept</button>' : '<span class="muted small">Needs someone who can accept people</span>'}
        ${iAmAdmin && !rejoinedFlag(p, removed) ? moreMenu(['<button type="button" class="btn btn-sm btn-ghost danger-link" data-do="remove">Delete…</button>'], `More for ${nameOf(p)}`) : ''}`;
    }
    return mayEdit(org, p) ? `<button type="button" class="btn btn-sm" data-edit="${esc(p.id)}" aria-haspopup="dialog" aria-label="Edit ${esc(nameOf(p))}">Edit</button>` : '';
  };
  /** One person in A to Z, and in the lists of who needs attention. */
  const row = (p) => {
    const where = places(p).map(placeHTML).join(', ');
    return `<li class="os-people-row${rejoinedFlag(p, removed) ? ' is-flagged' : ''}" data-user="${esc(p.id)}">
      ${S.show === 'waiting' && canTick?.has(p.id) && anyToTick() ? `<label class="ppl-tick">${tickHTML(p, canTick.get(p.id), ticked.has(p.id))}</label>` : `<span class="os-avatar os-avatar-lg" aria-hidden="true">${esc(initials(nameOf(p)))}</span>`}
      <div class="ppl-name"><a class="os-people-name" href="#/people/${esc(p.id)}" title="${esc(p.email)}">${esc(nameOf(p))}</a>${p.id === auth.user.id ? ' <span class="muted small">(you)</span>' : ''}${isGuest(p) ? `<span class="ppl-mail muted small">${esc(p.email)}</span>` : ''}</div>
      <div class="os-people-org">${where}</div>
      <div class="os-people-roles">${tags(p)}</div>
      <div class="ppl-joined">${isGuest(p) ? `Asked <span>${esc(askedWhen(p.created_at))}</span>` : esc(monthYear(p.accepted_at || p.created_at))}</div>
      <div class="ppl-act">${actionsHTML(p)}</div>${flagHTML(p)}</li>`;
  };
  /** One person by subsystem: a face and a name, what else they do under it. A lead's is large, with a ring in the division's color. */
  const person = (p, here) => {
    const leads = !!here?.leads, more = isFormer(p) || asked(p) ? tags(p) : esc([...rolesOf(p), elsewhere(p, here)].filter(Boolean).join(', '));
    return `<li class="ppl-one${leads ? ' is-lead' : ''}${rejoinedFlag(p, removed) ? ' is-flagged' : ''}" data-user="${esc(p.id)}">
      <span class="ppl-face-ring">${face(nameOf(p), { size: leads ? 'lg' : 'md', alone: false })}</span>
      <div class="ppl-who-is"><a class="os-people-name" href="#/people/${esc(p.id)}" title="${esc(p.email)}">${esc(nameOf(p))}</a>${p.id === auth.user.id ? ' <span class="muted small">(you)</span>' : ''}
        ${leads || more ? `<span class="ppl-does">${leads ? `${icon('sponsors', 13)} Lead${more ? ', ' : ''}` : ''}${more}</span>` : ''}</div>
      ${mayEdit(org, p) ? `<button type="button" class="ppl-pencil" data-edit="${esc(p.id)}" aria-haspopup="dialog" aria-label="Edit ${esc(nameOf(p))}" title="Edit">${icon('pencil', 15)}</button>` : ''}${flagHTML(p)}</li>`;
  };
  const head = `<div class="ppl-head" aria-hidden="true"><span></span><span>Name</span><span>Subsystem</span><span>Roles</span><span>Joined</span><span></span></div>`;
  const list = (rows) => `<ul class="ppl-ul">${rows.join('')}</ul>`;
  const byName = (a, b) => nameOf(a).localeCompare(nameOf(b));

  /** Divisions, the Chief Engineer in the heading; in each, a heading per subsystem, its lead first. Everyone once. */
  const groupsHTML = (people) => {
    const at = new Map(people.map((p) => [p, places(p).find((r) => (S.subsystem ? r.subsystem_id === S.subsystem : S.division && r.division_id === S.division)) || places(p)[0] || null]));
    const order = (id, l) => { const i = l.findIndex((x) => x.id === id); return i < 0 ? 999 : i; };
    const divs = Map.groupBy ? Map.groupBy(people, (p) => at.get(p)?.division_id || '') : people.reduce((m, p) => m.set(at.get(p)?.division_id || '', [...(m.get(at.get(p)?.division_id || '') || []), p]), new Map());
    return [...divs].sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1) || order(a, org.divs) - order(b, org.divs)).map(([id, group]) => {
      const name = id ? org.divById.get(id)?.name || 'A removed division' : 'Not in a division yet';
      const chiefs = id ? team.filter((p) => p.roles.includes(ce) && places(p).some((r) => r.division_id === id)) : [];
      const subs = new Map();
      for (const p of group) subs.set(at.get(p)?.subsystem_id || '', [...(subs.get(at.get(p)?.subsystem_id || '') || []), p]);
      const bands = [...subs].sort(([a], [b]) => (a ? 1 : 0) - (b ? 1 : 0) || order(a, org.subs) - order(b, org.subs)).map(([sub, l]) => {
        const all = l.sort((a, b) => b.roles.includes(ce) - a.roles.includes(ce) || byName(a, b));
        const [first, rest] = [true, false].map((x) => all.filter((p) => !!at.get(p)?.leads === x));
        const heading = sub || (id && subs.size > 1);
        return `<div class="ppl-band${heading ? '' : ' is-plain'}">
          ${heading ? `<h3 class="os-people-sub">${sub ? esc(org.subById.get(sub)?.name || 'A removed subsystem') : 'Whole division'} <span class="os-count-n">${l.length}</span></h3>` : ''}
          ${first.length ? `<ul class="ppl-ul ppl-leads" aria-label="${first.length === 1 ? 'Lead' : 'Leads'}">${first.map((p) => person(p, at.get(p))).join('')}</ul>` : ''}
          ${rest.length ? `<ul class="ppl-ul ppl-rest">${rest.map((p) => person(p, at.get(p))).join('')}</ul>` : ''}</div>`;
      }).join('');
      return `<section class="os-people-group ppl-block${id ? ' os-division-edge' : ''}"${id ? ` data-division="${esc(id)}"` : ''} aria-label="${esc(name)}">
        <div class="ppl-top">${kindTile(id ? subsystemIcon({ name }) : 'people', { size: 'md', name: '', division: id })}
          <h2 class="ppl-div">${esc(name)}</h2> <span class="ppl-n">${many(group.length)}</span>
          ${chiefs.length ? `<p class="ppl-ce">Chief Engineer${chiefs.length === 1 ? '' : 's'} ${chiefs.map((p) => `<a href="#/people/${esc(p.id)}">${face(nameOf(p), { size: 'md', alone: false })} ${esc(nameOf(p))}</a>`).join(' ')}</p>` : ''}</div>
        ${bands}</section>`;
    }).join('');
  };
  const letterOf = (p) => { const c = nameOf(p).trim().normalize('NFD')[0]?.toUpperCase() || '#'; return /[A-Z]/.test(c) ? c : '#'; };
  const azHTML = (people, letters = true) => {
    const has = new Set(people.map(letterOf));
    if (S.letter && !has.has(S.letter)) S.letter = '';
    const shown = people.filter((p) => !S.letter || letterOf(p) === S.letter).sort(byName);
    const bar = letters && people.length > PAGE ? `<nav class="ppl-letters" aria-label="First letter">${[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ...(has.has('#') ? ['#'] : [])].map((c) =>
      `<button type="button" data-letter="${c}" aria-pressed="${S.letter === c}" ${has.has(c) ? '' : 'disabled'}>${c}</button>`).join('')}</nav>` : '';
    return `${bar}<div class="os-people-rows">${S.show === 'waiting' ? '' : head}${list(shown.slice(0, shownMax).map((p) => row(p)))}</div>${S.show === 'waiting' && anyToTick() ? `<div data-accept-bar>${acceptBar()}</div>` : ''}
      ${shown.length > shownMax ? `<p class="ppl-moreline"><button type="button" class="btn" data-more>Show ${Math.min(PAGE, shown.length - shownMax)} more</button> <span class="muted small">${shownMax} of ${shown.length}</span></p>` : ''}`;
  };

  // ---- The parts behind the quick buttons and "⋯" ----
  const back = '<button type="button" class="link-btn" data-show="">Show everyone</button>';
  const table = (heads, rows) => `<div class="table-wrap"><table class="table stack-mobile"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const NOTES = {
    waiting: () => `<p>These people made an account and see only the public tools until someone accepts them. ${back}</p>`,
    unplaced: () => `<p>On the team for ${limit('no_subsystem')} days or more, and in no subsystem. Ask them, then press Edit. ${back}</p>`,
    again: () => `<p>These people were removed, and signed up again. ${back}</p>`,
    leads: () => `${several.length ? `<p>A lead manages that subsystem's Space and reads its self-evaluations. Nobody has confirmed these:</p>
      <ul class="ppl-check-leads">${several.map((p) => `<li>${esc(nameOf(p))} leads ${esc(led(p).map((r) => placeOf(r).subsystem?.name || 'a removed subsystem').join(', '))} <button type="button" class="btn btn-sm" data-right="${esc(p.id)}">That's right</button></li>`).join('')}</ul>` : ''}
      ${leadless.length ? `<p>${esc(leadless.map(nameOf).join(', '))} ${leadless.length === 1 ? 'is' : 'are'} ${esc(roleLabel(lead))}, but of no subsystem yet. Press Edit and tick the one they lead.</p>` : ''}<p>${back}</p>`,
  };
  const removedHTML = () => `<h2 class="section-title">Removed people</h2><p>${back}</p>${removed.length ? table(['Name', 'Email', 'Had', 'Removed'], removed.map((r) => `<tr>
      <td class="cell-primary" data-label="">${esc(r.full_name || '—')}</td><td data-label="Email">${r.email ? esc(r.email) : '<span class="muted">Cleared after a year</span>'}</td>
      <td data-label="Had">${esc(shownRoles(r.roles || [], auth.roles).map(roleLabel).join(', ') || 'Member')}</td>
      <td data-label="Removed">${esc(removedWhen(r))}${r.cleared_at ? `<div class="muted small">Signed up again; let back in by ${esc(r.cleared_by_name || 'someone')} ${fmtDate(r.cleared_at)}</div>` : ''}</td></tr>`)) : '<div class="empty">Nobody has been removed.</div>'}`;
  const changesHTML = () => `<h2 class="section-title">Role changes${changes.length === 200 ? ' <span class="muted">latest 200</span>' : ''}</h2><p>${back}</p>${changes.length ? `<div id="role-changes">${table(['When', 'Person', 'Change', 'By'], changes.map((c) => `<tr>
      <td class="nowrap" data-label="When">${fmtDate(c.changed_at)}</td><td class="cell-primary" data-label="">${esc(c.target_name || c.target_email || '—')}</td>
      <td data-label="Change">${esc(describeRoleChange(c, auth.roles))}</td>
      <td data-label="By">${esc(c.actor_name || (c.via === 'sign-up' ? 'Signed up' : 'Database (not through the site)'))}</td></tr>`))}</div>` : '<div class="empty">No role changes yet.</div>'}`;

  // ---- The page ----
  const scope = manage ? null : editableFor(org, '');
  const attention = [['waiting', 'Waiting to join', guests.length], ['again', 'Signed up again', flagged.length], ['unplaced', 'No subsystem yet', unplaced.length], ['leads', 'Leads to check', several.length + leadless.length]].filter(([, , n]) => n);
  if (['waiting', 'again', 'unplaced', 'leads'].includes(S.show) && !attention.some(([k]) => k === S.show)) S.show = '';
  el.innerHTML = `${takeFlash()}${load.note()}
    <div class="page-header"><div><h1>${appTitle('people', 'People')}</h1><p class="subtitle">Everyone on the team. Open someone to see what they're working on.</p></div>
      ${manage ? `<div class="card-actions">${moreMenu([
        `<button type="button" data-show="changes">Role changes</button>`,
        `<button type="button" data-show="removed">Removed people${removed.length ? ` (${removed.length})` : ''}</button>`,
        `<a href="${esc(appUrl('admin/'))}#/admin/roles">What each role can do</a>`,
        ...(limitsReady(config) ? ['<button type="button" data-limit="no_subsystem">When "No subsystem yet" shows…</button>'] : []),
      ])}</div>` : ''}</div>
    ${!manage && mayPlace && !scope.size ? `<p class="alert alert-info">Put yourself in your division first (<a href="${esc(appUrl('account/'))}">My account</a>): then you can move people within it.</p>` : ''}
    <div data-errors role="alert"></div>
    ${viewBar({ cls: 'ppl-bar',
      quickHtml: attention.length ? `<div class="list-views" role="group" aria-label="Needs attention">${attention.map(([k, label, n]) => quickButton(label, { n, attrs: `data-show="${k}"`, cls: 'ppl-need is-need' })).join('')}</div>` : '',
      leftHtml: '<span class="muted small" data-people-count role="status"></span><button type="button" class="link-btn small" data-clear hidden>Clear filters</button>',
      searchHtml: `<input type="search" id="people-q" placeholder="Name, email, subsystem or role" aria-label="Search people" value="${esc(query)}">`,
      parts: [['Show only', `<div class="view-fields">
        ${viewField('Division', `<select data-f="division" aria-label="Division">${option('', 'Every division', S.division)}${liveDivs.map((d) => option(d.id, d.name, S.division)).join('')}${option('none', 'Not in a division yet', S.division)}</select>`)}
        ${viewField('Subsystem', '<select data-f="subsystem" aria-label="Subsystem"></select>')}
        ${viewField('Role', `<select data-f="role" aria-label="Role">${option('', 'Every role', S.role)}${option('any', 'Anyone with a role', S.role)}${roles.map((r) => option(r.key, r.label, S.role)).join('')}</select>`)}
        ${viewField('Joined', `<select data-f="joined" aria-label="Joined">${option('', 'Joined any year', S.joined)}${years.map((y) => option(y, `Joined ${y}`, S.joined)).join('')}</select>`)}
        ${manage ? viewField('People', `<select data-f="who" id="people-filter" aria-label="Show">${option('', 'On the team', S.who)}${option('former', `Former members (${former.length})`, S.who)}</select>`) : ''}</div>`],
      ['How it looks', `<div class="view-fields">${viewField('Order', `<select data-order aria-label="Order">${option('', 'By subsystem', S.view)}${option('az', 'A to Z', S.view)}</select>`)}</div>`]] })}
    <div data-note class="ppl-note" hidden></div>
    <div data-people-list></div>
    ${manage ? about(`New people make their own account and start as <strong>Guest</strong>: they see only the public tools until someone accepts them, which makes them a <strong>Member</strong>.
      Someone can have several roles and gets everything those roles allow. Only an <strong>Admin</strong> can make someone an Admin, change an Admin's roles or their own,
      or hand out roles that manage people, roles or the workflow. Others who manage people give or take only roles whose abilities they have; a greyed-out role says why.
      At least one person must always be able to manage people.
      <br><br><strong>Deactivate</strong> is for someone who left: they lose access to everything and can't sign in, and everything they did stays, with their name. <strong>Reactivate</strong> brings them back.
      <strong>Graduated</strong> is the same for someone who graduated: they can still sign in, to the Alumni page only.
      Only an Admin can delete an account for good, and only a former member's or a guest's.`) : ''}`;

  const $ = (s) => el.querySelector(s);
  bindViewBar($('.ppl-bar'));
  const sheet = filterSheet($('.ppl-bar'), { key: 'people', clear: () => clear() });
  const draw = () => {
    remember();
    const whole = ['removed', 'changes'].includes(S.show);
    const found = whole ? [] : pool().filter(matches);
    const on = ['division', 'subsystem', 'role', 'joined', 'who'].filter((k) => S[k]).length;
    $('[data-f="subsystem"]').innerHTML = option('', 'Every subsystem', S.subsystem) + subOptions();
    for (const k of ['division', 'role', 'joined', 'who']) { const s = $(`[data-f="${k}"]`); if (s) s.value = S[k]; }
    el.querySelectorAll('.ppl-need').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.show === S.show)));
    const order = $('[data-order]');
    order.value = S.view;
    order.closest('.view-part').hidden = whole || !!S.show || S.who === 'former';
    $('[data-clear]').hidden = !on && !query;
    $('[data-people-count]').textContent = whole ? '' : many(found.length);
    const note = NOTES[S.show]?.() || '';
    $('[data-note]').hidden = !note;
    $('[data-note]').innerHTML = note;
    const flat = S.view === 'az' || S.show || S.who === 'former';
    $('[data-people-list]').innerHTML = S.show === 'removed' ? removedHTML() : S.show === 'changes' ? changesHTML()
      : !found.length ? `<div class="empty">${query || on ? 'Nobody matches.' : 'Nobody here.'}</div>`
        : flat ? azHTML(found, S.view === 'az' && !S.show) : groupsHTML(found);
    sayView($('.ppl-bar'), [...filtersOn(on), ...(S.view === 'az' && !order.closest('.view-part').hidden ? ['A to Z'] : [])]);
    sheet?.set({ n: on, done: `Show ${many(found.length)}` });
  };
  const clear = () => {
    for (const k of ['division', 'subsystem', 'role', 'joined', 'who', 'letter']) S[k] = '';
    query = $('#people-q') ? ($('#people-q').value = '') : '';
    draw();
  };

  const people = team;
  const edit = (p) => openPersonEdit(p, { config, org, people, alums, problems, needed }, {
    onDone: async (who) => {
      await rerender();
      document.querySelector(`[data-edit="${CSS.escape(who.id)}"]`)?.focus();
    },
  });
  const fail = (err) => { $('[data-errors]').innerHTML = errorBox(err); $('[data-errors]').scrollIntoView({ block: 'nearest' }); };
  const acts = personActions({ people, failed: fail, done: async (message) => (setFlash(message), rerender()) });
  // "Accept" on one person asks for their subsystem in the message, when there is one to ask for
  const accept = (p, b) => personActions({ people, failed: fail, done: async (message) => {
    await rerender();
    if (!await askWhere(supabase, p, { options: places_, pick: openPicker, words: friendlyMessage, done: rerender })) toast(message);
  } }).accept(p, b);

  $('#people-q').addEventListener('input', (e) => { query = e.target.value; S.letter = ''; shownMax = PAGE; draw(); });
  const drawBar = () => { const box = $('[data-accept-bar]'); if (box) box.innerHTML = acceptBar(); };
  el.addEventListener('change', (e) => {
    const id = e.target.dataset?.tickPerson;
    if (id) return ticked[e.target.checked ? 'add' : 'delete'](id), drawBar();
    if ('order' in (e.target.dataset || {})) { S.view = e.target.value; S.letter = ''; shownMax = PAGE; return draw(); }
    const f = e.target.dataset?.f;
    if (!f) return;
    S[f] = e.target.value;
    if (f === 'division' && S.subsystem && org.subById.get(S.subsystem)?.division_id !== S.division) S.subsystem = '';
    Object.assign(S, { show: '', letter: '' });
    shownMax = PAGE;
    draw();
  });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    const p = all.find((x) => x.id === b.closest('[data-user]')?.dataset.user);
    if ('acceptPlace' in d) {
      const v = await openPicker(b, { label: 'Put them in', options: places_, value: putIn?.value || '', search: true, placeholder: 'Type a subsystem' });
      if (v === undefined) return;
      putIn = v ? places_.find((o) => o.value === v) : null;
      drawBar();
      return $('[data-accept-place]')?.focus();
    }
    if ('acceptAll' in d) {
      const people_ = tickedPeople();
      el.querySelectorAll('[data-tick-person], [data-accept-bar] button, [data-accept]').forEach((x) => (x.disabled = true));
      const done = await acceptSeveral(supabase, people_, putIn, (n) => (b.textContent = `Accepting ${n} of ${people_.length}…`));
      const { said, problems: wrong } = acceptedWords(done, putIn, friendlyMessage);
      if (said) setFlash(said);
      if (wrong.length) notAccepted = { ids: done.failed.map((f) => f.person.id), place: putIn, problems: wrong };
      return rerender();
    }
    if ('edit' in d) return edit(p);
    if (d.do) { $('[data-errors]').innerHTML = ''; return (d.do === 'accept' ? accept : acts[d.do])(p, b, config); }
    if ('clear' in d) return clear(), $('#people-q').focus();
    if (d.letter) { S.letter = S.letter === d.letter ? '' : d.letter; shownMax = PAGE; draw(); return $(`[data-letter="${CSS.escape(d.letter)}"]`)?.focus(); }
    if ('more' in d) {
      const next = shownMax;
      shownMax += PAGE;
      draw();
      return el.querySelectorAll('.os-people-name')[next]?.focus();
    }
    if (d.limit) return void ((await askLimit(d.limit, ctx)) && rerender());
    if (d.show != null) {
      const again = d.show === S.show;
      const from = S.show;
      for (const k of KEYS) if (k !== 'view') S[k] = '';
      S.show = again ? '' : d.show;
      shownMax = PAGE;
      draw();
      if (!d.show) $(`.ppl-need[data-show="${from}"]`)?.focus();
      return;
    }
    if (d.right) {
      b.disabled = true;
      try {
        await saveOrg(org, d.right, org.byUser.get(d.right).map((r) => ({ ...r, says: true })));
        await rerender();
      } catch (err) {
        b.disabled = false;
        fail(err);
      }
      return;
    }
  });
  draw();
  if (left) fail({ message: 'Not everything worked:', details: left.problems });
}
