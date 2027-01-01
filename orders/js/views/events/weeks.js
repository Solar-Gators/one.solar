/**
 * My schedule's own picture: the next three weeks (on a phone the next seven days), with what's in them drawn by your answer.
 * Which day holds what is in events/weeks.js.
 */
import { esc } from '../../ui.js';
import { icon } from '../../../../shared/icons.js';
import { threeWeeks } from '../../events/weeks.js';
import { dayKey, dayText, timeText, formDialog } from './kit.js';
import { categoryPicture } from '../../events/pictures.js';

/** How a day is drawn, in the key's words. The first three are always in the key, "open" only when there is one. */
const LOOKS = [['going', 'you\'re going'], ['ask', 'not answered'], ['no', 'can\'t make it'], ['open', '']];

const longDay = (d) => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
/** "at 10:00 AM", or for a later day of something longer "since Fri, Jan 8" */
const whenWords = (m, day) => (dayKey(m.e.starts_at) === day.key ? `at ${timeText(m.e.starts_at)}` : `since ${dayText(m.e.starts_at)}`);
const says = (m, day) => `${m.title} ${whenWords(m, day)}, ${m.words}`;

const chip = (b, m) => `<span class="ev-wk-chip is-${m.look}">${icon(m.e.kind === 'shift' ? 'people' : categoryPicture(b.categoryById.get(m.e.category_id)), 13)}<span>${esc(m.title)}</span></span>`;

function dayHtml(b, day) {
  const { items } = day;
  // Two are drawn: one that waits for an answer is never the one left out.
  const drawn = [...items].sort((a, z) => (z.look === 'ask') - (a.look === 'ask')).slice(0, 2);
  const cls = `ev-wk-day${day.today ? ' is-today' : ''}${day.past ? ' is-past' : ''}${day.near ? ' is-near' : ''}`;
  const more = items.length > 2 ? `<span class="ev-wk-more">+${items.length - 2}</span>` : '';
  const seen = `<b class="ev-wk-name">${day.date.toLocaleDateString('en-US', { weekday: 'short' })}</b><span class="ev-wk-n">${day.date.getDate()}</span>${more}${
    items.length ? `<span class="ev-wk-chips">${drawn.map((m) => chip(b, m)).join('')}</span>` : ''}`;
  const name = `${longDay(day.date)}${day.today ? ', today' : ''}`;
  if (!items.length) return `<div role="listitem" class="${cls}"><span class="visually-hidden">${esc(name)}: nothing</span><span aria-hidden="true">${seen}</span></div>`;
  const label = `${name}: ${items.length > 1 ? `${items.length} things. ` : ''}${items.map((m) => says(m, day)).join('. ')}`;
  const attrs = `class="ev-wk-press" data-day="${day.key}" aria-label="${esc(label)}" title="${esc(items.map((m) => says(m, day)).join('\n'))}"`;
  return `<div role="listitem" class="${cls}">${items.length === 1 ? `<a href="${items[0].href}" ${attrs}>${seen}</a>` : `<button type="button" aria-haspopup="dialog" ${attrs}>${seen}</button>`}</div>`;
}

/**
 * items: [{ e, title, href, look: going | ask | no | open, words: the answer in words }], soonest first.
 * { html, bind(el) }; html is '' when the three weeks are empty.
 */
export function weeksCard(b, items, now = new Date()) {
  const weeks = threeWeeks(items, now);
  if (!weeks) return { html: '', bind() {} };
  const days = weeks.flatMap((w) => w.days);
  const open = [...new Set(days.flatMap((d) => d.items).filter((m) => m.look === 'open').map((m) => m.words))];
  const key = LOOKS.map(([k, words]) => [k, words || open.join(' or ')]).filter(([, words]) => words);
  const html = `<div class="ev-wk${days.some((d) => d.near && d.items.length) ? '' : ' is-later'}">
    <section class="card ev-wk-grid" role="list" aria-label="Your next three weeks">
      <div class="ev-wk-head" aria-hidden="true"></div>${weeks[0].days.map((d) => `<div class="ev-wk-head" aria-hidden="true">${d.date.toLocaleDateString('en-US', { weekday: 'short' })}</div>`).join('')}
      ${weeks.map((w) => `<div class="ev-wk-label" aria-hidden="true">${w.label}</div>${w.days.map((d) => dayHtml(b, d)).join('')}`).join('')}</section>
    <p class="ev-wk-key">${key.map(([k, words]) => `<span><i class="is-${k}"></i>${esc(words)}</span>`).join('')}</p></div>`;
  const choose = (day) => formDialog({ title: esc(longDay(day.date)), submit: '', cancel: 'Close',
    body: `<ul class="ev-wk-list">${day.items.map((m) => `<li><a href="${m.href}">${esc(m.title)}</a><span class="muted">${esc(whenWords(m, day))}, ${esc(m.words)}</span></li>`).join('')}</ul>`,
    onOpen: (form, dialog) => dialog.addEventListener('click', (x) => x.target.closest('a') && dialog.close()) });
  return { html, bind: (el) => el.querySelectorAll('button[data-day]').forEach((x) => x.addEventListener('click', () => choose(days.find((d) => d.key === x.dataset.day)))) };
}
