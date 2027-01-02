/**
 * one.solar: a short notice at the bottom of the screen ("Saved", "Sponsor deleted · Undo"), the same in every app.
 *
 *   import { toast } from '../shared/toast.js';
 *   toast('Saved');
 *   toast('Couldn't save: …', 'bad');
 *   toast('Acme Volts deleted', 'ok', { undo: () => restore() });   // Undo runs undo() once
 *     undoFor: milliseconds after which Undo goes, when it only works that long (the rest of the notice stays)
 *   toast('Used 1 × Fuse.', 'ok', { undo, also: { label: 'Change', title: 'Change what it was for', run } });   // one more button, before Undo
 *   toast('SG-104 approved.', 'ok', { go: { href, label: 'Next: Brake pads, $84', after: '3 left', open } });   // a link;
 *     open() (optional) opens it another way, and says true if it did
 *   toast('Kai is on the team. Which subsystem?', 'ok', { ask: { label: 'Pick one', run: (button) => … } });   // a question:
 *     it waits a minute for the answer, and the button opens a list
 *
 * It stays long enough to read (longer for long messages and with Undo), closes with ×, and is announced to screen
 * readers (role="status", or "alert" for errors). One at a time: a new one replaces the last. Styles are in
 * shared/onesolar.css (.os-toast). The element also carries the older .pm-toast names Projects' pages and tests use.
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function toast(message, kind = 'ok', { undo = null, undoLabel = 'Undo', undoFor = 0, go = null, also = null, ask = null } = {}) {
  document.querySelector('.os-toast')?.remove();
  const el = document.createElement('div');
  el.className = `os-toast pm-toast is-${kind}${undo ? ' has-undo' : ''}${go ? ' has-go' : ''}`;
  el.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
  el.innerHTML = `<span class="os-toast-text">${esc(message)}</span>${also ? `<button type="button" class="os-toast-also" title="${esc(also.title || '')}">${esc(also.label)}</button>` : ''}${ask
    ? `<button type="button" class="os-toast-undo" data-toast-ask aria-haspopup="dialog" aria-expanded="false">${esc(ask.label)} <span aria-hidden="true">▾</span></button>` : ''}${go
    ? `<span class="os-toast-next"><a class="os-toast-go" href="${esc(go.href)}">${esc(go.label)}</a>${go.after ? ` <span class="os-toast-after">${esc(go.after)}</span>` : ''}</span>` : ''}${undo ? `<button type="button" class="os-toast-undo pm-toast-undo">${esc(undoLabel)}</button>` : ''}<button type="button" class="os-toast-x pm-toast-x" aria-label="Close">×</button>`;
  document.body.append(el);
  const long = Math.min(12000, 2600 + String(message).length * 45);
  if (undo && undoFor) setTimeout(() => el.querySelector('.os-toast-undo')?.remove(), undoFor);
  const timer = setTimeout(() => el.remove(), ask ? 60000 : go ? 20000 : undo ? undoFor || Math.max(9000, long) : kind === 'ok' ? long : Math.max(8000, long));
  el.querySelector('.os-toast-x').onclick = () => (clearTimeout(timer), el.remove());
  el.querySelector('[data-toast-ask]')?.addEventListener('click', (e) => (clearTimeout(timer), ask.run(e.currentTarget)));
  for (const [sel, act] of [['.os-toast-undo:not([data-toast-ask])', undo], ['.os-toast-also', also?.run]]) el.querySelector(sel)?.addEventListener('click', () => {
    clearTimeout(timer);
    el.remove();
    act();
  }, { once: true });
  el.querySelector('.os-toast-go')?.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;   // in another tab: the notice stays
    clearTimeout(timer);
    if (go.open?.()) e.preventDefault();
    setTimeout(() => el.remove());   // after the link was followed
  });
  return el;
}
