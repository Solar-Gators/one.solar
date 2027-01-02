/**
 * "Couldn't load … Try again": one piece for everything that is read and didn't come. (Saving something is errorBox in ui.js.)
 *
 *   el.innerHTML = loadError(err, 'your promises');      its button draws the page again (router.js), which reads everything again
 *   againIn(box, () => readTheList());                   inside this box it reads only the box's own part
 *   el.innerHTML = `Files couldn't be loaded. ${TRY_AGAIN}`;
 *
 * softReads() in ui.js puts the same button in its note.
 */
import { loadMessage, PERMISSION_TEXT } from './messages.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const TRY_AGAIN = '<button type="button" class="btn btn-sm" data-try-again>Try again</button>';

/** what: 'this page', 'your roles'. Without the button where trying again can't help. */
export function loadError(err, what = 'this page') {
  const says = loadMessage(err, what);
  return `<div class="alert alert-error" role="alert"><strong>${esc(says)}</strong>${says === PERMISSION_TEXT || / was not found\.$/.test(says) ? '' : ` ${TRY_AGAIN}`}</div>`;
}

let page = () => location.reload();   // until the router is there
export const pageAgain = (draw) => (page = draw);
export const drawPage = () => page();   // the page that is open now
const own = new WeakMap();
export const againIn = (box, read) => own.set(box, read);

if (typeof document !== 'undefined') document.addEventListener('click', async (e) => {
  const btn = e.target.closest?.('[data-try-again]');
  if (!btn) return;
  btn.disabled = true;
  btn.textContent = 'Trying…';
  let box = btn;
  while (box && !own.has(box)) box = box.parentElement;
  try {
    await (box ? own.get(box) : page)();
  } finally {
    if (btn.isConnected) (btn.disabled = false, btn.textContent = 'Try again');
  }
});
