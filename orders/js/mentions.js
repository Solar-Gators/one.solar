/**
 * "@" in a text box picks a person: a short list opens by the box and narrows as you keep typing their name, in the
 * box itself (nothing takes the cursor away). ↑ ↓ to choose, Enter or Tab to put the name in, Esc to close. What's
 * saved is plain text ("@First Last"), which the database turns into a notice. Used by the Activity feed (request,
 * part and event comments) and every Workbench text box.
 *
 *   bindMentions(root, { people: () => Promise<[{ id, full_name }]>, selector: 'textarea' })
 */
import { auth } from './auth.js';
import { esc, initials } from './ui.js';

const MAX = 8;
/** The "@…" being typed just before the cursor: { at (where the name starts), q } or null. */
export function mentionAt(text, caret) {
  const m = /(?:^|[\s(])@([^\s@][^\n@]{0,40})?$/.exec(text.slice(0, caret));
  if (!m) return null;
  const q = m[1] || '';
  return { at: caret - q.length, q };
}
/** People whose name has a word starting with each word typed; the closest first. Nothing once a name is complete. */
export function mentionMatches(people, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (/\s$/.test(q) && people.some((p) => p.full_name.toLowerCase() === words.join(' '))) return [];
  const start = words[0] || '';
  return people.filter((p) => {
    const name = p.full_name.toLowerCase().split(/[\s-]+/);
    return words.every((w) => name.some((n) => n.startsWith(w)));
  }).sort((a, b) => b.full_name.toLowerCase().startsWith(start) - a.full_name.toLowerCase().startsWith(start)).slice(0, MAX);
}

export function bindMentions(root, { people, selector = 'textarea' }) {
  let team = null;   // [{ id, full_name }] once loaded
  let pop = null;    // the open list: { el, box, at, list, sel }
  let shut = -1;     // Esc closed the list for the "@" here

  const load = () => Promise.resolve().then(people).then((list) => {
    team = (list || []).filter((p) => p.full_name && p.id !== auth.user?.id);
  }, () => {});
  const seen = (box) => box.richEditor?.area || box;   // a box with a toolbar (shared/rich-text.js) is typed in there
  const before = (box) => (box.richEditor ? box.richEditor.before()
    : document.activeElement === box && box.selectionStart === box.selectionEnd ? box.value.slice(0, box.selectionStart) : null);
  const follow = () => (pop?.box.isConnected ? place() : close());
  const close = () => {
    removeEventListener('scroll', follow, true);
    pop?.el.remove();
    if (pop) seen(pop.box).removeAttribute('aria-activedescendant');
    pop = null;
  };
  const place = () => {
    const r = seen(pop.box).getBoundingClientRect();
    const h = pop.el.offsetHeight;
    const width = Math.min(280, innerWidth - 16);
    pop.el.style.width = `${width}px`;
    pop.el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - width - 8))}px`;
    // under the box if it fits, otherwise over it: the text being typed stays in view
    pop.el.style.top = `${innerHeight - r.bottom > h + 8 ? r.bottom + 4 : Math.max(8, r.top - h - 4)}px`;
  };
  const draw = () => {
    pop.el.innerHTML = `<div class="pm-pick-list" role="listbox" aria-label="Mention someone">${pop.list.map((p, n) => `
      <button type="button" role="option" tabindex="-1" id="os-mention-${n}" class="pm-pick-opt${n === pop.sel ? ' is-at' : ''}" data-n="${n}" aria-selected="${n === pop.sel}"><span class="pm-avatar" aria-hidden="true">${esc(initials(p.full_name))}</span> ${esc(p.full_name)}</button>`).join('')}</div>`;
    seen(pop.box).setAttribute('aria-activedescendant', `os-mention-${pop.sel}`);
    place();
  };
  const pick = (n) => {
    const { box, at, list, q } = pop;
    const name = list[n].full_name;
    close();
    if (box.richEditor) return box.richEditor.replace(q.length, `${name} `);
    box.focus();
    box.setRangeText(`${name} `, at, box.selectionStart, 'end');
    box.dispatchEvent(new Event('input', { bubbles: true }));   // anything that grows the box with its text
  };
  const look = (box) => {
    const text = before(box);
    const m = text === null ? null : mentionAt(text, text.length);
    if (!m) return void ((shut = -1), close());
    if (!team || m.at === shut) return;
    const list = mentionMatches(team, m.q);
    if (!list.length) return close();
    if (!pop || pop.box !== box) {
      close();
      const el = document.createElement('div');
      el.className = 'pm-pick os-mentions';
      el.style.position = 'fixed';
      (box.closest('dialog[open]') || document.body).append(el);
      el.addEventListener('mousedown', (e) => e.preventDefault());   // the cursor stays in the box
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-n]');
        if (b) pick(Number(b.dataset.n));
      });
      pop = { el, box };
      addEventListener('scroll', follow, true);   // only while the list is open
    }
    Object.assign(pop, { at: m.at, q: m.q, list, sel: 0 });
    draw();
  };

  root.addEventListener('focusin', (e) => {
    if (e.target.matches?.(selector) && !team) load();
  });
  root.addEventListener('input', async (e) => {
    const box = e.target;
    if (!box.matches?.(selector)) return;
    const text = team ? null : before(box);
    if (text !== null && mentionAt(text, text.length)) await load();   // (still loading: the list opens on what's typed by then)
    look(box);
  });
  root.addEventListener('focusout', (e) => {
    if (pop && e.target === pop.box) close();
  });
  // before the box's own keys (Ctrl+Enter saves, Esc cancels)
  root.addEventListener('keydown', (e) => {
    if (!pop || e.target !== pop.box) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      pop.sel = (pop.sel + step + pop.list.length) % pop.list.length;
      draw();
    } else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') pick(pop.sel);
    else if (e.key === 'Escape') ((shut = pop.at), close());
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
