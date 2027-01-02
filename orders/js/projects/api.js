/**
 * Projects' data access (migration 051). Reads come straight from the pm_ tables (row-level security shows each
 * person only the projects they can see) or from pm_search; every change is a database function that checks
 * the person's project role and the project's own configuration.
 */
import { supabase } from '../supabase.js';
import { allPages } from '../api.js';
import { postOnce } from '../once.js';
import { spaceWords } from './core.js';

function toError(e) {
  const err = new Error(spaceWords(e.message) || 'Something went wrong.');
  err.code = e.code || '';
  err.conflict = e.code === 'OS409';   // someone else changed it first
  err.duplicate = e.code === 'OS412';
  err.needs = null;                    // OS428: what's missing (field keys, or the statuses to map)
  if (e.code === 'OS428') {
    try {
      err.needs = JSON.parse(e.details);
    } catch {
      err.needs = [];
    }
  }
  err.details = [];
  const [, space, level] = /^access:([0-9a-f-]{36}):(works|runs)$/.exec(e.hint || '') || [];
  err.access = space ? `${level}:${space}` : null;   // 159: they could ask for this (views/projects/access.js)
  return err;
}
function unwrap({ data, error }) {
  if (error) throw toError(error);
  return data;
}
const rows = async (build) => unwrap(await allPages(build));
/** The rows for a long list of ids, asked for 150 at a time (an address can only be so long), side by side. */
const inParts = async (ids, build) => (await Promise.all(Array.from({ length: Math.ceil(ids.length / 150) }, (_, n) => rows(() => build(ids.slice(n * 150, (n + 1) * 150)).order('id'))))).flat();
const call = async (fn, args) => unwrap(await supabase.rpc(fn, args));
const sayWhat = (page, q) => (page.items.forEach((i) => i.found && (i.found.q = q.trim())), page);
/** 074: { cars: filter } (the car cycles chosen at the top, cycles.js carFilter) added to the search's filter. */
const only = ({ cars, ...p }) => (!cars ? p : { ...p, filter: { all: [...(p.filter ? [p.filter] : []), cars] } });
const of = (table, projectId, order = 'id') => rows(() => supabase.from(table).select('*').eq('project_id', projectId).order(order).order('id'));
const onCar = (p) => (p.program_id === undefined && !p.parent_id && pm.newCar ? { ...p, program_id: pm.newCar } : p);

export const pm = {
  // ---- reading ----
  projects: () => rows(() => supabase.from('pm_projects').select('*').order('name').order('id')),
  programs: () => rows(() => supabase.from('pm_programs').select('*').order('sort').order('name').order('id')),
  myCaps: () => call('pm_my_caps'),
  /** Where I am on the team (056): my divisions and subsystems, my main one first. Empty before 056 or for guests. */
  myOrg: async (userId) => (userId ? unwrap(await supabase.from('person_org').select('division_id, subsystem_id, main, leads').eq('user_id', userId).order('main', { ascending: false })) : []),
  /** Who is in which division and subsystem, and who leads it (056, 115). Everybody on the team can read it. */
  peopleOrg: () => rows(() => supabase.from('person_org').select('user_id, division_id, subsystem_id, main, leads').order('user_id').order('division_id')),
  prefs: () => rows(() => supabase.from('pm_prefs').select('*').order('user_id')),
  templates: async () => unwrap(await supabase.from('pm_templates').select('id, name, description, suggest:config->suggest, version, created_by, updated_at, archived_at').is('archived_at', null).order('name')),
  template: async (id) => unwrap(await supabase.from('pm_templates').select('*').eq('id', id).maybeSingle()),
  divisions: () => rows(() => supabase.from('org_divisions').select('*').order('sort').order('name').order('id')),
  /** The 3D car for the first page (140): { path, parts }, or null. */
  carModel: () => call('pm_car_model'),
  subsystems: () => rows(() => supabase.from('org_subsystems').select('*').order('sort').order('name').order('id')),

  /** Everything that says how a project works. */
  async config(projectId) {
    const [roles, members, workflows, statuses, transitions, types, fields, layouts, sprints, views, automations, builders] = await Promise.all([
      of('pm_roles', projectId, 'sort'), rows(() => supabase.from('pm_members').select('*').eq('project_id', projectId).order('user_id')),
      of('pm_workflows', projectId, 'created_at'), of('pm_statuses', projectId, 'sort'), of('pm_transitions', projectId, 'sort'), of('pm_types', projectId, 'sort'),
      of('pm_fields', projectId, 'sort'), of('pm_layouts', projectId), of('pm_sprints', projectId, 'created_at'), of('pm_views', projectId, 'name'),
      of('pm_automations', projectId, 'created_at'), rows(() => supabase.from('pm_builders').select('*').eq('project_id', projectId).order('added_at').order('user_id')),
    ]);
    return { roles, members, workflows, statuses, transitions, types, fields, layouts, sprints, views, automations, builders };
  },
  /** Statuses and types of several projects at once (cross-project boards and timelines). */
  async shapes(projectIds) {
    if (!projectIds.length) return { statuses: [], types: [], transitions: [], fields: [], layouts: [], roles: [], builders: [] };
    const get = (t) => rows(() => supabase.from(t).select('*').in('project_id', projectIds).order('id'));
    const [statuses, types, transitions, fields, layouts, roles, builders] = await Promise.all([get('pm_statuses'), get('pm_types'), get('pm_transitions'), get('pm_fields'), get('pm_layouts'),
      rows(() => supabase.from('pm_roles').select('*').in('project_id', projectIds).in('key', ['contributor', 'manager', 'builder']).order('id')),   // the levels a move can be limited to
      rows(() => supabase.from('pm_builders').select('*').in('project_id', projectIds).order('type_id').order('user_id'))]);
    return { statuses, types, transitions, fields, layouts, roles, builders };
  },
  /** { total, items }; with `q`, an item found by what's written in it says where: found { in, text, q } (139). */
  search: async (p) => sayWhat(await call('pm_search', { p: only(p) }), p.q),
  /** Every item matching a filter, a page at a time, up to `max` (boards, timelines, calendars). */
  async searchAll(p, max = 3000) {
    const items = [];
    let total = 0;
    for (let offset = 0; offset < max; offset += 1000) {
      const page = sayWhat(await call('pm_search', { p: { ...only(p), limit: 1000, offset } }), p.q);
      total = page.total;
      items.push(...page.items);
      if (items.length >= total || !page.items.length) break;
    }
    return { items, total };
  },
  /** An item by its name (BAT-24), also by a name it had before it moved projects. */
  async itemByKey(key) {
    const hit = unwrap(await supabase.from('pm_items').select('*').eq('key', key).maybeSingle());
    if (hit) return hit;
    const alias = unwrap(await supabase.from('pm_item_aliases').select('item_id').eq('key', key).maybeSingle());
    return alias ? unwrap(await supabase.from('pm_items').select('*').eq('id', alias.item_id).maybeSingle()) : null;
  },
  itemsByIds: async (ids) => (ids.length ? unwrap(await supabase.from('pm_items').select('id, key, title, project_id, status_id, category, owner_id, start_date, due_date, type_id, completed_at, actual_start, estimate_hours').in('id', ids)) : []),
  typesOf: (ids) => inParts(ids, (some) => supabase.from('pm_types').select('id, level, is_milestone').in('id', some)),
  /** What these items wait on, for a board: Map(item → titles of the unfinished ones, '' for one I can't see). known: items the page has already. */
  async waitsOn(ids, known = []) {
    const [deps, titles] = [await inParts(ids, (some) => supabase.from('pm_deps').select('from_item, to_item').in('to_item', some).order('created_at')), new Map(known.map((i) => [i.id, i]))];
    for (const i of await inParts([...new Set(deps.map((d) => d.from_item))].filter((id) => !titles.has(id)), (some) => supabase.from('pm_items').select('id, title, category, archived_at').in('id', some))) titles.set(i.id, i);
    const waits = new Map();
    for (const d of deps) {
      const from = titles.get(d.from_item);
      if (!from || (from.category !== 'done' && !from.archived_at)) waits.set(d.to_item, [...(waits.get(d.to_item) || []), from?.title || '']);
    }
    return waits;
  },
  /** The first picture of each of these items that says what it is: Map(item → path). Not one from a comment or from "Done means". */
  async firstPictures(ids, max) {
    const all = (await inParts(ids, (some) => supabase.from('attachments').select('pm_item_id, path, picture, size').in('pm_item_id', some).ilike('mime', 'image/%').not('path', 'is', null).order('created_at')))
      .filter((a) => !(a.size > max));
    const texts = new Map((await inParts([...new Set(all.filter((a) => a.picture).map((a) => a.pm_item_id))], (some) => supabase.from('pm_items').select('id, description').in('id', some))).map((i) => [i.id, i.description || '']));
    const first = new Map();
    for (const a of all) {
      const at = a.picture ? (texts.get(a.pm_item_id) || '').indexOf(a.picture) : 1e9;   // the text's own pictures first, in the text's order
      if (at >= 0 && !(first.get(a.pm_item_id)?.at <= at)) first.set(a.pm_item_id, { at, path: a.path });
    }
    return new Map([...first].map(([id, x]) => [id, x.path]));
  },
  /** Everything shown on an item's page. */
  async itemExtras(id) {
    const by = (t, order = 'id', asc = true) => supabase.from(t).select('*').eq('item_id', id).order(order, { ascending: asc });
    const hidden = call('pm_hidden_refs', { p_item: id }).catch(() => []);   // 099: linked records this person can't open: [{ id, kind }]
    const [people, checklist, comments, events, depsIn, depsOut, approvals, links, refs, children] = await Promise.all([
      by('pm_people', 'user_id'), by('pm_checklist', 'sort'), by('pm_comments', 'created_at'), by('pm_events', 'id', false).limit(200),
      supabase.from('pm_deps').select('*').eq('to_item', id).order('created_at'), supabase.from('pm_deps').select('*').eq('from_item', id).order('created_at'),
      by('pm_approvals', 'requested_at', false).limit(20), by('pm_resource_links', 'added_at'), by('pm_refs', 'created_at'),
      supabase.from('pm_items').select('id, key, title, status_id, category, owner_id, type_id, due_date').eq('parent_id', id).is('archived_at', null).order('rank'),
    ].map(async (q) => unwrap(await q)));
    const resources = links.length ? unwrap(await supabase.from('pm_resources').select('*').in('id', links.map((l) => l.resource_id))) : [];
    return { people, checklist, comments, events, depsIn, depsOut, approvals, links, resources, refs, hiddenRefs: (await hidden) || [], children };
  },
  /** Dependencies with either end in these projects. */
  async deps(projectIds) {
    if (!projectIds.length) return [];
    const [a, b] = await Promise.all(['from_project', 'to_project'].map((col) => rows(() => supabase.from('pm_deps').select('*').in(col, projectIds).order('id'))));
    return [...new Map([...a, ...b].map((d) => [d.id, d])).values()];
  },
  events: async ({ projectIds, since, kinds, limit = 300 }) => {
    let q = supabase.from('pm_events').select('*');
    if (projectIds) q = q.in('project_id', projectIds);
    if (since) q = q.gte('created_at', since);
    if (kinds) q = q.in('kind', kinds);
    return unwrap(await q.order('id', { ascending: false }).limit(limit));
  },
  approvals: async () => unwrap(await supabase.from('pm_approvals').select('*').eq('status', 'pending').order('requested_at')),
  resources: (projectId) => of('pm_resources', projectId, 'title'),
  resourceLinks: (projectId) => of('pm_resource_links', projectId, 'added_at'),
  baselines: (projectId) => of('pm_baselines', projectId, 'created_at'),
  scenarios: (projectId) => of('pm_scenarios', projectId, 'created_at'),
  calendarEvents: async (projectIds) => (projectIds.length ? rows(() => supabase.from('pm_calendar_events').select('*').in('project_id', projectIds).order('starts_on').order('id')) : []),
  views: async () => unwrap(await supabase.from('pm_views').select('*').order('name').limit(500)),
  workflowVersions: async (workflowId) => unwrap(await supabase.from('pm_workflow_versions').select('*').eq('workflow_id', workflowId).order('version', { ascending: false }).limit(30)),
  automationRuns: async (projectId) => unwrap(await supabase.from('pm_automation_runs').select('*').eq('project_id', projectId).order('id', { ascending: false }).limit(100)),
  /** 101: how many items each filter finds: { key: number }. `filters`: { key: filter }, all with the same Space and cars. */
  counts: ({ project = null, cars = null, filters }) => call('pm_counts', { p_project: project, p_filters: Object.fromEntries(Object.entries(filters).map(([k, filter]) => [k, only({ filter, cars }).filter])) }),
  /** 101: Space updates: one Space's, newest first; the newest of every Space ({ id: update }); posting one. */
  spaceUpdates: async (projectId) => unwrap(await supabase.from('pm_space_updates').select('*').eq('project_id', projectId).order('created_at', { ascending: false }).limit(200)),
  latestUpdates: () => call('pm_latest_updates'),
  postSpaceUpdate: (projectId, health, body) => call('pm_post_space_update', { p_project: projectId, p_health: health, p_body: body }),
  /** What a List shows under each title: { orders: [{ item_id, ref_id }], files: Map(item id → how many) }. Orders I can't open are left out (099). */
  async itemLinks(ids) {
    if (!ids.length) return { orders: [], files: new Map() };
    const [orders, links] = await Promise.all([
      supabase.from('pm_refs').select('item_id, ref_id').eq('kind', 'order').in('item_id', ids).order('created_at').then(unwrap),
      supabase.from('pm_resource_links').select('item_id').in('item_id', ids).limit(1000).then(unwrap)]);
    const files = new Map();
    for (const l of links) files.set(l.item_id, (files.get(l.item_id) || 0) + 1);
    return { orders, files };
  },
  rollup: () => call('pm_rollup'),
  /** 060: the Orders requests linked to this project's items, with totals. */
  /** 097: everything the Space's subsystem ordered this season (null: the Space isn't a subsystem's). */
  subsystemSpend: (projectId) => call('pm_subsystem_spend', { p_project: projectId }),
  projectSpend: (projectId) => call('pm_project_spend', { p_project: projectId }),
  // other one.solar apps: linked records are described through the link registry (../related.js, 068)
  inventoryByIds: async (ids) => {
    if (!ids.length) return [];
    const res = await supabase.rpc('inventory_overview');
    return res.error ? [] : (res.data.items || []).filter((i) => ids.includes(i.id));
  },

  // ---- projects and their configuration ----
  saveProgram: (id, p) => call('pm_save_program', { p_id: id, p }),
  /** 063: the team's kinds of work (one list for every project), how much each is used, and changing it (leads). */
  kinds: () => rows(() => supabase.from('pm_kinds').select('*').order('level').order('sort').order('name')),
  kindUsage: () => call('pm_kind_usage', {}),
  saveKind: (id, p) => call('pm_save_kind', { p_id: id, p }),
  saveProject: (id, p) => call('pm_save_project', { p_id: id, p }),
  /** 159: { people: [{ id, level: runs|works|sees, why: [lead|subsystem_lead|ce|subsystem|added], role_id }], waiting: [{ id, user, level, note, at }] } */
  spacePeople: (projectId) => call('pm_space_people', { p_project: projectId }),
  /** Who is asked for access here, and whether I'm already waiting. */
  myAccess: (projectId) => call('pm_my_access', { p_project: projectId }),
  askAccess: (space, level, note) => call('pm_ask_access', { p_space: space, p_level: level, p_note: note }),
  answerAccess: (id, yes) => call('pm_answer_access', { p_id: id, p_yes: yes }),
  setMember: (projectId, userId, roleId) => call('pm_set_member', { p_project: projectId, p_user: userId, p_role: roleId }),
  /** 148: a making Space: who builds a process, and one more process ({ name, icon, color, copy_from }). */
  setBuilder: (typeId, userId, on) => call('pm_set_builder', { p_type: typeId, p_user: userId, p_on: on }),
  addProcess: (projectId, p) => call('pm_add_process', { p_project: projectId, p }),
  /** 148: what a process asks for, all at once; file and picture answers. */
  saveQuestions: (typeId, p) => call('pm_save_questions', { p_type: typeId, p }),
  addFile: (itemId, field, path, file, label, width) => call('pm_add_file', { p_item: itemId, p_field: field, p_path: path, p_file_name: file.name, p_size: file.size, p_mime: file.type || '', p_label: label, p_width: width }),
  async removePicture({ id }) {
    const path = await call('pm_remove_picture', { p_id: id });
    if (path) await supabase.storage.from('attachments').remove([path]);
  },
  setPicture: (id, p) => call('pm_set_picture', { p_id: id, p }),
  saveType: (projectId, id, p) => call('pm_save_type', { p_project: projectId, p_id: id, p }),
  saveWorkflow: (projectId, id, p) => call('pm_save_workflow', { p_project: projectId, p_id: id, p }),
  saveField: (projectId, id, p) => call('pm_save_field', { p_project: projectId, p_id: id, p }),
  saveLayout: (projectId, p) => call('pm_save_layout', { p_project: projectId, p }),
  saveTemplate: (id, p) => call('pm_save_template', { p_id: id, p }),
  exportConfig: (projectId, items = false) => call('pm_export_config', { p_project: projectId, p_items: items }),
  applyConfig: (projectId, p) => call('pm_apply_config', { p_project: projectId, p }),
  saveAutomation: (projectId, id, p) => call('pm_save_automation', { p_project: projectId, p_id: id, p }),
  deleteAutomation: (id) => call('pm_delete_automation', { p_id: id }),
  testAutomation: (projectId, p) => call('pm_test_automation', { p_project: projectId, p }),
  runScheduled: () => call('pm_run_scheduled'),

  // ---- items ----
  /** 074: new work is for the car chosen at the top (newCar, set by kit.js loadBase) unless it says, or has a parent (whose car it gets). */
  newCar: null,
  createItem: (op, p) => call('pm_create_item', { p_op: op, p: onCar(p) }),
  /** The same, and it goes under What we agreed of an event (views/events/agreed.js). */
  agreeWork: (op, eventId, p) => call('ev_agree_work', { p_op: op, p_event: eventId, p: onCar(p) }),
  updateItem: (id, version, p) => call('pm_update_item', { p_id: id, p_version: version, p }),
  /** For Undo after a change to several items: what they have now. `under`: with everything below them. */
  async asTheyAre(ids, under = false) {
    const all = new Map();
    for (let next = [...new Set(ids)], by = 'id'; next.length; by = 'parent_id') {
      const found = [];
      for (let n = 0; n < next.length; n += 100) {
        const part = next.slice(n, n + 100);
        found.push(...await rows(() => supabase.from('pm_items').select('id, key, version, parent_id, archived_at, priority, owner_id, start_date, due_date, sprint_id, labels').in(by, part).order('id')));
      }
      next = found.filter((r) => !all.has(r.id)).map((r) => r.id);
      found.forEach((r) => all.set(r.id, r));
      if (!under) break;
    }
    return [...all.values()];
  },
  bulkUpdate: (ids, p) => call('pm_bulk_update', { p_ids: ids, p }),
  archiveItem: (id, archived) => call('pm_archive_item', { p_id: id, p_archived: archived }),
  /** 092: archived items (the ones archived, not those under them), newest first: { total, items } */
  archived: (p) => call('pm_archived', { p }),
  /** 073; 083 keeps a copy for 90 days (Recently deleted). dryRun only counts what would go (the item and everything under it). */
  deleteItem: (id, dryRun = false) => call('pm_delete_item', { p_id: id, p_dry_run: dryRun }),
  moveItem: (id, p) => call('pm_move_item', { p_id: id, p }),
  transition: (id, transitionId, p = {}) => call('pm_transition', { p_id: id, p_transition: transitionId, p }),
  decideApproval: (id, approve, note) => call('pm_decide_approval', { p_id: id, p_approve: approve, p_note: note }),
  accept: (id, accepted) => call('pm_accept', { p_id: id, p_accepted: accepted }),
  acceptDone: (id, transitionId, p) => call('pm_accept_done', { p_item: id, p_transition: transitionId, p }),
  /** Sent again after a lost connection it's still posted once (once.js). */
  comment: (itemId, body, mentions) => postOnce(`item:${itemId}:comment`, 'item_comment', { item: itemId, body, mentions },
    () => call('pm_comment', { p_item: itemId, p_body: body, p_mentions: mentions }))
    .catch((err) => { err.message = spaceWords(err.message); throw err; }),
  /** 139: pin a comment to the top of its item, or unpin it. */
  pinComment: (id, on) => call('pm_pin_comment', { p_id: id, p_on: on }),
  /** 139: a folder path next to the item's files (text only), and a name for a file, link or path. */
  addPath: (itemId, path, label = '') => call('pm_add_path', { p_item: itemId, p_path: path, p_label: label }),
  nameFile: (id, label) => call('pm_name_file', { p_id: id, p_label: label }),
  editComment: (id, body) => call('pm_edit_comment', { p_id: id, p_body: body }),
  /** 127: one change to a checklist, { kind: 'add' | 'tick' | 'remove', id, text, done }; gives back the whole list after it. */
  saveCheck: (itemId, c) => (c.kind === 'add' ? call('pm_add_check', { p_item: itemId, p_step: c.id, p_text: c.text })
    : c.kind === 'tick' ? call('pm_tick_check', { p_item: itemId, p_step: c.id, p_done: c.done })
    : call('pm_remove_check', { p_item: itemId, p_step: c.id })),
  /** 151: my own To Do item starts when I tick a step or add a file ('step' | 'file'): the item, or null when nothing moved; my last one-press move taken back. */
  startByItself: (itemId, why) => call('pm_start_by_itself', { p_item: itemId, p_why: why }),
  undoMove: (itemId) => call('pm_undo_move', { p_item: itemId }),
  /** The checklist steps still to do of a few items, each item's in order: [{ item_id, text }]. */
  stepsLeft: async (ids) => (ids.length ? unwrap(await supabase.from('pm_checklist').select('item_id, text').in('item_id', ids).eq('done', false).order('sort').order('id')) : []),
  rpc: (fn, args) => call(fn, args),   // for easyMoves.js, which the home screen uses with its own connection
  /** What I am on these items: { watch, help }, the ids of those I watch and those I help with (a collaborator). */
  async myPart(me, ids) {
    const found = (await Promise.all(Array.from({ length: Math.ceil(ids.length / 150) }, (_, n) => rows(() => supabase.from('pm_people').select('item_id, kind')
      .eq('user_id', me).in('item_id', ids.slice(n * 150, (n + 1) * 150)).order('item_id').order('kind'))))).flat();
    const of1 = (kind) => new Set(found.filter((r) => r.kind === kind).map((r) => r.item_id));
    return { watch: of1('watch'), help: of1('collab') };
  },
  watch: (itemId, on) => call('pm_watch', { p_item: itemId, p_on: on }),
  link: (p) => call('pm_link', { p }),
  unlink: (id) => call('pm_unlink', { p_id: id }),
  addResource: (p) => call('pm_add_resource', { p }),
  saveResource: (id, p) => call('pm_save_resource', { p_id: id, p }),
  removeResourceLink: (id) => call('pm_remove_resource_link', { p_id: id }),
  addRef: (itemId, kind, refId, note) => call('pm_add_ref', { p_item: itemId, p_kind: kind, p_ref: refId, p_note: note }),
  /** The Inventory parts linked to an item, in order, and the subsystem of a Space: for the New request form (orderForItem.js). */
  partRefs: async (itemId) => unwrap(await supabase.from('pm_refs').select('ref_id, label, qty').eq('item_id', itemId).eq('kind', 'inventory').order('created_at')),
  projectSubsystem: async (id) => unwrap(await supabase.from('pm_projects').select('subsystem_id').eq('id', id).maybeSingle())?.subsystem_id || '',
  removeRef: (id) => call('pm_remove_ref', { p_id: id }),
  /** 061: how many of a linked Inventory part the item needs (null: none reserved). */
  setRefQty: (id, qty) => call('pm_set_ref_qty', { p_ref: id, p_qty: qty }),
  /** 061: { [inventory item id]: { total, items: [{ qty, key, title, project, start, due }] } } reserved by open project items. */
  inventoryReserved: (ids) => (ids.length ? call('inventory_reserved', { p_items: ids }) : Promise.resolve({})),
  /** 122: { [inventory item id]: how many were used for this item }. */
  partsUsed: (itemId) => call('pm_parts_used', { p_item: itemId }),
  /** 050: put back what was just used here (the same undo as in Inventory). */
  undoPartUse: (opId, target) => call('inventory_reverse', { p_op: opId, p_target: target, p_reason: 'Undo (from the work item)' }),
  /** 061: open items whose linked order isn't placed and that start soon (or already did). */
  orderWarnings: (projectId) => call('pm_order_warnings', { p_project: projectId }),
  /** 062: an item's description (search results leave it out), for the timeline's side panel. */
  itemText: async (id, field) => unwrap(await supabase.from('pm_items').select(field).eq('id', id).maybeSingle())?.[field] || '',
  itemDescription: async (id) => (unwrap(await supabase.from('pm_items').select('description').eq('id', id).maybeSingle()) || {}).description || '',
  /** 061: the team's dates (competitions, reviews…), drawn on every timeline. */
  keyDates: async () => unwrap(await supabase.from('pm_key_dates').select('*').order('day')),
  saveKeyDate: (id, p) => call('pm_save_key_date', { p_id: id, p }),
  deleteKeyDate: (id) => call('pm_delete_key_date', { p_id: id }),

  // ---- planning, views, inbox ----
  saveSprint: (projectId, id, p) => call('pm_save_sprint', { p_project: projectId, p_id: id, p }),
  saveBaseline: (projectId, name) => call('pm_save_baseline', { p_project: projectId, p_name: name }),
  deleteBaseline: (id) => call('pm_delete_baseline', { p_id: id }),
  saveScenario: (projectId, id, p) => call('pm_save_scenario', { p_project: projectId, p_id: id, p }),
  reschedule: (projectId, changes, note, scenarioId = null) => call('pm_reschedule', { p_project: projectId, p_changes: changes, p_note: note, p_scenario: scenarioId }),
  saveEvent: (projectId, id, p) => call('pm_save_event', { p_project: projectId, p_id: id, p }),
  saveView: (id, p) => call('pm_save_view', { p_id: id, p }),
  deleteView: (id) => call('pm_delete_view', { p_id: id }),
  savePrefs: (p) => call('pm_save_prefs', { p }),

  // ---- the Alumni page (SGAA, migrations 052 and 163) ----
  /** What this item shows alumni, for people who may: { may, need }; null for everyone else. */
  alumniAsk: (itemId) => call('sgaa_ask_of', { p_item: itemId }),
  /** The offers to help with it, for the people who may read them; else null. */
  alumniOffers: (needId) => call('sgaa_offers_of', { p_need: needId }),
  /** { id, status } of the need this Space is shared as, or null. */
  sharedWithAlumni: (projectId) => call('sgaa_shared_from_projects', { p_project: projectId, p_item: null }),
  stopSharingWithAlumni: (projectId) => call('sgaa_share_from_projects', { p_project: projectId, p_item: null, p_on: false }),
};
