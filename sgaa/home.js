/**
 * What the Alumni page opens with: the car, what is going on in one row, and a card for each need. "What we need" uses the same cards.
 * No database in here (tested in tests/sgaaLib.test.mjs).
 */
import { esc, money, ago, URGENCY } from './lib.js';
import { endText } from './idea.js';
import { icon } from '../shared/icons.js';
import { kindTile, dateWords } from '../shared/look.js';
import { pictureAttrs, signInLook } from '../shared/sign-in-page.js';

const PHOTO = { src: '../shared/assets/landing-flare.jpg', alt: 'The team\'s solar car on the road' };

/** What the page says until the team writes its own introduction (Manage → Pages). 052 filled in the longer one. */
const SHORT = 'What the team is working on, what it needs, and how you can help.';
const FILLED_IN = 'Solar Gators alumni keep the team on the road. Here\'s what the team is working on, what it needs, and how you can help.';

/** The big line over the photo, until the team writes its own (Manage → Pages). */
export const HEADING = 'What we\'re building this year';

/** The car, one line, one orange button. The photo is the one on the site's sign-in page (look: signInLook of the settings). join: they could join as an alum. */
export const heroHtml = (s, { needs = 0, join = false, look = signInLook() } = {}) => `<section class="hero" data-next>
    <img ${pictureAttrs(look, PHOTO)} fetchpriority="high">
    <div class="hero-words"><p class="hero-of">${esc(s.title || 'Solar Gators Alumni')}</p>
      <h1>${esc(s.heading?.trim() || HEADING)}</h1>
      <p>${esc(!s.intro || s.intro === FILLED_IN ? SHORT : s.intro)}</p>
      <div class="hero-actions">${needs ? '<a class="btn btn-primary" href="#/needs">See what we need</a>' : '<a class="btn btn-primary" href="#/help">How to help</a>'}${join ? '<a class="btn" href="#/join">Join as an alum</a>' : ''}</div></div>
  </section>`;

/** How many needs, how many an alum sorted, and the newest update. What there is none of isn't said. */
export function countsHtml({ needs = 0, helped = 0, updates = [] }) {
  const newest = updates.reduce((a, u) => (!a || new Date(u.at) > new Date(a.at) ? u : a), null);
  const all = [
    needs ? `<a href="#/needs">${icon('hand', 20)}<span><strong>${needs}</strong> ${needs === 1 ? 'thing' : 'things'} we need</span></a>` : '',
    helped ? `<a href="#/needs">${icon('check', 20)}<span><strong>${helped}</strong> sorted by an alum</span></a>` : '',
    newest ? `<a class="is-words" href="#/updates">${icon('camera', 20)}<span><strong>${esc(newest.title)}</strong> ${esc(ago(newest.at))}</span></a>` : '',
  ].join('');
  return all && `<div class="counts">${all}</div>`;
}

/** kind of need → [icon, what it is, what its button says, the choice that button makes in the reply form] */
const NEEDS = {
  parts: ['wrench', 'Parts', 'I can make or send this', 'part'], money: ['finances', 'Money', 'I can give', 'money'],
  expertise: ['comment', 'Advice', 'I know someone', 'intro'], other: ['sun', 'Help', 'I can help', ''],
};

/** When it is needed: amber from 3 days before. A day that has passed is only the day: a visitor isn't late. */
function byChip(date) {
  const { text } = dateWords(date, { done: true });
  return text && `<span class="os-date${dateWords(date).tone === 'soon' ? ' is-soon' : ''}">${icon('events', 13)}<span>by ${esc(text)}</span></span>`;
}

/** One open need. photo: its own picture's address, shown instead of the icon. */
export function needCard(n, photo = '') {
  const [ico, what, help, as] = NEEDS[n.kind] || NEEDS.other;
  return `<article class="need-card">
    ${photo ? `<img class="need-photo" src="${esc(photo)}" alt="" loading="lazy">` : ''}
    <div class="need-kind">${photo ? '' : kindTile(ico, { size: 'lg', name: '' })}<span>${what}${n.subsystem ? ` for ${esc(n.subsystem)}` : ''}</span>${URGENCY[n.urgency] ? `<span class="tag tag-${n.urgency}">${URGENCY[n.urgency]}</span>` : ''}</div>
    <h3><a href="#/need/${n.id}">${esc(n.title)}</a></h3>
    ${n.summary ? `<p>${esc(n.summary)}</p>` : ''}
    ${n.missing ? `<p>What's missing: <b>${esc(n.missing)}</b></p>` : ''}
    <div class="need-foot">${n.cost != null ? `<span class="need-cost">${esc(money(n.cost))}</span>` : ''}${n.quantity ? `<span>${esc(n.quantity)}</span>` : ''}${byChip(n.neededBy)}
      <a class="btn btn-sm" href="#/offer/${n.id}${as ? `?as=${as}` : ''}" aria-label="${help}: ${esc(n.title)}">${help}</a></div>
  </article>`;
}

/** One that is sorted. Only what an alum helped with is green; the others say how they ended. */
export function thanksRow(n, photo = '') {
  const helped = n.outcome === 'helped';
  const words = helped ? n.metNote || n.summary : endText(n);
  return `<article class="thanks-row${helped ? ' is-helped' : ''}">${photo ? `<img src="${esc(photo)}" alt="" loading="lazy">` : kindTile('check', { size: 'lg', name: '' })}
    <div><strong><a href="#/need/${n.id}">${esc(n.title)}</a></strong>${words ? `<p>${esc(words)}</p>` : ''}</div></article>`;
}
