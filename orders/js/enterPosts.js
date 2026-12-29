/**
 * Comment boxes, and notes on a sponsor: Enter posts, Shift+Enter starts a new line (the next bullet, inside a list), as
 * in Teams. Only those: descriptions and other long texts keep Enter as a new line. Ctrl+Enter posts too. A touch keyboard
 * has no Shift+Enter, so there Enter stays a new line and the button posts. An open "@" list takes Enter first (mentions.js).
 *
 *   enterPosts(root, '[data-comment] textarea', (box) => …);   // post what's in the box; once per press, never when empty
 *   `<textarea …></textarea>${enterHint()}`                    // says so by the box
 */
export const touchKeyboard = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
export const enterHint = () => (touchKeyboard() ? '' : '<span class="muted small os-enter-hint">Enter to post, Shift+Enter for a new line</span>');

export function enterPosts(root, selector, post) {
  root.addEventListener('keydown', (e) => {
    const box = e.target;
    if (e.key !== 'Enter' || e.altKey || e.isComposing || e.defaultPrevented || !box.matches?.(selector)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.shiftKey && !ctrl) {
      if (box.richEditor) (e.preventDefault(), document.execCommand('insertParagraph'));
      return;
    }
    if (!ctrl && touchKeyboard()) return;
    e.preventDefault();
    if (!e.repeat && box.value.trim()) post(box);
  });
}
