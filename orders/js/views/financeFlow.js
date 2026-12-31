/**
 * Finances → Funding, the picture on top: where the season's money comes from, on the left, through the season's money in the
 * middle, to what it was spent on and what's left, on the right. The paler, dashed bands are expected and not in yet. More spent
 * than came in is a marked part of the middle, never a band from nowhere. A source opens its own page, a category its page in
 * Budget, and "Left" says how it's worked out. Narrow screens get it turned: the sources above, the money running down the side.
 * "Whole season" adds what isn't spent of each budget, paler too, so both sides show what's expected and "Left over" is after all of it.
 * The numbers are moneyFlow() in js/financeMath.js.
 */
import { esc, fmtMoney, fmtDate } from '../ui.js';
import { BOARD, moneyFlow, flowSays } from '../financeMath.js';
import { NO_CATEGORY } from '../ledger.js';
import { at } from './financeState.js';
import { whole, shortMoney, showSubs, subsSwitch } from './financeParts.js';
import { kindTile, vendorTile } from '../../../shared/look.js';
import { pointAt } from '../../../shared/point-card.js';

const MID = 10;    // how wide the middle and the ends are
const NODE = 7;
const ROW = 38;    // a name and its amount
const KID = 19;    // a subcategory: one line
const END = ' data-point-anchor';   // the small card stands beside a band's end
const TILE = 28;   // a source's logo, beside its name
const TURN = 700;  // narrower than this, it's turned; with subcategories, which need a column more, sooner
const TURN_SUBS = 900;

/** The address of a source's own page. */
export const sourceHref = (key) => at(`funding/${encodeURIComponent(key)}`);
export const sourceLink = (key, label = key) => `<a href="${esc(sourceHref(key))}" data-go-source="${esc(key)}">${esc(label)}</a>`;

/** So far, or with what's still expected on both sides: this browser remembers it. */
let plan = null;
function showPlan(to) {
  try {
    if (to !== undefined) localStorage.setItem('fin-flow-plan', to ? '1' : '0');
    plan = to ?? plan ?? localStorage.getItem('fin-flow-plan') !== '0';
  } catch { plan = to ?? plan ?? true; }
  return plan;
}
const planSwitch = () => `<div class="segmented flow-plan" role="group" aria-label="What to show">${[['1', 'Whole season'], ['0', 'So far']].map(([v, l]) => `<button type="button" data-plan="${v}" aria-pressed="${showPlan() === (v === '1')}">${l}</button>`).join('')}</div>`;

let pen = null;
/** A name cut to the room there is. */
function fit(text, room, font) {
  pen ??= document.createElement('canvas').getContext('2d');
  pen.font = font;
  room -= 6;   // (figures are drawn a little wider than they measure)
  if (pen.measureText(text).width <= room) return text;
  let n = text.length;
  while (n > 1 && pen.measureText(`${text.slice(0, n)}…`).width > room) n -= 1;
  return `${text.slice(0, n).trimEnd()}…`;
}
/** How wide a text is drawn. */
function wideOf(text, font) {
  fit('', 0, font);
  return pen.measureText(text).width;
}
/** The first of these that fits: an amount goes short ("$2.6K") before it would be cut. */
const fits = (list, room, font) => list.find((x) => fit(x, room, font) === x) || fit(list.at(-1), room, font);
/** A name and its amount on one line: the amount goes short ("$2.6K") before the name is cut. */
function oneLine(name, sums, room, font) {
  const left = (sum) => { fit('', 0, font); return room - 6 - pen.measureText(sum).width; };
  const sum = sums.find((x) => fit(name, left(x), font) === name) || sums.at(-1);
  return { name: fit(name, left(sum), font), sum };
}

export function drawFlow(box, s) {
  const both = !s.over && s.table.total.budget > 0;   // a season that ended has nothing expected any more
  const count = () => moneyFlow({ funds: s.funds, table: s.table, board: s.sponsors, due: s.due, over: s.over, plan: both && showPlan() });
  let flow = count();
  let explained = false;
  let drawnAt = 0;

  /** All of a band's numbers, to the cent, for a screen reader. Pointing at it opens a small card with what isn't beside it already. */
  const words = {
    in: (x) => (x.refund ? `${x.name}: ${fmtMoney(x.got)} more came back than was spent` : `${x.name}: ${[x.got || !x.due ? `${fmtMoney(x.got)} in` : '', x.due ? `${fmtMoney(x.due)} still to come${x.late ? `, late since ${fmtDate(x.date)}` : x.date ? `, expected by ${fmtDate(x.date)}` : ''}` : ''].filter(Boolean).join(', ')}`),
    out: (x) => (x.owed ? `${x.name}: ${fmtMoney(x.amount)} short, paid from this season` : `${x.name}: ${fmtMoney(x.amount)} spent${x.budget ? ` of ${fmtMoney(x.budget)}` : ''}${x.next ? `, ${fmtMoney(x.next)} ${x.budget ? 'still to spend' : 'approved'}` : ''}${x.past ? `, ${fmtMoney(x.past)} over its budget` : ''}${x.rest && showSubs() ? `, ${fmtMoney(x.rest)} of it not in a subcategory` : ''}`),
    left: () => (flow.planned !== undefined ? (flow.gap ? `${fmtMoney(flow.gap)} more is planned than is expected to come in` : `${fmtMoney(flow.leftDue)} left over, once everything expected is in and every budget is spent`) : flow.gap ? `${fmtMoney(flow.gap)} more was spent than came in${flow.leftDue ? `. Once the rest is in, ${fmtMoney(flow.leftDue)} is left` : ''}` : `${fmtMoney(flow.left)} left${flow.leftDue ? `, ${fmtMoney(flow.left + flow.leftDue)} once the rest is in` : ''}`),
  };
  const sums = (m) => ({
    in: (x) => (x.refund ? `${m(x.got)} came back` : x.due ? (x.got ? `${m(x.got)}, ${m(x.due)} ${x.late ? 'late' : 'to come'}` : `${m(x.due)} ${x.late ? 'late' : 'to come'}`) : m(x.got)),
    out: (x) => (x.owed ? `${m(x.amount)} short` : x.budget ? `${m(x.amount)} of ${m(x.budget)}` : x.next ? `${m(x.amount)}, ${m(x.next)} approved` : m(x.amount)),
    left: () => '',   // the figures above the picture say it
  });
  const sub = Object.fromEntries(['in', 'out', 'left'].map((k) => [k, (x) => [whole, shortMoney].map((m) => sums(m)[k](x))]));
  // a link to its page, with everything of it inside: pointing anywhere on it lights it up
  const link = (x, kind, inside) => {
    const label = words[kind](x);
    const goes = kind === 'left' ? 'href="#" role="button" data-left aria-expanded="' + explained + '"'
      : (kind === 'in' && !x.refund) || x.owed ? `href="${esc(sourceHref(x.key))}" data-go-source="${esc(x.key)}"`
        : `href="${at(`budget/${encodeURIComponent(x.key)}`)}" data-go-category="${esc(x.key === NO_CATEGORY ? '' : x.key)}"`;
    const card = kind === 'left' ? '' : pointAt(flowSays(kind, x, { table: s.table, lines: s.lines, over: s.over, all: flow.came + flow.coming, subs: showSubs(), day: fmtDate }),
      { side: kind === 'in' ? 'right' : 'left', color: kind === 'in' && !x.refund ? 'var(--fin-money)' : '' });
    return `<a ${goes} aria-label="${esc(label)}"${card}>${inside}</a>`;
  };
  const tone = (x) => (x.owed ? 'is-owed' : `pie-${x.tone}`);
  const n1 = (v) => v.toFixed(1);
  const rect = (cls, x, y, w, h, end = '') => `<rect class="${cls}"${end} x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(Math.max(1.5, h))}"/>`;
  /** A source's logo. Money that came back to a category isn't from a company, so it has none. */
  const logo = (x, left, mid) => (x.refund ? '' : `<foreignObject x="${n1(left)}" y="${n1(mid - TILE / 2)}" width="${TILE}" height="${TILE}" aria-hidden="true">${
    x.key === BOARD ? kindTile('sponsors', { name: '' }).replace('tone-gray', 'tone-blue') : vendorTile(x.name, { name: '' })}</foreignObject>`);
  const hit = (x, y, w, h) => `<rect class="is-hit" x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" rx="4"/>`;

  const sized = (x) => x.amount + (x.next || 0);
  const planned = () => flow.planned !== undefined;
  const inAll = () => flow.came + (planned() ? flow.coming : 0);
  const leftName = () => (planned() ? 'Left over' : flow.left ? 'Left' : 'Left later');
  const kidSums = (c) => [whole, shortMoney].map((f) => (planned() && c.budget ? `${f(c.amount)} of ${f(c.budget)}` : c.next ? `${f(c.amount)}, ${f(c.next)} approved` : f(c.amount)));
  const gapWords = () => (planned() ? ['More planned', 'than we expect'] : ['More spent', 'than came in']);
  const inWords = () => (planned() && flow.coming ? `${whole(inAll())} expected${flow.ins.some((x) => x.refund) ? ', money back included' : ' in all'}` : flow.came ? `${whole(flow.came)} in` : planned() ? 'No money expected yet' : 'Nothing in yet');

  /** Side by side. */
  const wide = (W, fonts) => {
    const names = [];   // the categories' names, drawn last: on top of the bands that go on to their subcategories
    const subs = flow.hasSubs && showSubs();
    const thick = Math.max(260, Math.min(340, W * 0.3));
    const k = thick / flow.total;
    const room = Math.max(150, Math.min(230, W * 0.2));
    const xIn = room + 12;
    const xOut = subs ? Math.round(W * 0.56) : W - room - 12 - NODE;
    const xKid = W - Math.min(250, W * 0.25) - NODE;
    const xMid = Math.round((xIn + NODE + xOut - MID) / 2);
    const kidsOf = (x) => (subs ? x.kids : []);
    const kidRow = (c, x) => Math.max(KID, sized(c) * k * x.squeeze);
    const ins = flow.ins.map((x) => ({ x, t: (x.got + x.due) * k, h: Math.max(ROW, (x.got + x.due) * k) }));
    const outs = flow.outs.map((x) => ({ x, t: sized(x) * k, h: Math.max(ROW, sized(x) * k, kidsOf(x).reduce((t, c) => t + kidRow(c, x), 0)) }));
    const leftT = (flow.left + flow.leftDue) * k;
    if (leftT > 0) outs.push({ left: true, t: leftT, h: Math.max(ROW, leftT) });
    const tall = (list) => list.reduce((t, r) => t + r.h, 0) + 10 * Math.max(0, list.length - 1);
    const TOP = 26;
    const body = Math.max(thick, tall(ins), tall(outs));
    const H = TOP + body + (flow.gap ? 28 : 6);
    const yMid = TOP + (body - thick) / 2;
    const place = (list) => {
      const free = body - tall(list);
      const gap = 10 + (list.length > 1 ? Math.min(34, free / (list.length - 1)) : 0);
      let at = TOP + (body - list.reduce((t, r) => t + r.h, 0) - gap * Math.max(0, list.length - 1)) / 2;
      for (const r of list) {
        r.y = at;
        r.a = at + (r.h - r.t) / 2;
        at += r.h + gap;
      }
    };
    place(ins);
    place(outs);
    const band = (cls, x0, y0, x1, y1, t) => { const h = (x0 + x1) / 2; const w = Math.max(1.5, t); return `<path class="${cls}" d="M${n1(x0)} ${n1(y0)}C${n1(h)} ${n1(y0)} ${n1(h)} ${n1(y1)} ${n1(x1)} ${n1(y1)}V${n1(y1 + w)}C${n1(h)} ${n1(y1 + w)} ${n1(h)} ${n1(y0 + w)} ${n1(x0)} ${n1(y0 + w)}Z"/>`; };
    const label = (x, y, name, under, width, end) => `<text x="${n1(x)}" y="${n1(y - 3)}" text-anchor="${end ? 'end' : 'start'}"><tspan class="is-name">${esc(fit(name, width, fonts.name))}</tspan><tspan class="is-sum" x="${n1(x)}" dy="16">${esc(fits(under, width, fonts.sum))}</tspan></text>`;

    let got = yMid;
    let due = yMid + flow.came * k;
    const left = ins.map(({ x, a, t, y, h }) => {
      const tg = x.got * k;
      const td = x.due * k;
      const art = `${x.due ? band('is-next', xIn + NODE, a + tg, xMid, due, td) + rect('is-next', xIn, a + tg, NODE, td, END) : ''}${x.got ? band('is-money', xIn + NODE, a, xMid, got, tg) + rect('is-money', xIn, a, NODE, tg, END) : ''}`;
      got += tg;
      due += td;
      const width = room - 4 - TILE - 8;
      const words = Math.max(wideOf(fit(x.name, width, fonts.name), fonts.name), wideOf(fits(sub.in(x), width, fonts.sum), fonts.sum));
      return link(x, 'in', hit(0, y, xIn + NODE, h) + art + logo(x, Math.max(0, room - words - 10 - TILE), a + t / 2) + label(room, a + t / 2, x.name, sub.in(x), width, true));
    }).join('');
    let at = yMid;
    const right = outs.map((r) => {
      const { x, a, t, y, h } = r;
      const mid = a + t / 2;
      if (r.left) {
        const tl = flow.left * k;
        const td = flow.leftDue * k;
        // what's left now comes off what came in, the rest off what's expected
        const from = yMid + thick - td;
        const art = `${td ? band('is-next', xMid + MID, from, xOut, a + tl, td) + rect('is-next', xOut, a + tl, NODE, td) : ''}${tl ? band('is-money', xMid + MID, at, xOut, a, tl) + rect('is-money', xOut, a, NODE, tl) : ''}`;
        return link(null, 'left', hit(xOut, y, W - xOut, h) + art + label(xOut + NODE + 10, mid, leftName(), sub.left(), W - xOut - NODE - 12));
      }
      const ts = x.amount * k;   // spent, then what's still to spend
      const main = `${ts ? band(tone(x), xMid + MID, at, xOut, a, ts) + rect(tone(x), xOut, a, NODE, ts, END) : ''}${t > ts ? band(`${tone(x)} is-plan`, xMid + MID, at + ts, xOut, a + ts, t - ts) + rect(`${tone(x)} is-plan`, xOut, a + ts, NODE, t - ts, END) : ''}`;
      at += t;
      let from = a;
      const kids = kidsOf(x);
      let slot = y + (h - kids.reduce((s1, c) => s1 + kidRow(c, x), 0)) / 2;
      const more = kids.map((c) => {
        const tk = sized(c) * k * x.squeeze;
        const tks = c.amount * k * x.squeeze;
        const ch = kidRow(c, x);
        const ky = slot + (ch - tk) / 2;
        slot += ch;
        const art = `${tks ? band(`${tone(c)} is-sub`, xOut + NODE, from, xKid, ky, tks) + rect(`${tone(c)} is-sub`, xKid, ky, NODE, tks, END) : ''}${tk > tks ? band(`${tone(c)} is-sub is-plan`, xOut + NODE, from + tks, xKid, ky + tks, tk - tks) + rect(`${tone(c)} is-sub is-plan`, xKid, ky + tks, NODE, tk - tks, END) : ''}`;
        from += tk;
        const { name, sum } = oneLine(c.name, kidSums(c), W - xKid - NODE - 16, fonts.sum);
        return link(c, 'out', `${hit(xKid, ky + tk / 2 - KID / 2, W - xKid, KID)}${art}<text x="${n1(xKid + NODE + 10)}" y="${n1(ky + tk / 2 + 4.5)}"><tspan>${esc(name)}</tspan><tspan class="is-sum" dx="6">${sum}</tspan></text>`);
      }).join('');
      const end = subs ? xKid - 14 : W;
      names.push(label(xOut + NODE + 10, mid, x.name, sub.out(x), end - xOut - NODE - 12));
      return `<g class="is-group">${link(x, 'out', hit(xOut, mid - ROW / 2, end - xOut, ROW) + main)}${more}</g>`;
    }).join('');
    const short = flow.gap ? `<rect class="is-short" x="${xMid}" y="${n1(yMid + inAll() * k)}" width="${MID}" height="${n1(Math.max(2, flow.gap * k))}"/>
      ${link(null, 'left', `${hit(xMid - 130, yMid + thick + 5, 260 + MID, 22)}<text class="is-short-text" x="${xMid + MID / 2}" y="${n1(yMid + thick + 20)}" text-anchor="middle">${gapWords().join(' ')}</text>`)}` : '';
    return `<svg class="flow-art" width="${W}" height="${n1(H)}" viewBox="0 0 ${W} ${n1(H)}" role="group" aria-label="Where the money comes from, and where it goes">
      ${left}${right}<g aria-hidden="true">${names.join('')}</g><rect class="is-mid" x="${xMid}" y="${n1(yMid)}" width="${MID}" height="${n1(flow.came * k)}"/>${flow.coming ? `<rect class="is-mid is-next" x="${xMid}" y="${n1(yMid + flow.came * k)}" width="${MID}" height="${n1(flow.coming * k)}"/>` : ''}${short}
      <text class="flow-mid" x="${xMid + MID / 2}" y="${n1(yMid - 10)}" text-anchor="middle">${inWords()}</text></svg>`;
  };

  /** Turned, for phones: each source runs into the money on the right side, which runs down to what it was spent on. */
  const turned = (W, fonts) => {
    const subs = flow.hasSubs && showSubs();
    const thick = Math.min(110, W * 0.28);
    const k = thick / flow.total;
    const xT = W - thick;             // the money running down
    const xR = xT - 26;               // where a name's room ends
    const row = (t) => Math.max(46, t + 10);
    const text = (y, name, under, x = 13) => `<text x="${x}" y="${n1(y - 3)}"><tspan class="is-name">${esc(fit(name, xR - x - 11, fonts.name))}</tspan><tspan class="is-sum" x="${x}" dy="17">${esc(fits(under, xR - x - 11, fonts.sum))}</tspan></text>`;
    // from (xR, y) over and down to x at y1, or, going out, from x at y1 down and over to (xR, y)
    const turn = (cls, y, x, t, y1, out) => {
      const w = Math.max(1.5, t);
      const [a, b, r] = [y - w / 2, y + w / 2, 14];
      return out
        ? `<path class="${cls}" d="M${n1(x + w)} ${n1(y1)}V${n1(b - r)}Q${n1(x + w)} ${n1(b)} ${n1(x + w - r)} ${n1(b)}H${n1(xR)}V${n1(a)}H${n1(x - r)}Q${n1(x)} ${n1(a)} ${n1(x)} ${n1(a - r)}V${n1(y1)}Z"/>`
        : `<path class="${cls}" d="M${n1(xR)} ${n1(a)}H${n1(x + w - r)}Q${n1(x + w)} ${n1(a)} ${n1(x + w)} ${n1(a + r)}V${n1(y1)}H${n1(x)}V${n1(b + r)}Q${n1(x)} ${n1(b)} ${n1(x - r)} ${n1(b)}H${n1(xR)}Z"/>`;
    };
    const head = (y, t) => `<text class="flow-part" x="0" y="${n1(y)}">${t}</text>`;
    let y = 24;
    const rows = flow.ins.map((x) => { const h = row((x.got + x.due) * k); const r = { x, y, h, mid: y + h / 2 }; y += h; return r; });
    const yMid = y + 30;
    // (in a row what's expected is on top, so its turn goes around the rest of it)
    // the first source takes the outside, so the ones below it don't cross it. What's expected keeps to the outside of all
    let got = W - flow.coming * k - Math.max(0, flow.total - flow.came - flow.coming) * k;
    let due = W - Math.max(0, flow.total - flow.came - flow.coming) * k;
    const top = rows.map(({ x, y: y0, h, mid }) => {
      const tg = x.got * k;
      const td = x.due * k;
      got -= tg;
      due -= td;
      const a = mid - (tg + td) / 2;
      return link(x, 'in', `${hit(0, y0, xR, h)}${td ? turn('is-next', a + td / 2, due, td, yMid) : ''}${tg ? turn('is-money', a + td + tg / 2, got, tg, yMid) : ''}${rect(x.got ? 'is-money' : 'is-next', 0, y0 + 5, 4, h - 10)}${logo(x, 11, mid)}${text(mid, x.name, sub.in(x), x.refund ? 13 : 48)}`);
    }).join('');
    y = yMid + MID + 40;
    const labelOut = y - 8;
    let at = xT;
    const outs = flow.outs.map((x) => {
      const t = sized(x) * k;
      const ts = x.amount * k;
      const h = row(t);
      const mid = y + h / 2;
      const main = link(x, 'out', `${hit(0, y, xR, h)}${t > ts ? turn(`${tone(x)} is-plan`, mid + ts / 2, at + ts, t - ts, yMid + MID, true) : ''}${ts ? turn(tone(x), mid - (t - ts) / 2, at, ts, yMid + MID, true) : ''}${rect(`${tone(x)}${ts ? '' : ' is-plan'}`, 0, y + 5, 4, h - 10)}${text(mid, x.name, sub.out(x))}`);
      y += h;
      at += t;
      const more = (subs ? x.kids : []).map((c) => {
        const y0 = y;
        y += 34;
        const { name, sum } = oneLine(c.name, kidSums(c), xR - 34, fonts.sum);
        return link(c, 'out', `${hit(12, y0, xR - 12, 34)}<rect class="${tone(c)} is-sub" x="14" y="${y0 + 13}" width="8" height="8" rx="2"/><text x="30" y="${y0 + 21.5}"><tspan>${esc(name)}</tspan><tspan class="is-sum" dx="6">${sum}</tspan></text>`);
      }).join('');
      return `<g class="is-group">${main}${more}</g>`;
    }).join('');
    let last = '';
    if (flow.left + flow.leftDue > 0) {
      const [tl, td] = [flow.left * k, flow.leftDue * k];
      const h = row(tl + td);
      const mid = y + h / 2;
      const a = mid - (tl + td) / 2;
      last = link(null, 'left', `${hit(0, y, xR, h)}${td ? turn('is-next', a + tl + td / 2, W - td, td, yMid + MID, true) : ''}${tl ? turn('is-money', a + tl / 2, at, tl, yMid + MID, true) : ''}${rect(tl ? 'is-money' : 'is-next', 0, y + 5, 4, h - 10)}${text(mid, leftName(), sub.left())}`);
      y += h;
    }
    const came = xT + flow.came * k;
    const shortAt = xT + inAll() * k;
    return `<svg class="flow-art is-turned" width="${W}" height="${n1(y + 6)}" viewBox="0 0 ${W} ${n1(y + 6)}" role="group" aria-label="Where the money comes from, and where it goes">
      ${head(14, 'Comes from')}${top}${head(labelOut, 'Goes to')}${outs}${last}
      <rect class="is-mid" x="${n1(xT)}" y="${yMid}" width="${n1(flow.came * k)}" height="${MID}"/>${flow.coming ? `<rect class="is-mid is-next" x="${n1(came)}" y="${yMid}" width="${n1(flow.coming * k)}" height="${MID}"/>` : ''}
      ${flow.gap ? `<rect class="is-short" x="${n1(shortAt)}" y="${yMid}" width="${n1(Math.max(2, flow.gap * k))}" height="${MID}"/>${link(null, 'left', `${hit(0, yMid - 13, xT - 8, 36)}<text class="is-short-text" x="0" y="${yMid + 1}">${gapWords()[0]}<tspan x="0" dy="16">${gapWords()[1]}</tspan></text>`)}`
        : `<text class="flow-mid" x="0" y="${yMid + 10}">${inWords()}</text>`}</svg>`;
  };

  /** How "Left" is worked out, in the order it happens. */
  const explain = () => {
    const { pipeline } = s.table.total;
    const { received } = s.funding;
    const { spent } = s.table.total;
    const net = Math.round((received - spent) * 100) / 100;
    // what the picture's end differs by from "expected minus budgeted": spent or approved over a budget or without one
    const over = Math.round((received + flow.coming - s.table.total.budget - flow.leftDue + flow.gap) * 100) / 100;
    const line = (label, v, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd>${v < 0 ? '−' : ''}${fmtMoney(Math.abs(v))}</dd></div>`;
    if (planned()) return `<div class="flow-left" id="flow-left" role="region" aria-label="How what's left over is worked out"><div class="fin-row"><strong>${flow.gap ? 'More is planned than is expected' : 'What\'s left over'}</strong><button type="button" class="link-btn" data-left-close>Close</button></div>
      <dl>${line('Came in', received)}${line('Still to come', flow.coming)}${line('Expected in all', received + flow.coming, 'is-sum')}${line('Budgeted', -s.table.total.budget)}
        ${over > 0 ? line('Spent or approved over budget', -over) : over < 0 ? line('Money back, outside any budget', -over) : ''}${line(flow.gap ? 'Short' : 'Left over', received + flow.coming - s.table.total.budget - over, 'is-sum')}</dl>
      <p class="muted small">If every source pays what it promised and every budget is used up. The budgets are on <a href="${at('budget')}" data-tab="budget">Budget</a>.</p></div>`;
    return `<div class="flow-left" id="flow-left" role="region" aria-label="How what's left is worked out"><div class="fin-row"><strong>${net < 0 ? 'More was spent than came in' : 'What\'s left'}</strong><button type="button" class="link-btn" data-left-close>Close</button></div>
      <dl>${line('Came in', received)}${line('Spent', -spent)}${line(net < 0 ? 'Short' : 'Left now', net, 'is-sum')}
        ${flow.coming ? line('Still to come', flow.coming) + line('Left once it\'s all in', net + flow.coming, 'is-sum') : ''}
        ${pipeline ? line('Approved, not ordered yet', -pipeline) + line(flow.coming ? 'Left after those too' : 'Left after those', net + flow.coming - pipeline, 'is-sum') : ''}</dl>
      <p class="muted small">This is money in the season. What's left of the budget is on <a href="${at('budget')}" data-tab="budget">Budget</a>.</p></div>`;
  };

  const turns = (W) => W < (flow.hasSubs && showSubs() ? TURN_SUBS : TURN);
  const draw = () => {
    const W = Math.floor(box.clientWidth);
    if (!W) return;
    drawnAt = W;
    const family = getComputedStyle(box).fontFamily;
    const fonts = { name: `600 14px ${family}`, sum: `13px ${family}` };
    const never = flow.never.length ? `<span>Never came in: ${flow.never.map((x) => `${sourceLink(x.key, x.name)} ${whole(x.due)}`).join(', ')}</span>` : '';
    box.innerHTML = `<div class="fin-row flow-head"><h2>Where the money comes from and goes</h2>${both ? planSwitch() : ''}${flow.hasSubs ? subsSwitch() : ''}</div>
      ${!flow.total ? '<p class="muted fin-none">No money in or out yet.</p>' : turns(W) ? turned(W, fonts) : wide(W, fonts)}
      <p class="fin-key muted small"${flow.total ? '' : ' hidden'}><span class="is-money">In, or left</span>${flow.coming ? `<span class="is-next">${planned() ? 'Expected in, or left over' : 'Expected, not in yet'}</span>` : ''}${flow.planned ? '<span class="is-plan">Budgeted, not spent yet</span>' : ''}${flow.gap ? `<span class="is-short">${planned() ? 'Planned, with no money expected for it' : 'Spent before it came in'}</span>` : ''}${flow.outs.length ? '<span>Categories have the colors they have on Budget</span>' : '<span>Nothing is spent yet</span>'}${s.funding.inKind ? `<span>Also ${whole(s.funding.inKind)} in donated parts, not counted as money</span>` : ''}${never}</p>
      ${explained ? explain() : ''}`;
  };
  /** The band that's pointed at stands out, with the rest of its path. */
  const lightUp = (a) => {
    box.querySelector('.flow-art')?.classList.toggle('is-hover', !!a);
    box.querySelectorAll('.flow-art .is-on').forEach((x) => x.classList.remove('is-on'));
    if (!a) return;
    a.classList.add('is-on');
    // the rest of its path: a category's subcategories, a subcategory's category; "left" is drawn in one piece
    const group = a.closest('.is-group');
    if (group) (a === group.firstElementChild ? [...group.children] : [group.firstElementChild]).forEach((x) => x.classList.add('is-on'));
  };

  if (!flow.total && !both) {
    box.innerHTML = `<p class="muted fin-none">${s.canEdit ? 'No money in or out yet. Add where the season\'s money comes from, and it shows here.' : 'No money in or out yet.'}</p>`;
    return;
  }
  draw();
  box.addEventListener('click', (e) => {
    const to = e.target.closest('[data-plan]');
    if (!to) return;
    showPlan(to.dataset.plan === '1');
    flow = count();
    draw();
    box.querySelector(`[data-plan="${to.dataset.plan}"]`).focus();
  });
  const about = (e) => lightUp(e.target.closest?.('.flow-art a') || null);
  box.addEventListener('pointerover', (e) => e.pointerType !== 'touch' && about(e));
  box.addEventListener('pointerleave', () => lightUp(document.activeElement?.closest?.('.flow-art a') || null));
  box.addEventListener('focusin', about);
  box.addEventListener('focusout', () => lightUp(null));
  box.addEventListener('change', (e) => {
    if (!e.target.matches('[data-subs]')) return;
    showSubs(e.target.checked);
    draw();
    box.querySelector('[data-subs]').focus();
  });
  const toggle = (to) => {
    explained = to;
    draw();
    box.querySelector(to ? '[data-left-close]' : '.flow-art [data-left]')?.focus();
  };
  box.addEventListener('click', (e) => {
    if (e.target.closest('[data-left-close]')) return toggle(false);
    if (!e.target.closest('[data-left]')) return;
    e.preventDefault();
    toggle(!explained);
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === ' ' && e.target.closest('[data-left]')) (e.preventDefault(), toggle(!explained));
    if (e.key === 'Escape' && explained) toggle(false);
  });
  const watch = new ResizeObserver(() => {
    if (!box.isConnected) return watch.disconnect();
    if (Math.floor(box.clientWidth) !== drawnAt) draw();
  });
  watch.observe(box);
}
