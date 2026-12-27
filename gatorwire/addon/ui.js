/** GatorWire add-on: what its windows share. React is the build's own copy, handed over once by `use()` as the page starts. */
export let React;
export const use = (react) => { React = react; };
export const h = (tag, props, ...children) => React.createElement(tag, props, ...children);
export const cx = (...names) => names.filter(Boolean).join(' ');
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * How the add-on's parts reach each other, since GatorWire's own code between them doesn't know about them:
 *   pick(wire), node(id)  what was clicked on the board      table(list, ids)  open "Parts & wires"
 *   files, more       the toolbar's file buttons, for the "•••" menu on phones and the page of a car without a drawing
 *   loaded            the drawing that's open
 *   want, take()          what the search box asked the panel to show
 */
export const live = { pick: null, node: null, table: null, want: null, take: null, files: null, more: null, loaded: null };

export function useEscape(close) {
  React.useEffect(() => {
    const key = (e) => { if (e.key === 'Escape' && !e.target.closest?.('input, textarea, select')) close(); };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
}

/** A window over the page: the cursor goes into it, Tab stays inside, and closing it puts the cursor back where it was. */
export function useWindow(open, ref) {
  React.useEffect(() => {
    if (!open) return undefined;
    const from = document.activeElement;
    if (!ref.current?.contains(from)) ref.current?.focus({ preventScroll: true });
    const key = (e) => {
      const box = ref.current, at = document.activeElement;
      if (e.key !== 'Tab' || !box || (at !== document.body && !box.contains(at))) return;   // another window is on top
      const stops = [...box.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]')].filter((el) => el.tabIndex >= 0 && !el.disabled && el.checkVisibility?.({ visibilityProperty: true }) !== false);
      const edge = e.shiftKey ? stops[0] : stops.at(-1);
      if (at !== edge && at !== box && at !== document.body) return;
      if (at === box && !e.shiftKey) return;
      e.preventDefault();
      (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
    };
    addEventListener('keydown', key);
    return () => { removeEventListener('keydown', key); if (from?.isConnected && from !== document.body) from.focus({ preventScroll: true }); };
  }, [open]);
}

/** When the button someone just used goes away with what it changed, the cursor stays in this panel instead of being lost. */
export function useKeepsCursor(ref) {
  const had = !!ref.current?.contains(document.activeElement);
  React.useLayoutEffect(() => { if (had && document.activeElement === document.body) ref.current?.focus({ preventScroll: true }); });
}

/** Closes a menu on Escape (and nothing behind it) or a press anywhere else. */
export function useAway(open, ref, close) {
  React.useEffect(() => {
    if (!open) return undefined;
    const press = (e) => { if (!ref.current?.contains(e.target)) close(); };
    const key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    addEventListener('pointerdown', press, true);
    addEventListener('keydown', key, true);
    return () => { removeEventListener('pointerdown', press, true); removeEventListener('keydown', key, true); };
  }, [open]);
}
