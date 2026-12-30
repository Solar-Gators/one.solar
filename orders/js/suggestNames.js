/**
 * Names to pick from while somebody types a vendor, sponsor or funding source, each with its logo. It never gets in the way of a new
 * name: what is typed stays, Tab and a click elsewhere keep it, and nothing that only looks alike is ever joined.
 *
 *   suggestNames(input, { kinds: ['vendor'] })
 *
 * Pressing the empty box shows the ones used most. The first match is marked and Enter takes it (mark: false: Enter does what it
 * does without a list, and the arrow keys mark one). Esc closes the list. notes: a word at the right, from the name's second part.
 */
import { esc } from './ui.js';
import { vendorTile } from '../../shared/look.js';
import { logosReady, namesFor, spellings } from '../../shared/logos.js';

const MOST = 6;
const fold = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
let made = 0;

/** The names that fit what was typed, the ones that start with it first; each part keeps its order (most used first).
 *  One or two letters only look at the start of a word: "fo" is Ford, not every name with "fo" somewhere in it. */
export function matches(names, typed) {
  const t = fold(typed);
  if (!t) return names.slice(0, MOST);
  const starts = [], inside = [];
  for (const n of names) {
    const all = [fold(n[0]), ...spellings(n[0])];
    if (all.some((k) => k.startsWith(t))) starts.push(n);
    else if (t.length > 2 ? all[0].includes(t) : n[0].split(/[^\p{L}\p{N}]+/u).some((w) => fold(w).startsWith(t))) inside.push(n);
  }
  return [...starts, ...inside].slice(0, MOST);
}
/** The name with the part that was typed in bold, when it starts with it. */
function bold(name, typed) {
  const t = fold(typed);
  let n = 0;
  if (t && fold(name).startsWith(t)) while (fold(name.slice(0, n)).length < t.length) n += 1;
  return n ? `<mark>${esc(name.slice(0, n))}</mark>${esc(name.slice(n))}` : esc(name);
}

export function suggestNames(input, { kinds, label = 'Names', mark = true, notes = null, width = 0 }) {
  const id = `names-${++made}`;
  let pop = null, shown = [], at = -1;
  Object.entries({ role: 'combobox', autocomplete: 'off', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': id }).forEach(([k, v]) => input.setAttribute(k, v));

  const close = () => {
    pop?.remove();
    pop = null;
    at = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    document.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
  };
  function place() {
    if (!input.isConnected) return close();
    const r = input.getBoundingClientRect(), w = Math.min(Math.max(width || r.width, 200), innerWidth - 16), h = pop.offsetHeight;
    Object.assign(pop.style, { position: 'fixed', width: `${w}px`, left: `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`,
      top: `${innerHeight - r.bottom < h + 12 && r.top > h + 12 ? r.top - h - 4 : r.bottom + 4}px` });
  }
  const paint = () => {
    pop.querySelectorAll('[role="option"]').forEach((o, i) => {
      o.classList.toggle('is-at', i === at);
      o.setAttribute('aria-selected', String(i === at));
    });
    if (at >= 0) input.setAttribute('aria-activedescendant', `${id}-${at}`);
    else input.removeAttribute('aria-activedescendant');
  };
  const draw = () => {
    const typed = input.value.trim();
    const found = matches(namesFor(...kinds), typed);
    if (!found.length || !input.isConnected || document.activeElement !== input) return close();
    const exact = found.some(([n]) => n.toLowerCase() === typed.toLowerCase());
    if (typed && exact && found.length === 1) return close();   // it's all there
    shown = [...found.map(([name, note]) => ({ name, note: note && notes })), ...(typed && !exact ? [{ name: typed, own: true }] : [])];
    at = typed && mark ? 0 : -1;
    if (!pop) {
      pop = document.createElement('div');
      pop.className = 'pm-pick os-names';
      (input.closest('dialog[open]') || document.body).append(pop);
      document.addEventListener('scroll', place, true);
      window.addEventListener('resize', place);
      pop.addEventListener('pointerdown', (e) => e.preventDefault());   // the cursor stays in the box
      pop.addEventListener('click', (e) => take(e.target.closest('[data-n]')?.dataset.n));
    }
    pop.innerHTML = `${typed ? '' : '<div class="pm-pick-group">Used most</div>'}<div class="pm-pick-list" id="${id}" role="listbox" aria-label="${esc(label)}">${shown.map((x, i) =>
      `<div role="option" id="${id}-${i}" data-n="${i}" class="pm-pick-opt${x.own ? ' os-names-own' : ''}">${vendorTile(x.name, { size: 'sm', name: '' })}<span class="os-names-name">${x.own ? `Use “${esc(x.name)}”` : bold(x.name, typed)}</span>${
        x.note ? `<span class="pm-pick-hint">${esc(x.note)}</span>` : mark ? '<kbd>Enter</kbd>' : ''}</div>`).join('')}</div>`;
    input.setAttribute('aria-expanded', 'true');
    paint();
    place();
  };
  let taking = false;
  const take = (n) => {
    const x = shown[n];
    if (!x) return;
    taking = true;
    input.value = x.name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    taking = false;
    close();
  };
  const show = async () => {
    await logosReady();
    draw();
  };
  input.addEventListener('input', () => !taking && show());
  input.addEventListener('click', () => !pop && show());
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!pop) return show();
      const n = shown.length;
      at = e.key === 'ArrowDown' ? (at + 1) % n : (at <= 0 ? n : at) - 1;
      paint();
    } else if (pop && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (pop && e.key === 'Enter' && at >= 0) {
      e.preventDefault();
      take(at);
    }
  });
  logosReady();   // so the first letter finds the list here
}
