/**
 * one.solar: forgiving search over a short list (settings, permissions). People type their own words, so it takes everyday
 * words, the beginning of a word, small typing mistakes and any word order. No page code here, so tests can use it.
 *
 *   import { findIn, markWords } from './find-words.js';
 *   findIn(list, 'stop emials', (x) => ({ name: x.name, words: x.words, line: x.line }))   // [{ item, score }], best first
 *   markWords('Which emails go out', 'email')                                               // 'Which <mark>emails</mark> go out'
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '');
export const wordsOf = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Words that say nothing about which setting is meant. If nothing else was typed they count after all. */
const FILLER = new Set('a an the of to in on for from at by with and or is are be do does did can could i we you it its that this these those how what where when which want wants need needs please some any there'.split(' '));
export function queryWords(q) {
  const all = wordsOf(q);
  const kept = all.filter((w) => !FILLER.has(w));
  return kept.length ? kept : all;
}

/** "approvals", "approving", "approved" → "approv", so any form of a word finds the others. */
export function stem(w) {
  if (w.length < 4) return w;
  const s = w.replace(/(ies)$/, 'y').replace(/(ations?|ations?|ment|ments|ings?|ed|es|ers?|or|als?|s)$/, '');
  return (s.length >= 3 ? s : w).replace(/([^aeious])\1$/, '$1').replace(/e$/, '');
}

/** How many letters are wrong (a swap of two neighbours counts as one). Stops counting above `max`. */
export function typos(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    before = last;
    last = row;
  }
  return last[b.length];
}
const allowed = (w) => (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0);

/** How well one typed word matches one word on the page: 1 the same word … 0 not at all. */
export function wordMatch(typed, word) {
  if (typed === word) return 1;
  if (stem(typed) === stem(word)) return 0.95;
  if (typed.length >= 2 && word.startsWith(typed)) return 0.8;
  if (typed.length > 4 && word.length >= 4 && typed.startsWith(word)) return 0.6;
  const max = allowed(typed);
  if (max && word.length >= 4 && typos(typed, word, max) <= max) return 0.6;
  if (max && word.length > typed.length && typos(typed, word.slice(0, typed.length), 1) <= 1 && typed.length >= 5) return 0.45;   // the beginning of a word, with a mistake
  return 0;
}

const best = (typed, words) => words.reduce((m, w) => Math.max(m, wordMatch(typed, w)), 0);

/**
 * The entries of `list` that fit, best first. `fields(item)` gives { name, words: [phrases people would type], line, also }.
 * Only entries that fit every word; when there are none (and `every` isn't asked for), those that fit at least half of them.
 */
export function findIn(list, q, fields, { every = false } = {}) {
  const typed = queryWords(q);
  if (!typed.length) return [];
  const whole = wordsOf(q).join(' ');
  const scored = list.map((item, order) => {
    const f = fields(item);
    const name = wordsOf(f.name);
    const phrases = (f.words || []).map(wordsOf);
    const line = wordsOf(f.line);
    const also = wordsOf(f.also);
    let found = 0;
    let score = 0;
    for (const w of typed) {
      const s = Math.max(best(w, name) * 10, best(w, phrases.flat()) * 8, best(w, line) * 5, best(w, also) * 2);
      if (s > 0) found++;
      score += s;
    }
    score /= typed.length;
    // The words together, as one phrase: "who approves" is worth more than "who" and "approves" apart.
    const together = [name, ...phrases].map((p) => {
      const kept = p.filter((w) => !FILLER.has(w));
      const words = kept.length ? kept : p;
      const all = typed.every((w) => best(w, words) > 0);
      return p.join(' ') === whole ? 8 : all ? (words.length <= typed.length ? 5 : typed.length > 1 ? 3 : 1.5) : 0;
    });
    return { item, order, found, score: score + Math.max(0, ...together) };
  });
  const full = scored.filter((s) => s.found === typed.length);
  const use = full.length || every ? full : scored.filter((s) => s.found && s.found * 2 >= typed.length);
  return use.sort((a, b) => b.found - a.found || b.score - a.score || a.order - b.order).map(({ item, score }) => ({ item, score }));
}

/** The text as safe HTML, with the words that were searched for marked. */
export function markWords(text, q) {
  const typed = queryWords(q);
  return String(text ?? '').split(/([A-Za-z0-9À-ÿ'’]+)/).map((part, i) => {
    if (i % 2 === 0 || !typed.some((t) => wordsOf(part).some((w) => wordMatch(t, w) >= 0.6))) return esc(part);
    return `<mark>${esc(part)}</mark>`;
  }).join('');
}
