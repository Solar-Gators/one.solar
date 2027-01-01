/**
 * One order on every record's page: title, next step, content, facts, activity (requests, work items, sponsors; an event has one
 * column and is written in that order). Wide, the facts stand beside the rest. In one column (a phone, a narrow side panel) they
 * come between the content and the activity: the parts are really moved, so Tab and a screen reader go the way the page is read.
 *
 *   <div data-record="900">                         one column up to this width of the window
 *     <div data-record-main>… <div data-record-activity>…</div></div>
 *     <aside data-record-side><section data-record-next>…</section> …</aside>
 *   </div>
 * data-record-next (an action that stands on top of the facts) goes above the content then. data-record-panel: one column in the
 * side panel too. Call orderRecord(el) once the page's HTML is in; it follows the window by itself after that.
 */
const watched = new Set();

function place(root) {
  const one = matchMedia(`(max-width: ${root.dataset.record}px)`).matches || ('recordPanel' in root.dataset && !!root.closest('.peek-page'));
  if (root.classList.contains('is-one-column') === one && root.dataset.recordSet) return;
  root.dataset.recordSet = '1';
  root.classList.toggle('is-one-column', one);
  const [main, side, next, activity] = ['main', 'side', 'next', 'activity'].map((k) => root.querySelector(`[data-record-${k}]`));
  const had = document.activeElement;
  if (one) (side.after(activity), next && main.before(next));
  else (main.append(activity), next && side.prepend(next));
  if (had !== document.activeElement && root.contains(had)) had.focus({ preventScroll: true });   // moving it takes the keyboard away
}

export function orderRecord(el) {
  const root = el.querySelector('[data-record]');
  if (!watched.has(root.dataset.record)) {
    watched.add(root.dataset.record);
    matchMedia(`(max-width: ${root.dataset.record}px)`).addEventListener('change', () => document.querySelectorAll('[data-record]').forEach(place));
  }
  place(root);
}
