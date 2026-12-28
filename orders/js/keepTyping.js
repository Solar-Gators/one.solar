/**
 * Typing is never lost to a redraw or an expired sign-in. A page marks its box with data-typing="<a name that is the
 * same after a redraw>"; the rest happens here:
 *   - the router draws the page again after a save: words typed meanwhile, the focus and the cursor move to the new page's
 *     box of the same name (carryTyping), so the person just types on;
 *   - the words are kept in this browser tab as they're typed (shared/drafts.js) and put back when the page opens again.
 *     A name starting with "~" is carried but not kept: short boxes, saved with Enter.
 * A box that only shows after a click (an editor) has to be open in the new page: ask typingOn(name) at the end of the
 * view. After saving call saved(name, what was saved) or clearSent (a box that empties), after throwing away typed(name),
 * or the words come back. Nothing one person typed moves to a page drawn for someone else.
 * Finances waits for the box to be finished instead, as it adds up from what's saved; it shares cursorOf.
 */
import { keepDraft, readDraft, dropDraft, draftOwner, samePerson } from '../../shared/drafts.js';

const named = (root, name) => root?.querySelector(`[data-typing="${CSS.escape(name)}"]`);
/** Where a box of this name shows: in the record open beside a list (peek.js), else on the page itself. */
const showing = (name) => named(document.querySelector('.peek-page'), name) || named(document.getElementById('app'), name);
const kept = (name) => (name.startsWith('~') ? null : readDraft(name));

/** Remembers the cursor's place in a box; call the answer with the box to put it in (the same one, or its new copy). */
export function cursorOf(box) {
  const [from, to] = [box?.selectionStart, box?.selectionEnd];
  return (now) => {
    now.focus();
    if (Number.isInteger(from)) now.setSelectionRange?.(from, to);
  };
}

/** Is this box being written in on the page that's showing, or were its words kept? Then the view opens it again. */
export const typingOn = (name) => {
  const box = samePerson() && showing(name);
  return !!((box && !box.closest('[hidden]')) || kept(name));
};

/** Saved, or thrown away: this box's words are finished with. */
export function typed(name) {
  dropDraft(name);
  liveBox(name)?.removeAttribute('data-typing');
}

/** The box of this name on the page that's showing. A save can end after the page was drawn again: never keep the old one. */
export const liveBox = showing;

/** `sent` was saved. True: the box is finished with. False: more was typed while it saved, so it stays open with that. */
export function saved(name, sent) {
  const box = liveBox(name);
  if (!box || box.value === sent) return typed(name), true;
  box.defaultValue = sent;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  return false;
}

/** `sent` was posted: it leaves the box, and what was typed after it stays. Returns the box (null if the page was left). */
export function clearSent(name, sent) {
  const box = liveBox(name);
  if (!box) {
    const rest = kept(name)?.value.startsWith(sent) ? kept(name).value.slice(sent.length).trimStart() : '';
    return rest ? keepDraft(name, rest, '') : dropDraft(name), null;
  }
  document.querySelector(`[data-typing-back="${CSS.escape(name)}"]`)?.remove();
  if (box.value.startsWith(sent)) box.value = box.value.slice(sent.length).trimStart();
  box.dispatchEvent(new Event('input', { bubbles: true }));
  const area = box.richEditor?.area;
  if (area && document.activeElement === area) (getSelection().selectAllChildren(area), getSelection().collapseToEnd());
  return box;
}

/**
 * Just before `fresh` (the page drawn again) replaces what's in `old`: moves what's being typed over. Call the answer
 * once `fresh` is on the page: it gives the focus back. `who` it was drawn for: if that's someone else, nothing moves.
 */
export function carryTyping(old, fresh, who) {
  let focus = () => {};
  if (!samePerson() || who !== draftOwner()) return focus;
  for (const box of old.querySelectorAll('[data-typing]')) {
    const next = named(fresh, box.dataset.typing);
    const area = box.richEditor?.area;
    const focused = document.activeElement === (area || box);
    if (!next || (!focused && box.value === box.defaultValue)) continue;
    box.dispatchEvent(new Event('typing-moved'));   // (a box that saves when it's left: this isn't leaving)
    if (box.value === box.defaultValue && next.value !== box.value) {   // only clicked into, and it has newer text now
      focus = () => next.focus();
    } else if (area) {
      // a box with a toolbar goes over as it is: its bold text, its undo and the cursor's exact place
      const s = getSelection();
      const at = focused && s.rangeCount && area.contains(s.anchorNode) ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : null;
      next.replaceWith(box.closest('.rt'));
      box.dispatchEvent(new Event('input', { bubbles: true }));
      if (focused) focus = () => (area.focus({ preventScroll: true }), at && getSelection().setBaseAndExtent(...at));
    } else {
      const cursor = cursorOf(box);
      next.value = box.value;
      next.dispatchEvent(new Event('input', { bubbles: true }));
      if (focused) focus = () => cursor(next);
    }
  }
  return focus;
}

/** Puts back what was kept in the page's boxes, says so under each, and offers to throw it away. */
export function restoreTyping(el) {
  for (const box of el.querySelectorAll('[data-typing]')) {
    const name = box.dataset.typing;
    const draft = kept(name);
    if (!draft || box.value !== box.defaultValue || box.value === draft.value) continue;
    const saved = box.value;
    box.value = draft.value;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    if (!box.matches('textarea')) continue;
    const changed = draft.was !== null && draft.was !== saved;
    const note = document.createElement('p');
    note.className = 'hint';
    note.dataset.typingBack = name;
    note.setAttribute('role', 'status');
    note.innerHTML = `What you were writing is back${changed ? '. Someone changed the saved text since, and saving yours replaces it' : ', not saved yet'}. <button type="button" class="link-btn">Throw it away</button>`;
    note.querySelector('button').onclick = () => {
      const now = showing(name) || box;
      now.value = saved;
      now.dispatchEvent(new Event('input', { bubbles: true }));
      dropDraft(name);
      note.remove();
    };
    box.after(note);
  }
}

globalThis.document?.addEventListener('input', (e) => {
  const name = e.target.dataset?.typing;
  if (!name || name.startsWith('~')) return;
  if (e.target.value === e.target.defaultValue) dropDraft(name);
  else keepDraft(name, e.target.value, e.target.defaultValue);
});
