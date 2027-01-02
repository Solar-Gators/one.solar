/**
 * Data access. Reads query tables directly (row-level security allows reads
 * for signed-in users); every write calls a database function (supabase.rpc)
 * that checks permissions and workflow rules — see supabase/schema.sql.
 *
 * Views only use this module, so they don't know or care about Supabase.
 */
import { supabase } from './supabase.js';
import { itemTotal, round2 } from './ui.js';
import { budgetRows } from './workflow.js';
import { shownPermission } from '../../shared/shown-words.js';
import { toBuy } from '../../shared/open-requests.js';
import { saveOnce, postOnce } from './once.js';

const BASE_SELECT = '*, request_items(*), approvals(*), order_information(*)';
// cost_changes arrives with migration 004. Until a database has it, fall back to
// the base select so the site keeps working (leads see the "update needed" banner).
let withCostChanges = true;
let hasSeasons = true; // requests.season arrives with migration 006
const requestSelect = () => (withCostChanges ? `${BASE_SELECT}, cost_changes(*)` : BASE_SELECT);

/**
 * Supabase returns at most "Max rows" per request (API settings; 1,000 by default), silently. Lists that
 * can grow past that are fetched a page at a time. `build()` returns a fresh, ordered query each time; the
 * order must be stable (end with a unique column) so pages don't overlap or skip rows.
 *
 * The first page also says how many rows there are, so a list that fits in it takes one request. The cap isn't
 * known here: when there is more, the first page's size is taken as the cap, and after that a shorter page is the
 * last one. (Not the total: a row added in between moves the others along, and the last one would be missed.)
 */
export const PAGE_SIZE = 1000;
export async function allPages(build, pageSize = PAGE_SIZE) {
  const first = await build().setHeader('Prefer', 'count=exact').range(0, pageSize - 1);
  if (first.error) return first;
  const rows = first.data || [];
  const cap = rows.length;
  if (!cap || (Number.isInteger(first.count) && first.count <= cap)) return { data: rows, error: null };
  const ids = new Set(rows.map((r) => r.id));
  for (let from = cap; ; ) {
    const res = await build().range(from, from + pageSize - 1);
    if (res.error) return res;
    const page = res.data || [];
    // a row added in between can bring back one we have
    for (const r of page) {
      if (r.id !== undefined && ids.has(r.id)) continue;
      ids.add(r.id);
      rows.push(r);
    }
    if (page.length < cap) return { data: rows, error: null };
    from += page.length;
  }
}

/**
 * 045: what this page last read (a row's updated_at, a Finances row's cells), so a save can say what it saw.
 * If someone else saved in between, the database refuses with OS409 and says who and when, instead of one
 * person's change silently replacing the other's. Pages don't need to do anything: the list/get functions
 * below remember, and the save functions send it.
 */
const seen = new Map();
let checkedSaves = true; // false on a database from before 045 (the checked functions don't exist there)
const remember = (kind, rows) => {
  for (const r of [].concat(rows || [])) if (r && r.id && r.updated_at) seen.set(`${kind}:${r.id}`, r.updated_at);
  return rows;
};
const missingFunction = (e) => e && (e.code === 'PGRST202' || e.code === '42883');
/** Try the checked function; on a database without it, fall back to the plain one (once, then always). */
async function checkedRpc(fn, args, plainFn, plainArgs) {
  if (checkedSaves) {
    const res = await supabase.rpc(fn, args);
    if (!missingFunction(res.error)) return { ...res, checked: true };
    checkedSaves = false;
  }
  return { ...(await supabase.rpc(plainFn, plainArgs)), checked: false };
}

/** Run a requests query; if the database doesn't have cost_changes yet, retry without it. */
async function selectRequests(build) {
  let res = await build(requestSelect());
  if (res.error && withCostChanges && /cost_changes/.test(res.error.message || '')) {
    withCostChanges = false;
    res = await build(requestSelect());
  }
  return res;
}

/** Turn a Supabase/PostgREST error into an Error with a `details` list. */
function toError(e) {
  const err = new Error(e.message || 'Something went wrong.');
  err.code = e.code || '';
  err.details = e.details && err.code ? String(e.details).split('\n').filter(Boolean) : [];   // no code: no answer came, and the details are the browser's own (lines of code)
  err.conflict = e.code === 'OS409'; // 045: someone else saved this after the page read it
  err.repeat = e.code === 'OS410'; // 048: this file was imported before
  return err;
}

/**
 * The data, or `before` when the table, column or function isn't in this database yet (its migration hasn't run).
 * Any other failure is an error: a page must not take "it didn't load" for "there is nothing".
 */
const NOT_THERE = new Set(['PGRST202', 'PGRST204', 'PGRST205', '42883', '42703', '42P01']);
function unwrapOr(before, { data, error }) {
  if (!error) return data;
  if (NOT_THERE.has(error.code)) return before;
  throw toError(error);
}

export function unwrap({ data, error }) {
  if (error) throw toError(error);
  return data;
}

/** Add items/approvals/order info and computed totals to a request row. */
let stepsAvailable = true;
/**
 * 049: the Treasurer's purchasing step on approved requests, where Finances → Edit steps → "Who sees these
 * steps in Orders" lets this person see it. Sets r.purchaseStep (a step key); leaves it unset otherwise.
 */
async function attachSteps(rows) {
  if (!stepsAvailable || !rows.some((r) => r.status === 'Approved')) return rows;
  const res = await supabase.rpc('request_steps', { p_season: null });
  if (res.error) {
    if (missingFunction(res.error)) stepsAvailable = false; // before 049
    return rows;
  }
  const steps = res.data?.steps || {};
  for (const r of rows) if (r.status === 'Approved' && steps[r.id]) r.purchaseStep = steps[r.id];
  return rows;
}

/** 117: who can decide each request that waits for approval, as r.standing (see approvalState in workflow.js). */
async function attachStanding(rows, asked = null) {
  if (!rows.some((r) => r.status === 'Submitted')) return rows;
  const now = unwrapOr({}, await (asked || supabase.rpc('requests_waiting', {}))) || {};
  for (const r of rows) if (now[r.id]) r.standing = now[r.id];
  return rows;
}

function hydrate(row) {
  const items = [...(row.request_items || [])]
    .sort((a, b) => a.position - b.position)
    .map((i) => ({ ...i, item_total: itemTotal(i) }));
  const approvals = [...(row.approvals || [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const order = Array.isArray(row.order_information) ? row.order_information[0] || null : row.order_information || null;
  const costChanges = [...(row.cost_changes || [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const subtotal = round2(items.reduce((s, i) => s + i.item_total, 0));
  const shipping = round2(items.reduce((s, i) => s + (Number(i.shipping_cost) || 0), 0));
  const { request_items, order_information, cost_changes, ...rest } = row;
  return {
    ...rest,
    items,
    approvals,
    latest_approval: approvals[approvals.length - 1] || null,
    order,
    cost_changes: costChanges,
    subtotal, // items only (quantity × unit price)
    shipping,
    total: round2(subtotal + shipping),
    vendors: [...new Set(items.map((i) => i.vendor).filter(Boolean))],
  };
}

// Email / Teams: after each workflow step, ask the send-notifications Edge
// Function to deliver what the database queued. Only when turned on in
// Admin → Notifications (so nothing is called before the function exists).
let notificationsOn = false;
export function setNotificationsOn(on) {
  notificationsOn = !!on;
}
export function deliver() {
  if (!notificationsOn || !supabase.functions) return;
  supabase.functions.invoke('send-notifications', { body: {} }).catch(() => {}); // failures are retried next time
}
export const api = {
  /**
   * 112: what's already on the shelf or in another open request, for each item, and the vendor's usual delivery time (js/requestHints.js).
   * items: [{ name, part, link, vendor }]. Throws when it can't be asked; the callers then just say nothing.
   */
  async requestHints(items, vendor, requestId) {
    return unwrap(await supabase.rpc('request_hints', { p_items: items, p_vendor: vendor || '', p_request: requestId || null }));
  },

  // ---- Settings -------------------------------------------------------------

  /** { general: {...}, form: {...} }. Only `general` is readable before sign-in. */
  async getSettings() {
    let res = await supabase.from('app_settings').select('key, value, updated_at');
    if (res.error) res = await supabase.from('app_settings').select('key, value');
    const rows = unwrap(res);
    for (const r of rows) if (r.updated_at) seen.set(`settings:${r.key}`, r.updated_at);
    const settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    // 125: without "See finances", the approval rules and budget lines come without the budget amounts
    if (!settings.workflow && settings.workflow_open) {
      settings.workflow = settings.workflow_open;
      seen.set('settings:workflow', seen.get('settings:workflow_open'));
    }
    return settings;
  },

  /** Refused (OS409) if someone else saved these settings after this page loaded them (045). */
  async updateSettings(key, value) {
    const expected = seen.get(`settings:${key}`) || null;
    const res = await checkedRpc('update_settings_checked', { p_key: key, p_value: value, p_expected_updated_at: expected },
      'update_settings', { p_key: key, p_value: value });
    unwrap(res);
    if (res.checked && res.data) seen.set(`settings:${key}`, res.data);
  },

  // ---- Requests ---------------------------------------------------------------

  /**
   * Requests, newest first. `status`: a status or list of statuses.
   * `season`: only that season; `notSeason`: every season except that one (Archive).
   * All of them, however many (fetched a page at a time). `standing`: with who decides the ones that wait for approval (r.standing),
   * asked at the same time; a list of only 'Submitted' always has it.
   */
  async listRequests(status, { season, notSeason, standing } = {}) {
    const waiting = standing && supabase.rpc('requests_waiting', {});
    const run = () =>
      selectRequests((select) =>
        allPages(() => {
          let q = supabase.from('requests').select(select).order('created_at', { ascending: false }).order('id', { ascending: false });
          if (Array.isArray(status)) q = q.in('status', status);
          else if (status) q = q.eq('status', status);
          if (hasSeasons && season) q = q.eq('season', season);
          if (hasSeasons && notSeason) q = q.neq('season', notSeason);
          return q;
        })
      );
    let res = await run();
    // Before migration 006 there is no season column: everything is "this season".
    if (res.error && hasSeasons && /season/.test(res.error.message || '')) {
      hasSeasons = false;
      if (notSeason) return [];
      res = await run();
    }
    const rows = remember('request', unwrap(res)).map(hydrate);
    if (waiting) await attachStanding(rows, waiting);
    return status === 'Submitted' ? attachStanding(rows) : attachSteps(rows);
  },

  /** Seasons that have requests, newest first. */
  async listSeasons() {
    const data = unwrapOr([], await allPages(() => supabase.from('requests').select('season').order('id'))); // [] before 006
    return [...new Set(data.map((r) => r.season).filter(Boolean))].sort().reverse();
  },

  /** Leads: switch to a new season (numbering restarts, e.g. SG27-001). Returns the new ID prefix. */
  async startNewSeason(season) {
    return unwrap(await supabase.rpc('start_new_season', { p_season: season }));
  },

  /** The last season change (106), and why it can't be undone ('' when it can). Null before 106. */
  async seasonChange() {
    const [last, why] = await Promise.all([
      supabase.from('season_changes').select('*').is('undone_at', null).order('id', { ascending: false }).limit(1).maybeSingle(),
      supabase.rpc('season_undo_problem'),
    ]);
    return last.error || why.error ? null : { last: last.data, undoProblem: why.data };
  },

  /** Back to the season before (106). Returns the season it's now. */
  async undoNewSeason() {
    return unwrap(await supabase.rpc('undo_new_season'));
  },
  // ---- The New season page (107) ----
  /** Everything it shows: the season being planned, people and answers, orders, Spaces, and what was chosen. */
  async seasonPlan() {
    return unwrap(await supabase.rpc('season_plan', {}));
  },
  /**
   * Keep one step's choices; done ticks it (true), unticks it (false) or leaves it (null). seen: what the page had read for
   * it, so only what changed here is saved (128). Refused (OS409) if someone else changed the same line.
   */
  async saveSeasonStep(season, step, choices, done = null, seen = null) {
    unwrap(await supabase.rpc('save_season_step_seen', { p_season: season, p_step: step, p_choices: choices, p_done: done, p_seen: seen }));
  },
  /** Start the season and carry the plan out: { prefix, failed: [what someone else has to finish] }. */
  async startPlannedSeason(season) {
    return unwrap(await supabase.rpc('start_planned_season', { p_season: season }));
  },
  /** After the start: do the people changes still to do. Returns what couldn't be done, in words. */
  async finishSeasonPeople() {
    return unwrap(await supabase.rpc('finish_season_people', {})) || [];
  },
  /** 'back' | 'graduating' | 'leaving' | '' (no answer), for yourself or for someone who told you. */
  async answerSeason(answer, userId = null) {
    unwrap(await supabase.rpc('answer_season', { p_answer: answer, p_user: userId }));
  },
  /** A Space's unfinished work: 'carry' | 'archive' | 'leave'. */
  async decideSeasonWork(projectId, choice) {
    unwrap(await supabase.rpc('decide_season_work', { p_project: projectId, p_choice: choice }));
  },
  /** 108: the roles I have, who gets each, and the people to pick from: { positions, people }, or null. */
  async myPositions() {
    return unwrapOr(null, await supabase.rpc('my_positions', {}));
  },
  /** 108: name who gets a role I have when the season starts; to null: I'm keeping it. */
  async handOverRole(role, sub, to) {
    unwrap(await supabase.rpc('hand_over_role', { p_role: role, p_sub: sub || null, p_to: to || null }));
  },
  /** 109: give a role I have to someone, right away. */
  async handOverRoleNow(role, sub, to) {
    unwrap(await supabase.rpc('hand_over_role_now', { p_role: role, p_sub: sub || null, p_to: to }));
  },
  /** 150: everything someone still holds, as far as I may see it: { name, me, gone, whole, n, groups, others, people }. */
  async handOverList(userId) {
    return unwrap(await supabase.rpc('hand_over_list', { p_user: userId }));
  },
  /** 150: hand it over, all or nothing. lines: [{ kind, id, to }]. The same id sent twice is saved once. Returns { id, moved }. */
  async handOverSave(id, userId, lines) {
    return unwrap(await supabase.rpc('hand_over_save', { p_id: id, p_user: userId, p_lines: lines }));
  },
  /** 150: put it back; what somebody changed since stays: { back, left: [{ kind, title }] }. */
  async handOverUndo(id) {
    return unwrap(await supabase.rpc('hand_over_undo', { p_id: id }));
  },
  /** 116: { mine: the roles whose notes I can open, all: every role with notes (Admins) }. */
  async myRoleNotes() {
    return unwrapOr({ mine: [], all: [] }, await supabase.rpc('my_role_notes', {}));
  },
  /** 116: one role's notes; sub: a lead's subsystem. */
  async roleNotes(role, sub) {
    return unwrap(await supabase.rpc('role_notes_of', { p_role: role, p_sub: sub || null }));
  },
  /** Refused (OS409) if I changed them in another tab since `seen`. */
  async saveRoleNote(role, sub, note, seen) {
    unwrap(await supabase.rpc('save_role_note', { p_role: role, p_sub: sub || null, p_note: note, p_seen: seen || null }));
  },
  /** What the season change asks of me (inbox/#/season), or null. */
  async seasonQuestions() {
    return unwrapOr(null, await supabase.rpc('season_questions', {}));
  },

  /** The name of the one subsystem I'm in; '' when I'm in none or in several. */
  async myOnlySubsystem(userId) {
    const mine = unwrap(await supabase.from('person_org').select('subsystem_id').eq('user_id', userId)).map((r) => r.subsystem_id).filter(Boolean);
    const now = mine.length ? unwrap(await supabase.from('org_subsystems').select('name').in('id', mine).is('archived_at', null)) : [];
    return now.length === 1 ? now[0].name : '';
  },

  async countByStatus(status) {
    const { count, error } = await supabase.from('requests').select('id', { count: 'exact', head: true }).eq('status', status);
    if (error) throw toError(error);
    return count || 0;
  },

  /** The Treasurer's count: { buy, sent, other }. own: they change Finances, so with the purchases added there (shared/open-requests.js). */
  toBuy: (own = false) => toBuy(supabase, { own }),

  /** 117: how many requests wait for the signed-in person's approval (the same ones as in their Inbox). */
  async countToApprove() {
    const now = unwrapOr(null, await supabase.rpc('requests_waiting', {}));
    if (!now) return null; // before 117
    return Object.values(now).filter((s) => s.mine).length;
  },

  /** Look up by request number, e.g. "SG-001". */
  async getRequest(requestNumber) {
    let row = unwrap(await selectRequests((select) => supabase.from('requests').select(select).eq('request_number', requestNumber).maybeSingle()));
    // 106: a request that moved to a new season got a new number; links with the old one still open it
    row ||= (await selectRequests((select) => supabase.from('requests').select(select).contains('former_numbers', [requestNumber]).limit(1).maybeSingle())).data;
    if (!row) throw new Error(`Request ${requestNumber} was not found.`);
    remember('request', row);
    const r = hydrate(row);
    // History entries (submitted, resubmitted, withdrawn, ordered, received), from migration 013.
    const [ev] = await Promise.all([supabase.from('request_events').select('*').eq('request_id', r.id).order('id'), attachSteps([r]), attachStanding([r])]);
    r.events = ev.error ? [] : ev.data;
    return r;
  },

  /** Your own requests that need you (drafts, sent back for changes), from any season. */
  async listMyUnfinished(userId) {
    const res = await selectRequests((select) =>
      supabase.from('requests').select(select).eq('created_by', userId).in('status', ['Changes Requested', 'Draft']).order('updated_at', { ascending: false })
    );
    return unwrap(res).map(hydrate);
  },

  /** Your requests that were decided on, latest first, any season (the Home page reads the others for everyone). */
  async listMyLately(userId, limit = 12) {
    const res = await selectRequests((select) =>
      supabase.from('requests').select(select).eq('created_by', userId).in('status', ['Approved', 'Received', 'Rejected', 'Cancelled']).order('updated_at', { ascending: false }).limit(limit)
    );
    return attachSteps(unwrap(res).map(hydrate));
  },

  /** How many of your requests were sent back for changes (for the Requests tab badge). */
  async countMyChangesRequested(userId) {
    const { count, error } = await supabase.from('requests').select('id', { count: 'exact', head: true }).eq('created_by', userId).eq('status', 'Changes Requested');
    return error ? 0 : count || 0;
  },

  /** The requester: delete a draft or a request sent back for changes. */
  async deleteRequest(id) {
    unwrap(await supabase.rpc('delete_request', { p_id: id }));
  },

  /** 097: an earlier season's budgets as they were ({ amounts, parents, order }), or null if none were kept. */
  async seasonBudgets(season) {
    return unwrapOr(null, await supabase.from('season_budgets').select('budgets').eq('season', season).maybeSingle())?.budgets || null;
  },
  /** 097: the latest season before this one with budgets kept: { season, budgets } or null. */
  async lastSeasonBudgets(before) {
    return unwrapOr(null, await supabase.from('season_budgets').select('season, budgets').lt('season', before).order('season', { ascending: false }).limit(1))?.[0] || null;
  },
  /** 097: fill in the amounts this season doesn't have yet from an earlier one's. Returns how many. */
  async copySeasonBudgets(from) {
    return unwrap(await supabase.rpc('copy_season_budgets', { p_from: from }));
  },
  /** Treasurer: budgets { field, amounts: { option: dollars }, block }. */
  async setBudgets(budgets) {
    unwrap(await supabase.rpc('set_budgets', { p_budgets: budgets }));
  },
  /** Move every purchase in a category to another (combining them); returns how many moved. */
  async renameCategory(from, to, dropBudget = false) {
    return unwrap(await supabase.rpc('rename_category', { p_from: from, p_to: to, p_drop_budget: dropBudget }));
  },
  /** 058: after a rename / delete, what was under the category goes along (or one level up). */
  async renameInBudgetTree(from, to, deleting = false) {
    unwrap(await supabase.rpc('budget_rename_parents', { p_from: from, p_to: to, p_deleting: deleting }));
  },
  /** 058: move budget from one category to another, kept in the history. */
  /** 079: the Treasurer changes a request's budget line ('' = back to its Subsystem). Returns the line it ends up on. */
  async setRequestBudgetLine(requestId, line, note = '') {
    return unwrap(await supabase.rpc('set_request_budget_line', { p_request_id: requestId, p_line: line, p_note: note }));
  },
  async moveBudget(from, to, amount, note = '') {
    unwrap(await supabase.rpc('move_budget', { p_from: from, p_to: to, p_amount: amount, p_note: note }));
  },
  /**
   * 125: this season's budgets and how much of each is used, added up by the database (the same sum as its approval check):
   * [{ value, amount, used, pending, remaining, over, near }]. `used` counts approved, ordered and received requests plus
   * the Treasurer's own purchases; `pending` is what's waiting for approval. except: a request to leave out (the one
   * being edited). Only for people who see Finances (seesBudgets in workflow.js); nobody else is told about budgets (136).
   */
  async budgetUse(except = null) {
    return budgetRows(unwrap(await supabase.rpc('budget_use', { p_except: except })));
  },
  /** 058: the latest money moves, newest first. */
  async budgetMoves(limit = 50) {
    return unwrap(await supabase.from('budget_moves').select('*').order('moved_at', { ascending: false }).limit(limit));
  },
  /** CE divisions and subsystems (050), for "Start from divisions & subsystems". */
  async orgTree() {
    const [d, s] = await Promise.all([
      supabase.from('org_divisions').select('id, name, sort, archived_at').is('archived_at', null).order('sort').order('name'),
      supabase.from('org_subsystems').select('id, division_id, name, sort, archived_at').is('archived_at', null).order('sort').order('name'),
    ]);
    return { divisions: unwrap(d), subsystems: unwrap(s) };
  },

  // ---- The Treasurer's ledger (migration 018) -----------------------------------------

  /** Every ledger row (purchases on their own, and the Treasurer's extras on requests), or null before 018. */
  async listPurchases() {
    const [list, refunds] = await Promise.all([supabase.from('finance_purchases').select('*').order('created_at'), supabase.rpc('finance_refunds', {})]);
    // 144: which order a refund is for, and whether that order still counts: p.refund = { request_id, number, status }
    const of = new Map((unwrapOr(null, refunds) || []).map((x) => [x.id, x]));
    const purchases = remember('purchase', unwrapOr(null, list));
    for (const p of purchases || []) if (of.has(p.id)) p.refund = of.get(p.id);
    return purchases;
  },
  /** Create (id null; pass request_id to add the extras for a request) or update. Returns the id. */
  async savePurchase(id, fields) {
    const res = await checkedRpc('save_purchase_checked', { p_id: id, p_fields: fields, p_expected_updated_at: (id && seen.get(`purchase:${id}`)) || null },
      'save_purchase', { p_id: id, p_fields: fields });
    const out = unwrap(res);
    if (!res.checked) return out;
    seen.set(`purchase:${out.id}`, out.updated_at);
    return out.id;
  },
  /**
   * Add a purchase, once: `form` is any object that lives as long as the window it's typed in, and holds its id. Sent
   * again from that window after a lost connection it's the same purchase, with what was changed there since. Another
   * window, also of the same kind, always adds a purchase of its own.
   */
  async addPurchaseOnce(form, fields) {
    form.id ||= crypto.randomUUID();
    const r = await saveOnce(form.id, 'purchase', { fields }, async () => ({ id: await this.savePurchase(null, fields) }));
    const { id, updated_at } = r.result;
    if (updated_at) seen.set(`purchase:${id}`, updated_at);
    if (!r.same) await this.savePurchase(id, fields);
    return id;
  },
  /**
   * 137: several at once, all or none, each with the checks savePurchase has: [{ id | request_id, fields }], or for a request
   * that follows its Budget line { request_id, line, was }. Returns [{ id }] in the same order (null for a Budget line).
   */
  async savePurchases(changes) {
    const out = unwrap(await supabase.rpc('save_purchases', { p_changes: changes.map((c) => ({ ...c, expected: (c.id && seen.get(`purchase:${c.id}`)) || null })) }));
    for (const x of out) if (x.id) seen.set(`purchase:${x.id}`, x.updated_at);
    return out;
  },
  async deletePurchase(id) {
    unwrap(await supabase.rpc('delete_purchase', { p_id: id }));
  },
  async listFunds(season) {
    return remember('fund', unwrapOr([], await supabase.from('finance_funds').select('*').eq('season', season).order('position')));
  },
  /** 104: every dated payment into a funding source, newest first ([] before 104). */
  async listFundPayments() {
    return unwrapOr([], await supabase.from('finance_payments').select('*').order('received_on', { ascending: false }).order('created_at', { ascending: false }));
  },
  /** 138: a season that ended, as it was: { kept, ended, cards, late }, or null before 138. */
  async finishedSeason(season) {
    return unwrapOr(null, await supabase.rpc('finished_season', { p_season: season }));
  },
  /** 149: the department has paid somebody back for what they bought. amount: what the page showed, so a cost that changed since isn't confirmed. */
  async markPaidBack(id, on, amount) {
    return unwrap(await supabase.rpc('mark_paid_back', { p_id: id, p_on: on, p_amount: amount }));
  },
  /** 197: what people paid for themselves was handed in to the department: all of them or none. */
  async markHandedIn(ids, on) {
    return unwrap(await supabase.rpc('mark_handed_in', { p_ids: ids, p_on: on }));
  },
  async undoHandedIn(ids) {
    unwrap(await supabase.rpc('undo_handed_in', { p_ids: ids }));
  },
  async undoPaidBack(id) {
    unwrap(await supabase.rpc('undo_paid_back', { p_id: id }));
  },
  /** 149: what somebody gets back, less refunds: for whoever paid and people who see Finances, else null. */
  async owedBack(id) {
    const owed = unwrapOr(null, await supabase.rpc('owed_back', { p_id: id }));
    return owed === null ? null : Number(owed);
  },
  /** 149: what people bought with their own money and aren't paid back for, from every season. cards: the database knows the team's card (172). */
  async listOwed({ cards = false } = {}) {
    const rows = unwrap(await selectRequests((select) => allPages(() => {
      const q = supabase.from('requests').select(select).eq('already_paid', true).eq('status', 'Received').is('paid_back_on', null).order('id');
      return cards ? q.eq('team_card', false) : q;
    })));
    return rows.map(hydrate);
  },
  /** 149: how many are still owed in earlier seasons: [{ season, n }]. */
  async owedBefore(season, { cards = false } = {}) {   // cards: the database knows which were paid with the team's (172)
    const all = supabase.from('requests').select('season').eq('already_paid', true).eq('status', 'Received');
    const rows = unwrapOr([], await (cards ? all.eq('team_card', false) : all).is('paid_back_on', null).lt('season', season).order('season', { ascending: false }).limit(PAGE_SIZE));
    return [...new Set(rows.map((r) => r.season))].map((s) => ({ season: s, n: rows.filter((r) => r.season === s).length }));
  },

  // ---- Competitions: what people buy themselves (172) ----------------------------------------------

  /** The trips that are open now: [{ id, name, starts_on, ends_on, kinds }]. */
  async openTrips() {
    return unwrapOr([], await supabase.rpc('trips_open'));
  },
  /** For a request's page: the competition it was bought at, and whether its receipt is there. */
  async tripOf(r) {
    const [trip, files] = await Promise.all([supabase.from('finance_trips').select('name').eq('id', r.trip_id).maybeSingle(), supabase.from('attachments').select('id').eq('request_id', r.id).not('path', 'is', null).limit(1)]);
    const name = trip.data?.name || (r.created_by ? (await this.myTripPurchases()).find((p) => p.id === r.id)?.trip : '');
    return { name: name || '', receipt: files.error ? null : files.data.length > 0 };
  },
  /** What I bought on this season's trips. */
  async myTripPurchases() {
    return unwrapOr([], await supabase.rpc('trip_mine'));
  },
  /** once: the page's own id for it, so sending it again is still one purchase. fields: { amount, what, kind, shop, paid_on, team_card }. */
  async addTripPurchase(once, trip, fields) {
    return unwrap(await supabase.rpc('trip_add', { p_once: once, p_trip: trip, p: fields }));
  },
  async changeTripPurchase(id, fields, seen) {
    return unwrap(await supabase.rpc('trip_change', { p_id: id, p: fields, p_seen: seen }));
  },
  async removeTripPurchase(id) {
    unwrap(await supabase.rpc('trip_remove', { p_id: id }));
  },
  async putBackTripPurchase(id) {
    return unwrap(await supabase.rpc('trip_put_back', { p_id: id }));
  },
  /** The photo's path has its own id in it, so sending it again after a lost answer adds nothing. */
  async addTripReceipt(id, once, file) {
    const path = `request/${id}/${once}.${({ 'image/jpeg': 'jpg', 'application/pdf': 'pdf' })[file.type] || file.type.split('/')[1]}`;
    const up = await supabase.storage.from('attachments').upload(path, file, { contentType: file.type, upsert: false });
    if (up.error && !/exists/i.test(up.error.message)) throw toError({ message: up.error.message });
    return unwrap(await supabase.rpc('trip_add_receipt', { p_id: id, p_path: path, p_file_name: file.name, p_size: file.size, p_mime: file.type }));
  },
  /** For people who see Finances: every trip of a season. */
  async listTrips(season) {
    return unwrapOr([], await supabase.from('finance_trips').select('*').eq('season', season).order('starts_on', { ascending: false }).order('created_at'));
  },
  /** The competition before a new one, of any season: { category, season }, or null. */
  async lastTrip() {
    return unwrapOr(null, await supabase.from('finance_trips').select('category, season').order('starts_on', { ascending: false }).order('created_at', { ascending: false }).limit(1).maybeSingle());
  },
  /** A trip's purchases, waiting ones and ones without an amount too, each with its receipts: [{ id, path, mime, file_name }]. */
  async tripPurchases(trip) {
    const rows = remember('request', unwrap(await selectRequests((select) => allPages(() => supabase.from('requests').select(select).eq('trip_id', trip).order('created_at', { ascending: false }).order('id'))))).map(hydrate);
    const files = rows.length ? unwrap(await allPages(() => supabase.from('attachments').select('id, request_id, path, mime, file_name').in('request_id', rows.map((r) => r.id)).order('created_at').order('id'))) : [];
    for (const r of rows) r.receipts = files.filter((x) => x.request_id === r.id && x.path && (/^image\/|^application\/pdf$/.test(x.mime) || /\.(pdf|png|jpe?g|webp|gif)$/i.test(x.file_name)));
    return rows;
  },
  async receiptFile(path) {
    return unwrap(await supabase.storage.from('attachments').download(path));
  },
  async saveTrip(id, fields) {
    return unwrap(await supabase.rpc('save_trip', { p_id: id, p: fields }));
  },
  async closeTrip(id, closed) {
    unwrap(await supabase.rpc('close_trip', { p_id: id, p_closed: closed }));
  },
  async deleteTrip(id) {
    unwrap(await supabase.rpc('delete_trip', { p_id: id }));
  },
  /** Everything complete that one person bought. amount: what the page showed. → { ids, amount, name, on } */
  async payBackTrip(trip, person, on, amount) {
    return unwrap(await supabase.rpc('trip_pay_back', { p_trip: trip, p_person: person, p_on: on, p_amount: amount }));
  },
  async undoPayBackTrip(ids) {
    unwrap(await supabase.rpc('trip_pay_back_undo', { p_ids: ids }));
  },
  /** 138: categories renamed or combined, oldest first: [{ id, season, from_name, to_name }]. */
  async categoryRenames() {
    return unwrapOr([], await supabase.from('category_renames').select('id, season, from_name, to_name').order('id'));
  },
  /** 138: money ('in'), a 'refund' or a 'bill' that came after a season ended. carry: also changes what this season got from it. */
  async recordLateMoney(season, kind, fields, carry) {
    return unwrap(await supabase.rpc('record_late_money', { p_season: season, p_kind: kind, p_fields: fields, p_carry: carry }));
  },
  async takeBackLateMoney(id) {
    unwrap(await supabase.rpc('take_back_late_money', { p_id: id }));
  },
  async addFundPayment(fundId, amount, on, note = '') {
    return unwrap(await supabase.rpc('add_fund_payment', { p_fund: fundId, p_amount: amount, p_on: on, p_note: note }));
  },
  async deleteFundPayment(id) {
    unwrap(await supabase.rpc('delete_fund_payment', { p_id: id }));
  },
  async saveFund(id, fields) {
    const res = await checkedRpc('save_fund_checked', { p_id: id, p_fields: fields, p_expected_updated_at: (id && seen.get(`fund:${id}`)) || null },
      'save_fund', { p_id: id, p_fields: fields });
    const out = unwrap(res);
    if (!res.checked) return out;
    seen.set(`fund:${out.id}`, out.updated_at);
    return out.id;
  },
  async deleteFund(id) {
    unwrap(await supabase.rpc('delete_fund', { p_id: id }));
  },
  /** { notes } for a season (empty if nothing saved yet). */
  async getFinanceSeason(season) {
    // a failure is an error: empty notes would be saved over the real ones
    return unwrapOr(null, await supabase.from('finance_seasons').select('*').eq('season', season).maybeSingle()) || { season, notes: '' };
  },
  async saveFinanceSeason(season, fields) {
    unwrap(await supabase.rpc('save_finance_season', { p_season: season, p_fields: fields }));
  },

  // ---- Files & links (017; one place for every app): kind is 'sponsor' | 'request' | 'finance' | 'purchase' | 'item' | 'part' (080) | 'event' (080)

  /** Files and links of one sponsor card / request / Finances row, oldest first. Files get a 1-hour link (`href`). */
  async listAttachments(kind, ownerId) {
    const column = { sponsor: 'sponsor_card_id', request: 'request_id', finance: 'finance_row_id', purchase: 'finance_purchase_id', item: 'pm_item_id', part: 'inventory_item_id', event: 'ev_event_id' }[kind];
    const data = unwrapOr(null, await supabase.from('attachments').select('*').eq(column, ownerId).order('created_at'));
    if (!data) return null; // before migration 017
    const paths = data.filter((a) => a.path).map((a) => a.path);
    if (paths.length) {
      const signed = await supabase.storage.from('attachments').createSignedUrls(paths, 3600);
      const byPath = new Map((signed.data || []).map((s) => [s.path, s.signedUrl]));
      for (const a of data) if (a.path) a.href = byPath.get(a.path) || '';
    }
    for (const a of data) if (a.url) a.href = a.url;
    return data;
  },
  /** { ownerId: number of files } for every sponsor card / request / Finances row that has some. */
  async attachmentCounts(kind) {
    return unwrapOr({}, await supabase.rpc('attachment_counts', { p_kind: kind })) || {};
  },
  async uploadAttachment(kind, ownerId, file, label = '', add = null) {   // add(path): lists the file some other way (148)
    const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80) || 'file';
    const path = `${kind}/${ownerId}/${crypto.randomUUID()}-${safe}`;
    const up = await supabase.storage.from('attachments').upload(path, file, { contentType: file.type || undefined, upsert: false });
    if (up.error) throw toError({ message: /mime|type/i.test(up.error.message) ? `"${file.name}" isn't a file type that can be attached.` : up.error.message });
    try {
      return add ? await add(path) : unwrap(await supabase.rpc('add_attachment', {
        p_kind: kind, p_owner: ownerId, p_path: path, p_url: null, p_file_name: file.name, p_size: file.size, p_mime: file.type || '', p_label: label,
      }));
    } catch (err) {
      await supabase.storage.from('attachments').remove([path]); // don't leave an unlisted file behind
      throw err;
    }
  },
  async addAttachmentLink(kind, ownerId, url, label = '') {
    return unwrap(await supabase.rpc('add_attachment', {
      p_kind: kind, p_owner: ownerId, p_path: null, p_url: url, p_file_name: '', p_size: null, p_mime: '', p_label: label,
    }));
  },
  /** 137: one file for several purchases (it's kept once): [{ kind: 'purchase' | 'request', id }]. Returns the attachments' ids. */
  async addReceiptToSeveral(owners, file) {
    const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80) || 'file';
    const path = `${owners[0].kind}/${owners[0].id}/${crypto.randomUUID()}-${safe}`;
    const up = await supabase.storage.from('attachments').upload(path, file, { contentType: file.type || undefined, upsert: false });
    if (up.error) throw toError({ message: /mime|type/i.test(up.error.message) ? `"${file.name}" isn't a file type that can be attached.` : up.error.message });
    const res = await supabase.rpc('add_receipt_to_several', { p_owners: owners, p_path: path, p_file_name: file.name, p_size: file.size, p_mime: file.type || '' });
    if (res.error) {
      await supabase.storage.from('attachments').remove([path]); // don't leave an unlisted file behind
      throw toError(res.error);
    }
    return res.data;
  },
  async takeOffReceipts(ids) {
    const path = unwrap(await supabase.rpc('take_off_receipts', { p_ids: ids }));
    if (path) await supabase.storage.from('attachments').remove([path]);
  },
  async deleteAttachment(id) {
    const path = unwrap(await supabase.rpc('delete_attachment', { p_id: id }));
    if (path) await supabase.storage.from('attachments').remove([path]); // the last link to this file
  },

  // ---- Request watchers (migration 016) ---------------------------------------------

  /** Ids of the requests you watch (for the "Requests I watch" filter). */
  async listMyWatchedRequestIds(userId) {
    return unwrapOr([], await supabase.from('request_watchers').select('request_id').eq('user_id', userId)).map((w) => w.request_id);
  },
  async setRequestWatch(requestId, userId, on) {
    unwrap(await supabase.rpc('set_request_watch', { p_request: requestId, p_user: userId, p_on: on }));
  },

  // ---- Sponsors board (migration 015) ---------------------------------------------

  async listSponsorCards() {
    const cards = unwrap(await supabase.from('sponsor_cards').select('*').order('position'));
    const watchers = unwrap(await supabase.from('sponsor_watchers').select('*'));
    for (const c of cards) c.watchers = watchers.filter((w) => w.card_id === c.id).map((w) => w.user_id);
    return remember('sponsor', cards);
  },
  /** One card with its watchers and history (newest first). */
  async getSponsorCard(id) {
    const card = unwrap(await supabase.from('sponsor_cards').select('*').eq('id', id).maybeSingle());
    if (!card) throw new Error('That sponsor card was not found. It may have been deleted.');
    remember('sponsor', card);
    card.watchers = unwrap(await supabase.from('sponsor_watchers').select('*').eq('card_id', id)).map((w) => w.user_id);
    card.activity = unwrap(await supabase.from('sponsor_activity').select('*').eq('card_id', id).order('id', { ascending: false }));
    return card;
  },
  /** Create (id null) or update a card; `fields` are only the ones to change. Returns its id. */
  async saveSponsorCard(id, fields) {
    const res = await checkedRpc('save_sponsor_card_checked', { p_id: id, p_fields: fields, p_expected_updated_at: (id && seen.get(`sponsor:${id}`)) || null },
      'save_sponsor_card', { p_id: id, p_fields: fields });
    const out = unwrap(res);
    if (!res.checked) return out;
    seen.set(`sponsor:${out.id}`, out.updated_at);
    return out.id;
  },
  async moveSponsorCard(id, stage, position) {
    unwrap(await supabase.rpc('move_sponsor_card', { p_id: id, p_stage: stage, p_position: position }));
  },
  async addSponsorComment(id, body) {
    await postOnce(`sponsor:${id}:comment`, 'sponsor_note', { id, body }, async () => unwrap(await supabase.rpc('add_sponsor_comment', { p_id: id, p_body: body })));
  },
  async setSponsorWatch(id, userId, on) {
    unwrap(await supabase.rpc('set_sponsor_watch', { p_id: id, p_user: userId, p_on: on }));
  },
  async renewSponsorCard(id, season) {
    return unwrap(await supabase.rpc('renew_sponsor_card', { p_id: id, p_season: season }));
  },
  async deleteSponsorCard(id) {
    unwrap(await supabase.rpc('delete_sponsor_card', { p_id: id }));
  },
  async saveSponsorSettings(value) {
    unwrap(await supabase.rpc('save_sponsor_settings', { p_value: value }));
  },
  /** Many cards at once from a spreadsheet (migration 026). Returns { added, skipped: [names] }. */
  async importSponsorCards(cards, source) {
    return unwrap(await supabase.rpc('import_sponsor_cards', { p_cards: cards, p_source: source }));
  },
  // ---- What we promised sponsors (migration 111) ----
  /** One sponsor's promises, or everyone's (no id): soonest first, no date last. */
  async listSponsorPromises(cardId = null) {
    const q = supabase.from('sponsor_promises').select('*');
    return unwrap(await (cardId ? q.eq('card_id', cardId) : q).order('due_on').order('created_at'));
  },
  /** Add (id null, to cardId) or change one; `fields`: any of what, due_on, owner_id ('' = none), done. */
  async saveSponsorPromise(id, cardId, fields) {
    return unwrap(await supabase.rpc('save_sponsor_promise', { p_id: id, p_card: cardId, p_fields: fields }));
  },
  /** Take it off the list, or (on = false) put it back as it was. */
  async removeSponsorPromise(id, on = true) {
    unwrap(await supabase.rpc('remove_sponsor_promise', { p_id: id, p_on: on }));
  },
  /** They were thanked for what came in (198), or (on = false) not after all. Nothing is sent to them. */
  async sponsorThanked(id, on = true) {
    unwrap(await supabase.rpc('sponsor_thanked', { p_id: id, p_on: on }));
  },
  // ---- Sponsor outreach (migration 027) ----
  /** Copy past sponsors' cards onto a season's board for a car. Returns how many were added. */
  async askSponsorsAgain(ids, season, car) {
    return unwrap(await supabase.rpc('ask_sponsors_again', { p_ids: ids, p_season: season, p_car: car }));
  },
  /** Put cards in one sponsor group (key), or unlink one ('solo:<id>'). */
  async setSponsorKey(ids, key) {
    unwrap(await supabase.rpc('set_sponsor_key', { p_ids: ids, p_key: key }));
  },
  async claimSponsorCard(id, on) {
    unwrap(await supabase.rpc('claim_sponsor_card', { p_id: id, p_on: on }));
  },
  async logSponsorContact(id, date, note) {
    await postOnce(`sponsor:${id}:contact`, 'sponsor_contact', { id, date: date || '', note }, async () => unwrap(await supabase.rpc('log_sponsor_contact', { p_id: id, p_date: date || null, p_note: note })));
  },
  /** Rename (or merge, or with '' remove) a tag on every card. Returns how many cards changed. */
  async renameSponsorTag(from, to) {
    return unwrap(await supabase.rpc('rename_sponsor_tag', { p_from: from, p_to: to }));
  },

  // ---- Finances (migration 014): the old custom sheets, only read for their download -----------------------

  /** Is anything saved in them? */
  async hasOldSheets() {
    return unwrap(await supabase.from('finance_rows').select('id').limit(1)).length > 0;
  },

  async listFinanceSheets() {
    return unwrap(await supabase.from('finance_sheets').select('*').order('position'));
  },
  /** Every row of a sheet, in order (fetched 1,000 at a time, Supabase's page size). */
  async listFinanceRows(sheetId) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = unwrap(await supabase.from('finance_rows').select('*').eq('sheet_id', sheetId).order('position').range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  },
  /** 047: what was deleted in the last 90 days (of these kinds) and not restored yet. [] before 047. */
  async listDeletedRecords(kinds) {
    const since = new Date(Date.now() - 90 * 864e5).toISOString();
    return unwrapOr([], await supabase.from('deleted_records')
      .select('id, kind, record_id, label, season, deleted_by_name, deleted_at')
      .in('kind', kinds).is('restored_at', null).gte('deleted_at', since)
      .order('deleted_at', { ascending: false }).limit(100));
  },
  async restoreDeletedRecord(id) {
    return unwrap(await supabase.rpc('restore_deleted_record', { p_id: id }));
  },
  /** Undo a delete right after it (the toast's Undo): restores the newest "Recently deleted" copy of that record. */
  async undoDelete(kind, recordId) {
    const { data, error } = await supabase.from('deleted_records').select('id')
      .eq('kind', kind).eq('record_id', recordId).is('restored_at', null).order('deleted_at', { ascending: false }).limit(1);
    if (error) throw error;
    if (!data?.length) throw new Error('It isn\'t in Recently deleted any more.');
    return this.restoreDeletedRecord(data[0].id);
  },

  /** The requester: pull a submitted request back to Draft. */
  async withdrawRequest(id) {
    unwrap(await supabase.rpc('withdraw_request', { p_id: id }));
  },

  /**
   * Create (id null) or update. action: 'draft' | 'submit'. Returns the request number.
   * clientToken (045): the same for every try of one new-request form, so a double click or a retry
   * after a dropped connection doesn't make a second request.
   */
  async saveRequest(id, { action, request, items, clientToken }) {
    const plain = { p_id: id || null, p_request: request, p_items: items, p_action: action };
    const res = !id && clientToken
      ? await checkedRpc('save_request_once', { p_client_token: clientToken, p_request: request, p_items: items, p_action: action }, 'save_request', plain)
      : await supabase.rpc('save_request', plain);
    if (res.error && !id && clientToken) throw Object.assign(toError(res.error), { safeToRetry: true });
    const number = unwrap(res);
    if (action === 'submit') deliver();
    return number;
  },

  /**
   * Decide on a request. seenAt: the updated_at of the version on the approver's screen (not the last one read: a panel
   * may have read it again since). Refused (OS409, err.details = what changed) if it changed after that (119).
   */
  async review(id, decision, comment, seenAt) {
    unwrap(await checkedRpc('review_request_checked', { p_id: id, p_decision: decision, p_comment: comment, p_expected_updated_at: seenAt },
      'review_request', { p_id: id, p_decision: decision, p_comment: comment }));
    deliver();
  },

  async markOrdered(id, { order_date, department_order_number, treasurer_notes }) {
    unwrap(
      await supabase.rpc('mark_ordered', {
        p_id: id,
        p_order_date: order_date || null,
        p_order_number: department_order_number,
        p_notes: treasurer_notes,
      })
    );
    deliver();
  },

  /** Treasurer: change unit price / shipping after approval. items: [{ id, unit_price?, shipping_cost? }] */
  /** Leads: whose account a request belongs to (null = none). */
  async setRequestOwner(id, userId) {
    unwrap(await supabase.rpc('set_request_owner', { p_id: id, p_user_id: userId }));
  },

  /** The Treasurer changes the items on an Approved / Ordered request (034). Returns { changes, reapproval, total }. */
  async editRequestItems(id, items, reason) {
    const res = await checkedRpc('edit_request_items_checked',
      { p_id: id, p_items: items, p_reason: reason, p_expected_updated_at: seen.get(`request:${id}`) || null },
      'edit_request_items', { p_id: id, p_items: items, p_reason: reason });
    const result = unwrap(res);
    if (res.checked && result?.updated_at) seen.set(`request:${id}`, result.updated_at);
    deliver();
    return result;
  },

  async updateItemCosts(id, items, reason) {
    return unwrap(await supabase.rpc('update_item_costs', { p_request_id: id, p_items: items, p_reason: reason }));
  },

  /** Typos after submitting (019): request: { key: text }, items: [{ id, item_name, notes }]. Returns how many changed. */
  async fixRequestWording(id, request, items) {
    return unwrap(await supabase.rpc('fix_request_wording', { p_id: id, p_request: request, p_items: items }));
  },

  /** 144: what to say before cancelling: { total, refunded (null: not for them to see), here: [names of items that came], too_late: why whoever
   * asked for it can't cancel it themself any more, or null (179) }. Null before 144. */
  async cancelFacts(id) {
    return unwrapOr(null, await supabase.rpc('cancel_facts', { p_id: id }));
  },
  /**
   * The person whose request was sent back answers the question and sends it again as it is (179): a comment that whoever asked
   * hears about. All or nothing. question: the id of the approvals row that is answered (refused, OS409, when there's a newer one).
   * Returns its number: a new one if it came from an earlier season.
   */
  async answerRequest(id, answer, question) {
    const number = unwrap(await supabase.rpc('answer_request', { p_id: id, p_answer: answer, p_question: question }));
    deliver();
    return number;
  },
  /** An approved request isn't going to be ordered after all: the Treasurer (024), or whoever asked for it until it's with the department (179). */
  async cancelRequest(id, reason) {
    unwrap(await supabase.rpc('cancel_request', { p_id: id, p_reason: reason }));
    deliver();
  },

  /** The Treasurer: undo a cancel. Returns where it went back to: 'Approved' or 'Ordered' (025). */
  async restoreRequest(id) {
    const to = unwrap(await supabase.rpc('restore_request', { p_id: id }));
    deliver();
    return to || 'Approved';
  },

  /** The Treasurer: delete a request (a duplicate, a mistake). It goes to Recently deleted with its files (192). */
  async purgeRequest(id, reason) {
    unwrap(await supabase.rpc('purge_request', { p_id: id, p_reason: reason }));
  },

  /** Mark items arrived (or not). Returns how many haven't arrived yet (025). */
  async setItemsArrived(requestId, itemIds, arrived, { date = null, note = '' } = {}) {
    return unwrap(await supabase.rpc('set_items_arrived', { p_request: requestId, p_items: itemIds, p_arrived: arrived, p_date: date || null, p_note: note }));
  },

  /** A request's line on the Treasurer's ledger (step, M/E, notes), or null (finance viewers only). */
  async getRequestPurchase(requestId) {
    return remember('purchase', unwrapOr(null, await supabase.from('finance_purchases').select('*').eq('request_id', requestId).maybeSingle()));
  },

  async markReceived(id, { received_date, received_notes }) {
    unwrap(await supabase.rpc('mark_received', { p_id: id, p_received_date: received_date || null, p_notes: received_notes }));
    deliver();
  },

  /** Back to Ordered; items ticked off one by one stay arrived. Returns how many items went back to not arrived (033). */
  async undoReceived(id) {
    return unwrap(await supabase.rpc('undo_received', { p_id: id }));
  },

  // ---- Archive & import -----------------------------------------------------

  /** Were old spreadsheets imported? Then Requests has an Archive tab. */
  async hasArchive() {
    return unwrap(await supabase.from('archive_imports').select('id').limit(1)).length > 0;
  },

  async listArchiveImports() {
    return unwrap(await supabase.from('archive_imports').select('*').order('season', { ascending: false }).order('imported_at'));
  },

  /** Every archived row (fetched 1000 at a time — the API's page size). */
  async listArchive() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const page = unwrap(
        await supabase
          .from('archive_orders')
          .select('*')
          .order('season', { ascending: false })
          .order('row_number')
          .range(from, from + 999)
      );
      all.push(...page);
      if (page.length < 1000) return all;
    }
  },

  /**
   * 048: the same rows twice are refused (err.repeat, with "…already imported on <date> by <name>.
   * Import again anyway?") unless allowRepeat. Before 048: the plain import, without the check.
   */
  async importArchive({ season, sourceFile, sheet, columns, rows, allowRepeat = false }) {
    const args = { p_season: season, p_source_file: sourceFile, p_sheet: sheet, p_columns: columns, p_rows: rows };
    let res = await supabase.rpc('import_archive_once', {
      p_season: season, p_source_file: sourceFile, p_sheet: sheet, p_columns: columns, p_rows: rows, p_allow_repeat: allowRepeat,
    });
    if (missingFunction(res.error)) res = await supabase.rpc('import_archive', args);
    return unwrap(res);
  },

  async deleteArchiveImport(id) {
    unwrap(await supabase.rpc('delete_archive_import', { p_id: id }));
  },

  /** Create requests from this season's sheet. Returns how many were created. */
  async importRequests(requests, { sourceFile = '', allowRepeat = false } = {}) {
    let res = await supabase.rpc('import_requests_once', { p_requests: requests, p_source_file: sourceFile, p_allow_repeat: allowRepeat });
    if (missingFunction(res.error)) res = await supabase.rpc('import_requests', { p_requests: requests });
    return unwrap(res);
  },

  // ---- People ---------------------------------------------------------------

  /** Everyone, each with `roles: [roleKey, ...]`. */
  async listProfiles() {
    const res = await supabase.from('profiles').select('*, profile_roles(*)').order('full_name');
    if (res.error && /profile_roles/.test(res.error.message || '')) {
      // Before migration 008: one role per person.
      return unwrap(await supabase.from('profiles').select('*').order('full_name')).map((p) => ({ ...p, roles: [p.role] }));
    }
    return unwrap(res).map(({ profile_roles, ...p }) => ({ ...p, roles: (profile_roles || []).map((r) => r.role), board: (profile_roles || []).find((r) => r.role === 'eboard') }));
  },

  /** How many people signed up and wait to be accepted (for whoever can accept them). */
  async countWaitingToJoin() {
    return unwrap(await supabase.rpc('waiting_people', {})).length;
  },

  /** The list of abilities, e.g. { key: "request.review", label: "Approve requests", description }. */
  async listPermissions() {
    return unwrap(await supabase.from('permissions').select('*').order('sort')).map(shownPermission);
  },

  async listRolePermissions() {
    return unwrap(await supabase.from('role_permissions').select('role, permission'));
  },

  /** Save what several roles can do in one step: { roleKey: [permissionKey, ...] }. */
  async setPermissionMatrix(matrix) {
    unwrap(await supabase.rpc('set_permission_matrix', { p_matrix: matrix }));
  },

  async setUserRole(userId, role) {
    unwrap(await supabase.rpc('set_user_role', { p_user_id: userId, p_role: role }));
  },

  /** Give someone exactly these roles (empty list = Member). */
  async setUserRoles(userId, roles) {
    unwrap(await supabase.rpc('set_user_roles', { p_user_id: userId, p_roles: roles }));
  },

  /** Custom roles. createRole returns the new role's key. */
  async createRole(label) {
    return unwrap(await supabase.rpc('create_role', { p_label: label }));
  },
  async renameRole(key, label) {
    unwrap(await supabase.rpc('rename_role', { p_key: key, p_label: label }));
  },
  async deleteRole(key) {
    unwrap(await supabase.rpc('delete_role', { p_key: key }));
  },

  /** Delete an account (035). From 044: Admins only, and only a former member or a guest. */
  async removePerson(userId, note) {
    unwrap(await supabase.rpc('remove_person', { p_user_id: userId, p_note: note || '' }));
  },
  /** Everyone removed so far, newest first (people managers only; [] before 035). */
  async listRemovedPeople() {
    const res = await supabase.from('removed_people').select('*').order('removed_at', { ascending: false });
    if (res.error && /removed_people/.test(res.error.message || '')) return [];
    return unwrap(res);
  },
  /** They signed up again and that's fine: stop flagging them. */
  async clearRemovedFlag(email) {
    unwrap(await supabase.rpc('clear_removed_flag', { p_email: email }));
  },

  /** 044: someone left the team: their roles go, everything they did stays, they lose access. */
  async deactivatePerson(userId, note) {
    unwrap(await supabase.rpc('deactivate_person', { p_user: userId, p_note: note || '' }));
  },
  /** 044: bring a former member back with these roles (empty = Member). */
  async reactivatePerson(userId, roles = []) {
    unwrap(await supabase.rpc('reactivate_person', { p_user: userId, p_roles: roles }));
  },

  /** 040: accept someone who signed up (a Guest) into the team as a Member. */
  async acceptMember(userId) {
    unwrap(await supabase.rpc('accept_member', { p_user: userId }));
  },

  /**
   * 042: for each role key, why the signed-in person can't give or take it ('' = they can). The
   * database enforces this either way; the page uses it to grey out boxes with the reason.
   */
  async roleChangeProblems(keys) {
    const answers = await Promise.all(keys.map(async (key) => [key, unwrap(await supabase.rpc('role_change_problem', { p_role: key })) || '']));
    return Object.fromEntries(answers);
  },
  /** 117: who only an Admin can take off the team, because an approval depends on them: { user id: why } ({} before 117). */
  async approverLeavingProblems() {
    return unwrapOr({}, await supabase.rpc('approver_leaving_problems', {})) || {};
  },
  /** 042: the record of role changes, newest first (people managers only; [] before 042). */
  async listRoleChanges(limit = 200) {
    const res = await supabase.from('role_changes').select('*').order('id', { ascending: false }).range(0, limit - 1);
    if (res.error && /role_changes/.test(res.error.message || '')) return [];
    return unwrap(res);
  },

  // ---- Diagnostics (046) -------------------------------------------------------

  /** Errors and problem reports, most recent first (Admins; [] before 046), each with `who`. */
  async listClientErrors() {
    const data = unwrapOr([], await supabase.from('client_errors').select('*').order('last_at', { ascending: false }).range(0, 999));
    const ids = [...new Set(data.map((r) => r.user_id).filter(Boolean))];
    const people = ids.length ? (await supabase.from('profiles').select('id, full_name, email').in('id', ids)).data || [] : [];
    for (const r of data) {
      const p = people.find((x) => x.id === r.user_id);
      r.who = p ? p.full_name || p.email : r.user_id ? 'A deleted account' : '';
    }
    return data;
  },
  /** "Waiting on you" from every app (067): [{ app, kind, title, note, href, count, due, urgent }], most urgent first. */
  async myInbox() {
    const data = unwrapOr([], await supabase.rpc('my_inbox', {}));
    return Array.isArray(data) ? data : [];
  },
  /** What changed on things I follow (101): { unread, items: [{ id, app, kind, title, note, href, at, unread }] }, newest first. */
  async myUpdates() {
    return unwrap(await supabase.rpc('my_updates', {})) || { unread: 0, items: [] };
  },
  /** Allow someone to work in a Space or run it, or not now (159). The request comes with its line in my_inbox. */
  async answerSpaceAccess(id, yes) {
    unwrap(await supabase.rpc('pm_answer_access', { p_id: id, p_yes: yes }));
  },
  /** Allow someone to edit the wiring in GatorWire, or not now (134). The request comes with its line in my_inbox. */
  async answerWiringAccess(id, yes) {
    unwrap(await supabase.rpc('gw_answer', { p_request: id, p_yes: yes }));
  },
  /** Mark these updates as read, or all of them (null). */
  async readUpdates(ids = null) {
    unwrap(await supabase.rpc('my_updates_read', { p_ids: ids }));
  },
  /** New problem reports and errors in the last 24 hours (the Diagnostics badge). */
  async countRecentDiagnostics() {
    const since = new Date(Date.now() - 864e5).toISOString();
    const { count, error } = await supabase.from('client_errors').select('id', { count: 'exact', head: true }).eq('status', 'new').gte('last_at', since);
    return error ? 0 : count || 0;
  },
  async setClientErrorStatus(id, status) {
    unwrap(await supabase.rpc('set_client_error_status', { p_id: id, p_status: status }));
  },
  async purgeOldDiagnostics() {
    return unwrap(await supabase.rpc('purge_old_diagnostics', {}));
  },
  /** Notifications that gave up (null if you can't see the log). */
  async countFailedNotifications() {
    const { count, error } = await supabase.from('notification_outbox').select('id', { count: 'exact', head: true }).eq('status', 'failed');
    return error ? null : count || 0;
  },
  /** The newest database updates (the 041 ledger), newest first. */
  async listRecentMigrations(limit = 3) {
    const { data, error } = await supabase.from('schema_migrations').select('version, name, applied_at').order('version', { ascending: false }).limit(limit);
    return error ? [] : data;
  },

  // ---- Settings history ------------------------------------------------------

  /** Saved versions of settings and permissions, newest first. */
  async listSettingsHistory(limit = 150) {
    return unwrap(await supabase.from('settings_history').select('*').order('id', { ascending: false }).range(0, limit - 1));
  },
  /** 191: { now, then }: what a version would put back. */
  async settingsVersionChange(id) {
    return unwrap(await supabase.rpc('settings_version_change', { p_id: id }));
  },
  async restoreSettingsVersion(id) {
    unwrap(await supabase.rpc('restore_settings_version', { p_id: id }));
  },

  async updateMyProfile(fullName) {
    unwrap(await supabase.rpc('update_my_profile', { p_full_name: fullName }));
  },

  // ---- 052: alumni (SGAA) ----------------------------------------------------
  /** My alumni status: 'alum', 'pending', 'declined' or null (also null before 052). */
  async myAlumStatus(userId) {
    if (!userId) return null;
    const { data, error } = await supabase.from('sgaa_alumni').select('status').eq('user_id', userId).maybeSingle();
    return error ? null : data?.status || null;
  },
  /**
   * Did this former member graduate? People who manage people read it from the alumni list; everyone else on the team from the alumni
   * directory, so only of alums who are listed there. False when it can't be told.
   */
  async isAlum(userId) {
    if (await this.myAlumStatus(userId) === 'alum') return true;
    const { data, error } = await supabase.rpc('sgaa_directory');
    return !error && (data || []).some((a) => a.user_id === userId);
  },
  /** Everyone's alumni status, for People ({ userId: status }; empty before 052). */
  async listAlumStatuses() {
    const data = unwrapOr([], await supabase.from('sgaa_alumni').select('user_id, status').in('status', ['alum', 'pending', 'declined']));
    return Object.fromEntries(data.map((r) => [r.user_id, r.status]));
  },
  /** Someone graduated: they become a former member who keeps the alumni hub (and may sign in to it). */
  async graduatePerson(userId, note) {
    unwrap(await supabase.rpc('graduate_person', { p_user: userId, p_note: note || '' }));
  },
  /** A former member is (or isn't) an alum. */
  async setAlum(userId, on) {
    unwrap(await supabase.rpc('sgaa_set_alum', { p_user: userId, p_on: on }));
  },

  // ---- Notifications ---------------------------------------------------------

  async updateMyNotificationPrefs(email, teams) {
    unwrap(await supabase.rpc('update_my_notification_prefs', { p_email: email, p_teams: teams }));
  },
  /** Per-event choices: { event: { email: false, teams: false } } (missing = on). */
  /** Push notifications (189) for me: on or off on all my devices. The devices themselves: shared/push.js. */
  async updateMyPush(on) {
    unwrap(await supabase.rpc('update_my_push', { p_on: on }));
  },
  async removePushDevice(id) {
    unwrap(await supabase.rpc('push_remove_device', { p_id: id }));
  },
  async updateMyNotificationEvents(events) {
    unwrap(await supabase.rpc('update_my_notification_events', { p_events: events }));
  },
  /** The newest messages, and every one from the last 30 days that didn't go out, however many came after it (needs site.admin). */
  async listNotifications(limit = 100) {
    const rows = () => supabase.from('notification_outbox').select('id, created_at, event, email, channel, status, attempts, send_after, sent_at, error, maybe_arrived, payload');
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const [newest, stuck] = await Promise.all([
      rows().order('id', { ascending: false }).range(0, limit - 1),
      rows().in('status', ['failed', 'pending']).gte('created_at', since).order('id', { ascending: false }).range(0, 299),
    ]);
    const byId = new Map([...unwrap(newest), ...unwrap(stuck)].map((m) => [m.id, m]));
    return [...byId.values()].sort((a, b) => b.id - a.id);
  },
  async queueTestNotification(channel) {
    unwrap(await supabase.rpc('queue_test_notification', { p_channel: channel }));
  },
  async retryNotification(id) {
    unwrap(await supabase.rpc('retry_notification', { p_id: id }));
  },
  /** …although there's a doubt about it (retry_notification said which: OS428). */
  async retryNotificationAnyway(id) {
    unwrap(await supabase.rpc('retry_notification_anyway', { p_id: id }));
  },
  /** Every failed or waiting-to-try-again message from the last week: { retried, left_out } (124). onlyCount: how many it would be. */
  async retryFailedNotifications({ onlyCount = false } = {}) {
    return unwrap(await supabase.rpc('retry_failed_notifications', { p_only_count: onlyCount }));
  },
  /** Run the sender now and wait for its answer: { sent, teams (how many of those), failed, errors }. */
  async sendNotificationsNow() {
    if (!supabase.functions) throw new Error('Sending is not available in local test mode.');
    const { data, error } = await supabase.functions.invoke('send-notifications', { body: {} });
    if (error) {
      let detail = '';
      try {
        detail = (await error.context?.json?.())?.error || '';
      } catch {}
      throw new Error(detail || `The send-notifications function didn't answer (${error.message}). Is it deployed? See docs/MAINTAINING.md.`);
    }
    const result = typeof data === 'string' ? JSON.parse(data || '{}') : data;
    if (typeof result?.sent !== 'number') {
      throw new Error(
        `The send-notifications function answered, but not with one.solar's code (it said: ${JSON.stringify(result).slice(0, 120)}). ` +
          'In Supabase → Edge Functions → send-notifications → Code, replace everything with supabase/functions/send-notifications/index.ts and deploy again.'
      );
    }
    return result;
  },
};
