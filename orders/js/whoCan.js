/**
 * "Who can do this?": works out who may do something, and through which role or rule, and what one person may do.
 *
 * The same sums the database does (has_permission, approval_standing, pmx_leads_space…), on what the page may read anyway:
 * tests/whoCan.test.mjs asks both and compares. What can't be worked out here is said in `notes`, never guessed.
 * No page code: views/whoCanSearch.js draws it.
 *
 * data: { people: [{ id, full_name, email, roles }], roles: [{ key, label }], permissions: [{ key, label, description }],
 *         grants: [{ role, permission }], rules, waiting: [{ request_number, approval_plan }], org, spaces, seesAllSpaces }
 */
import { boardByHand, boardGrants, shownRoles } from '../../shared/positions.js';

/** 200: what the E-board gives is said as through the position it came with. people: with `board`, their row of it (api.listProfiles). */
export const throughPositions = ({ people, grants, roles }) => ({ roles, grants: [...grants, ...boardGrants(grants, roles)],
  people: people.map((p) => ({ ...p, roles: boardByHand(p) ? p.roles : shownRoles(p.roles, roles), onBoard: p.roles.includes('eboard') })) });

/** The words people would type for each permission, and how an answer reads: "3 people can approve requests". */
export const PERMISSION_WORDS = {
  'request.review': { app: 'Orders', can: 'approve requests', words: ['approve', 'approval', 'approver', 'sign off', 'say yes to an order', 'reject', 'deny', 'ask for changes', 'who approves'] },
  'request.order': { app: 'Orders', can: 'order parts and mark them received', words: ['buy', 'buy stuff', 'who buys stuff', 'purchase', 'place an order', 'order parts', 'pay', 'receive', 'mark as arrived', 'change the price', 'ordering'], notes: ['Whoever asked for something can mark it received too.'] },
  'settings.edit': { app: 'Orders', can: 'change the request form and team settings', words: ['change the form', 'request form', 'add a question', 'dropdowns', 'vendors list', 'team name', 'settings'] },
  'site.customize': { app: 'one.solar', can: 'change the logo, home screen, banner and lists', words: ['logo', 'colors', 'banner', 'announcement', 'home screen', 'add a link', 'columns', 'excel template', 'status names', 'appearance'] },
  'seasons.manage': { app: 'one.solar', can: 'start a new season and import old orders', words: ['new season', 'next year', 'end the season', 'import orders', 'archive', 'add a season'] },
  'workflow.edit': { app: 'Orders', can: 'change the approval rules', words: ['approval rules', 'who has to approve', 'approval limit', 'change who approves', 'rules'] },
  'finances.view': { app: 'Finances', can: 'see the money', also: ['finances.edit'], words: ['see finances', 'look at the budget', 'see the budget', 'money', 'spending', 'open finances', 'accounts', 'books'] },
  'finances.edit': { app: 'Finances', can: 'change the finances', words: ['edit finances', 'add a purchase', 'purchases', 'funding', 'money', 'reimburse', 'ledger', 'treasurer'] },
  'sponsors.view': { app: 'Sponsors', can: 'see sponsors', also: ['sponsors.edit'], words: ['see sponsors', 'open sponsors', 'sponsor list', 'donors'] },
  'sponsors.edit': { app: 'Sponsors', can: 'add and change sponsors', words: ['add sponsor', 'edit sponsor', 'new sponsor', 'move a sponsor', 'sponsor stages', 'donations', 'contact a company'] },
  'evals.templates': { app: 'Solar Evals', can: 'change the eval forms', words: ['eval form', 'rubric', 'eval questions', 'scores'] },
  'evals.write': { app: 'Solar Evals', can: 'fill out evals', words: ['write an eval', 'evaluate', 'evaluator', 'give feedback', 'review a member', 'grade'], depends: 'evals' },
  'evals.view': { app: 'Solar Evals', can: 'see finished evals', also: ['evals.all'], words: ['read evals', 'see evals', 'look at evaluations', 'eval results', 'eval summary'], depends: 'evals' },
  'evals.all': { app: 'Solar Evals', can: 'read every eval, drafts too', words: ['read all evals', 'eval drafts', 'troubleshoot evals'] },
  'evals.types': { app: 'Solar Evals', can: 'set up evals', words: ['set up evals', 'eval settings', 'new kind of eval', 'eval groups', 'eval emails'] },
  'evals.assign': { app: 'Solar Evals', can: 'choose who evaluates whom', words: ['assign evaluators', 'pick an evaluator', 'eval chart', 'change evaluator'] },
  'roles.edit': { app: 'People', can: 'change roles and what they may do', words: ['change permissions', 'edit roles', 'new role', 'give access', 'rename a role', 'permissions', 'tick boxes'] },
  'users.manage': { app: 'People', can: 'give people roles, and take people off the team', words: ['give a role', 'make someone treasurer', 'change someones role', 'remove someone', 'deactivate', 'graduated', 'kick out', 'promote', 'manage people', 'manage users'], depends: 'roles' },
  'people.accept': { app: 'People', can: 'accept new people', words: ['accept', 'let someone in', 'new member', 'approve a member', 'guests', 'join', 'sign ups'] },
  'people.subsystems': { app: 'People', can: 'put people in subsystems', words: ['change someones subsystem', 'move a person', 'add to a subsystem', 'assign a team', 'make someone a lead', 'pick a lead'], custom: 'subsystems' },
  'inventory.view': { app: 'Inventory', can: 'see the inventory', also: ['inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage'], words: ['see parts', 'look up a part', 'find parts', 'open inventory', 'stock'] },
  'inventory.use': { app: 'Inventory', can: 'take parts out of the inventory', also: ['inventory.manage'], words: ['take parts', 'use parts', 'check out', 'grab a part', 'use stock', 'put back'] },
  'inventory.receive': { app: 'Inventory', can: 'put deliveries into the inventory', also: ['inventory.manage'], words: ['add parts', 'deliveries', 'receive stock', 'move stock', 'put parts away', 'add an item'] },
  'inventory.count': { app: 'Inventory', can: 'count stock', also: ['inventory.manage'], words: ['count parts', 'stock take', 'counting', 'recount'] },
  'inventory.manage': { app: 'Inventory', can: 'run the inventory', words: ['edit parts', 'shelves', 'locations', 'approve a count', 'correct stock', 'import parts', 'manage inventory', 'delete a part'] },
  'projects.view': { app: 'Workbench', can: 'open Workbench', also: ['projects.create', 'projects.manage'], words: ['see projects', 'see tasks', 'open workbench', 'boards', 'timeline', 'work items'], depends: 'spaces' },
  'projects.create': { app: 'Workbench', can: 'start a new Space', also: ['projects.manage'], words: ['new project', 'new space', 'add a project', 'create a project', 'add a car', 'car cycle', 'templates'] },
  'projects.manage': { app: 'Workbench', can: 'change everything in every Space', words: ['manage projects', 'all spaces', 'private spaces', 'delete a space', 'any project'] },
  'projects.kinds': { app: 'Workbench', can: 'change the kinds of work', also: ['projects.manage'], words: ['work item types', 'task types', 'kinds of work', 'custom fields'] },
  'events.create': { app: 'Events', can: 'make events', orRole: 'admin', words: ['create an event', 'add an event', 'new meeting', 'schedule a meeting', 'poll', 'shifts', 'invite people', 'event categories', 'calendar'] },
  'events.attendance': { app: 'Events', can: 'see who came to events', orRole: 'admin', words: ['attendance', 'who came', 'who showed up', 'attendance stats', 'absences'] },
  'dates.manage': { app: 'Events', can: 'change every team date', words: ['team dates', 'yearly dates', 'deadlines', 'elections', 'team photo', 'reminders'] },
  'dates.own': { app: 'Events', can: 'keep the dates of their role', also: ['dates.manage'], words: ['team dates', 'dates of my role', 'yearly dates', 'my dates'] },
  'sgaa.edit': { app: 'Alumni', can: 'change the Alumni page', words: ['alumni page', 'alumni news', 'what the team needs', 'post an update'] },
  'sgaa.messages': { app: 'Alumni', can: 'read messages from alumni', words: ['alumni messages', 'messages from alumni', 'alumni contact'], notes: ['Someone alumni can contact always sees the messages sent to them.'] },
  'sgaa.alumni': { app: 'Alumni', can: 'approve alumni', words: ['approve an alum', 'accept alumni', 'alumni sign ups', 'graduates'] },
  'site.admin': { app: 'one.solar', can: 'choose the team\'s emails and see errors', words: ['stop emails', 'notifications', 'turn off emails', 'errors', 'diagnostics', 'ai access', 'sharepoint', 'problem reports', 'run the site'] },
};

/** Abilities that aren't one permission: a role, a rule, or something each person has. */
const EXTRA = [
  { id: 'budget', app: 'Finances', can: 'change the budget', needs: [['finances.view', 'finances.edit'], ['request.order', 'workflow.edit']], words: ['edit budget', 'budget', 'move money', 'raise a budget', 'budget lines', 'set a budget', 'who controls the money'] },
  { id: 'purchases', app: 'Finances', can: 'record a purchase', needs: [['finances.edit', 'request.order']], words: ['add a purchase', 'log a purchase', 'enter a receipt', 'budget line of a request'] },
  { id: 'divisions', app: 'People', can: 'add and rename subsystems', needs: [['settings.edit', 'inventory.manage']], words: ['rename a subsystem', 'new subsystem', 'divisions', 'add a division', 'archive a subsystem', 'subsystem names'] },
  { id: 'make-admin', app: 'People', can: 'make someone an Admin', role: 'admin', words: ['give admin', 'admin access', 'take away admin', 'new admin', 'change an admin'] },
  { id: 'delete-account', app: 'People', can: 'delete an account for good', role: 'admin', words: ['delete a user', 'delete someone', 'erase an account'] },
  { id: 'sign-up', app: 'People', can: 'choose who may sign up', role: 'admin', needs: [['settings.edit']], words: ['email domains', 'gmail sign up', 'who can make an account', 'open sign ups'] },
  { id: 'vendor-logo', app: 'Orders', can: 'change a vendor\'s logo', role: 'admin', needs: [['request.order']], words: ['vendor logo', 'company logo', 'logos and icons', 'pictures of vendors'], notes: ['A sponsor\'s logo: whoever may edit sponsors. A funding source\'s: whoever may edit Finances. The list of all of them is for Admins.'] },
  { id: 'admins', app: 'People', can: 'do everything (Admins)', role: 'admin', words: ['admin', 'who has admin', 'administrator', 'admins', 'in charge of the site'] },
  { id: 'leads', app: 'Workbench', can: 'run a subsystem\'s Space', custom: 'spaces', words: ['subsystem lead', 'who leads', 'lead', 'leads', 'run a project', 'project lead', 'space settings', 'chief engineer', 'edit tasks', 'change a board', 'approve work'] },
  { id: 'ask', app: 'Orders', can: 'ask for parts', everyone: true, words: ['make a request', 'submit a request', 'request parts', 'order something', 'new request', 'see requests', 'export', 'search the archive'] },
  { id: 'fix-request', app: 'Orders', can: 'fix the wording of a request', needs: [['request.review', 'request.order']], words: ['edit a request', 'change a request', 'correct a request'], notes: ['The person who made a request can change it too, until it is approved.'] },
  { id: 'connect-ai', app: 'one.solar', can: 'connect their own AI', everyone: true, words: ['chatgpt', 'claude', 'ai', 'use ai'], notes: ['Only while it is turned on in AI access. An AI never gets more than its person has.'] },
  { id: 'run-event', app: 'Events', can: 'change one event', role: 'admin', words: ['edit an event', 'run check in', 'cancel an event', 'host', 'cohost'], notes: ['Its host and co-hosts can too. Who they are differs from event to event, so open the event to see them.'] },
];

const ON_TEAM = (p) => p.roles.some((r) => !['guest', 'alumni'].includes(r));
const nameOf = (p) => p.full_name || p.email;

/** Everything that can be asked: one entry per permission in the database (also ones added later), then the others. */
export function abilities(data) {
  return [
    ...data.permissions.map((p) => {
      const w = PERMISSION_WORDS[p.key];
      return w ? { id: p.key, needs: w.custom ? null : [[p.key, ...(w.also || [])]], ...w, words: [...w.words, p.label] }
        : { id: p.key, app: 'Other', can: p.label.toLowerCase(), needs: [[p.key]], words: [p.label, p.description] };
    }),
    ...EXTRA,
  ];
}

/** The roles through which this person has one of these permissions: labels, "Member" for what everyone on the team may do. */
function through(data, person, perms) {
  const gives = (role) => data.grants.some((g) => g.role === role && perms.includes(g.permission));
  const label = (key) => data.roles.find((r) => r.key === key)?.label || key;
  const out = person.roles.filter(gives).map(label);
  // Whoever is on the team has what a Member has, whatever their role (has_permission does the same).
  if (ON_TEAM(person) && gives('member') && !out.includes(label('member'))) out.push(label('member'));
  return out;
}

const spaceHelp = {
  /** Who leads a Space, and why (the database's pmx_leads_space). */
  leads(data, space) {
    const sub = space.subsystem_id && data.org.subs.find((s) => s.id === space.subsystem_id);
    const division = sub ? sub.division_id : space.division_id;
    const places = (p) => data.org.byUser.get(p.id) || [];
    return data.people.filter(ON_TEAM).flatMap((p) => {
      const why = [
        space.lead_id === p.id && 'picked as its lead',
        space.subsystem_id && p.roles.includes('subsystem_lead') && places(p).some((r) => r.leads && r.subsystem_id === space.subsystem_id) && 'leads the subsystem',
        division && p.roles.includes('ce') && places(p).some((r) => r.division_id === division) && 'Chief Engineer of the division',
      ].filter(Boolean);
      return why.length ? [{ person: p, why }] : [];
    });
  },
};

/**
 * Who can do it: { people: [{ id, name, through: [text] }], everyone: true when it's the whole team, notes: [text], link }.
 * notes also say what this page can't work out.
 */
export function whoCan(data, ability) {
  const team = data.people.filter(ON_TEAM);
  const row = (p, why) => ({ id: p.id, name: nameOf(p), through: why });
  const notes = [...(ability.notes || [])];
  let people;

  if (ability.everyone) people = team.map((p) => row(p, ['Everyone on the team']));
  else if (ability.role) {
    people = data.people.filter((p) => p.roles.includes(ability.role) && (ability.needs || []).every((any) => through(data, p, any).length))
      .map((p) => row(p, [data.roles.find((r) => r.key === ability.role)?.label || ability.role]));
  } else if (ability.custom === 'spaces') {
    const why = new Map();
    const add = (p, text) => why.set(p.id, [...(why.get(p.id) || []), text]);
    for (const p of data.people) if (through(data, p, ['projects.manage']).length) add(p, `Every Space: ${through(data, p, ['projects.manage']).join(', ')}`);
    for (const s of data.spaces || []) for (const l of spaceHelp.leads(data, s)) if (typeof why.get(l.person.id)?.[0] !== 'string') add(l.person, [l.why.join(', '), s.name]);
    // "Battery, Motor: Chief Engineer of the division", not the same reason after every Space
    const said = (list) => [...list.reduce((m, x) => (typeof x === 'string' ? m.set(x, null) : m.set(x[0], [...(m.get(x[0]) || []), x[1]])), new Map())].map(([reason, names]) => (names ? `${names.join(', ')}: ${reason}` : reason));
    people = data.people.filter((p) => why.has(p.id)).map((p) => row(p, said(why.get(p.id))));
    notes.push('A Space can also have people added by name. They are in its Settings, under People.');
    if (!data.seesAllSpaces) notes.push('Private Spaces you\'re not in aren\'t counted: this page can\'t see them.');
  } else if (ability.custom === 'subsystems') {
    people = data.people.flatMap((p) => {
      const all = through(data, p, ['users.manage']);
      const own = through(data, p, ['people.subsystems']);
      const divisions = [...new Set((data.org.byUser.get(p.id) || []).map((r) => r.division_id))].map((id) => data.org.divs.find((d) => d.id === id)?.name).filter(Boolean);
      if (all.length) return [row(p, [`Every division: ${all.join(', ')}`])];
      return own.length && divisions.length ? [row(p, [`Only in ${divisions.join(', ')}: ${own.join(', ')}`])] : [];
    });
    notes.push('Everyone can change their own. Only someone with the Subsystem Lead role can be made a lead.');
  } else {
    people = data.people.flatMap((p) => {
      const each = ability.needs.map((any) => through(data, p, any));
      if (ability.orRole && p.roles.includes(ability.orRole)) each[0].push(data.roles.find((r) => r.key === ability.orRole)?.label || ability.orRole);
      return each.every((t) => t.length) ? [row(p, [...new Set(each.flat())])] : [];
    });
  }

  const extra = ability.id === 'request.review' ? approving(data, people) : null;
  if (extra) ({ people } = extra, notes.push(...extra.notes));
  if (ability.depends === 'evals') {
    notes.push(ability.id === 'evals.write'
      ? 'Each kind of eval can choose its own evaluators, so others may write one and some of these may not. This page can\'t work that out for one eval: see Eval types.'
      : 'Each kind of eval says who sees it and when. The person it\'s about and its evaluator see theirs too. This page can\'t work that out for one eval: see Eval types.');
  }
  if (ability.depends === 'roles') notes.push('Only an Admin can give or take the Admin role and other roles that manage people, roles or approval rules. Nobody else can give a role that may do more than they can themselves.');
  if (ability.depends === 'spaces') notes.push('What they may change differs from Space to Space. Look for "run a subsystem\'s Space".');
  const everyone = team.length > 5 && team.every((p) => people.some((x) => x.id === p.id));
  return { people, everyone, notes };
}

const amount = (x) => /^\d*\.?\d+$/.test(String(x ?? ''));
/** A rule with no condition fits every request (rule_matches). */
const fitsAll = (when) => !when || typeof when !== 'object' || (!when.field && !(amount(when.minTotal) && Number(when.minTotal) > 0) && !amount(when.maxTotal));

/** Approving isn't only a permission: approval rules can name people, and a request keeps the rule it was sent with. */
function approving(data, holders) {
  const notes = [];
  const here = (id) => data.people.find((p) => p.id === id && ON_TEAM(p));
  let people = holders;
  const on = [];   // the rules that can still decide something: none after one that fits every request
  for (const r of (data.rules || []).filter((x) => !x.disabled)) {
    on.push(r);
    if (fitsAll(r.when)) break;
  }
  const last = on[on.length - 1];
  const picks = (r) => (r.then?.type === 'people' ? r.then.people || [] : []).filter(here);
  if (last && fitsAll(last.when) && on.every((r) => r.then?.type === 'auto' || picks(r).length)) {
    if (people.length) notes.push('Every request fits a rule, so the people whose role lets them approve aren\'t asked.');
    people = [];
  } else if (!people.length) {   // approval_fallback(): nobody has the permission, so Admins do it
    people = data.people.filter((p) => p.roles.includes('admin')).map((p) => ({ id: p.id, name: nameOf(p), through: ['Admin, because no role may approve'] }));
  }
  const byId = new Map(people.map((p) => [p.id, { ...p, through: [...p.through] }]));
  const add = (id, text) => {
    const p = here(id);
    if (!p) return;
    if (!byId.has(id)) byId.set(id, { id, name: nameOf(p), through: [] });
    if (!byId.get(id).through.includes(text)) byId.get(id).through.push(text);
  };
  const stepIn = data.people.filter((p) => through(data, p, ['workflow.edit']).length);
  const names = (ids) => ids.map((id) => nameOf(here(id)));
  on.forEach((r, i) => {
    const title = `“${r.name || `Rule ${i + 1}`}”`;
    if (r.then?.type === 'auto') return notes.push(`Rule ${title}: approved by itself, nobody has to.${r.text ? ` ${r.text}.` : ''}`);
    const picked = picks(r);
    if (!picked.length) return r.then?.type === 'people' ? notes.push(`Rule ${title} names nobody who is on the team now, so it works like having no rule.`) : null;
    picked.forEach((id) => add(id, `Rule ${title}`));
    const all = r.then.needAll === true && picked.length > 1;
    if (!all) stepIn.forEach((p) => add(p.id, 'May approve in place of a rule'));
    notes.push(`Rule ${title}: ${r.text ? `${r.text}. ` : ''}Only ${names(picked).join(all ? ' and ' : ' or ')} can approve${all ? ' (all of them have to)' : ''}${stepIn.length ? `, or ${all ? 'someone who changes the rules can turn it down' : 'someone who may change the rules'}` : ''}.`);
  });
  if (!on.length) notes.push('No approval rules are set: any one of these people can approve any request.');
  else if (on.some((r) => r.then?.type === 'people')) notes.push('The first rule that fits a request decides. Requests no rule fits can be approved by anyone here who has it through their role.');
  // Sent before a rule changed: that request still waits for the people it was sent to.
  for (const w of data.waiting || []) {
    if (w.approval_plan?.type !== 'people') continue;
    for (const id of w.approval_plan.people || []) if (here(id) && !byId.has(id)) add(id, `Only ${w.request_number}, sent under an earlier rule`);
  }
  if (data.waiting === null) notes.push('Requests already waiting may still need the people an earlier rule named. Those couldn\'t be loaded.');
  return { people: [...byId.values()], notes };
}

/** What one person can do, in plain groups: { roles, groups: [{ app, items: [{ id, can, through }] }], team: [abilities everyone has], notes }. */
export function whatCan(data, id) {
  const person = data.people.find((p) => p.id === id);
  const label = (k) => data.roles.find((r) => r.key === k)?.label || k;
  const groups = new Map();
  const team = [];
  for (const a of abilities(data)) {
    if (a.id === 'admins') continue;
    const mine = whoCan(data, a).people.find((p) => p.id === id);
    if (!mine) continue;
    const everyones = a.everyone || (mine.through.length === 1 && mine.through[0] === label('member'));
    if (everyones) team.push(a);
    else groups.set(a.app, [...(groups.get(a.app) || []), { id: a.id, can: a.can, through: mine.through.filter((t) => t !== label('member')) }]);
  }
  const notes = [];
  if (!person.roles.some((r) => !['guest', 'alumni'].includes(r))) {
    notes.push(person.roles.includes('alumni') ? 'Not on the team any more, so nothing of the team\'s. Alumni can use the Alumni page.' : 'Not accepted yet, so only the public tools.');
  } else notes.push('Also theirs, but different from one to the next, so not listed: their own requests, events they host, evals they write or are in, and roles inside single Spaces.');
  return { person: { id, name: nameOf(person) }, roles: person.roles.filter((r) => r !== 'member' || person.roles.length === 1).map(label), groups: [...groups].map(([app, items]) => ({ app, items })), team, notes };
}
