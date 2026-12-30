/**
 * Finances → Funding → one source's own page: what's in, what's still to come and when, its payments, the sponsors that count
 * toward it, and its notes. Its address can be shared: #/finances/funding/ECE. The Sponsors board has one too: it adds itself
 * up from the sponsor cards that aren't part of another source.
 */
import { esc, fmtMoney, fmtDate, moreMenu } from '../ui.js';
import { fundAmounts, isInKind } from '../ledger.js';
import { whole, plural } from './financeParts.js';
import { fundActions, fundWhen } from './financeSources.js';
import { companyName, kindTile, vendorTile } from '../../../shared/look.js';
import { pressToChange } from '../logoPages.js';

export function drawSource(box, s) {
  const { source: f, sponsors, canEdit } = s;
  const { board } = f;
  const act = fundActions(s, {
    afterEdit: (fields) => s.go({ tab: 'funding', source: s.funds.some((x) => x.id !== f?.id && x.name === fields.name) ? f.id : fields.name }),   // its name may have changed
    afterDelete: () => s.go({ tab: 'funding' }),
  });
  const { expected, received } = board ? { expected: sponsors.received + sponsors.pledged, received: sponsors.received } : fundAmounts(f);
  const toCome = Math.max(0, Math.round((expected - received) * 100) / 100);
  const gift = !board && isInKind(f.kind);
  const cards = [...(board ? sponsors.loose : f.sponsorCards || [])].sort((a, b) => b.paid - a.paid || String(b.received_on || '').localeCompare(a.received_on || ''));
  const paid = board ? [] : act.paymentsOf(f).sort((a, b) => b.received_on.localeCompare(a.received_on));
  const old = board ? 0 : act.before(f);
  const [tone, says] = fundWhen(s, expected, received, board ? null : f.expected_on);
  const all = s.funding.expected;
  const stat = (label, value, note = '', title = '') => `<div data-stat="${esc(label)}"><span class="muted small">${label}</span><strong${title ? ` title="${esc(title)}"` : ''}>${value}</strong>${note ? `<span class="muted small">${note}</span>` : ''}</div>`;
  const sum = (list) => list.reduce((t, x) => t + Number(x.amount || 0), 0);
  const payRows = [
    ...paid.map((p) => `<tr><td>${fmtDate(p.received_on)}</td><td class="fo-note">${esc(p.note || '')}${s.ended && p.received_on > s.ended ? `${p.note ? ' · ' : ''}<span class="muted">came after ${esc(s.season)} ended</span>` : ''}</td><td class="num">${fmtMoney(Number(p.amount))}</td>${canEdit ? `<td class="fo-off"><button type="button" class="icon-btn" data-take-off="${esc(p.id)}" aria-label="Take off the ${esc(fmtMoney(Number(p.amount)))} payment of ${esc(fmtDate(p.received_on))}" title="Take it off">&times;</button></td>` : ''}</tr>`),
    ...(old ? [`<tr><td>${f.received_on ? fmtDate(f.received_on) : 'No date'}</td><td class="fo-note muted">${paid.length ? 'Before the payments listed' : ''}</td><td class="num">${fmtMoney(old)}</td>${canEdit ? '<td></td>' : ''}</tr>`] : []),
  ];
  const table = (rows) => `<table class="fo-table">${rows.join('')}</table>`;
  box.innerHTML = `
    <section class="card fin-cat fin-source">
      <div class="fin-row fin-top"><div><h2 class="fo-name">${board ? kindTile('sponsors', { size: 'lg', name: '' }).replace('tone-gray', 'tone-blue') : vendorTile(f.name, { size: 'lg', name: '' })}<span class="fo-called">${esc(f.name || 'A source without a name')}</span></h2><span class="fin-big" title="${esc(fmtMoney(received))}">${whole(received)} in</span>
        <span class="muted">${expected ? `of ${whole(expected)}` : ''}${board ? ', from sponsor cards that aren\'t part of another source' : f.kind ? `${expected ? ', ' : ''}${esc(f.kind)}` : ''}${gift ? '. Donated parts, so it isn\'t counted as money' : ''}</span></div>
        ${board ? '<div class="card-actions"><a class="btn btn-sm" href="#/sponsors">Open Sponsors</a></div>'
          : canEdit ? `<div class="card-actions">${act.dated ? `<button type="button" class="btn btn-sm" data-money-in="${esc(f.id)}">+ Money in</button>` : ''}<button type="button" class="btn btn-sm" data-edit-fund="${esc(f.id)}">Edit</button>${moreMenu([`<button type="button" class="danger-link" data-delete-fund="${esc(f.id)}">Delete</button>`], `More for ${f.name}`)}</div>` : ''}</div>
      ${expected > 0 ? `<span class="fin-bar is-money"><i style="width:${Math.max(0, Math.min(100, (received / expected) * 100))}%"></i></span>` : ''}
      <div class="fin-three">${stat(s.over ? 'Never came in' : 'Still to come', whole(toCome), '', fmtMoney(toCome))}${stat('When', `<span class="fund-word ${tone}">${says || 'Nothing expected'}</span>`, tone === 'is-near' && toCome && f.expected_on ? `It was expected by ${fmtDate(f.expected_on)}` : '')}${
        !gift && all > 0 && expected > 0 ? stat('Part of the season\'s money', `${Math.max(1, Math.round((expected / all) * 100))}%`, `of the ${whole(all)} expected`) : ''}</div>
      ${f.notes ? `<p class="fund-note">${esc(f.notes)}</p>` : ''}
    </section>
    ${board ? '' : `<section class="card fo-card"><div class="fin-row"><h2>Payments</h2>${payRows.length ? `<span class="muted">${plural(payRows.length, 'payment')} · ${fmtMoney(sum(paid) + old)}</span>` : ''}</div>${payRows.length ? table(payRows) : `<p class="muted fin-none">Nothing has come in${s.over ? '' : ' yet'}${cards.length ? ' besides its sponsors' : ''}.</p>`}</section>`}
    ${cards.length ? `<section class="card fo-card"><div class="fin-row"><h2>${board ? 'Sponsors' : 'Sponsors that count toward it'}</h2><span class="muted">${plural(cards.length, 'sponsor')} · ${fmtMoney(sum(cards))}</span></div>
      ${table(cards.map((c) => `<tr><td>${companyName(c.name, `<a href="#/sponsors/${esc(c.id)}">${esc(c.name)}</a>`)}</td><td class="fo-note muted">${c.paid ? (c.received_on ? `came in ${fmtDate(c.received_on)}` : 'came in') : 'promised, not in yet'}${c.inKind ? ', donated parts' : ''}</td><td class="num">${fmtMoney(Number(c.amount) || 0)}</td></tr>`))}</section>` : ''}`;
  if (canEdit && !board) pressToChange(box.querySelector('.fo-name'), f.name, 'fund');
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) act.click(b);
  });
}
