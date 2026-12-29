/**
 * "I can help" (163): the public form, the link that confirms an address, and the team's page with the offers on one need.
 * The database keeps the rules: what a stranger may send and how often (sgaa_offer), and who reads and answers (sgaa_offers_of).
 */
import { esc, money, ago } from './lib.js';
import { endText } from './idea.js';
import { appUrl } from '../shared/onesolar.js';
import { ask, askText } from '../shared/ask.js';

/** What someone can offer: [the choice, what it means, the question that goes with it]. */
export const OFFERS = {
  money: ['Money', 'Toward the part, or something else it needs', ''],
  part: ['The part itself', 'You have one, make it, or can get it', 'Which part, and what shape is it in?'],
  discount: ['A discount', 'From where you work or a shop you know', 'From which company?'],
  intro: ['An introduction', 'To someone who makes, sells or uses it', 'Who or which company?'],
  machine: ['Machine time', 'A machine, a shop or a lab we could use', 'Which machine, and where?'],
  advice: ['Advice', 'You have done something like this', ''],
};
const FROM_NEED = { parts: 'part', money: 'money', expertise: 'advice' };

// ---- the form ----------------------------------------------------------------------------------------------------------
/** ctx: { user, name, hub }; as: the choice the button that led here already made ("I know someone": intro) */
export function offerPage(ctx, n, as = '') {
  const known = !!ctx.user;
  const back = `<a class="back-link" href="#/need/${n.id}">← ${esc(n.title)}</a>`;
  if (!known && !ctx.hub.mail) {
    return `${back}<div class="narrow"><div class="card stack"><h1>I can help</h1><p>This form can't send email right now. Please try again later, or <a href="${esc(ctx.signIn)}">sign in</a> if you have an account.</p></div></div>`;
  }
  const start = Object.hasOwn(OFFERS, as || '') ? as : FROM_NEED[n.kind] || 'part';
  return `${back}<div class="narrow"><form class="card stack offer-form" data-form="offer" data-id="${n.id}" novalidate>
    <h1>I can help</h1>
    <p class="muted">With: <strong>${esc(n.missing || n.title)}</strong>. This is an offer, not a promise. ${n.subsystem ? `The ${esc(n.subsystem)} lead` : 'Someone on the team'} reads it and writes back.</p>
    <fieldset class="field"><legend>How could you help?</legend>${Object.entries(OFFERS).map(([k, [label, hint]]) => `<label class="offer-kind"><input type="radio" name="kind" value="${k}"${k === start ? ' checked' : ''}>
      <span><b>${label}</b><span class="muted small">${hint}</span></span></label>`).join('')}</fieldset>
    <div class="field" data-for="money"><label for="o-amount">About how much ($, optional)</label><input id="o-amount" name="amount" inputmode="decimal" maxlength="12" placeholder="200">
      <div class="hint">one.solar never takes money. If the team says yes, they tell you how to give${ctx.hub.settings?.giveUrl ? ' through the University of Florida Foundation' : ''}.</div></div>
    <div class="field" data-for="part discount intro machine"><label for="o-detail" data-detail-label></label><input id="o-detail" name="detail" maxlength="200"></div>
    <fieldset class="field" data-for="part machine"><legend>To keep, or on loan?</legend><div class="ask-kinds">
      <label class="check"><input type="radio" name="terms" value="gift"> To keep</label><label class="check"><input type="radio" name="terms" value="loan"> On loan</label></div>
      <div class="hint" data-for="part">Please don't ship anything yet. The team tells you where it should go.</div></fieldset>
    <div class="field"><label for="o-note">Anything else? <span class="muted" data-note-optional>(optional)</span></label><textarea id="o-note" name="note" rows="3" maxlength="1000"></textarea></div>
    ${known ? `<p class="muted small">From ${esc(ctx.name)}, ${esc(ctx.user.email)}. The team replies there.</p>` : `<div class="form-grid show-two">
      <div class="field"><label for="o-name">Your name <span class="req">*</span></label><input id="o-name" name="name" autocomplete="name" maxlength="80" required></div>
      <div class="field"><label for="o-email">Your email <span class="req">*</span></label><input id="o-email" name="email" type="email" autocomplete="email" maxlength="254" required></div></div>
      <div class="offer-extra" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>`}
    <label class="check"><input type="checkbox" name="thank"> If it works out, the team may thank me by name</label>
    <p class="muted small">Only the team sees this, never the public page. Your name, email and words are cleared after a year.</p>
    <div class="alert alert-error form-error" role="alert" hidden></div>
    <div class="form-actions"><a class="btn" href="#/need/${n.id}">Cancel</a><button type="submit" class="btn btn-primary">Send my offer</button></div>
  </form></div>`;
}

/** Only the questions that belong to the choice. */
export function offerKind(form) {
  const kind = form.elements.kind.value;
  for (const el of form.querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(kind);
  form.querySelector('[data-detail-label]').textContent = OFFERS[kind][2];
  form.querySelector('[data-note-optional]').hidden = kind === 'advice';
}

export async function sendOffer(ctx, form) {
  const f = Object.fromEntries(new FormData(form));
  const kind = f.kind;
  const p = { ...f, need: form.dataset.id, thank: form.elements.thank.checked, amount: kind === 'money' ? f.amount : '', detail: ['money', 'advice'].includes(kind) ? '' : f.detail };
  const r = await ctx.rpc('sgaa_offer', { p });
  return `<div class="narrow"><div class="card stack" role="status">${r.check ? `<h1>Check your email</h1>
      <p>We sent a link to <strong>${esc(f.email)}</strong>. Open it, and your offer goes to the team. Until then nobody sees it.</p>
      <p class="muted small">It can take a few minutes. Not there? Look in your junk folder. The link works for three days.</p>`
    : '<h1>Thank you!</h1><p>Your offer is with the team. They write back to your email.</p>'}
    <div class="form-actions">${r.check ? '<button type="button" class="btn" data-act="offer-again">Wrong address? Change it</button>' : ''}<a class="btn btn-primary" href="#/">See what else we're building</a></div></div></div>`;
}

// ---- the link in the email --------------------------------------------------------------------------------------------------
const kindLine = (o) => [OFFERS[o.kind]?.[0], o.amount != null ? `about ${money(o.amount)}` : '', o.detail].filter(Boolean).join(': ');

export async function confirmPage(ctx, token) {
  const r = await ctx.rpc('sgaa_offer_link', { p_token: token || '', p_do: 'look' });
  if (!r) return '<div class="narrow"><div class="card stack"><h1>This link doesn\'t work anymore</h1><p>Links work for three days. You can <a href="#/needs">offer again</a>: it takes a minute.</p></div></div>';
  if (!r.offers.length) return '<div class="narrow"><div class="card stack"><h1>Your offer is with the team</h1><p>They write back to your email. Thank you!</p><div class="form-actions"><a class="btn btn-primary" href="#/">See what we\'re building</a></div></div></div>';
  return `<div class="narrow"><div class="card stack"><h1>Is this from you?</h1><p>Press yes, and it goes to the team.</p>
    <ul class="offer-list">${r.offers.map((o) => `<li><b>${esc(o.need)}</b><div>${esc(kindLine(o))}</div>${o.note ? `<div class="muted">${esc(o.note)}</div>` : ''}<div class="muted small">From ${esc(o.name)}</div></li>`).join('')}</ul>
    <div class="alert alert-error form-error" role="alert" hidden></div>
    <div class="form-actions"><button type="button" class="btn" data-act="offer-link" data-do="no" data-id="${esc(token)}">It wasn't me</button>
      <button type="button" class="btn btn-primary" data-act="offer-link" data-do="yes" data-id="${esc(token)}">Yes, send it to the team</button></div></div></div>`;
}

export const confirmed = (yes) => `<div class="narrow"><div class="card stack" role="status">${yes ? '<h1>Thank you!</h1><p>Your offer is with the team. They write back to your email.</p>'
  : '<h1>Sorry about that</h1><p>We deleted it, and won\'t write to you about it again.</p>'}<div class="form-actions"><a class="btn btn-primary" href="#/">See what we're building</a></div></div></div>`;

// ---- the team's page -----------------------------------------------------------------------------------------------------------
const STATE = { new: ['To answer', 'draft'], question: ['You asked a question', 'met'], yes: ['Yes', 'open'], no: ['Not now', 'archived'] };
const NEED = { draft: 'A draft: not on the page', open: 'On the Alumni page', met: 'On the Alumni page', archived: 'Archived' };

function offerCard(o, d) {
  const open = ['new', 'question'].includes(o.state);
  const act = (name, label, cls = '') => `<button type="button" class="btn btn-sm ${cls}" data-act="${name}" data-id="${o.id}" data-was="${o.state}" data-name="${esc(o.name)}">${label}</button>`;
  const [label, tag] = STATE[o.state];
  return `<article class="card offer">
    <div class="offer-head"><div><h3>${esc(o.name || 'Someone')}</h3><div class="muted small">${o.alum ? 'Alum · ' : ''}${esc(ago(o.at))}</div></div><span class="tag tag-s-${tag}">${label}</span>${o.arrived ? '<span class="tag tag-met">Arrived</span>' : ''}</div>
    <p><strong>${esc(kindLine(o))}</strong>${o.terms ? ` (${o.terms === 'loan' ? 'on loan' : 'to keep'})` : ''}</p>
    ${o.note ? `<p class="offer-note">${esc(o.note)}</p>` : ''}
    <p class="muted small">${o.thank ? 'You may thank them by name.' : 'Don\'t name them on the public page.'}</p>
    ${o.answer || o.answeredBy ? `<p class="muted small">${esc(o.answeredBy || 'Someone')} answered ${esc(ago(o.answeredAt))}${o.answer ? `: “${esc(o.answer)}”` : ''}</p>` : ''}
    <div class="offer-do">
      ${open ? `${act('offer-yes', 'Yes, please')}${act('offer-question', 'Ask a question')}${act('offer-no', 'Not now')}` : ''}
      ${o.state === 'yes' && !o.told && (!o.arrived || o.said) ? act('offer-arrived', o.arrived ? 'It hasn\'t arrived after all' : o.kind === 'advice' || o.kind === 'intro' ? 'They helped' : 'It arrived', o.arrived ? 'btn-ghost' : '') : ''}
      ${o.card ? `<a class="btn btn-sm" href="${esc(appUrl(`sponsors/#/sponsors/${o.card}`))}">Open the sponsor card</a>` : o.state === 'yes' && o.kind !== 'advice' && d.canCard ? act('offer-card', 'Make a sponsor card') : ''}
      ${o.email ? `<a class="btn btn-sm btn-ghost" href="mailto:${encodeURIComponent(o.email)}?subject=${encodeURIComponent(`Re: ${d.title}`)}">Write to them</a>` : ''}
    </div></article>`;
}

export function offersPage(d) {
  const waiting = d.offers.filter((o) => o.state === 'new').length;
  const tell = d.offers.filter((o) => o.arrived && !o.told && o.email).length;
  const told = d.offers.filter((o) => o.told).length;
  const edit = d.canShare ? `#/show/${d.itemId}` : d.canEdit ? `#/manage/needs/${d.id}` : '';
  return `${d.item ? `<a class="back-link" href="${esc(appUrl(`projects/#/projects/item/${encodeURIComponent(d.item)}`))}">← ${esc(d.item)}</a>` : ''}
  <div class="page-head"><div><h1>${esc(d.title)}</h1><p class="muted">${NEED[d.status]}${d.status === 'met' ? `. It says: “${esc(endText(d))}”` : ''}</p></div>
    <div class="offer-do">${d.status === 'open' || d.status === 'met' ? `<a class="btn" href="#/need/${d.id}">See the page</a>` : ''}${edit && d.status !== 'archived' ? `<a class="btn" href="${edit}">Change the words</a>` : ''}</div></div>
  ${d.mail ? '' : '<div class="alert alert-warning">The site\'s email is turned off. Answers are kept here, but nobody is written to: use “Write to them”.</div>'}
  <div class="alert alert-error form-error" role="alert" hidden></div>
  <section class="block"><div class="block-head"><h2>Offers to help${waiting ? ` <span class="tag tag-s-draft">${waiting} to answer</span>` : ''}</h2></div>
    ${d.offers.length ? `<p class="muted small">Only the leads of this Space and the people who see alumni messages can read these. The public page counts only what has arrived.</p>${d.offers.map((o) => offerCard(o, d)).join('')}`
      : '<div class="empty">Nobody has offered yet. You\'ll hear in your Inbox.</div>'}</section>
  ${d.status === 'open' || d.status === 'met' ? `<section class="block"><div class="block-head"><h2>How did it end?</h2></div><div class="card">
    ${d.status === 'open' ? '<p>This takes “I can help” off the page.</p>' : ''}
    <div class="offer-do">${[['helped', 'An alum helped'], ['bought', 'The team bought it itself'], ['dropped', 'We don\'t need it anymore']].map(([k, l]) => `<button type="button" class="btn${d.outcome === k ? ' is-on' : ''}" aria-pressed="${d.outcome === k}" data-act="need-end" data-do="${k}" data-id="${d.id}" data-note="${esc(d.metNote || '')}">${l}</button>`).join('')}</div>
    ${d.outcome === 'helped' ? `<hr>${tell ? `<form data-form="tell" data-id="${d.id}" class="stack"><h3>What your help became</h3>
      <p class="muted small">One email to the ${tell === 1 ? 'person' : `${tell} people`} whose help arrived. It is sent once, so wait until there is something to show.</p>
      <div class="field"><label for="t-text">What happened?</label><textarea id="t-text" name="text" rows="4" maxlength="3000" placeholder="The new hinges are on the car. It folds in eight seconds."></textarea></div>
      <div class="alert alert-error form-error" role="alert" hidden></div>
      <div class="form-actions"><button type="submit" class="btn btn-primary"${d.mail ? '' : ' disabled'}>Send it</button></div></form>`
      : `<p class="muted">${told ? `“What your help became” was sent to ${told === 1 ? 'one person' : `${told} people`}.` : 'Once you mark what arrived, you can tell those people what it became.'}</p>`}` : ''}
  </div></section>` : ''}`;
}

/** A button on the team's page. → what to say, or null when they changed their mind. */
export async function offerAct(ctx, el) {
  const { id, was, name, do: what } = el.dataset;
  const who = name || 'them';
  const answer = async (kind, q, done) => {
    const note = await askText({ required: false, value: '', ...q });
    if (note === null) return null;
    const mailed = await ctx.rpc('sgaa_answer_offer', { p_id: id, p_answer: kind, p_note: note, p_was: was });
    return mailed ? `${done} ${who} gets it by email, and their reply comes to yours.` : `${done} It wasn't emailed: write to them yourself.`;
  };
  switch (el.dataset.act) {
    case 'offer-yes':
      return answer('yes', { title: `Say yes to ${who}?`, label: 'Add a few words (optional)', ok: 'Say yes', hint: 'What happens next: where a part should go, or when to talk. They see your email address.' }, 'You said yes.');
    case 'offer-no':
      return answer('no', { title: `Say not now to ${who}?`, label: 'Add a few words (optional)', ok: 'Say not now', hint: 'They get a thank-you with it.' }, 'You said not now.');
    case 'offer-question':
      return answer('question', { title: `Ask ${who} a question`, label: 'Your question', ok: 'Send the question', required: true }, 'Your question is on its way.');
    case 'offer-arrived': {
      const on = el.textContent.trim() !== 'It hasn\'t arrived after all';
      await ctx.rpc('sgaa_offer_arrived', { p_id: id, p_on: on });
      return on ? 'Counted on the Alumni page.' : 'Not counted anymore.';
    }
    case 'offer-card':
      await ctx.rpc('sgaa_offer_card', { p_id: id });
      return 'The sponsor card is made.';
    case 'need-end': {
      let note = '';
      if (what === 'helped') {
        note = await askText({ title: 'An alum helped', label: 'One line for the public page (optional)', value: el.dataset.note, ok: 'Say thank you', required: false, hint: 'Name somebody only if they said you may.' });
        if (note === null) return null;
      } else if (!(await ask(what === 'bought' ? { title: 'The team bought it itself?', text: 'The page then says "Sorted: the team bought it", without a thank-you.', ok: 'Yes, we bought it' }
        : { title: 'Not needed anymore?', text: 'It comes off the Alumni page.', ok: 'Take it off' }))) return null;
      await ctx.rpc('sgaa_end_need', { p_need: id, p_outcome: what, p_note: note });
      return 'Saved.';
    }
  }
  return null;
}
