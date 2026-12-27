/**
 * The Treasurer's ledger (migration 018), as plain functions (tested in Node:
 * tests/ledger.test.mjs).
 *
 * A ledger line is either a request approved on this site (its description, cost
 * and order # come from the request; the Treasurer adds the department steps, M / E
 * and notes, and can change the budget category it counts toward) or a purchase logged on its own (bought outside the site).
 */

/**
 * The purchasing steps, in order, with the colors of the Treasurer's old spreadsheet legend.
 * The Treasurer can rename, recolor and hide them, and add steps (Finances › Purchases ›
 * Edit steps; settings "ledger", migration 025). The keys of these standard ones are fixed:
 * Ordered / Received come from the request, Paid is for purchases added on Finances.
 */
export const STANDARD_STEPS = [
  { key: 'to_submit', label: 'To submit', tone: 'gray', hint: 'Approved here, not sent to the department yet', counts: 'pipeline' },
  { key: 'sent', label: 'Request sent', tone: 'pink', hint: 'Sent to MAE / ECE purchasing', counts: 'pipeline' },
  { key: 'dept_approved', label: 'Dept approved', tone: 'lightgreen', hint: 'The department approved it', counts: 'pipeline' },
  { key: 'ordered', label: 'Ordered', tone: 'green', hint: 'Ordered by the department', counts: 'spent' },
  { key: 'received', label: 'Received', tone: 'teal', hint: 'Arrived', counts: 'spent' },
  { key: 'paid', label: 'Paid', tone: 'teal', hint: 'Paid with nothing to order (a debt, a reimbursement); counts as spent, like Received', counts: 'spent' },
  { key: 'cancelled', label: 'Cancelled', tone: 'red', hint: "Not happening; doesn't count toward budgets", counts: 'none' },
];
export const STEP_TONES = ['gray', 'pink', 'lightgreen', 'green', 'teal', 'blue', 'amber', 'orange', 'purple', 'red'];
const STANDARD_KEYS = new Set(STANDARD_STEPS.map((s) => s.key));
export const isStandardStep = (key) => STANDARD_KEYS.has(key);

// Live bindings: they change when the settings load (setLedgerSettings).
export let STEPS = STANDARD_STEPS;
export let SPENT = new Set(['ordered', 'received', 'paid']);
/** Steps a request's line can be at before it's ordered (set by the Treasurer). */
export let COMMITTED = new Set(['to_submit', 'sent', 'dept_approved']);
export let CATEGORY_NOTES = {};

/** Apply settings "ledger": { steps: [{ key, label, tone, hint, counts, hidden }], categoryNotes }. */
export function setLedgerSettings(ledger = {}) {
  const saved = Array.isArray(ledger?.steps) ? ledger.steps : [];
  STEPS = saved.length
    ? saved.map((x) => {
        const std = STANDARD_STEPS.find((s) => s.key === x.key);
        return {
          ...(std || { hint: '', counts: x.counts === 'spent' ? 'spent' : 'pipeline' }),
          key: x.key,
          label: String(x.label || std?.label || x.key),
          tone: STEP_TONES.includes(x.tone) ? x.tone : std?.tone || 'gray',
          hint: x.hint ?? std?.hint ?? '',
          hidden: !!x.hidden,
          ...(std ? {} : { counts: x.counts === 'spent' ? 'spent' : 'pipeline' }),
        };
      })
    : STANDARD_STEPS;
  // Standard steps someone's saved list is missing (it shouldn't be) go at the end.
  for (const std of STANDARD_STEPS) if (!STEPS.some((x) => x.key === std.key)) STEPS = [...STEPS, std];
  SPENT = new Set(STEPS.filter((x) => x.counts === 'spent').map((x) => x.key));
  COMMITTED = new Set(STEPS.filter((x) => x.counts === 'pipeline').map((x) => x.key));
  CATEGORY_NOTES = ledger?.categoryNotes && typeof ledger.categoryNotes === 'object' ? ledger.categoryNotes : {};
}

export const stepOf = (key) => STEPS.find((s) => s.key === key) || { key, label: key, tone: 'gray', hint: '', counts: 'pipeline' };
/** Steps to offer in a dropdown: not hidden, except the one it's at now. */
export const stepChoices = (filter, current) => STEPS.filter((x) => (!x.hidden || x.key === current) && filter(x));

/** Who places the order (the old sheet's M/E column). */
export const DEPTS = [['M', 'MAE'], ['E', 'ECE'], ['A', 'Other']];

const num = (v) => {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const answer = (r, key) => String(r?.[key] ?? r?.data?.[key] ?? '').trim();

/**
 * Ledger lines for a season: requests that are Approved / Ordered / Received (or
 * Cancelled after approval, migration 024), plus purchases logged on their own. `field` is the request field budgets go by (e.g.
 * the Cost center), so a request's category is its answer, unless the Treasurer
 * picked another one for its line (migration 020; `answer` keeps the request's own).
 */
export function ledgerLines({ requests = [], purchases = [], field = '', season = '' }) {
  const byRequest = new Map(purchases.filter((p) => p.request_id).map((p) => [p.request_id, p]));
  const lines = [];
  for (const r of requests) {
    if (!['Approved', 'Ordered', 'Received', 'Cancelled'].includes(r.status)) continue;
    if (season && r.season && r.season !== season) continue;
    const p = byRequest.get(r.id);
    // Ordered / Received / Cancelled come from the request itself; before that, the Treasurer's step.
    // (A line marked Cancelled on Finances before 024 counts as cancelled; 025 makes those cancelled requests.)
    const before = p && (COMMITTED.has(p.dept_status) || p.dept_status === 'cancelled') ? p.dept_status : 'to_submit';
    const status = { Ordered: 'ordered', Received: 'received', Cancelled: 'cancelled' }[r.status] || before;
    lines.push({
      key: `r:${r.id}`,
      kind: 'request',
      request: r,
      purchaseId: p?.id || null,
      description: r.title || 'Untitled request',
      number: r.request_number,
      amount: num(r.total),
      category: String(p?.category || '').trim() || (field ? answer(r, field) : ''),
      answer: field ? answer(r, field) : '',
      dept: p?.dept || '',
      status,
      orderNumber: r.order?.department_order_number || '',
      date: String(r.order?.order_date || r.latest_approval?.created_at || r.created_at || '').slice(0, 10),
      sortDate: String(r.order?.order_date || r.latest_approval?.created_at || r.created_at || ''),
      notes: p?.notes || '',
    });
  }
  for (const p of purchases) {
    if (p.request_id) continue;
    if (season && p.season !== season) continue;
    lines.push({
      key: `p:${p.id}`,
      kind: 'own',
      purchaseId: p.id,
      description: p.description || '',
      amount: p.amount === null || p.amount === undefined || p.amount === '' ? null : num(p.amount),
      category: p.category || '',
      dept: p.dept || '',
      status: p.dept_status || 'to_submit',
      orderNumber: p.order_number || '',
      date: String(p.purchased_on || '').slice(0, 10), // blank when not known (e.g. imported)
      sortDate: String(p.purchased_on || p.created_at || ''),
      notes: p.notes || '',
      vendor: p.vendor || '',
      org: p.subsystem_id || p.division_id || '',   // 133: a subsystem, or a whole division
    });
  }
  return lines;
}

/** Money of the lines that count (cancelled ones don't). */
const counts = (l) => l.status !== 'cancelled' && l.amount !== null;

/**
 * The budget table: one row per category (every budgeted one, plus any category a
 * line uses), with budget, spent (ordered + received), in the pipeline (to submit /
 * sent / approved by the department) and left = budget − both. Matching ignores
 * case and spaces. Lines with no category show as "(no category)". `order` is the
 * Treasurer's order of the categories (migration 021).
 *
 * Categories can sit inside others (058): `parents` is { child: parent }. Then a row's spent and pipeline
 * include everything under it (ownSpent / ownPipeline are its own lines), `left` compares that with its
 * budget, and `allocated` is what its sub-categories' budgets add up to (null if none has one), with
 * `unallocated` = budget − allocated (negative: the sub-budgets are more than its budget). Rows come in tree
 * order with `depth` and `parent`; the totals count each line once and each budget once (a budget under a
 * budgeted category is already part of that one).
 */
export function budgetTable(lines, amounts = {}, order = [], parents = {}) {
  const rows = new Map();
  const row = (name) => {
    const k = norm(name);
    if (!rows.has(k)) rows.set(k, { category: name || '(no category)', budget: null, spent: 0, pipeline: 0 });
    return rows.get(k);
  };
  for (const [name, amount] of Object.entries(amounts || {})) {
    if (amount === '' || amount === null || amount === undefined) continue;
    row(name).budget = num(amount);
  }
  // every category named as a parent or a child has a row, even with no budget or lines yet
  const up = new Map();
  for (const [child, parent] of Object.entries(parents || {})) {
    if (!String(child).trim() || !String(parent).trim() || norm(child) === norm(parent)) continue;
    row(parent);
    row(child);
    up.set(norm(child), norm(parent));
  }
  for (const l of lines.filter(counts)) {
    const r = row(l.category);
    if (SPENT.has(l.status)) r.spent += l.amount;
    else r.pipeline += l.amount;
  }
  // a loop (shouldn't happen: the database refuses them) is cut where it closes
  const parentOf = (k) => {
    const p = up.get(k);
    if (!p) return null;
    for (let x = p, n = 0; x && n < 50; x = up.get(x), n++) if (x === k) return null;
    return p;
  };
  const kids = new Map();
  for (const k of rows.keys()) {
    const p = parentOf(k);
    if (p) (kids.get(p) || kids.set(p, []).get(p)).push(k);
  }
  const rolled = new Map();
  const roll = (k) => {
    if (rolled.has(k)) return rolled.get(k);
    const r = rows.get(k);
    const sum = { spent: r.spent, pipeline: r.pipeline };
    rolled.set(k, sum);
    for (const c of kids.get(k) || []) {
      const s = roll(c);
      sum.spent += s.spent;
      sum.pipeline += s.pipeline;
    }
    return sum;
  };
  const budgetedAbove = (k) => {
    for (let p = parentOf(k), n = 0; p && n < 50; p = parentOf(p), n++) if (rows.get(p).budget !== null) return true;
    return false;
  };
  const shaped = new Map([...rows].map(([k, r]) => {
    const s = roll(k);
    const sub = (kids.get(k) || []).map((c) => rows.get(c).budget).filter((b) => b !== null);
    const allocated = sub.length ? round(sub.reduce((a, b) => a + b, 0)) : null;
    return [k, {
      ...r,
      ownSpent: round(r.spent),
      ownPipeline: round(r.pipeline),
      spent: round(s.spent),
      pipeline: round(s.pipeline),
      left: r.budget === null ? null : round(r.budget - s.spent - s.pipeline),
      parent: parentOf(k) ? rows.get(parentOf(k)).category : null,
      children: (kids.get(k) || []).length,
      allocated,
      unallocated: r.budget !== null && allocated !== null ? round(r.budget - allocated) : null,
    }];
  }));
  const list = [...shaped.values()];
  const total = {
    budget: round([...shaped].filter(([k]) => !budgetedAbove(k)).reduce((s, [, r]) => s + (r.budget || 0), 0)),
    spent: round(list.reduce((s, r) => s + r.ownSpent, 0)),
    pipeline: round(list.reduce((s, r) => s + r.ownPipeline, 0)),
  };
  total.left = round(total.budget - total.spent - total.pipeline);
  // The Treasurer's order; then budgeted categories (in the order they were set), then the rest; children
  // right under their parent, in the same order.
  const place = new Map((order || []).map((name, i) => [norm(name), i]));
  const rank = (r) => (place.has(norm(r.category)) ? place.get(norm(r.category)) : r.budget !== null ? 1e6 : 2e6);
  const index = new Map([...shaped.keys()].map((k, i) => [k, i]));
  const sorted = (keys) => [...keys].sort((a, b) => rank(shaped.get(a)) - rank(shaped.get(b)) || index.get(a) - index.get(b));
  const out = [];
  const walk = (k, depth) => {
    out.push({ ...shaped.get(k), depth });
    for (const c of sorted(kids.get(k) || [])) walk(c, depth + 1);
  };
  for (const k of sorted([...shaped.keys()].filter((k) => !parentOf(k)))) walk(k, 0);
  return { rows: out, total };
}

const round = (n) => Math.round(n * 100) / 100;

/**
 * Parts, services and discounts a sponsor or donor gives instead of money. They're worth something, but can't pay for
 * an order, so Finances and Sponsors keep them apart from cash. By the type: "In-kind (parts or services)", "Discount"…
 */
export const isInKind = (kind) => /in[\s-]?kind|discount|donated (parts|goods|services)/i.test(String(kind || ''));

/** Funding: totals of expected and received, plus what the Sponsors board brought in (and has been promised). */
/**
 * A source's amounts with the sponsor cards that count toward it (086): their paid money adds to Received,
 * and Expected is at least what's in plus what's committed (it usually already includes them, e.g. a drive's goal).
 */
export function fundAmounts(f) {
  const received = round(num(f.received) + num(f.sponsorIn));
  return { expected: round(Math.max(num(f.expected), received + num(f.sponsorDue))), received };
}

export function fundingTotals(funds = [], sponsorsReceived = 0, sponsorsPledged = 0) {
  // sponsors committed but not paid yet count as expected, not received
  const expected = round(funds.reduce((s, f) => s + fundAmounts(f).expected, 0) + sponsorsReceived + sponsorsPledged);
  const received = round(funds.reduce((s, f) => s + fundAmounts(f).received, 0) + sponsorsReceived);
  return { expected, received };
}

// ---- Importing the Treasurer's old spreadsheet -------------------------------------------

/** The old sheet's legend colors (cell fill of the item's row) → steps. */
const FILL_STEPS = {
  FFFFAAA4: 'sent', // Request Sent
  FFC6E0B4: 'dept_approved', // Approved
  FFA9D08E: 'dept_approved', // (a slightly darker "Approved" green)
  FF00B050: 'ordered', // MAE Ordered
  FFFF0000: 'cancelled', // Cancelled
};

/**
 * Read the old "Financials" sheet. `sheet` is { rows, cols, value(r, c), fill(r, c) } with
 * 1-based rows / columns, value as text, fill as an ARGB like "FF00B050" (or '').
 * Finds the header row by its titles ("Item Description", "Cost", …), so moved columns
 * still work. Returns { purchases, budgets, notes }.
 */
export function readFinancialsSheet(sheet) {
  let header = 0;
  const col = {};
  for (let r = 1; r <= Math.min(sheet.rows, 20) && !header; r++) {
    for (let c = 1; c <= sheet.cols; c++) {
      const v = norm(sheet.value(r, c));
      if (/item description|^description$/.test(v)) (col.description = c), (header = r);
    }
  }
  if (!header) throw new Error('Couldn\'t find the "Item Description" column in that sheet.');
  for (let c = 1; c <= sheet.cols; c++) {
    const v = norm(sheet.value(header, c));
    if (v === 'cost' || v === 'amount' || v === 'price') col.amount ??= c;
    else if (/^m\s*\/\s*e$|^dept/.test(v)) col.dept ??= c;
    else if (/subteam|category|subsystem/.test(v)) col.category ??= c;
    else if (/order\s*#|order number|ticket/.test(v)) col.order ??= c;
    else if (v === 'notes' || v === 'note') col.notes ??= c;
    else if (/total budget/.test(v)) col.budgetName = c, col.budget = c + 1;
    else if (/^date/.test(v)) col.date ??= c;
  }

  const purchases = [];
  for (let r = header + 1; r <= sheet.rows; r++) {
    const description = String(sheet.value(r, col.description) ?? '').trim();
    if (!description) continue;
    const amountText = col.amount ? String(sheet.value(r, col.amount) ?? '').trim() : '';
    const notes = col.notes ? String(sheet.value(r, col.notes) ?? '').trim() : '';
    let status = FILL_STEPS[String(sheet.fill(r, col.description) || '').toUpperCase()] || 'to_submit';
    if (/^cancel/i.test(notes)) status = 'cancelled';
    purchases.push({
      description,
      amount: amountText === '' ? '' : String(num(amountText)),
      dept: col.dept ? String(sheet.value(r, col.dept) ?? '').trim() : '',
      category: col.category ? String(sheet.value(r, col.category) ?? '').trim() : '',
      order_number: col.order ? String(sheet.value(r, col.order) ?? '').trim() : '',
      purchased_on: col.date ? String(sheet.value(r, col.date) ?? '').slice(0, 10) : '',
      notes,
      dept_status: status,
    });
  }

  // The budget table beside the ledger: "Total Budget" heading, then name / amount rows.
  const budgets = {};
  if (col.budget) {
    for (let r = header + 1; r <= sheet.rows; r++) {
      const name = String(sheet.value(r, col.budgetName) ?? '').trim();
      const amount = String(sheet.value(r, col.budget) ?? '').trim();
      if (!name || /^notes?$/i.test(name)) break;
      if (amount !== '' && Number.isFinite(num(amount))) budgets[name] = String(num(amount));
    }
  }

  // The notes under a "Notes" heading.
  const notes = [];
  for (let r = 1; r <= sheet.rows; r++) {
    for (let c = 1; c <= sheet.cols; c++) {
      const v = String(sheet.value(r, c) ?? '').trim();
      if (/^notes$/i.test(v) && c !== col.notes) {
        for (let rr = r + 1; rr <= sheet.rows; rr++) {
          const line = String(sheet.value(rr, c) ?? '').trim();
          if (line) notes.push(line);
        }
      }
    }
  }
  return { purchases, budgets, notes: notes.join('\n') };
}

// ---- Budget tab: moving categories around, and adding several at once ----------------------------

/**
 * Move category `name` (with everything under it) next to `target` ('before' / 'after', taking target's
 * parent) or into it ('into', as its last sub-category). `rows` is budgetTable().rows (in the order shown).
 * Returns the new { parents, order }, or null when it can't go there (itself, or inside what's under it).
 */
export function moveBudgetRow(rows, parents, name, target, where) {
  const named = rows.filter((r) => r.category !== '(no category)');
  const k = norm(name);
  const t = norm(target);
  const i = named.findIndex((r) => norm(r.category) === k);
  const j = named.findIndex((r) => norm(r.category) === t);
  if (i < 0 || j < 0 || i === j || !['before', 'after', 'into'].includes(where)) return null;
  const end = (list, at) => {
    let e = at + 1;
    while (e < list.length && list[e].depth > list[at].depth) e += 1;
    return e;
  };
  const block = named.slice(i, end(named, i));
  if (block.some((r) => norm(r.category) === t)) return null;
  const rest = [...named.slice(0, i), ...named.slice(end(named, i))];
  const tj = rest.findIndex((r) => norm(r.category) === t);
  const pos = where === 'before' ? tj : end(rest, tj);
  const order = [...rest.slice(0, pos), ...block, ...rest.slice(pos)].map((r) => r.category);
  const parent = where === 'into' ? named[j].category : named[j].parent;
  const next = Object.fromEntries(Object.entries(parents || {}).filter(([c]) => norm(c) !== k));
  if (parent) next[named[i].category] = parent;
  return { parents: next, order };
}

/** The category just before (dir -1) or after (dir 1) `name` under the same parent, or null. */
export function budgetSibling(rows, name, dir) {
  const named = rows.filter((r) => r.category !== '(no category)');
  const i = named.findIndex((r) => norm(r.category) === norm(name));
  if (i < 0) return null;
  const me = named[i];
  for (let x = i + dir; x >= 0 && x < named.length; x += dir) {
    if (named[x].depth < me.depth) return null;
    if (named[x].depth === me.depth) return norm(named[x].parent) === norm(me.parent) ? named[x].category : null;
  }
  return null;
}

/**
 * "Name, amount" per line, for adding several categories at once: "Cells, 1200", "Cells; $1,200",
 * "Cells<tab>1200", "Cells $1,200", or just "Cells" (no budget yet). Amounts come back as "1200.00" ('' for none).
 */
export function parseBudgetLines(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^(.+?)\s*(?:[,;\t]|\s(?=\$))\s*\$?\s*(-?[\d,]*\d(?:\.\d{1,2})?)\s*$/);
    const name = (m ? m[1] : line).replace(/[,;\t\s]+$/, '').trim();
    const amount = m ? Number(m[2].replace(/,/g, '')) : NaN;
    return { name, amount: Number.isFinite(amount) ? amount.toFixed(2) : '' };
  }).filter((x) => x.name);
}
