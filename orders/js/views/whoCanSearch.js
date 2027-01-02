/**
 * Admin → Roles & permissions → "Who can do this?": one search bar. Type what someone wants to do, in your own words, or a
 * person's or a role's name. An ability answers with who may do it and the role or rule that lets them; a person or a role
 * answers with what they may do. The sums are in ../whoCan.js; this loads what they need and draws the answer.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { supabase } from '../supabase.js';
import { esc, errorBox } from '../ui.js';
import { addFinder, findBox } from '../findBox.js';
import { abilities, whoCan, whatCan } from '../whoCan.js';
import { requestFields } from '../formFields.js';
import { ruleCondition } from './adminWorkflow.js';
import { loadOrg } from './peopleOrg.js';
import { personHref } from './people.js';
import { appUrl } from '../../../shared/onesolar.js';
import { shownRoles } from '../../../shared/positions.js';
import { findIn, markWords } from '../../../shared/find-words.js';

const MANY = 12;   // people shown before "Show all"
let data = null;
let asked = null;   // { kind, id }: stays while the page is redrawn (after a save the answer is worked out again)
let host = null;

export const whoCanCard = () => `<section class="card who-card" id="who-can" data-spot="who-can">
  <h2>Who can do this?</h2>
  ${findBox({ source: 'who', label: 'Who can do this? Type what, or a name', placeholder: innerWidth < 720 ? 'approve, edit budget, a name' : 'Type what, or a name: approve, who buys stuff, edit budget, Sam', big: true })}
  <div class="who-answer" id="who-answer" tabindex="-1" aria-live="polite"></div></section>`;

/** Everything the answers need. Only what this person may read already: the page asks for nothing special. */
async function load(people) {
  const must = Promise.all([api.listPermissions(), api.listRolePermissions(), api.getSettings(), loadOrg()]);
  const [[permissions, grants, settings, org], spaces, waiting] = await Promise.all([must,
    supabase.from('pm_projects').select('id, name, lead_id, subsystem_id, division_id').is('archived_at', null).order('name').then((r) => (r.error ? null : r.data)),
    supabase.from('requests').select('request_number, approval_plan').eq('status', 'Submitted').then((r) => (r.error ? null : r.data)),
  ]);
  const fields = requestFields(settings.form || {});
  // 200: a position with the tick gives what the E-board may do, so that is said as through the position
  const board = grants.filter((g) => g.role === 'eboard').flatMap((g) => auth.roles.filter((r) => r.in_eboard).map((r) => ({ ...g, role: r.key })));
  return { people: people.map((p) => ({ ...p, roles: shownRoles(p.roles || [], auth.roles), onBoard: (p.roles || []).includes('eboard') })), roles: auth.roles, permissions, grants: [...grants, ...board], org, spaces: spaces || [], seesAllSpaces: Boolean(spaces) && auth.can('projects.manage'), waiting,
    rules: (settings.workflow?.rules || []).map((r) => ({ ...r, text: ruleCondition(r, fields) })) };
}

/** What can be picked: abilities, people, roles. */
function choices() {
  return [
    ...abilities(data).map((a) => ({ kind: 'ability', id: a.id, name: a.can[0].toUpperCase() + a.can.slice(1), words: a.words, also: a.app, line: a.app })),
    ...data.people.map((p) => ({ kind: 'person', id: p.id, name: p.full_name || p.email, words: [], line: 'What this person can do' })),
    ...data.roles.filter((r) => !['guest', 'alumni'].includes(r.key)).map((r) => ({ kind: 'role', id: r.key, name: r.label, words: [], line: 'Role: who has it, and what it may do' })),
  ];
}
const matches = (q) => {
  const list = choices();
  const hits = findIn(list, q, (c) => ({ name: c.name, words: c.words, also: c.also }));
  return hits.slice(0, 8).map((h) => h.item);
};

addFinder('who', {
  rows: (q) => (!data ? [] : matches(q)).map((c) => ({ attrs: `data-kind="${c.kind}" data-id="${esc(c.id)}"`,
    html: `<b>${markWords(c.name, q)}</b>${c.kind === 'ability' ? `<em>${esc(c.line)}</em>` : `<span>${esc(c.line)}</span>`}` })),
  none: (q) => (data ? `Nothing here fits “${esc(q)}”. Try a simpler word, like buy, approve, budget, sponsors, events or evals, or a person's name.` : 'Loading who can do what…'),
  pick(row, box) {
    asked = { kind: row.dataset.kind, id: row.dataset.id };
    box.querySelector('input').value = row.querySelector('b').textContent;
    answer();
  },
});

const chip = (t) => `<span class="chip">${esc(t)}</span>`;
const card = (p) => `<li><a class="os-plink" href="${esc(personHref(p.id))}">${esc(p.name)}</a><span>${p.through.map(esc).join(' · ')}</span></li>`;
function peopleList(people) {
  const list = (some) => `<ul class="who-people">${some.map(card).join('')}</ul>`;
  return people.length <= MANY ? list(people)
    : `${list(people.slice(0, MANY))}<details class="who-more"><summary>Show all ${people.length}</summary>${list(people.slice(MANY))}</details>`;
}
const notesHtml = (notes) => (notes.length ? `<ul class="who-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '');

function abilityAnswer(id) {
  const a = abilities(data).find((x) => x.id === id);
  if (!a) return '';
  const { people, everyone, notes } = whoCan(data, a);
  const n = people.length;
  const links = [
    id === 'request.review' && auth.can('workflow.edit') && `<a href="${esc(appUrl('orders/#/settings/workflow'))}">Approval rules</a>`,
    a.depends === 'evals' && auth.can('evals.types') && `<a href="${esc(appUrl('evals/#/setup'))}">Eval types</a>`,
    a.custom === 'subsystems' && `<a href="${esc(appUrl('people/#/people'))}">Who is in which subsystem</a>`,
    '<a href="#/admin/roles" data-to-ticks>What each role may do</a>',
  ].filter(Boolean).join(' · ');
  return `<p class="who-head">${everyone ? `<strong>Everyone on the team</strong> (${n} people) can` : n ? `<strong>${n} ${n === 1 ? 'person' : 'people'}</strong> can` : '<strong>Nobody</strong> can'} ${esc(a.can)}.</p>
    ${everyone ? `<details class="who-more"><summary>Show all ${n}</summary>${`<ul class="who-people">${people.map(card).join('')}</ul>`}</details>` : peopleList(people)}
    ${notesHtml(notes)}<p class="who-links">${links}</p>`;
}

const abilityList = (groups) => `<dl class="who-groups">${groups.map((g) => `<div><dt>${esc(g.app)}</dt><dd><ul>${g.items.map((i) => `<li><button type="button" class="linklike" data-ask="${esc(i.id)}">${esc(i.can[0].toUpperCase() + i.can.slice(1))}</button>${i.through?.length ? ` <span>${i.through.map(esc).join(' · ')}</span>` : ''}</li>`).join('')}</ul></dd></div>`).join('')}</dl>`;
const teamPart = (team) => (team.length ? `<details class="who-more"><summary>And what everyone on the team can do (${team.length})</summary>${abilityList([{ app: 'Everyone', items: team.map((a) => ({ id: a.id, can: a.can })) }])}</details>` : '');

function personAnswer(id) {
  if (!data.people.some((p) => p.id === id)) return '';
  const w = whatCan(data, id);
  // With one role, its name after every line says nothing: say it once.
  const only = w.roles.length === 1 && w.groups.length ? w.roles[0] : null;
  const groups = w.groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, through: i.through.filter((t) => t !== only) })) }));
  return `<p class="who-head"><strong>${esc(w.person.name)}</strong> ${w.roles.map(chip).join(' ')}${only ? ` <span class="muted small">All through this role, unless it says otherwise.</span>` : ''}</p>
    ${w.groups.length ? abilityList(groups) : w.team.length ? '<p class="muted">Nothing beyond what everyone on the team can do.</p>' : ''}
    ${teamPart(w.team)}${notesHtml(w.notes)}`;
}

function roleAnswer(key) {
  const role = data.roles.find((r) => r.key === key);
  if (!role) return '';
  const people = data.people.filter((p) => (key === 'member' ? p.roles.some((r) => !['guest', 'alumni'].includes(r)) : key === 'eboard' ? p.onBoard : p.roles.includes(key)));
  // someone who only has this role, in no subsystem and named in no rule: what the role by itself gives
  const nobody = { id: 'role', full_name: role.label, roles: [key] };
  const w = whatCan({ ...data, people: [nobody], rules: [], waiting: [] }, 'role');
  return `<p class="who-head"><strong>${esc(role.label)}</strong>: ${people.length} ${people.length === 1 ? 'person has' : 'people have'} this role.</p>
    ${key === 'member' ? '' : peopleList(people.map((p) => ({ id: p.id, name: p.full_name || p.email, through: p.roles.filter((r) => r !== key && r !== 'member').map((r) => data.roles.find((x) => x.key === r)?.label || r) })))}
    ${w.groups.length ? abilityList(w.groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, through: [] })) }))) : '<p class="muted">By itself it gives nothing beyond what everyone on the team can do.</p>'}
    ${teamPart(w.team)}
    ${key === 'subsystem_lead' ? notesHtml(['In Workbench, a lead also runs the Space of each subsystem they lead.']) : key === 'ce' ? notesHtml(['In Workbench, a Chief Engineer also runs the Spaces of their own division.']) : ''}`;
}

function answer() {
  const box = host?.querySelector('#who-answer');
  if (!box || !data || !asked) return;
  box.innerHTML = { ability: abilityAnswer, person: personAnswer, role: roleAnswer }[asked.kind](asked.id);
}

/** Fill in the card once the page is drawn. `people`: api.listProfiles(), which the page has already. */
export async function startWhoCan(el, people) {
  host = el;
  data = null;
  el.querySelector('#who-can').addEventListener('click', (e) => {
    const ask = e.target.closest('[data-ask]');
    if (ask) {
      asked = { kind: 'ability', id: ask.dataset.ask };
      el.querySelector('[data-find-box="who"] input').value = ask.textContent;
      answer();
      el.querySelector('#who-answer').focus({ preventScroll: true });
    }
    if (e.target.closest('[data-to-ticks]')) {
      e.preventDefault();
      el.querySelector('#permissions')?.scrollIntoView();
    }
  });
  try {
    const got = await load(people);
    if (host !== el) return;   // another page, or drawn again
    data = got;
    if (document.activeElement?.closest?.('[data-find-box="who"]')) document.activeElement.dispatchEvent(new Event('input', { bubbles: true }));   // typed before it was ready
    answer();
  } catch (err) {
    if (host === el) el.querySelector('#who-answer').innerHTML = errorBox(err);
  }
}
