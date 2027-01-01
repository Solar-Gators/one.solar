/**
 * Solar Evals: the parts that say at a glance where someone is. No page and no database here, so each is tested on its own
 * (tests/evalPictures.test.mjs); the styles are at the end of the styles in index.html.
 *   selfCard    your own self-eval: what's left, and the steps after it
 *   queueOf     what is waiting on an evaluator, and the next step of each; queueHTML draws it
 *   scoresHTML  your own shared eval as lines and dots, with last semester's
 */
import { bar, daysTo, face, nextCard, ring, statusShape, stepPath, kindTile } from '../shared/look.js';
import { appIcon, icon } from '../shared/icons.js';
import { bySemester, semesterKey } from './summary.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DAY = { timeZone: 'America/New_York', month: 'short', day: 'numeric' };
const day = (iso) => new Date(iso).toLocaleDateString('en-US', DAY);
const time = (iso) => new Date(iso).toLocaleString('en-US', { ...DAY, weekday: 'short', hour: 'numeric', minute: '2-digit' });
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "CE" said in full; any other label as the team wrote it. */
const inFull = (label) => (label === 'CE' ? 'Chief Engineer' : label);

// ---- Your own self-eval ----------------------------------------------------------------------------------------------

/** How many of a self-eval's questions have an answer. Optional ones aren't counted, unless all are. null: it has none (an old one, with ratings). */
export function answered({ rubric, answers } = {}) {
  const all = rubric?.questions;
  if (!Array.isArray(all) || !all.length) return null;
  const needed = all.filter((q) => !/optional/i.test(q.hint || ''));
  const count = needed.length ? needed : all;
  return { done: count.filter((q) => (answers?.[q.id] || '').trim()).length, of: count.length };
}

/**
 * Your own self-eval as one card, with the steps after it.
 *   self       your own row: { id, status, semester, meeting_at, finalized_at }
 *   wrote      its { rubric, answers } while it's a draft
 *   ready      the id of the evaluation, once YOU may read it; else nothing
 *   evaluator  their name · label: what they are ("CE") · type: { meeting, comments, subject: when you may read the eval: final, shared, never }
 *   first      false: something else on the page comes first, so this one isn't highlighted
 *
 * Before `ready`, nobody has told the person how far their evaluation is, and this card must not either. So it is only given
 * their own row: whoever calls it doesn't pass an evaluation's status, and there is no place to put one.
 */
export function selfCard({ self, wrote = null, ready = '', evaluator = '', label = 'CE', type = {}, first = true, now = Date.now() }) {
  const who = firstName(evaluator), role = inFull(label), draft = self.status === 'draft';
  const met = self.meeting_at && new Date(self.meeting_at).getTime() < now;
  const at = ready ? 'read' : draft ? 'write' : self.meeting_at && !met && type.meeting ? 'meet' : met && type.subject === 'shared' ? 'read' : met && type.meeting ? 'meet' : 'theirs';
  const meet = type.meeting && { id: 'meet', name: 'You meet', subHtml: self.meeting_at ? esc(time(self.meeting_at)) : 'to talk it through' };
  const read = type.subject !== 'never' && { id: 'read', name: type.subject === 'final' ? 'You read it' : 'Shared with you', subHtml: 'your scores and goals' };
  const steps = [
    { id: 'write', name: 'You write', subHtml: esc(self.semester) },
    { id: 'theirs', name: `${who || `Your ${role}`} writes`, subHtml: who ? `your ${esc(role)}` : 'not picked yet' },
    ...(type.subject === 'final' ? [read, meet] : [meet, read]),
  ].filter(Boolean).map((s) => ({ ...s, fill: s.id !== at ? 0 : ready ? 1 : s.id === 'theirs' ? 0.01 : 0.5 }));   // theirs: a blue ring, not half full, which would look like news

  const n = draft ? answered(wrote || {}) : null, left = n ? n.of - n.done : 0;
  const line = (ico, words) => `<span class="ev-fact">${icon(ico, 15)}<span>${words}</span></span>`;
  const open = (to, words, main) => `<a class="btn${main && first ? ' btn-primary' : ''}" href="#/evals/${esc(to)}">${words}</a>`;
  const card = ready ? {
    title: who ? `${who}'s eval of you is ready` : 'Your eval is ready', tile: kindTile('comment', { size: 'lg', name: '' }),
    facts: `<span>${type.comments ? 'Read it, then add your side.' : 'It stays here every semester.'}</span>`, button: open(ready, 'Read it', true),
  } : draft ? {
    title: n && !left ? 'Send in your self-eval' : 'Finish your self-eval', tile: n ? ring(n.done, n.of, { size: 72, inside: true, what: 'questions answered' }) : kindTile('pencil', { size: 'lg', name: '' }),
    facts: `<span>${!n ? 'It saves as you type.' : left ? `${plural(left, 'question')} left. It saves as you type.` : 'Every question has an answer. Read it once more, then submit it.'}</span>${line('eye', 'Only you can see it until you submit')}`,
    button: open(self.id, 'Continue', true),
  } : {
    title: 'You sent in your self-eval', tile: kindTile('check', { size: 'lg', name: '' }),
    facts: `<span>${self.finalized_at ? `Sent ${esc(day(self.finalized_at))}. ` : ''}${at === 'meet' && !met ? `You meet ${esc(time(self.meeting_at))}${self.meeting_place ? `, ${esc(self.meeting_place)}` : ''}.` : 'Nothing for you to do now.'}</span>`,
    button: open(self.id, 'See your answers', false),
  };
  const hot = first && (ready || draft);
  const top = hot ? nextCard({ title: card.title, tileHtml: card.tile, factsHtml: card.facts, actionsHtml: card.button })
    : `<div class="ev-calm">${card.tile}<div class="os-next-main"><h2 class="os-next-title">${esc(card.title)}</h2><div class="os-next-facts">${card.facts}</div></div><div class="os-next-do">${card.button}</div></div>`;
  return `<div class="ev-now${hot ? ' is-hot' : ''}" data-self-card>${top}<div class="ev-way">${stepPath(steps, at, { label: 'What happens next' })}</div></div>`;
}

// ---- What is waiting on an evaluator ---------------------------------------------------------------------------------

/** After this many days of waiting, the chip is amber. Never red: an eval has no due date. */
export const LONG_WAIT = 30;

/**
 * inbox: the self-evals sent to me (eval_inbox) · evals: the list I may see · settings(eval or inbox row): its type's
 * → { semester, now: [row], old: [row] }, a row: { key, selfId, evalId, name, place, division, semester, stage, step, words, since }
 *   stage  shared, written, started, todo · step: start, go, meet, share, wait (the meeting is still to come), '' (done)
 */
export function queueOf({ inbox, evals, me, settings, now = Date.now() }) {
  const byId = new Map(evals.map((e) => [e.id, e]));
  const row = (from, e, status) => {
    const s = settings(e || from), meetingAt = e?.meeting_at || from.meeting_at, ahead = meetingAt && new Date(meetingAt).getTime() > now;
    const shares = s.visibility?.eval?.subject === 'shared';
    const done = status === 'shared' || (status === 'final' && !shares && !(s.meeting && !meetingAt));
    const [stage, step, words] = done ? ['shared', '', ''] : !status ? ['todo', 'start', 'Not started'] : status === 'draft' ? ['started', 'go', 'Started']
      : s.meeting && !meetingAt ? ['written', 'meet', 'Written, no meeting yet'] : s.meeting && ahead ? ['written', 'wait', `You meet ${time(meetingAt)}`]
        : ['written', 'share', s.meeting ? `Met ${day(meetingAt)}, not shared yet` : 'Written, not shared yet'];
    return { selfId: from.self_id || '', evalId: e?.id || from.ce_eval_id || '', name: from.member_name || 'Unnamed', place: [from.division, from.subsystem].filter(Boolean).join(' · '),
      division: from.division || '', semester: from.semester || '', stage, step, words, since: from.submitted_at || null, typeId: from.type_id || 'member', who: from.member_id || from.subject_id || '' };
  };
  const sent = new Set(inbox.map((r) => r.ce_eval_id).filter(Boolean));
  const rows = [...inbox.map((r) => row(r, byId.get(r.ce_eval_id), r.ce_eval_id ? r.ce_status : '')),
    ...evals.filter((e) => e.kind !== 'self' && e.evaluator_id === me && !sent.has(e.id)).map((e) => row(e, e, e.status))];
  const known = rows.map((r) => r.semester).filter((x) => Number.isFinite(semesterKey(x)[0])).sort(bySemester);
  const semester = known.at(-1) || '';
  const isOld = (r) => !!semester && Number.isFinite(semesterKey(r.semester)[0]) && bySemester(r.semester, semester) < 0;
  const wait = (r) => (r.since ? new Date(r.since).getTime() : now);
  const order = (a, b) => (a.step === 'wait') - (b.step === 'wait') || wait(a) - wait(b) || a.name.localeCompare(b.name);
  return { semester, now: rows.filter((r) => !isOld(r)).sort(order), old: rows.filter((r) => isOld(r) && r.step).sort(order) };
}

const STAGES = [['shared', 'shared', 'main', 1], ['written', 'written', 'soft', 0.7], ['started', 'started', 'wait', 0.35], ['todo', 'not started', 'rest', 0], ['missing', 'not sent in', 'rest', 0]];
const STEP_FILL = { start: 0, go: 0.35, meet: 0.7, wait: 0.7, share: 0.9 };

/**
 * missing: how many haven't sent in their self-eval, or null when that can't be known · divisionId(name): for the face's ring
 * showOld: the earlier semesters are open
 */
export function queueHTML(queue, { missing = null, divisionId = () => '', showOld = false } = {}) {
  const count = Object.fromEntries(STAGES.map(([k]) => [k, queue.now.filter((r) => r.stage === k).length]));
  count.missing = missing || 0;
  const all = queue.now.length + count.missing, open = queue.now.filter((r) => r.step), mine = open.filter((r) => r.step !== 'wait');
  const parts = STAGES.filter(([k]) => count[k]);
  const progress = all ? `<div class="ev-progress"><h3>${esc(queue.semester || 'Now')}: ${count.shared} of ${all} shared</h3>
    ${bar(parts.map(([k, name, look]) => ({ n: count[k], name, look })), { name: queue.semester })}
    <ul>${parts.map(([k, name, , fill]) => `<li>${statusShape(fill, { size: 15 })}<span><b>${count[k]}</b> ${name}</span></li>`).join('')}</ul></div>` : '';
  let orange = false;
  const line = (r) => {
    const days = r.since ? -daysTo(r.since) : null, main = !orange && r.step !== 'wait';
    if (main) orange = true;
    const cls = `btn${main ? ' btn-primary' : ''}`, of = ` aria-label="${esc(({ start: 'Start your eval of', go: 'Continue your eval of', meet: 'Set a meeting with', share: 'Share it with', wait: 'Open your eval of' })[r.step])} ${esc(r.name)}"`;
    const button = r.step === 'start' ? `<button type="button" class="${cls}" data-act="evStart" data-id="${esc(r.selfId)}"${of}>Start your eval</button>`
      : r.step === 'meet' || r.step === 'share' ? `<button type="button" class="${cls}" data-act="evNext" data-id="${esc(r.evalId)}" data-do="${r.step}"${of}>${r.step === 'meet' ? 'Set a meeting' : 'Share it'}</button>`
        : `<a class="${cls}" href="#/evals/${esc(r.evalId)}"${of}>${r.step === 'go' ? 'Continue' : 'Open'}</a>`;
    const div = divisionId(r.division);
    return `<li class="ev-wait"><span class="ev-face"${div ? ` data-division="${esc(div)}"` : ''}>${face(r.name, { size: 'lg', alone: false })}</span>
      <div class="ev-whom"><b>${esc(r.name)}</b><span>${esc([r.semester !== queue.semester && r.semester, r.place].filter(Boolean).join(' · '))}</span></div>
      <span class="ev-stage">${statusShape(STEP_FILL[r.step], { size: 15 })}<span>${esc(r.words)}</span></span>
      <span class="ev-days">${days === null || r.step === 'wait' ? '' : `<span class="os-date${days > LONG_WAIT ? ' is-soon' : ''}" title="Sent in ${esc(day(r.since))}">${icon('clock', 13)}<span>${days < 1 ? 'Today' : plural(days, 'day')}</span></span>`}</span>
      ${button}</li>`;
  };
  const rows = [...open, ...(showOld ? queue.old : [])];
  const from = [...new Set(queue.old.map((r) => r.semester))];
  const older = queue.old.length ? `<p class="ev-old">${icon('clock', 14)}<span>${queue.old.length} from ${from.length === 1 ? esc(from[0]) : 'earlier semesters'} ${queue.old.length === 1 ? 'was' : 'were'} never shared.</span>
    <button type="button" class="link-btn" data-act="evOld" aria-expanded="${showOld}">${showOld ? 'Hide' : 'Show'} ${queue.old.length === 1 ? 'it' : 'them'}</button></p>` : '';
  const waiting = mine.length + (showOld ? queue.old.filter((r) => r.step !== 'wait').length : 0);
  const list = rows.length ? `<div class="${waiting ? 'os-next ' : ''}ev-list"><div class="ev-list-top">${kindTile('pencil', { size: 'md', name: '' })}<h3>${waiting ? 'Waiting on you' : 'Meetings coming up'}</h3>${
    waiting ? `<span class="os-count-n">${waiting}</span><span class="ev-order">Longest wait first</span>` : ''}</div><ul>${rows.map(line).join('')}</ul></div>` : '';
  return `<section class="inbox ev-queue" aria-label="Evals you write">${progress}${list}${older}</section>`;
}

// ---- An opened evaluation reads like a letter --------------------------------------------------------------------------

export const givenName = (name) => { const n = String(name || '').trim(); return n.includes('@') ? '' : n.split(/\s+/)[0]; };
const small = (label) => String(label || '').trim().replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase());   // "Driver" → "driver"; "E-board member" and "CE" stay
const roleWord = (label) => (/^CE$/i.test(String(label || '').trim()) ? 'Chief Engineer' : small(label));
/**
 * Its title: "How your fall went, Kofi" to Kofi, "How Kofi's fall went" to anyone else. A type for one role says so ("as an E-board
 * member"); a type that isn't an eval or a review keeps its own name ("Your Driver tryout, Kofi"). own: the reader is the person it is about.
 * role: what the type calls them. self: it is their own self-eval.
 */
export function letterTitle({ name = '', semester = '', type = '', role = '', own = false, self = false }) {
  const first = givenName(name), whose = own ? 'your' : first ? `${first}'s` : 'their';
  const season = String(semester || '').match(/^\s*(spring|summer|fall|autumn|winter)\b/i)?.[1].toLowerCase();
  const as = role && !/^members?$/i.test(role.trim()) ? ` as ${/^[aeiou]/i.test(role.trim()) ? 'an' : 'a'} ${small(role)}` : '';
  const title = type && !/\b(eval|evaluation|review)s?\b/i.test(type) ? `${whose[0].toUpperCase()}${whose.slice(1)} ${type}`
    : season ? `How ${whose} ${season}${as} went` : `How it went${own ? '' : ` for ${first || 'them'}`}`;
  return title + (self ? `, in ${own ? 'your' : 'their'} own words` : own && first ? `, ${first}` : '');
}
/**
 * Who wrote it and when: "Fall 2026, from Avery Abbott, your Chief Engineer". Any other type than the member eval is named first.
 * writer: '' when they left the team; mine: the reader wrote it; to: who a self-eval goes to ('' when nobody is picked).
 */
export function letterFrom({ semester = '', type = '', writer = '', label = '', own = false, mine = false, self = false, to = '' }) {
  const when = [type, String(semester || '').trim()].filter(Boolean).join(', ');
  const by = mine ? 'from you' : `from ${writer || 'a former member'}${!self && writer && label ? `, ${own ? 'your' : 'their'} ${roleWord(label)}` : ''}`;
  const whom = !self ? '' : to ? ` to ${to}${label ? `, ${mine ? 'your' : 'their'} ${roleWord(label)}` : ''}` : label ? `. ${roleWord(label).replace(/^./, (c) => c.toUpperCase())} not picked yet` : '';
  return (when ? `${when}, ${by}` : by.replace(/^f/, 'F')) + whom;
}
/** The sheet: title, who wrote it, what is on it (bodyHtml), and small print at its foot (footHtml). cls: is-wide beside the paper form, is-self. */
export const letterHTML = ({ title, from, bodyHtml = '', footHtml = '', cls = '' }) => `<article class="ev-letter${cls ? ` ${cls}` : ''}" aria-labelledby="ev-letter-h">
    <header class="ev-letter-top">${appIcon('evals')}<div><h2 id="ev-letter-h">${esc(title)}</h2><p>${esc(from)}</p></div><span class="ev-private">${icon('eye', 15)} Private</span></header>
    ${bodyHtml}${footHtml ? `<p class="ev-foot">${footHtml}</p>` : ''}</article>`;

/**
 * The top while somebody writes it: title and buttons, then who can read it now and if it is saved. noteHtml: who reads it later, opened from
 * "Who reads it then". pickHtml: who gives input, when the form has no place of its own for it.
 */
export const writingTopHTML = ({ title, crumb, line, noteHtml, open = false, mainHtml = '', moreHtml = '', badgeHtml = '', pickHtml = '' }) => `<header class="ev-write" data-crumb="${esc(crumb)}">
    <div class="ev-write-head">${appIcon('evals')}<h2>${esc(title)}</h2><div class="ev-write-do">${mainHtml}${moreHtml}</div></div>
    <div class="ev-write-line"><span class="ev-write-who">${icon('eye', 15)} ${esc(line)} <button type="button" class="ev-link" data-act="evWho" aria-expanded="${open}" aria-controls="evReads">Who reads it then <span aria-hidden="true">▾</span></button></span>
      <span class="ev-write-state">${badgeHtml}<span class="savest" id="saveState"></span></span>${pickHtml}</div>
    <div class="banner note" id="evReads"${open ? '' : ' hidden'}>${noteHtml}</div></header>`;

// ---- Your eval as a picture ------------------------------------------------------------------------------------------

const same = (a, b) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase() === String(b || '').trim().replace(/\s+/g, ' ').toLowerCase();
const criteria = (e) => (e?.rubric?.pages || []).flatMap((p) => p.criteria || []);
/** "spring", or "fall 2025" when it's another year. */
const semesterWord = (then, now) => {
  const m = String(then || '').match(/^\s*(\w+)\D*(\d{4})/), n = String(now || '').match(/(\d{4})/);
  return !m ? 'last time' : `${m[1].toLowerCase()}${n && n[1] === m[2] ? '' : ` ${m[2]}`}`;
};
/**
 * One eval's scores, each with what it was on `before`: [{ name, score, was, words }]. An earlier score only counts for the same
 * criterion (its id and its name) on a scale with the same words; otherwise it says there was none.
 */
export function scoresOf(ev, before = null) {
  const scale = ev?.rubric?.scale || [], old = before?.rubric?.scale || [];
  const alike = before && scale.length === old.length && scale.every((x, i) => same(x, old[i]));
  const valid = (v) => typeof v === 'number' && v >= 1 && v <= scale.length;
  const then = before ? semesterWord(before.semester, ev.semester) : '';
  return criteria(ev).filter((c) => String(c.name || '').trim() && valid(ev.ratings?.[c.id])).map((c) => {
    const twin = alike && criteria(before).find((x) => x.id === c.id && same(x.name, c.name));
    const score = ev.ratings[c.id], was = twin && valid(before.ratings?.[c.id]) ? before.ratings[c.id] : null;
    return { name: c.name.trim(), score, was, words: !before ? '' : was === null ? `no score in ${then}` : was === score ? `same as ${then}` : `${score > was ? 'up' : 'down'} from ${was}` };
  });
}
/** The picture. '' when nothing was scored. Nobody else's scores, no average, no rank: one line for each criterion. */
export function scoresHTML(ev, before = null) {
  const rows = scoresOf(ev, before), scale = ev?.rubric?.scale || [], n = scale.length;
  if (!rows.length || n < 2) return '';
  const said = (i) => n < 4 || i === 0 || i === n - 1 || i === (n - 1) / 2;   // the ends and the middle: all of them don't fit on the sheet
  const at = (v) => `${((v - 1) / (n - 1)) * 100}%`, dots = rows.some((r) => r.was !== null);
  return `<section class="ev-scores" aria-labelledby="ev-scores-h"><h3 id="ev-scores-h" class="sr-only">Your scores</h3>
    <div class="ev-scale" aria-hidden="true"><span></span><div>${scale.map((l, i) => (said(i) ? `<span style="left:${at(i + 1)}">${esc(l)}</span>` : '')).join('')}</div><span></span></div>
    <ul>${rows.map((r) => `<li><b>${esc(r.name)}</b><span class="sr-only">: ${r.score} of ${n}, ${esc(scale[r.score - 1])}${r.words ? ', ' : ''}</span>
      <div class="ev-line" aria-hidden="true">${scale.map((_, i) => `<i style="left:${at(i + 1)}"></i>`).join('')}${
        r.was !== null && r.was !== r.score ? `<s style="left:${at(Math.min(r.was, r.score))};width:${(Math.abs(r.score - r.was) / (n - 1)) * 100}%"></s><em style="left:${at(r.was)}"></em>` : ''}<strong style="left:${at(r.score)}">${r.score}</strong></div>
      <span class="ev-moved" aria-hidden="true"><b class="ev-n">${r.score}</b> <span>${esc(r.words)}</span></span></li>`).join('')}</ul>
    ${dots ? `<p class="ev-legend" aria-hidden="true"><span><i class="is-now"></i>${esc(ev.semester)}</span><span><i></i>${esc(before.semester)}</span></p>` : ''}</section>`;
}
