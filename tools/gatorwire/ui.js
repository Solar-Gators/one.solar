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
