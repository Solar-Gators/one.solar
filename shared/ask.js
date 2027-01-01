/**
 * one.solar: the questions every app asks, instead of the browser's own pop-ups (confirm, alert, prompt).
 *
 *   import { ask, askText } from '../shared/ask.js';
 *   if (!(await ask({ title: 'Delete this comment?', text: 'Everyone sees it as "deleted".', ok: 'Delete comment', danger: true }))) return;
 *   const name = await askText({ title: 'New sponsor', label: 'Sponsor or donor name', ok: 'Add sponsor' });   // null: cancelled
 *
 * The title is the question and `ok` says what the button does (never "OK"). `danger` (deleting, throwing away, ending
 * something): a red button, and the cursor starts on Cancel. With a box for an optional reason it starts in the box, where
 * Enter does nothing: only the red button, or Ctrl+Enter, goes ahead. Esc or a click outside cancels; so does going to another page
 * (Back). It opens on top of any other dialog, and the cursor goes back where it was.
 *
 * `stay`: cancelling is the better answer, so that is the orange button and where the cursor starts (signing out with things not sent).
 *
 * Always `await` it: ask() without await is a promise, which counts as "yes". And after the await, event.currentTarget is
 * null and it's too late for event.preventDefault(), so use them before.
 *
 * Styles are in shared/onesolar.css (.ask-dialog). tests/askPopups.test.mjs refuses new browser pop-ups.
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Plain text: an empty line starts a new paragraph, and lines starting with "• " make a list. */
const paragraphs = (text) => String(text || '').split(/\n{2,}/).filter((p) => p.trim()).map((p) => {
  const lines = p.split('\n');
  return lines.every((l) => l.startsWith('• ')) ? `<ul>${lines.map((l) => `<li>${esc(l.slice(2))}</li>`).join('')}</ul>` : `<p>${esc(p)}</p>`;
}).join('');

let count = 0;

/**
 * Show the dialog; resolves with what `answer()` gives once the form is sent, or `none` when cancelled.
 * mayClickAway(): false when a click outside would lose something. until: an AbortSignal that takes the question away
 * (without one, a change of page does). enterWaits: Enter in the text box doesn't send the form; Ctrl+Enter does.
 */
function pose({ title, text, body = '', ok, cancel, danger, stay = false, role, answer, none, focus, mayClickAway = () => true, enterWaits = false, until = null }) {
  return new Promise((resolve) => {
    const id = `ask-${++count}`;
    const dialog = document.createElement('dialog');
    dialog.className = 'ask-dialog';
    if (role) dialog.setAttribute('role', role);
    dialog.setAttribute('aria-labelledby', `${id}-title`);
    if (text) dialog.setAttribute('aria-describedby', `${id}-text`);
    dialog.innerHTML = `<form novalidate>
      <h2 id="${id}-title">${esc(title)}</h2>
      ${text ? `<div class="ask-words" id="${id}-text">${paragraphs(text)}</div>` : ''}
      ${body}
      <div class="form-actions">${cancel ? `<button type="button" class="btn ${stay ? 'btn-primary' : 'btn-ghost'}" data-ask-cancel>${esc(cancel)}</button>` : ''}
        <button type="submit" class="btn ${stay ? '' : danger ? 'btn-danger' : 'btn-primary'}" data-ask-ok>${esc(ok)}</button></div>
    </form>`;
    const before = document.activeElement;
    const opened = Date.now();
    let result = none;
    const close = () => dialog.close();
    // The page behind hears nothing, as with the browser's own pop-ups: no shortcuts, and no menu or panel that closes.
    for (const type of ['click', 'pointerdown', 'mousedown', 'keydown']) dialog.addEventListener(type, (e) => e.stopPropagation());
    // The Enter that opened the question (or is still held down) doesn't answer it.
    let pressed = false;
    dialog.addEventListener('keydown', (e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); else pressed = true; }, true);
    dialog.addEventListener('keypress', (e) => { if (!pressed && e.key === 'Enter') e.preventDefault(); }, true);
    if (enterWaits) dialog.querySelector('#ask-text').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing) return;
      const go = e.ctrlKey || e.metaKey;
      if (go || e.target.tagName === 'INPUT') e.preventDefault();   // in a box of several lines, Enter is a new line
      if (go) dialog.querySelector('form').requestSubmit();
    });
    // A click outside: pressed and let go there (not the end of selecting text, nor the second half of a double click).
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    };
    let from = false;
    dialog.addEventListener('pointerdown', (e) => { from = outside(e); });
    dialog.addEventListener('click', (e) => { if (from && outside(e) && Date.now() - opened > 400 && mayClickAway(dialog)) close(); });
    dialog.querySelector('[data-ask-cancel]')?.addEventListener('click', close);
    dialog.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const given = answer(dialog);
      if (given === undefined) return;   // not right yet: the dialog says why
      result = given;
      close();
    });
    if (until) until.addEventListener('abort', close, { once: true });
    else addEventListener('hashchange', close);
    dialog.addEventListener('close', () => {
      removeEventListener('hashchange', close);
      dialog.remove();
      if (before?.isConnected && (!document.activeElement || document.activeElement === document.body)) before.focus?.({ preventScroll: true });
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    focus(dialog);
  });
}

/** A yes / no question. Resolves true or false. cancel: '' leaves only the one button, for something people just need to read. */
export function ask({ title, text = '', ok, cancel = 'Cancel', danger = false, stay = false, until = null }) {
  return pose({ title, text, ok, cancel, danger, stay, until, role: 'alertdialog', none: false, answer: () => true,
    focus: (d) => (((danger || stay) && d.querySelector('[data-ask-cancel]')) || d.querySelector('[data-ask-ok]')).focus() });
}

/**
 * Ask for a line (or a few lines) of text. Resolves with the trimmed text, or null if cancelled.
 * cancel: the button that does nothing. Give it words of its own when ok says "Cancel…" ("Keep it"): two Cancels side by side are a guess.
 * check(text): what's wrong with it, shown under the box ('' when it's fine). readonly: something to copy, already selected.
 * extra: one more field under it (html), bound in onOpen(the text box). required may be a function, when that depends on the extra field.
 */
export function askText({ title, text = '', label, warn = '', hint = '', placeholder = '', ok = 'Save', cancel = 'Cancel', multiline = false, required = true, value = '', danger = false, check = null, readonly = false, onOpen = null, extra = '' } = {}) {
  const more = `id="ask-text" placeholder="${esc(placeholder)}"${hint ? ' aria-describedby="ask-hint"' : ''}${readonly ? ' readonly' : ''}`;
  const field = multiline ? `<textarea ${more} rows="3">${esc(value)}</textarea>` : `<input ${more} type="text" value="${esc(value)}" autocomplete="off">`;
  return pose({ title, text, ok, cancel: readonly ? '' : cancel, danger, none: null, enterWaits: danger && !required,
    body: `${warn ? `<div class="alert alert-warning" role="alert">${esc(warn)}</div>` : ''}
      <div class="field"><label for="ask-text">${esc(label)}</label>${field}<div class="ask-error" role="alert"></div>${hint ? `<div class="hint" id="ask-hint">${esc(hint)}</div>` : ''}</div>${extra}`,
    mayClickAway: (d) => d.querySelector('#ask-text').value === String(value ?? ''),
    answer: (d) => {
      const input = d.querySelector('#ask-text');
      const v = input.value.trim();
      const wrong = (v && check?.(v)) || '';
      d.querySelector('.ask-error').textContent = wrong;
      input.setAttribute('aria-invalid', String(!!wrong));
      if (!wrong && (v || !(typeof required === 'function' ? required() : required))) return v;
      input.focus();
    },
    focus: (d) => (d.querySelector('#ask-text').focus(), readonly && d.querySelector('#ask-text').select(), onOpen?.(d.querySelector('#ask-text'))) });
}
