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
 *   store             the project that's open, and the way to change it
 *   want, take()          what the search box asked the panel to show
 *   wantBoard, toBoard()  the line or box that was double clicked: its panel opens as the board (wire-click.js)
 */
export const live = { pick: null, node: null, table: null, want: null, take: null, files: null, more: null, loaded: null, store: null, wantBoard: null, toBoard: null };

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

/** Closes a menu on Escape (and nothing behind it) or a press anywhere else. Text that isn't saved yet is put back first. */
export function useAway(open, ref, close) {
  React.useEffect(() => {
    if (!open) return undefined;
    const press = (e) => { if (!ref.current?.contains(e.target)) close(); };
    const typing = (el) => el.dataset?.saved !== undefined && el.value !== el.dataset.saved;
    const key = (e) => { if (e.key === 'Escape' && !typing(e.target)) { e.stopImmediatePropagation(); close(true); } };
    addEventListener('pointerdown', press, true);
    addEventListener('keydown', key, true);
    return () => { removeEventListener('pointerdown', press, true); removeEventListener('keydown', key, true); };
  }, [open]);
}

/** Text that is saved when you leave it, press Enter, or close the window while still typing. Escape puts it back. */
export function Text({ label, text, hint, save, suggest, long, onEnter, autoFocus, max }) {
  const [draft, setDraft] = React.useState(text);
  // It changed (saved, undone, a teammate): show that, unless something else is being typed here.
  const shown = React.useRef(text);
  React.useEffect(() => {
    if (shown.current === text) return;
    if (draft === shown.current || done.current) { setDraft(text); done.current = false; }
    shown.current = text;
  }, [text]);
  const now = React.useRef();
  now.current = { draft, text, save };
  const done = React.useRef(false);
  const commit = () => {
    const { draft: d, text: t, save: s } = now.current;
    if (done.current || d.trim() === t) return true;
    done.current = true;
    if (s(d.trim()) !== false) return true;
    return done.current = false;   // it couldn't be read: still to do
  };
  React.useEffect(() => { done.current = false; return () => { commit(); }; }, []);
  const id = React.useId();
  return h(React.Fragment, null,
    h(long ? 'textarea' : 'input', { 'aria-label': label, value: draft, placeholder: hint, rows: long ? 3 : undefined, maxLength: max, 'data-saved': text, list: suggest?.length ? id : undefined, spellCheck: !!long, autoFocus, onFocus: autoFocus ? (e) => e.target.select() : undefined,
      onChange: (e) => { done.current = false; setDraft(e.target.value); }, onBlur: () => { commit(); },
      onKeyDown: (e) => {
        if (e.key === 'Enter' && !long && commit()) onEnter?.();
        if (e.key === 'Escape') { e.stopPropagation(); setDraft(text); }
      } }),
    suggest?.length ? h('datalist', { id }, suggest.map((s) => h('option', { key: s, value: s }))) : null);
}
