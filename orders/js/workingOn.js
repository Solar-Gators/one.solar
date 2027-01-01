/**
 * "What are you working on today?" under the green tick of an event's check-in (151). The check-in is already saved when this
 * starts, and nothing here can undo or delay it: if anything goes wrong, or they have no items, the page is just the tick.
 * Tapping an item starts it by the same rules as the Board. The answer isn't kept anywhere, only the item's status changes.
 */
import { esc } from './ui.js';
import { appUrl } from '../../shared/onesolar.js';
import { toast } from '../../shared/toast.js';
import { pm } from './projects/api.js';
import { easyMoves, press, undoMove, notSaved } from './easyMoves.js';

const FIRST = 3;
const FOUND = 8;

export async function askWorkingOn(tick, eventId) {
  const { items } = await pm.search({ filter: { all: [{ f: 'owner', v: 'me' }, { f: 'category', op: 'ne', v: 'done' }] }, sort: 'due', limit: 100 });
  if (!items.length) return import('./views/events/jobs.js').then((m) => m.offerJobs(tick, eventId));   // nothing of their own: a job for today
  const can = await easyMoves(pm.rpc, { ids: items.map((i) => i.id) });
  const list = items.map((i) => can.get(i.key)).filter((m) => m && !m.process && (m.start || m.category === 'doing'));
  if (!list.length || !tick.isConnected) return;

  const on = new Map();   // key → what the row says since it was tapped
  const row = (m) => `<li data-work="${esc(m.key)}" class="${on.has(m.key) ? 'is-on' : ''}"><button type="button" class="ev-work-row" aria-pressed="${on.has(m.key)}">
      <span class="ev-work-tick" aria-hidden="true">${on.has(m.key) ? '✓' : ''}</span>
      <span class="ev-work-text"><b>${esc(m.title)}</b><small>${esc(on.get(m.key)?.says || [m.status, m.blocked ? `waiting on ${m.blocked_reason || 'something'}` : m.waits_on ? `waiting on ${m.waits_on}` : ''].filter(Boolean).join(' · '))}</small></span></button>
      ${on.get(m.key)?.undo ? '<button type="button" class="link-btn ev-work-undo" data-work-undo>Undo</button>' : ''}</li>`;
  const card = document.createElement('section');
  card.className = 'card ev-phone ev-work';
  card.setAttribute('aria-labelledby', 'ev-work-title');
  card.innerHTML = `<h2 id="ev-work-title">What are you working on today?</h2><p class="muted">Tap one and it's marked as started.</p>
    <ul class="ev-work-list" data-first></ul>
    <div class="ev-work-more" hidden><label for="ev-work-q">Your other items</label><input id="ev-work-q" type="search" autocomplete="off" placeholder="Search your items"><ul class="ev-work-list" data-rest aria-live="polite"></ul></div>
    <div class="ev-work-foot">${list.length > FIRST ? '<button type="button" class="link-btn" data-else>Something else…</button>' : '<span></span>'}<button type="button" class="link-btn" data-not-now>Not now</button></div>`;
  tick.after(card);

  const q = card.querySelector('#ev-work-q');
  const draw = () => {
    card.querySelector('[data-first]').innerHTML = list.slice(0, FIRST).map(row).join('');
    const words = q.value.trim().toLowerCase();
    const rest = list.slice(FIRST).filter((m) => `${m.title} ${m.key}`.toLowerCase().includes(words));
    card.querySelector('[data-rest]').innerHTML = rest.slice(0, FOUND).map(row).join('') + (rest.length ? (rest.length > FOUND ? `<li class="ev-work-note muted small">And ${rest.length - FOUND} more. Type to find one.</li>` : '') : '<li class="ev-work-note muted small">None of your items match.</li>');
    card.querySelector('[data-not-now]').textContent = on.size ? 'Close' : 'Not now';
  };
  draw();
  q.addEventListener('input', draw);
  let busy = false;
  card.addEventListener('click', async (e) => {
    if (e.target.closest('[data-not-now]')) return void card.remove();
    if (e.target.closest('[data-else]')) {
      card.querySelector('.ev-work-more').hidden = false;
      e.target.closest('[data-else]').replaceWith(document.createElement('span'));
      return void q.focus();
    }
    const li = e.target.closest('[data-work]');
    if (!li || busy) return;
    const m = can.get(li.dataset.work);
    const undo = !!e.target.closest('[data-work-undo]');
    if (!undo && on.has(m.key)) return;
    busy = true;
    li.classList.add('is-saving');
    try {
      if (undo) (await undoMove(pm.rpc, m), on.delete(m.key));
      else if (m.category === 'doing') on.set(m.key, { says: `${m.status} already` });
      else {
        const r = await press(pm.rpc, m, 'doing');
        if (r?.open) location.href = appUrl(`projects/#/projects/item/${encodeURIComponent(m.key)}`);
        else if (r) on.set(m.key, r.pending ? { says: 'Asked for approval. It moves when someone approves.' } : { says: `Moved to ${m.start.to}`, undo: true });
      }
    } catch (err) {
      toast(notSaved(err), 'bad');
    }
    busy = false;
    draw();
    card.querySelector(`[data-work="${CSS.escape(m.key)}"] ${on.get(m.key)?.undo ? '.ev-work-undo' : '.ev-work-row'}`)?.focus({ preventScroll: true });
  });
}
