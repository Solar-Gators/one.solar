/**
 * Finances → Overview: where the season stands before anything else. What's spent against what came in, how much of the
 * budget is left, where the money went, and what the Treasurer has to do. Every number opens the lines behind it.
 * The sums are in js/financeMath.js and js/ledger.js.
 */
import { esc, fmtMoney, fmtDate } from '../ui.js';
import { NEAR } from '../workflow.js';
import { SPENT } from '../ledger.js';
import { monthsOf, seasonYears, seasonGone, spendingCurve } from '../financeMath.js';

/** "$1,532", or "-$1,532": whole dollars, for numbers read at a glance (the exact amount is in the title). */
// "Show subcategories" in the charts: one choice for the pie and the Overview's months, remembered in this browser
const SUBS = 'onesolar.finances.subs';
let subsOn = null;
export function showSubs(to) {
  try {
    if (to !== undefined) localStorage.setItem(SUBS, to ? '1' : '');
    else subsOn ??= localStorage.getItem(SUBS) === '1';
  } catch { /* private window: it just isn't remembered */ }
  if (to !== undefined) subsOn = to;
  return !!subsOn;
}
export const subsSwitch = () => `<label class="fin-subs"><input type="checkbox" data-subs ${showSubs() ? 'checked' : ''}> Show subcategories</label>`;

export const whole = (n) => `${Math.round(n) < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TOP = 7;

/** A bar: spent, then approved (lighter), with a mark for today. gone: how much of the season has passed (0 to 1), or null. */
export function useBar({ budget, spent, pipeline = 0 }, gone = null) {
  if (!(budget > 0)) return '';
  const a = Math.max(0, Math.min(100, (spent / budget) * 100));
  const b = Math.max(0, Math.min(100 - a, (pipeline / budget) * 100));
  return `<span class="fin-bar${spent + pipeline > budget ? ' is-over' : ''}" title="${esc(`${fmtMoney(spent)} spent, ${fmtMoney(pipeline)} approved, of ${fmtMoney(budget)}`)}"><i style="width:${a}%"></i><i class="is-next" style="width:${b}%"></i>${
    gone > 0 && gone < 1 ? `<b style="left:${gone * 100}%"></b>` : ''}</span>`;
}

/** A round number at or above n for the top of a chart. */
export function niceTop(n) {
  if (!(n > 0)) return 1000;
  const step = 10 ** Math.floor(Math.log10(n));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((x) => x * step).find((x) => x >= n);
}
/** "2026-10" as "October 2026", or just "Oct". */
export const monthName = (m, short = '') => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-US', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
export const shortMoney = (n) => (Math.abs(n) >= 1000 ? `$${Math.round(n / 100) / 10}K` : `$${Math.round(n)}`);

function curve(s, gone) {
  const now = spendingCurve(s.lines, s.season);
  const before = s.lastLines?.length ? spendingCurve(s.lastLines, s.lastSeason).points : [];
  if (now.points.length < 2 || !seasonYears(s.season)) return '';
  const { received } = s.funding;
  const top = niceTop(Math.max(now.points.at(-1).total, received, before.at(-1)?.total || 0) * 1.05);
  const x = (v) => (v * 100).toFixed(2);
  const y = (v) => (100 - (v / top) * 100).toFixed(2);
  // the total steps up on the day of each purchase
  const steps = (points, end) => `M0 ${y(0)}${points.slice(1).map((p) => `H${x(p.at)}V${y(p.total)}`).join('')}H${x(Math.max(end, points.at(-1).at))}`;
  const path = steps(now.points, gone);
  const end = Math.max(gone, now.points.at(-1).at);
  const line = 'fill="none" vector-effect="non-scaling-stroke"';
  return `<div class="fin-curve" role="img" aria-label="${esc(`Spending through the season: ${whole(now.points.at(-1).total)} so far, against ${whole(received)} received${before.length > 1 ? `. Last season ended at ${whole(before.at(-1).total)}` : ''}.`)}">
      <div class="fin-curve-y" aria-hidden="true">${[1, 2 / 3, 1 / 3, 0].map((k) => `<span>${shortMoney(top * k)}</span>`).join('')}</div>
      <div class="fin-curve-plot" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          ${[0, 33.33, 66.67, 100].map((v) => `<line x1="0" x2="100" y1="${v}" y2="${v}" class="is-grid" vector-effect="non-scaling-stroke"/>`).join('')}
          ${before.length > 1 ? `<path d="${steps(before, 1)}" class="is-before" ${line}/>` : ''}
          ${received > 0 ? `<line x1="0" x2="100" y1="${y(received)}" y2="${y(received)}" class="is-in" vector-effect="non-scaling-stroke"/>` : ''}
          <path d="${path}V${y(0)}H0Z" class="is-area"/><path d="${path}" class="is-now" ${line}/>
        </svg>
        <span class="fin-curve-dot" style="left:${x(end)}%;top:${y(now.points.at(-1).total)}%"></span>
      </div>
      <div class="fin-curve-x" aria-hidden="true">${monthsOf(s.season).map((m) => `<span>${monthName(m, 'short')}</span>`).join('')}</div>
    </div>
    <p class="fin-key muted small"><span class="is-now">This season</span>${received > 0 ? `<span class="is-in">Received so far, ${whole(received)}</span>` : ''}${before.length > 1 ? `<span class="is-before">Last season</span>` : ''}${
      now.undated ? `<span>${whole(now.undated)} has no date, so it isn't on the line</span>` : ''}</p>`;
}

/** What the Treasurer should look at, most pressing first: [{ title, note, act, run }]. */
function needs(s) {
  const out = [];
  const waiting = s.lines.filter((l) => l.status === 'to_submit');
  if (waiting.length) out.push({ title: `${plural(waiting.length, 'purchase')} to submit`, note: `${whole(waiting.reduce((t, l) => t + (l.amount || 0), 0))} approved, not sent yet`, act: 'Open', go: { status: 'to_submit' } });
  const late = s.due.filter((d) => d.late);
  if (late.length) out.push({ title: `${plural(late.length, 'source')} past the expected date`, note: `${whole(late.reduce((t, d) => t + d.amount, 0))}, the oldest due ${fmtDate(late.map((d) => d.date).sort()[0])}`, act: 'Follow up', tab: 'funding' });
  const over = s.table.rows.filter((r) => r.left !== null && r.left < 0).sort((a, b) => a.left - b.left);
  for (const r of over.slice(0, 2)) out.push({ title: `${r.category} is ${whole(-r.left)} over`, note: `Its budget is ${whole(r.budget)}`, act: 'Look', category: r.category });
  if (over.length > 2) out.push({ title: `${over.length - 2} more over budget`, note: over.slice(2, 5).map((r) => r.category).join(', '), act: 'Look', tab: 'budget' });
  const near = s.table.rows.filter((r) => r.budget > 0 && r.left >= 0 && (r.spent + r.pipeline) / r.budget >= NEAR);
  if (near.length) out.push({ title: near.length === 1 ? `${near[0].category} is nearly out` : `${near.length} categories are nearly out`, note: near.length === 1 ? `${whole(near[0].left)} left` : near.slice(0, 3).map((r) => r.category).join(', '), act: 'Look', ...(near.length === 1 ? { category: near[0].category } : { tab: 'budget' }) });
  const bare = s.receiptsKnown ? s.lines.filter((l) => SPENT.has(l.status) && l.amount > 0 && !s.fileCount(l)) : [];
  if (bare.length) out.push({ title: `${plural(bare.length, 'purchase')} without a receipt`, note: 'Bought, with no file attached', act: 'Open', go: { receipt: 'missing' } });
  return out;
}

export function drawOverview(box, s) {
  const { table, funding } = s;
  const { budget, spent, pipeline, left } = table.total;
  const gone = seasonGone(s.season, s.today);
  const over = funding.received > 0 && funding.onHand < 0;
  const pace = budget && gone !== null && gone > 0 && gone < 1 ? `${Math.round((spent / budget) * 100)}% of the budget is spent, ${Math.round(gone * 100)}% of the season is gone.` : '';
  const main = table.rows.filter((r) => !r.depth && r.spent > 0).sort((a, b) => b.spent - a.spent);
  const list = needs(s);
  const num = (key, value, exact, attrs) => `<button type="button" class="fin-num" data-stat="${key}" title="${esc(fmtMoney(exact))}. Click to see what's in it" ${attrs}>${value}</button>`;
  box.innerHTML = `<div class="fin-over">
    <section class="card">
      <div class="fin-head"><div><p class="muted small">Spent this season</p>
        <p class="fin-big">${num('spent', whole(spent), spent, 'data-go-status="@spent"')}</p></div></div>
      <p class="fin-say">${over ? `<strong class="is-bad">${whole(-funding.onHand)} more than the money received so far.</strong>` : funding.received > 0 ? `<strong>${whole(funding.onHand)} of the money received is still on hand.</strong>` : ''} <span class="muted">${pace}</span></p>
      ${curve(s, gone) || `<p class="muted fin-none">${spent ? 'Purchases without dates can\'t be drawn.' : 'Nothing is bought yet this season. The chart starts with the first order.'}</p>`}
    </section>
    <section class="card fin-stand"><h2>Where we stand</h2>
      <div><div class="fin-row"><strong>Budget</strong><span class="muted">${budget ? num('budget', whole(budget), budget, 'data-go-tab="budget"') : '<button type="button" class="link-btn" data-go-tab="budget">Set budgets</button>'}</span></div>
        ${useBar(table.total, gone)}
        <div class="fin-row small"><span>${whole(spent)} spent${pipeline ? ` · ${num('pipeline', `${whole(pipeline)} approved`, pipeline, 'data-go-status="@waiting"')}` : ''}</span>${budget ? `<strong class="${left < 0 ? 'is-bad' : ''}">${left < 0 ? `${whole(-left)} over` : `${whole(left)} left`}</strong>` : ''}</div></div>
      <div><div class="fin-row"><strong>Money coming in</strong><span class="muted">${funding.expected ? `${num('expected', whole(funding.expected), funding.expected, 'data-go-tab="funding"')} expected` : '<button type="button" class="link-btn" data-go-tab="funding">Add sources</button>'}</span></div>
        ${funding.expected > 0 ? `<span class="fin-bar is-money"><i style="width:${Math.max(0, Math.min(100, (funding.received / funding.expected) * 100))}%"></i></span>` : ''}
        <div class="fin-row small"><span>${num('received', `${whole(funding.received)} received`, funding.received, 'data-go-tab="funding"')}</span>${funding.expected > funding.received ? `<strong>${whole(funding.expected - funding.received)} to come</strong>` : ''}</div>
        ${funding.inKind ? `<p class="muted small">Plus ${whole(funding.inKind)} in donated parts, which isn't money.</p>` : ''}</div>
      <div class="fin-row fin-cash"><strong>Cash on hand</strong>${funding.received ? num('cash', whole(funding.onHand), funding.onHand, `data-go-tab="cash"${funding.onHand < 0 ? ' data-bad' : ''}`) : '<span class="muted">Enter what was received in Funding</span>'}</div>
    </section>
    <section class="card"><div class="fin-row"><h2>Where it went</h2>${main.length ? '<span class="muted small">Click one for its purchases</span>' : ''}</div>
      ${main.length ? `<div class="fin-went">${main.slice(0, TOP).map((r) => `<button type="button" data-go-category="${esc(r.category)}"><span class="fin-went-name">${esc(r.category === '(no category)' ? 'No category' : r.category)}</span>
          <span class="fin-went-bar"><i style="width:${Math.max(1, (r.spent / main[0].spent) * 100)}%"></i></span><strong title="${esc(fmtMoney(r.spent))}">${whole(r.spent)}</strong><span class="muted small">${Math.round((r.spent / spent) * 100)}%</span></button>`).join('')}</div>
        ${main.length > TOP ? `<button type="button" class="link-btn" data-go-tab="budget">All ${main.length} categories</button>` : ''}` : '<p class="muted fin-none">Nothing is bought yet.</p>'}
    </section>
    <section class="card"><h2>${s.canEdit ? 'Needs you' : 'Needs the Treasurer'}</h2>
      ${list.length ? `<ul class="fin-needs">${list.map((n, i) => `<li><div><strong>${esc(n.title)}</strong><div class="muted small">${esc(n.note)}</div></div><button type="button" class="btn btn-sm" data-need="${i}" aria-label="${esc(`${n.act}: ${n.title}`)}">${esc(n.act)}</button></li>`).join('')}</ul>`
        : '<p class="muted fin-none">Nothing right now.</p>'}
    </section></div>`;
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.goStatus) return s.openPurchases({ status: b.dataset.goStatus });
    if (b.dataset.goCategory) return s.openPurchases({ status: '@spent', category: b.dataset.goCategory });
    if (b.dataset.goTab) return s.openTab(b.dataset.goTab);
    const n = b.dataset.need && list[Number(b.dataset.need)];
    if (!n) return;
    if (n.go) s.openPurchases(n.go);
    else s.openTab(n.tab || 'budget', n.category);
  });
}
