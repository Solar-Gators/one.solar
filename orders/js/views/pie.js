/**
 * A ring chart with its list beside it (Inventory → Reports). The biggest six have a colour of their own, the rest share
 * grey. A slice or a row is a link to the records behind it, and every part is in the list, so nothing depends on telling
 * colours apart. Finances has its own (financePie.js), with budgets and an outer ring; it uses ring() from here.
 */
import { esc } from '../ui.js';

const MOST = 6;
export const share = (v, all) => (all > 0 ? (v / all) * 100 : 0);
export const percent = (v) => (v > 0 && v < 1 ? '<1%' : `${Math.round(v)}%`);

/** A ring segment from a to b (0 to 1, clockwise from the top). */
export function ring(a, b, outer = 98, inner = 60) {
  const end = Math.min(b, a + 0.99999);   // a full circle needs two different ends
  const at = (t, r) => `${(100 + r * Math.sin(t * 2 * Math.PI)).toFixed(3)} ${(100 - r * Math.cos(t * 2 * Math.PI)).toFixed(3)}`;
  const big = end - a > 0.5 ? 1 : 0;
  return `M${at(a, outer)}A${outer} ${outer} 0 ${big} 1 ${at(end, outer)}L${at(end, inner)}A${inner} ${inner} 0 ${big} 0 ${at(a, inner)}Z`;
}

/** parts: [{ name, value, href }]; label: what's in the middle; money(n): how a value is written; attrs: added to each link. */
export function pieHtml(parts, { label, money, attrs = '' }) {
  const rows = parts.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  const all = rows.reduce((t, p) => t + p.value, 0);
  if (!(all > 0)) return '';
  let at = 0;
  const slices = rows.slice(0, MOST).map((p, i) => {
    const d = ring(at / all, (at + p.value) / all);
    at += p.value;
    return `<a href="${esc(p.href)}" data-slice="${i}" tabindex="-1"${attrs}><path d="${d}" class="pie-${i + 1}"></path></a>`;
  });
  if (all - at > 0.004) slices.push(`<path d="${ring(at / all, 1)}" class="pie-0"></path>`);
  return `<div class="fin-pie" data-pie data-label="${esc(label)}" data-sum="${esc(money(all))}"><div class="fin-pie-split">
      <div class="fin-pie-ring"><svg viewBox="0 0 200 200" aria-hidden="true">${slices.join('')}</svg>
        <p class="fin-pie-mid"><span class="muted small" data-mid-name>${esc(label)}</span><strong data-mid-sum>${esc(money(all))}</strong><span class="muted small" data-mid-note></span></p></div>
      <div class="fin-pie-list is-links">${rows.map((p, i) => `<a href="${esc(p.href)}" data-part="${i}"${attrs}><i class="pie-${i < MOST ? i + 1 : 0}" aria-hidden="true"></i><span class="fin-went-name">${esc(p.name)}</span>
        <span class="muted small">${percent(share(p.value, all))}</span><strong>${esc(money(p.value))}</strong></a>`).join('')}</div>
    </div></div>`;
}

/** Pointing at a slice or a row says what it is, in the middle of the ring. */
export function bindPie(root) {
  const box = root.querySelector('[data-pie]');
  if (!box) return;
  const mid = (i) => {
    const row = i === null ? null : box.querySelector(`[data-part="${i}"]`);
    box.querySelector('[data-mid-name]').textContent = row ? row.querySelector('.fin-went-name').textContent : box.dataset.label;
    box.querySelector('[data-mid-sum]').textContent = row ? row.querySelector('strong').textContent : box.dataset.sum;
    box.querySelector('[data-mid-note]').textContent = row ? `${row.querySelector('.muted').textContent} of what's used` : '';
    box.classList.toggle('is-hover', !!row && Number(i) < MOST);
    box.querySelectorAll('[data-slice]').forEach((x) => x.firstElementChild.classList.toggle('is-on', x.dataset.slice === i));
    box.querySelectorAll('[data-part]').forEach((x) => x.classList.toggle('is-on', x.dataset.part === i));
  };
  const about = (e) => {
    const x = e.target.closest?.('[data-slice], [data-part]');
    mid(x ? x.dataset.slice ?? x.dataset.part : null);
  };
  const area = box.querySelector('.fin-pie-split');
  area.addEventListener('pointerover', about);
  area.addEventListener('pointerleave', () => mid(null));
  area.addEventListener('focusin', about);
}
