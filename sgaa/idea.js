/**
 * An idea on the Alumni page: how it looks (the public page and every preview use the same code, so a preview can't differ from the page),
 * and what to look at before words from the team go public. No page or database in here (tested in tests/sgaaLib.test.mjs).
 */
import { esc, formatText, money, KINDS } from './lib.js';

// ---- how it looks -------------------------------------------------------------------------------------------------
/** "Mar 1, 2027" from "2027-03-01". */
export const dayText = (d) => (/^\d{4}-\d{2}-\d{2}/.test(d || '') ? new Date(`${d.slice(0, 10)}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

/** How it ended, for the public. A thank-you only when an alum helped. '' while it's open. */
export const endText = (n) => (n.status !== 'met' ? '' : { helped: 'Thank you! An alum helped', bought: 'Sorted: the team bought it' }[n.outcome] || 'Sorted');
export const endTag = (n) => (n.status === 'met' ? `<span class="tag tag-${n.outcome === 'helped' ? 'met' : 'end'}">${endText(n)}</span>` : '');

/** What has arrived so far: money, and everything else as a count. Promises aren't in it. */
export function arrivedText(n) {
  const [cash, rest] = [Number(n.arrivedMoney) || 0, Number(n.arrivedOther) || 0];
  return [cash ? `${money(cash)}${n.cost && Number(n.cost) > cash ? ` of about ${money(n.cost)}` : ''}` : '', rest ? `${rest} other ${rest === 1 ? 'thing' : 'things'}` : ''].filter(Boolean).join(' and ');
}

const priceLine = (n) => [n.cost != null && n.cost !== '' ? `About ${money(n.cost)}` : '', n.neededBy ? `by ${dayText(n.neededBy)}` : ''].filter(Boolean).join(', ');

/** The whole idea. photo: its address; h: the title's heading; action: what stands under "the one thing missing"; more: the updates about it. */
export function ideaHtml(n, { photo = '', h = 'h1', action = '', more = '' } = {}) {
  const sub = `h${Number(h[1]) + 1}`;
  const part = (title, html) => (html ? `<${sub}>${title}</${sub}><div class="prose">${html}</div>` : '');
  const came = arrivedText(n);
  const price = priceLine(n);
  return `<div class="need-detail idea">
    <article class="idea-story">
      <div class="eyebrow">${esc(n.subsystem || KINDS[n.kind] || '')}</div>
      <${h}>${esc(n.title) || '<span class="muted">(needs a name)</span>'}</${h}>
      ${n.summary ? `<p class="lead">${esc(n.summary)}</p>` : ''}
      ${n.status === 'met' ? `<p>${endTag(n)}${n.outcome === 'helped' && n.metNote ? ` ${esc(n.metNote)}` : ''}</p>` : ''}
      ${photo ? `<img class="need-hero" src="${esc(photo)}" alt="Picture of: ${esc(n.title)}">` : ''}
      ${part('Why it matters', formatText(n.why))}
      ${part('What\'s in the way', formatText(n.blocker))}
      ${part(n.why || n.blocker ? 'More about it' : 'Details', formatText(n.body))}
      ${more ? `<${sub}>${n.outcome === 'helped' ? 'What your help became' : 'How far we\'ve got'}</${sub}>${more}` : ''}
    </article>
    <aside class="card need-side">
      ${n.missing ? `<div><span class="muted small">${n.status === 'met' ? 'What was missing' : 'The one thing missing'}</span><b class="big">${esc(n.missing)}</b></div>` : ''}
      ${price ? `<div>${n.missing ? '' : '<span class="muted small">Rough cost</span>'}<b>${esc(price)}</b></div>` : ''}
      ${n.quantity ? `<div><span class="muted small">How much</span><b>${esc(n.quantity)}</b></div>` : ''}
      ${came ? `<div><span class="muted small">Arrived so far</span><b>${esc(came)}</b></div>` : ''}
      ${n.fallback && n.status !== 'met' ? `<div><span class="muted small">If nobody can help by then</span>${esc(n.fallback)}</div>` : ''}
      ${action}
    </aside>
  </div>`;
}

/** What someone who isn't signed in sees under "the one thing missing". href '' in a preview. */
export const helpAction = (n, { href = '', signedIn = false } = {}) => `<div class="idea-help"><a class="btn btn-primary btn-block" ${href ? `href="${esc(href)}"` : 'role="button"'}>I can help</a></div>
  <p class="muted small">${signedIn ? 'It\'s an offer, not a promise.' : 'No account needed, and no promise either.'} ${n.subsystem ? `The ${esc(n.subsystem)} lead` : 'Someone on the team'} reads it.</p>`;

// ---- before it goes public ------------------------------------------------------------------------------------------
const RULES = [
  [/\$\s?\d[\d,]*(?:\.\d+)?k?|\b\d[\d,.]*\s?(?:dollars|USD)\b/gi, 'looks like a price'],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, 'is an email address'],
  [/(?:\+?1[-. ]?)?\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g, 'looks like a phone number'],
  [/\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+/gi, 'is a link'],
  [/\b[\w-]+\.(?:pdf|step|stp|stl|3mf|dxf|xlsx?|docx?|pptx?|csv|zip|sldprt|sldasm|png|jpe?g)\b/gi, 'is a file name'],
];
const safe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One rule for the team's names: full names, first names and last names of three letters or more, with their capital. */
export function nameRule(people) {
  const words = new Set();
  for (const p of people) {
    const full = String(p || '').trim();
    if (!full || full.includes('@')) continue;
    for (const w of [full, ...full.split(/\s+/)]) if (w.length > 2 && /^\p{Lu}/u.test(w)) words.add(w);
  }
  if (!words.size) return null;
  return new RegExp(`(?<![\\p{L}\\d])(?:${[...words].sort((a, z) => z.length - a.length).map(safe).join('|')})(?![\\p{L}\\d])`, 'gu');
}

/** Things to look at in { field: text }: [{ field, word, why }], each word once per field. names: from nameRule(). */
export function flagsIn(texts, names = null) {
  const out = [];
  for (const [field, text] of Object.entries(texts)) {
    const seen = new Set();
    for (const [re, why] of [...RULES, ...(names ? [[names, 'is a teammate\'s name']] : [])]) {
      for (const [word] of String(text || '').matchAll(re)) {
        if ([...seen].some((w) => w.includes(word))) continue;
        seen.add(word);
        out.push({ field, word, why });
      }
    }
  }
  return out;
}

const sentences = (line) => line.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
/** Every line without the sentences that `out` picks; lines with nothing left go. */
const without = (text, out) => String(text || '').split('\n').map((line) => sentences(line).filter((s) => !out(s)).join(' ')).filter((l) => /[\p{L}\d]/u.test(l)).join('\n');

/** The text without the sentences that have this word. */
export const takeOut = (text, word) => without(text, (s) => s.includes(word));

/** An item's words as a first draft: its first clean sentence, the other clean ones, and the ones left out. */
export function startFrom(description, names = null) {
  const left = [];
  let summary = '';
  const words = String(description || '').replace(/\[picture(?:: [^\]\n]*)?\]/g, '');   // pictures in the item's text (161) don't come along
  const body = without(words, (s) => {
    if (flagsIn({ s }, names).length) return left.push(s);
    return !summary && s.length <= 300 && /^[\p{L}\d]/u.test(s) && (summary = s);
  });
  return { summary, body, left };
}
