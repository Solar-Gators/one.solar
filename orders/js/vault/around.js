/**
 * Under a subsystem's folders in the PLM Vault: what the rest of one.solar has about it (131). One line per app with the
 * count and what needs attention; a line opens in place to its first few records, and each record opens in its own app.
 * No page state here: vault.js keeps what was read and which lines are open. Tested by tests/vaultCore.test.mjs.
 */
import { esc, fmtDate, fmtMoney } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';

const list = (...x) => x.filter(Boolean);
const id = encodeURIComponent;
const num = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
/** The year only when it's far enough away to need it. */
const day = (d) => (d ? (Math.abs(new Date(d) - Date.now()) < 300 * 864e5 ? fmtDate(d).replace(/, \d{4}$/, '') : fmtDate(d)) : '');
/** A fact that starts with ! is one to act on: it's shown in the warning colour. */
const fact = (f) => `<span${f[0] === '!' ? ' class="is-late"' : ''}>${esc(f.replace(/^!/, ''))}</span>`;
const names = (l) => (l.length > 2 ? `${l.slice(0, 2).join(', ')} and ${l.length - 2} more` : l.join(' and '));

const PATHS = {
  work: '<rect x="2" y="2.500" width="12" height="11" rx="1.500"/><path d="M5 8l2 2 4-4.500"/>', orders: '<path d="M2 5l6-3 6 3v6l-6 3-6-3zM2 5l6 3 6-3M8 8v6"/>',
  parts: '<rect x="2" y="2" width="5" height="5"/><rect x="9" y="2" width="5" height="5"/><rect x="2" y="9" width="5" height="5"/><rect x="9" y="9" width="5" height="5"/>',
  dates: '<rect x="2" y="3" width="12" height="11" rx="1"/><path d="M2 6.500h12M5 1.500v3M11 1.500v3"/>', files: '<path d="M4 1.500h5l3.500 3.500v9.500H4zM9 1.500V5h3.500"/>',
  people: '<circle cx="6" cy="5.500" r="2.500"/><path d="M1.500 13.500c0-5 9-5 9 0M10.500 3.300a2.300 2.300 0 0 1 0 4.400M12 9.700c1.600.5 2.500 1.800 2.500 3.800"/>', budget: '<path d="M8 1.500v13M11.500 4.500c-1.500-2-7-1.800-7 .8 0 3 7 2 7 5.200 0 2.700-5.800 2.800-7.200.5"/>',
};
/** Each line: its name, what it says when there's nothing, its facts while closed, its records [link, title, facts, opens elsewhere], and where the rest is. */
const LINES = {
  work: { name: 'Work', none: 'nothing open', app: 'Workbench',
    says: (s) => list(s.late && `!${s.late} late`, s.blocked && `!${s.blocked} blocked`, s.doing && `${s.doing} being worked on`),
    row: (r) => [`${appUrl('projects/')}#/projects/item/${id(r.key)}`, r.title, [r.blocked ? '!Blocked' : r.state, r.who || 'Nobody yet', r.due && (r.late ? `!Was due ${day(r.due)}` : `Due ${day(r.due)}`)]],
    all: (s) => `${appUrl('projects/')}#/projects${s.space ? `/p/${id(s.space)}/list` : '/all'}` },
  orders: { name: 'Orders', none: 'none this season', app: 'Orders',
    says: (s) => list(s.coming && `${s.coming} on the way`, s.approved && `${s.approved} approved, not bought yet`, s.waiting && `${s.waiting} waiting for approval`, s.count && !(s.coming + s.approved + s.waiting) && 'All here', s.wide && `${s.wide} for all of ${s.division}`),
    row: (r) => [`${appUrl('orders/')}#/requests/${r.id}`, r.title || r.number, [r.status === 'Ordered' ? (r.arrived ? `${r.arrived} of ${r.lines} arrived` : 'On the way') : r.status === 'Received' ? 'Here' : r.status === 'Submitted' ? 'Not approved yet' : r.status, r.who, r.due && r.status !== 'Received' && `Needed ${day(r.due)}`, r.wide && `For all of ${r.wide}`]],
    all: (s, subs) => `${appUrl('orders/')}#/requests${subs.length === 1 && s.named === s.count && !s.wide ? `?subsystem_id=${id(subs[0])}` : ''}` },
  parts: { name: 'Parts used from stock', none: 'none yet', app: 'Inventory', says: () => [],
    row: (r) => [`${appUrl('inventory/')}#/inventory/items/${r.id}`, r.name, [`${num(r.used)} used`, Number(r.left) > 0 ? `${num(r.left)} left` : '!None left', r.place]],
    all: () => `${appUrl('inventory/')}#/inventory/items` },
  dates: { name: 'Dates', none: 'nothing coming up', app: 'Events', says: (s) => list(s.next && `Next: ${s.next.title}, ${day(s.next.due)}`),
    row: (r) => [r.kind === 'event' ? `${appUrl('events/')}#/events/e/${r.id}` : `${appUrl('projects/')}#/projects/timeline`, r.title, [day(r.due), r.place, r.kind === 'date' && 'Whole team']],
    all: () => `${appUrl('events/')}#/events` },
  files: { name: 'Teams files', none: 'no Teams channel matched yet', app: 'Teams', says: (s) => list(s.rows[0]?.at && `Last changed ${day(s.rows[0].at)}`),
    row: (r) => [r.link, r.name, [r.at && `Changed ${day(r.at)}`, (r.place || '').split('/').filter(Boolean).slice(2).join(' › ')], true] },
  people: { name: 'People', none: 'nobody yet', app: 'People', says: (s) => [s.leads.length ? `Led by ${names(s.leads)}` : 'No lead yet'],
    row: (r, many) => [`${appUrl('people/')}#/people/${id(r.id)}`, r.name, [r.leads && 'Lead', many && r.subs]], all: () => `${appUrl('people/')}#/people` },
  budget: { name: 'Budget', none: '', app: 'Finances',
    says: (s) => list(`${Number(s.used) > Number(s.amount) ? '!' : ''}${fmtMoney(s.used)} of ${fmtMoney(s.amount)} used`, Number(s.pending) > 0 && `${fmtMoney(s.pending)} waiting`), link: () => `${appUrl('finances/')}#/finances/budget` },
};

/** state: undefined while it's being read, {error} if that failed, else what subsystem_around gave. open: the open lines. */
export function aroundHtml(state, { name, subs, open }) {
  const icon = (k) => `<svg class="vault-icon" viewBox="0 0 16 16" aria-hidden="true">${PATHS[k]}</svg>`;
  const wrap = (inner) => `<section class="vault-around" aria-labelledby="vault-around-h"><h2 id="vault-around-h">${esc(name)} on one.solar</h2>${inner}</section>`;
  if (!state) return wrap('<p class="muted" role="status">Looking…</p>');
  if (state.error) return wrap('<p class="muted" role="alert">This part didn\'t load. <button type="button" class="link-btn" data-act="aroundAgain" data-key="around-again">Try again</button></p>');
  return wrap(`<ul>${Object.entries(LINES).filter(([k]) => state[k] && !(k === 'budget' && !state[k].count)).map(([k, l]) => {
    const s = state[k], on = open.includes(k), some = s.count || s.wide, says = some ? l.says(s) : [l.none];
    const text = `${icon(k)}<span class="vault-around-name">${l.name}${s.count && k !== 'budget' ? ` <b>${num(s.count)}</b>` : ''}</span><span class="vault-around-says">${says.map(fact).join(' · ')}</span>`;
    if (l.link) return `<li><a class="vault-around-line" href="${esc(l.link(s))}" data-key="ar-${k}"><span class="vault-twist" aria-hidden="true"></span>${text}</a></li>`;
    if (!some) return `<li><div class="vault-around-line is-none"><span class="vault-twist"></span>${text}</div></li>`;
    const more = l.all?.(s, subs), rest = s.count > s.rows.length;
    return `<li><button type="button" class="vault-around-line" data-around="${k}" data-key="ar-${k}" aria-expanded="${on}"><span class="vault-twist" aria-hidden="true">${on ? '▾' : '▸'}</span>${text}</button>
      ${on ? `<div class="vault-around-rows">${s.rows.map((r) => {
        const [to, title, facts, away] = l.row(r, subs.length > 1);
        return `<a href="${esc(to)}"${away ? ' target="_blank" rel="noopener noreferrer"' : ''}><span>${esc(title)}${away ? ' <span aria-hidden="true">↗</span>' : ''}</span><small>${facts.filter(Boolean).map(fact).join('')}</small></a>`;
      }).join('')}${more ? `<a class="vault-around-all" href="${esc(more)}">${rest && k !== 'people' && !s.wide && (k !== 'orders' || s.named === s.count) ? `See all ${num(s.count)} in ${l.app}` : `Open ${l.app}`}</a>` : rest ? `<p class="muted">The ${s.rows.length} changed last, of ${num(s.count)}. Search finds the rest.</p>` : ''}</div>` : ''}</li>`;
  }).join('')}</ul>`);
}
