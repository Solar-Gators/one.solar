/**
 * One sponsor (#/sponsors/:id): a page to read first. What's next, notes and history, then the two write-ups; the
 * details sit beside them as plain text. Click one to change it: it saves by itself and offers Undo, as on a Workbench
 * item. Boxes with nothing in them wait behind "Show N empty fields". People without sponsors.edit see the same page and
 * can add notes, take the lead and log contact, as before (027). The board and the rest of the app are in sponsors.js.
 * "What we promised" (111): one line per promise, ticked off when it's done; every open one is on the board's Promises tab.
 */
import { askSponsorMoney } from './sponsorMoney.js';
import { api } from '../api.js';
import { noteVisit } from '../../../shared/recent.js';
import { dateChip } from '../../../shared/look.js';
import { toast } from '../../../shared/toast.js';
import { ask } from '../../../shared/ask.js';
import { auth } from '../auth.js';
import { esc, fmtMoney, fmtDate, fmtDateTime, errorBox, setFlash, takeFlash, renderRichText, plainText, personChip, askText, moreMenu } from '../ui.js';
import { typingOn, typed, liveBox, saved, clearSent } from '../keepTyping.js';
import { onceOpen } from '../once.js';
import { enterPosts, enterHint } from '../enterPosts.js';
import { keepDraft, readDraft, dropDraft, dropDraftsOf } from '../../../shared/drafts.js';
import { guardLeaving, releaseGuard } from '../leaveGuard.js';
import { renderAttachments } from '../attachments.js';
import { groupSponsors, sponsorKey } from '../sponsorGroups.js';
import { relatedPanel } from '../related.js';
import { watchPanel } from '../watch.js';
import { openPicker, pickPerson, pickDate } from './projects/pick.js';
import { followDate } from '../followDate.js';
import { sponsorSettings, today, canEdit, carsOf, whenOf, contactedStage, isOpen, boardPeople, hasPromises, promiseDue, setPromiseDone, canTick } from './sponsors.js';
import '../textPictures.js';   // pictures in its texts

const WRITE_UPS = {
  description: { title: 'About this sponsor', placeholder: 'Who they are, what they gave or offered, deadlines and paperwork.' },
  playbook: { title: 'Tips for next time', hint: 'For future teams: how we found them, who to ask, when to ask, what worked and what didn\'t.', placeholder: 'e.g. Ask in August, before their budget closes. Jane in Community Relations decides. They liked the team photo with their logo.' },
};
const shown = { empty: false, details: false };   // folded parts opened, kept while moving between sponsors
const sending = new Set();   // notes being posted: a redraw meanwhile mustn't let one be posted twice
let kept = null;   // what's typed but not saved, carried over this page's own redraws: { id, by: who typed it, text: { comment, contact, description, playbook }, was: {…}, promise: null | the promise being written, follow: the follow-up date picked while logging a contact }

// "Follow up again?" while logging a contact: nothing is picked to start with, and then the date stays as it is.
const FOLLOW = [['week', 'In 1 week'], ['two', 'In 2 weeks'], ['month', 'In a month'], ['pick', 'Pick a date'], ['no', 'No']];

/** "Jan 8", or "Jan 8, 2028" when it isn't this year. */
const shortDate = (d) => fmtDate(d).replace(`, ${today().slice(0, 4)}`, '');
const link = (href, text, more = '') => `<a href="${esc(href)}"${more}>${esc(text)}</a>`;

export async function renderSponsorCard(el, { config, params, rerender: redraw }) {
  let card;
  try {
    card = await api.getSponsorCard(params.id);
    if (card) noteVisit({ id: 'Sponsor', title: card.name, href: `sponsors/#/sponsors/${params.id}`, app: 'sponsors' });
  } catch (err) {
    el.innerHTML = `<a class="back-link" href="#/sponsors">← Sponsors board</a><div class="empty">${esc(err.message)}</div>`;
    return;
  }
  const { stages, kinds } = sponsorSettings(config);
  // 086: the Finances funding source this card's money is part of (only for people who can see Finances)
  const fundsOn = Boolean(card.season) && (auth.can('finances.view') || auth.can('finances.edit'));
  let promisesFailed = null;   // said in the box, never "none yet"
  const [{ all: people, viewers }, cards, funds, promises] = await Promise.all([boardPeople(), api.listSponsorCards(), fundsOn ? api.listFunds(card.season) : [],
    hasPromises(config) ? api.listSponsorPromises(card.id).catch((err) => ((promisesFailed = err), [])) : []]);
  const nameOf = (id) => people.find((p) => p.id === id)?.full_name || 'Someone';
  const stageLabel = (k) => stages.find((s) => s.key === k)?.label || k;
  // Renewing makes sense once this season's ask is over (received, thanked, or not this year).
  const finished = ['received', 'done', 'lost'].includes(stages.find((s) => s.key === card.stage)?.kind);
  const working = isOpen(stages, card);
  const editable = canEdit();
  const me = auth.user.id;
  const isLead = card.owner_id === me;
  const renewedFrom = cards.find((c) => c.id === card.renewed_from);
  const renewals = cards.filter((c) => c.renewed_from === card.id);
  // The same sponsor on other cars and seasons (027).
  const groups = groupSponsors(cards);
  const myKey = sponsorKey(card);
  const group = groups.get(myKey) || [card];
  const others = group.filter((c) => c.id !== card.id);
  // Similar sponsors (other cards with a shared tag or the same type), most in common first.
  const similar = cards
    .filter((c) => c.id !== card.id && c.id !== card.renewed_from && c.renewed_from !== card.id && !group.includes(c))
    .map((c) => ({ c, score: (c.tags || []).filter((t) => (card.tags || []).includes(t)).length * 2 + (c.kind && c.kind === card.kind ? 1 : 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
  // An earlier car's card with no season: bring it to this season's board.
  const nextSeason = (() => {
    if (!card.season && card.car) return config.season || '';
    const y = Number(String(card.season || config.season).split('-')[0]);
    return y ? `${y + 1}-${y + 2}` : '';
  })();

  // ---- What's typed but not saved yet ----
  const draft = kept?.id === card.id && kept.by === me ? kept : { id: card.id, by: me, text: {}, was: {}, saving: {}, promise: null };
  kept = null;
  // a write-up saved while more was typed: from here on it's compared with what was saved
  for (const key of draft.justSaved || []) if (key in draft.text) draft.was[key] = card[key] || '';
  draft.justSaved = [];
  // The boxes' names for keepTyping.js: what's in them moves over when the page is drawn again, and survives an expired sign-in.
  const box = (key) => `sponsor:${card.id}:${key}`;
  for (const key of ['comment', 'contact']) onceOpen(box(key));
  if (canEdit()) {
    for (const key of Object.keys(WRITE_UPS)) if (!(key in draft.text) && readDraft(box(key))) draft.text[key] = draft.was[key] = card[key] || '';
    draft.promise ||= readDraft(box('promise'))?.value || null;
  }
  const keepPromise = () => (draft.promise ? keepDraft(box('promise'), draft.promise) : dropDraft(box('promise')));
  const typing = () => (draft.promise && draft.promise.what.trim() !== draft.promise.was) || Object.entries(draft.text).some(([k, v]) => (k === 'comment' || k === 'contact' ? v.trim() : v !== draft.was[k] && v !== draft.saving[k]));
  /** Draw the page again, with anything still being typed left in its box. */
  const rerender = () => {
    kept = draft;
    releaseGuard();
    return redraw();
  };

  // ---- The details: each knows how to show itself and how to be changed ----
  const pick = (options, blank) => (at, f) => openPicker(at, { label: f.label, value: String(card[f.key] ?? ''), options: [...options, ...(blank ? [{ value: '', label: blank }] : [])] });
  const same = (list) => [...new Set(list.filter(Boolean))].map((v) => ({ value: v, label: v }));
  const overdue = working && card.follow_up && card.follow_up < today();
  const DETAILS = [
    { key: 'stage', label: 'Stage', html: esc(stageLabel(card.stage)), pick: pick(stages.map((s) => ({ value: s.key, label: s.label }))) },
    { key: 'amount', label: 'Amount', html: card.amount === null ? '' : fmtMoney(card.amount), attrs: 'inputmode="decimal" placeholder="e.g. 2500"', read: (v) => v.replace(/[$,\s]/g, '') },
    { key: 'season', label: 'Season', html: esc(card.season), attrs: 'maxlength="9" placeholder="e.g. 2026-2027"' },
    { key: 'owner_id', label: 'Lead', html: card.owner_id ? personChip(nameOf(card.owner_id)) : '',
      pick: (at) => pickSponsorPerson(at, card.owner_id, 'Lead', 'Nobody yet') },
    { key: 'follow_up', label: 'Follow up', html: dateChip(card.follow_up, { what: 'Follow up', done: !working }), pick: (at) => pickDate(at, card.follow_up, { label: 'Follow up' }) },
    { key: 'kind', label: 'Type', html: esc(card.kind), pick: pick(same([...kinds, card.kind]), 'None') },
    fundsOn && (funds.length || card.fund_id) && { key: 'fund_id', label: 'Counts toward', hint: 'On Finances, if this money is part of a bigger source, like a donation drive', html: esc(funds.find((f) => f.id === card.fund_id)?.name || ''),
      pick: pick(funds.map((f) => ({ value: f.id, label: f.name })), 'Nothing, it\'s on its own') },
    Number(config.schemaVersion) >= 104 && (card.received_on || ['received', 'done'].includes(stages.find((s) => s.key === card.stage)?.kind)) && { key: 'received_on', label: 'Came in on', hint: 'The day the money came in. Finances uses it for cash flow.', html: card.received_on ? fmtDate(card.received_on) : '', pick: (at) => pickDate(at, card.received_on, { label: 'Came in on' }) },
    { key: 'car', label: 'Car', html: esc(card.car), attrs: 'maxlength="40" placeholder="e.g. Blaze"', list: carsOf(cards) },
    { key: 'priority', label: 'Priority', html: card.priority ? `${card.priority}${card.priority === 1 ? ' (highest)' : ''}` : '', pick: pick([1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n}${n === 1 ? ' (highest)' : ''}` })), 'None') },
    { key: 'contacted_on', label: 'Date contacted', html: card.contacted_on ? fmtDate(card.contacted_on) : '', attrs: `type="date" max="${today()}"` },
    { key: 'category', label: 'Request category', hint: 'What we\'re asking for, e.g. PCB sponsor, core material', html: esc(card.category), attrs: 'maxlength="80"', list: [...new Set(cards.map((c) => c.category).filter(Boolean))].sort() },
    { key: 'tags', label: 'Tags', hint: 'Separate with commas, e.g. aerospace, local, alumni', html: (card.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join(' '),
      text: (card.tags || []).join(', '), read: (v) => v.split(',').map((t) => t.trim()).filter(Boolean) },
  ].filter(Boolean);
  const CONTACT = [
    { key: 'contact_name', label: 'Name', html: esc(card.contact_name) },
    { key: 'contact_email', label: 'Email', attrs: 'type="email"', html: esc(card.contact_email), link: card.contact_email && link(`mailto:${card.contact_email}`, card.contact_email) },
    { key: 'contact_phone', label: 'Phone', attrs: 'type="tel"', html: esc(card.contact_phone) },
    { key: 'website', label: 'Website', attrs: 'type="url" placeholder="https://"', html: esc(card.website), link: /^https?:\/\//.test(card.website || '') && link(card.website, card.website.replace(/^https?:\/\/(www\.)?|\/$/g, ''), ' target="_blank" rel="noopener"') },
  ];
  const FIELDS = [...DETAILS, ...CONTACT];
  /** Someone who can see Sponsors (they'd need to open it), or whoever has it now. */
  const pickSponsorPerson = (at, current, label, blank) => pickPerson(at, { me, people: people.filter((p) => p.id === current || viewers.some((v) => v.id === p.id)), personById: new Map(people.map((p) => [p.id, p])) }, current, { label, blank });
  const value = (f) => {
    if (!editable) return f.link || f.html;
    const name = `Change ${f === CONTACT[0] ? 'contact name' : f.label.toLowerCase()}`;
    if (!f.html) return `<button type="button" class="sp-v is-empty" data-f="${f.key}" aria-label="${esc(name)}">Add</button>`;
    return f.link ? `${f.link} <button type="button" class="link-btn small" data-f="${f.key}" aria-label="${esc(name)}">Edit</button>` : `<button type="button" class="sp-v" data-f="${f.key}" title="${esc(name)}">${f.html}</button>`;
  };
  const rows = (list) => `<dl class="sp-dl">${list.map((f) => `<dt>${f.label}</dt><dd data-field="${f.key}">${value(f)}</dd>`).join('')}</dl>`;
  const filled = (list) => list.filter((f) => f.html);
  const empty = FIELDS.filter((f) => !f.html);

  // ---- What's next ----
  const reaching = card.owner_id ? `${isLead ? 'You are' : `${esc(nameOf(card.owner_id))} is`} reaching out${card.contact_name ? ` to ${esc(card.contact_name)}` : ''}` : 'Nobody is reaching out yet';
  const when = !card.follow_up ? '' : overdue ? `Follow up was due ${shortDate(card.follow_up)}` : card.follow_up === today() ? 'Follow up today' : `Follow up on ${shortDate(card.follow_up)}`;
  const next = working ? `<section class="card sp-next${overdue ? ' is-late' : ''}">
      <div>${when ? `<strong>${when}</strong><br>${reaching}` : `<strong>${reaching}</strong>`}</div>
      ${card.owner_id ? '' : '<button type="button" class="btn btn-primary" id="claim" title="Become the lead, so nobody else emails them too">I\'ll reach out</button>'}
      ${editable ? `<button type="button" class="btn" data-next-date>${card.follow_up ? 'Change date' : 'Set a follow-up date'}</button>` : ''}
    </section>` : '';

  // ---- What we promised (111) ----
  /** One promise being added (id '') or changed: what, by when, who. */
  const promiseForm = (d) => `<form class="sp-promise-form" novalidate>
      <input name="what" data-typing="~promise:${card.id}" value="${esc(d.what)}" maxlength="200" aria-label="What we promised" autocomplete="off" placeholder="e.g. Logo on the car, two posts, a shop visit">
      <span class="sp-edit-actions">
        <button type="button" class="btn btn-sm" data-promise-due>${d.due_on ? `By ${shortDate(d.due_on)}` : 'By when?'}</button>
        <button type="button" class="btn btn-sm" data-promise-who>${d.owner_id ? esc(nameOf(d.owner_id)) : 'Who?'}</button>
      </span>
      <span class="sp-edit-actions"><button type="submit" class="btn btn-sm btn-primary">${d.id ? 'Save' : 'Add'}</button><button type="button" class="btn btn-sm btn-ghost" data-promise-cancel>Cancel</button>
        ${d.id ? '<button type="button" class="btn btn-sm btn-ghost danger-link" data-promise-remove>Remove</button>' : ''}</span>
    </form>`;
  const promiseRow = (p) => {
    if (draft.promise?.id === p.id) return `<li>${promiseForm(draft.promise)}</li>`;
    const about = p.done_at ? [`Done${p.done_by_name ? ` by ${esc(p.done_by_name)}` : ''} on ${shortDate(p.done_at)}`]
      : [promiseDue(p, shortDate), p.owner_id && esc(nameOf(p.owner_id))].filter(Boolean);
    return `<li class="${p.done_at ? 'is-done' : ''}">
      <input type="checkbox" data-promise-done="${esc(p.id)}" ${p.done_at ? 'checked' : ''} ${canTick(p) ? '' : 'disabled'} aria-label="Done: ${esc(p.what)}">
      <div><span class="sp-promise-what">${esc(p.what)}</span>${about.length ? `<div class="muted small">${about.join(' · ')}</div>` : ''}</div>
      ${editable ? `<button type="button" class="link-btn small" data-promise-edit="${esc(p.id)}" aria-label="Edit ${esc(p.what)}">Edit</button>` : ''}</li>`;
  };
  const promisesHtml = () => {
    const list = [...promises.filter((p) => !p.done_at), ...promises.filter((p) => p.done_at).sort((a, b) => b.done_at.localeCompare(a.done_at))];
    const adding = draft.promise && !draft.promise.id;
    return `<h2>What we promised</h2>
      ${promisesFailed ? errorBox(promisesFailed) : `
      ${list.length ? `<ul class="sp-promises">${list.map(promiseRow).join('')}</ul>` : adding ? '' : '<p class="muted small">Nothing written down yet.</p>'}
      ${!editable ? ''
        : adding ? promiseForm(draft.promise) : '<button type="button" class="btn btn-sm" data-promise-add>Add a promise</button>'}`}`;
  };

  const writeUp = (key) => {
    const w = WRITE_UPS[key];
    if (editable && key in draft.text) {
      return `<section class="card" data-write="${key}"><h2>${w.title}</h2>${w.hint ? `<p class="muted small">${w.hint}</p>` : ''}
        <form novalidate><textarea name="${key}" data-typing="${box(key)}" data-rich data-pictures="text" rows="7" aria-label="${w.title}" placeholder="${esc(w.placeholder)}">${esc(draft.was[key])}</textarea>
          <div class="form-actions"><button type="button" class="btn btn-ghost" data-cancel>Cancel</button><button type="submit" class="btn btn-primary" ${draft.text[key] === draft.was[key] ? 'disabled' : ''}>Save</button></div></form></section>`;
    }
    return `<section class="card" data-write="${key}"><div class="card-head"><h2>${w.title}</h2>${editable ? `<button type="button" class="link-btn" data-write-edit aria-label="Edit ${w.title}">Edit</button>` : ''}</div>
      <div class="rich rt-text">${card[key] ? renderRichText(card[key], { pictures: 'text' }) : '<p class="muted">Nothing written yet.</p>'}</div></section>`;
  };

  const mayLog = editable || isLead;
  // ---- Follow up again? (in Log contact) draft.follow: { key, date } once something was picked ----
  const asksFollow = editable && working;
  const followHtml = () => {
    const f = draft.follow, was = !card.follow_up ? '' : `It ${card.follow_up < today() ? 'was' : 'is'} due ${shortDate(card.follow_up)}.`;
    const then = !f ? (was ? 'Pick one, or it stays like that.' : '') : f.date ? `The follow-up will be on ${shortDate(f.date)}.` : was ? 'That date is taken off.' : 'No follow-up date.';
    return `<span class="sp-follow-label" id="follow-label">Follow up again?</span>
      <div class="sp-follow-picks" role="group" aria-labelledby="follow-label">${FOLLOW.map(([key, label]) =>
        `<button type="button" class="btn btn-sm" data-follow="${key}" aria-pressed="${f?.key === key}">${key === 'pick' && f?.key === 'pick' ? esc(shortDate(f.date)) : label}</button>`).join('')}</div>
      <p class="muted small" role="status">${[was, then].filter(Boolean).join(' ')}</p>`;
  };
  el.innerHTML = `
    ${takeFlash()}
    <p class="sp-crumb muted"><a href="#/sponsors">Sponsors</a> / ${esc(card.name)}</p>
    <div class="page-header sp-head">
      <div>
        <h1 data-crumb="${esc(card.name)}">${esc(card.name)}</h1>
        <p class="subtitle"><span class="badge tone-blue">${esc(stageLabel(card.stage))}</span>
          <span>${[card.amount === null ? '' : fmtMoney(card.amount), esc(card.season)].filter(Boolean).join(' · ')}</span>
          ${others.length ? '<span class="chip chip-return">↺ Returning sponsor</span>' : ''}
          ${renewedFrom ? `<span class="muted small">Renewed from ${link(`#/sponsors/${renewedFrom.id}`, whenOf(renewedFrom))}</span>` : ''}
          ${renewals.map((r) => `<span class="muted small">Renewed for ${link(`#/sponsors/${r.id}`, whenOf(r))}</span>`).join('')}</p>
      </div>
      <div class="card-actions">
        ${editable && nextSeason && finished && !renewals.some((r) => r.season === nextSeason) ? `<button type="button" class="btn" id="renew">Renew for ${esc(nextSeason)}</button>` : ''}
        ${mayLog ? '<button type="button" class="btn btn-primary" id="log-contact">Log contact</button>' : ''}
        ${moreMenu([
          editable && '<button type="button" id="rename-card">Rename</button>',
          isLead && working && '<button type="button" id="unclaim">Stop reaching out</button>',
          editable && '<button type="button" class="danger-link" id="delete-card">Delete</button>',
        ])}
      </div>
    </div>
    <div id="card-errors"></div>
    ${mayLog ? `<form id="contact-form" class="card contact-box" ${typingOn(box('contact')) || typingOn(box('contact-date')) || draft.follow ? '' : 'hidden'} novalidate>
      <h2>Log contact</h2>
      <p class="muted small">After emailing or calling them. It goes in Notes and history, sets the date contacted, and moves a card in ${esc(stages[0].label)} to ${esc(stageLabel(contactedStage(stages)))}.</p>
      <div class="form-grid">
        <div class="field"><label for="contact-date">When</label><input type="date" id="contact-date" data-typing="${box('contact-date')}" value="${today()}" max="${today()}"></div>
        <div class="field span-2"><label for="contact-note">What happened <span class="muted small">(optional)</span></label>
          <textarea id="contact-note" data-typing="${box('contact')}" rows="2" placeholder="e.g. Emailed Cindy the sponsorship packet; she'll ask her manager."></textarea></div>
      </div>
      ${asksFollow ? `<div class="sp-follow" data-follow-box>${followHtml()}</div>` : ''}
      <div class="form-actions"><button type="button" class="btn btn-ghost" id="contact-cancel">Cancel</button><button type="submit" class="btn btn-primary">Log it</button></div>
    </form>` : ''}
    <div class="detail-layout sp-page">
      <div class="sp-main">
        ${next}
        ${hasPromises(config) ? `<section class="card" id="sp-promised">${promisesHtml()}</section>` : ''}
        <section class="card">
          <h2>Notes and history</h2>
          <form id="comment-form" class="comment-form" novalidate>
            <textarea id="comment" data-typing="${box('comment')}" data-rich data-pictures="text" rows="2" placeholder="Add a note: a call, an email, what they said…" aria-label="Add a note"></textarea>
            ${enterHint()}
            <button type="submit" class="btn btn-sm">Add note</button>
          </form>
          <ol class="timeline sponsor-timeline">${card.activity.map((a) => {
            const what = {
              created: a.body ? `added the card <span class="muted">· ${esc(a.body)}</span>` : 'added the card',
              moved: `moved it from <strong>${esc(stageLabel(a.from_stage))}</strong> to <strong>${esc(stageLabel(a.to_stage))}</strong>`,
              comment: '',
              contacted: esc(a.body.replace(/^Contacted/, 'contacted')),
            }[a.kind] ?? esc(a.body);
            return `<li class="tl-${esc(a.kind)}">
              <div><strong>${esc(a.actor_name || 'Someone')}</strong> ${what} <span class="muted small" title="${esc(fmtDateTime(a.created_at))}">· ${esc(shortDate(a.created_at))}</span></div>
              ${a.kind === 'comment' ? `<div class="rt-text">${renderRichText(a.body, { pictures: 'text' })}</div>` : ''}</li>`;
          }).join('')}</ol>
        </section>
        ${writeUp('description')}
        ${writeUp('playbook')}
      </div>
      <aside class="detail-side">
        <section class="card sp-details${shown.details ? ' is-open' : ''}">
          <div class="card-head"><h2>Details</h2><button type="button" class="link-btn sp-fold" data-fold aria-expanded="${shown.details}">${shown.details ? 'Hide' : 'Show'}</button></div>
          <div class="sp-details-body">
            ${rows(filled(DETAILS))}
            ${filled(CONTACT).length ? `<h3 class="sub-heading">Contact</h3>${rows(filled(CONTACT))}` : ''}
            ${editable && empty.length ? `<div id="sp-empty" ${shown.empty ? '' : 'hidden'}>${rows(empty.map((f) => (f.key === 'contact_name' ? { ...f, label: 'Contact name' } : f)))}</div>
            <button type="button" class="link-btn" data-empty aria-expanded="${shown.empty}" aria-controls="sp-empty">${shown.empty ? 'Hide' : 'Show'} ${empty.length} empty field${empty.length === 1 ? '' : 's'}</button>` : ''}
          </div>
        </section>
        <div data-projects-card></div>
        ${others.length || editable ? `<section class="card">
          <h2>Over the years</h2>
          ${others.length
            ? `<ul class="history-list">${others
                .map((c) => `<li>
                  <a href="#/sponsors/${esc(c.id)}">${esc(whenOf(c))}</a>
                  <span class="muted small">${[stageLabel(c.stage), c.amount !== null && c.amount !== undefined ? fmtMoney(c.amount) : '', c.kind?.replace(/ \(.*/, '')].filter(Boolean).map(esc).join(' · ')}</span>
                  ${c.name.trim().toLowerCase() !== card.name.trim().toLowerCase() ? `<div class="muted small">as "${esc(c.name)}"</div>` : ''}
                  ${c.playbook ? `<div class="small history-tip">💡 ${esc(plainText(c.playbook).length > 160 ? `${plainText(c.playbook).slice(0, 160)}…` : plainText(c.playbook))}</div>` : ''}
                  ${editable ? `<button type="button" class="link-btn small" data-unlink="${esc(c.id)}">Not the same sponsor</button>` : ''}
                </li>`)
                .join('')}</ul>`
            : '<p class="muted small">Not on any other car or season yet.</p>'}
          ${editable ? `<select id="link-sponsor" aria-label="Same sponsor as another card"><option value="">+ Same sponsor as…</option>${[...groups]
            .filter(([k]) => k !== myKey)
            .map(([, list]) => list[0])
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(groups.get(sponsorKey(c)).map(whenOf).join(', '))})</option>`)
            .join('')}</select>
            <p class="hint">For the same sponsor under another name, e.g. "Digikey" and "Digikey Parts Distributor".</p>` : ''}
        </section>` : ''}
        <div id="card-watch" class="card"></div>
        <div id="card-files"></div>
        ${similar.length ? `<section class="card">
          <h2>Similar sponsors</h2>
          <ul class="similar-list">${similar
            .map(({ c }) => `<li><a href="#/sponsors/${esc(c.id)}">${esc(c.name)}</a> <span class="muted small">${[c.season, c.car, stageLabel(c.stage)].filter(Boolean).map(esc).join(' · ')}${c.amount ? ` · ${fmtMoney(c.amount)}` : ''}</span></li>`)
            .join('')}</ul>
        </section>` : ''}
        <section class="card small muted">Added ${fmtDate(card.created_at)}${card.created_by ? ` by ${esc(nameOf(card.created_by))}` : ''}.</section>
      </aside>
    </div>`;

  relatedPanel(el.querySelector('[data-projects-card]'), { kind: 'sponsor', refId: card.id });   // the shared Related panel
  watchPanel(el.querySelector('#card-watch'), { kind: 'sponsor', id: card.id, hint: 'Get an email / Teams message when this card moves or gets a note' });
  renderAttachments(el.querySelector('#card-files'), {
    kind: 'sponsor', ownerId: card.id, canEdit: editable, framed: true,
    hint: 'Add a logo, agreement or link',
  }).catch(() => {});
  guardLeaving(el, typing, { kept: true });

  const fail = (err) => {
    const errors = (el.isConnected ? el : document).querySelector('#card-errors');   // (the page can have been drawn again meanwhile)
    if (!errors) return void toast(err.message, 'bad');
    errors.innerHTML = errorBox(err);
    errors.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  /** Save some fields, redraw, and offer to put them back. False if it was refused (the reason shows). */
  const save = async (patch, what, after = () => {}) => {
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, card[k] ?? (k === 'tags' ? [] : '')]));
    try {
      await api.saveSponsorCard(card.id, patch);
    } catch (err) {
      fail(err);
      return false;
    }
    after();
    await rerender();
    toast(`${what} saved.`, 'ok', {
      undo: async () => {
        try {
          await api.saveSponsorCard(card.id, before);
          await rerender();
        } catch (err) {
          toast(err.message, 'bad');
        }
      },
    });
    return true;
  };

  /** Change one detail where it shows: a list or date saves when picked; typing saves with Enter or Save, Esc puts it back. */
  const change = async (f, at) => {
    const was = f.text ?? String(card[f.key] ?? '');
    if (f.pick) {
      const v = await f.pick(at, f);
      if (v === undefined || v === was) return;
      let more = {};
      if (f.key === 'stage' && stages.find((s) => s.key === v)?.kind === 'received') {
        try {
          more = await askSponsorMoney(card, config);
        } catch (err) {
          return fail(err);
        }
        if (!more) return;
      }
      await save({ [f.key]: v, ...more }, f.label);
      return;
    }
    const dd = at.closest('dd');
    if (dd.querySelector('form')) return;
    const old = [...dd.childNodes];
    const form = document.createElement('form');
    form.className = 'sp-edit';
    form.noValidate = true;
    form.innerHTML = `<input name="v" data-typing="~sponsor:${card.id}:${f.key}" value="${esc(was)}" aria-label="${esc(f.label)}" autocomplete="off" ${f.attrs || ''} ${f.list ? 'list="sp-list"' : ''}>
      ${f.list ? `<datalist id="sp-list">${f.list.map((v) => `<option value="${esc(v)}">`).join('')}</datalist>` : ''}
      ${f.hint ? `<span class="muted small">${esc(f.hint)}</span>` : ''}
      <span class="sp-edit-actions"><button type="submit" class="btn btn-sm btn-primary">Save</button><button type="button" class="btn btn-sm btn-ghost">Cancel</button></span>`;
    dd.replaceChildren(form);
    const input = form.elements.v;
    input.focus();
    if (input.type !== 'date') input.select();
    const close = () => (dd.replaceChildren(...old), at.focus());
    form.querySelector('[type="button"]').onclick = close;
    form.addEventListener('keydown', (e) => e.key === 'Escape' && (e.stopPropagation(), close()));
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (input.value.trim() === was) return close();
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      const sent = input.value;
      if (!(await save({ [f.key]: f.read ? f.read(input.value) : input.value.trim() }, f.label, () => saved(input.dataset.typing, sent)))) btn.disabled = false;
    };
  };

  const openWriteUp = (key) => {
    el.querySelector(`[data-write="${key}"]`).outerHTML = writeUp(key);
    bindWriteUp(key);
    return el.querySelector(`[data-write="${key}"]`);
  };
  const bindWriteUp = (key) => {
    const form = el.querySelector(`[data-write="${key}"] form`);
    if (!form) return;
    const text = () => form.elements[key].value;   // (the box itself can be swapped: keepTyping.js)
    form.addEventListener('input', () => {
      draft.text[key] = text();
      form.querySelector('[type="submit"]').disabled = [draft.was[key], draft.saving[key]].includes(text());
    });
    const done = () => (delete draft.text[key], delete draft.was[key]);
    form.querySelector('[data-cancel]').onclick = async () => {
      if (text() !== draft.was[key] && !(await ask({ title: 'Throw away what you typed?', ok: 'Throw it away', cancel: 'Keep writing', danger: true }))) return;
      done();
      typed(box(key));
      openWriteUp(key).querySelector('[data-write-edit]').focus();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      // the page was redrawn since Edit was pressed, and someone else had changed this meanwhile
      if ((card[key] || '') !== draft.was[key]) return fail(new Error(`Someone else changed "${WRITE_UPS[key].title}" while you were writing. Copy your text, press Cancel to see theirs, then add yours.`));
      const sent = text();
      draft.saving[key] = sent;
      form.querySelector('[type="submit"]').disabled = true;
      const ended = () => draft.saving[key] === sent && delete draft.saving[key];
      const ok = await save({ [key]: sent }, WRITE_UPS[key].title, () => {
        ended();
        if (saved(box(key), sent)) return done();
        card[key] = draft.was[key] = sent;   // more was typed while it saved: the editor stays open with it
        draft.justSaved.push(key);
      });
      if (ok) return;
      ended();
      const btn = liveBox(box(key))?.form.querySelector('[type="submit"]');
      if (btn) btn.disabled = false;
    };
  };
  Object.keys(WRITE_UPS).forEach(bindWriteUp);

  // Adding or changing a promise redraws only its box; saving redraws the page, like every other save here.
  const promised = el.querySelector('#sp-promised');
  const drawPromises = (focus) => {
    promised.innerHTML = promisesHtml();
    promised.querySelector(focus)?.focus();
  };
  const openPromise = async (p) => {
    if (draft.promise && draft.promise.what.trim() !== draft.promise.was && !(await ask({ title: 'Throw away what you typed?', ok: 'Throw it away', cancel: 'Keep writing', danger: true }))) return;
    draft.promise = p && { id: p.id || '', what: p.what || '', was: p.what || '', due_on: p.due_on || '', owner_id: p.owner_id || '' };
    keepPromise();
    drawPromises(p ? '[name="what"]' : '[data-promise-add]');
  };
  promised?.addEventListener('input', (e) => e.target.name === 'what' && (draft.promise.what = e.target.value, keepPromise()));
  promised?.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !e.target.closest('.sp-promise-form')) return;
    e.preventDefault();   // or the same key press closes the question it opens
    openPromise(null);
  });
  promised?.addEventListener('change', async (e) => {
    const p = promises.find((x) => x.id === e.target.dataset.promiseDone);
    if (!p) return;
    e.target.disabled = true;
    try {
      await setPromiseDone(p, e.target.checked, rerender);
    } catch (err) {
      e.target.disabled = false;
      e.target.checked = !e.target.checked;
      fail(err);
    }
  });
  promised?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = draft.promise;
    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      await api.saveSponsorPromise(d.id || null, card.id, { what: d.what, due_on: d.due_on, owner_id: d.owner_id });
      draft.promise = null;
      keepPromise();
      await rerender();
      document.querySelector('[data-promise-add]')?.focus({ preventScroll: true });
    } catch (err) {
      btn.disabled = false;
      fail(err);
    }
  });
  const promiseClick = async (btn) => {
    const d = draft.promise;
    if (btn.hasAttribute('data-promise-add')) openPromise({});
    else if (btn.dataset.promiseEdit) openPromise(promises.find((p) => p.id === btn.dataset.promiseEdit));
    else if (btn.hasAttribute('data-promise-cancel')) openPromise(null);
    else if (btn.hasAttribute('data-promise-due') || btn.hasAttribute('data-promise-who')) {
      const due = btn.hasAttribute('data-promise-due');
      const v = due ? await pickDate(btn, d.due_on, { label: 'By when' }) : await pickSponsorPerson(btn, d.owner_id, 'Who', 'Nobody yet');
      if (v === undefined) return;
      d[due ? 'due_on' : 'owner_id'] = v;
      keepPromise();
      drawPromises(due ? '[data-promise-due]' : '[data-promise-who]');
    } else if (btn.hasAttribute('data-promise-remove')) {
      await api.removeSponsorPromise(d.id);
      draft.promise = null;
      keepPromise();
      await rerender();
      toast('Promise removed.', 'ok', { undo: () => api.removeSponsorPromise(d.id, false).then(rerender, (err) => toast(err.message, 'bad')) });
    }
  };

  /** A form that adds one line to the history: a second click while it saves does nothing. `send` false: nothing to save. */
  const sendOnce = (form, key, send) => form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = box(key);
    if (sending.has(name)) return;
    sending.add(name);
    form.querySelector('[type="submit"]').disabled = true;
    const sent = form.querySelector('textarea').value;
    try {
      if (!(await send(sent))) return;
      delete draft.text[key];
      const now = clearSent(name, sent);
      if (key === 'contact' && now && !now.value) now.form.hidden = true;
      sending.delete(name);
      await rerender();
    } catch (err) {
      fail(err);
    } finally {
      sending.delete(name);
      const btn = liveBox(name)?.form.querySelector('[type="submit"]');
      if (btn) btn.disabled = false;
    }
  });
  el.querySelector('#comment-form').addEventListener('input', (e) => e.target.id === 'comment' && (draft.text.comment = e.target.value));
  sendOnce(el.querySelector('#comment-form'), 'comment', async (text) => text.trim() && (await api.addSponsorComment(card.id, text), true));

  enterPosts(el.querySelector('#comment-form'), '#comment', (note) => note.form.requestSubmit());

  const contactForm = el.querySelector('#contact-form');
  contactForm?.addEventListener('input', (e) => e.target.id === 'contact-note' && (draft.text.contact = e.target.value));
  sendOnce(contactForm, 'contact', async (text) => {
    await api.logSponsorContact(card.id, el.querySelector('#contact-date').value, text);
    typed(box('contact-date'));
    const f = draft.follow;
    delete draft.follow;
    if (!f || (card.follow_up || '') === f.date) return setFlash('Logged. The date contacted is set.'), true;
    // the contact is logged already: if only this fails, sending it again would log it twice
    await api.saveSponsorCard(card.id, { follow_up: f.date }).then(
      () => setFlash(`Logged. ${f.date ? `The follow-up is on ${shortDate(f.date)}` : 'The follow-up date is taken off'}${card.follow_up ? ` (it was ${shortDate(card.follow_up)})` : ''}.`),
      (err) => setFlash(`Logged, but the follow-up date didn't change: ${err.message}`, 'error'));
    return true;
  });

  el.querySelector('#link-sponsor')?.addEventListener('change', async (e) => {
    if (!e.target.value) return;
    const key = sponsorKey(cards.find((c) => c.id === e.target.value));
    try {
      await api.setSponsorKey([...group, ...groups.get(key)].map((c) => c.id), key);
      rerender();
    } catch (err) {
      fail(err);
    }
  });

  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    try {
      if (btn.dataset.follow) {
        const key = btn.dataset.follow;
        const redrawFollow = () => {
          el.querySelector('[data-follow-box]').innerHTML = followHtml();
          el.querySelector(`[data-follow="${key}"]`).focus();
        };
        if (key === 'pick') {
          const date = await pickDate(btn, draft.follow?.date || card.follow_up, { label: 'Follow up on' });
          if (date === undefined) return;
          draft.follow = date ? { key, date } : { key: 'no', date: '' };
        } else if (draft.follow?.key === key) delete draft.follow;   // pressed again: not picked after all
        else draft.follow = { key, date: key === 'no' ? '' : followDate(key, today()) };
        return redrawFollow();
      }
      if (btn.dataset.f) return await change(FIELDS.find((f) => f.key === btn.dataset.f), btn);
      if (btn.closest('#sp-promised')) return await promiseClick(btn);
      if (btn.hasAttribute('data-next-date')) return await change(FIELDS.find((f) => f.key === 'follow_up'), btn);
      if (btn.hasAttribute('data-write-edit')) {
        const key = btn.closest('[data-write]').dataset.write;
        draft.text[key] = draft.was[key] = card[key] || '';
        const opened = openWriteUp(key);
        return setTimeout(() => (opened.querySelector('[role="textbox"], [contenteditable="true"]') || opened.querySelector('textarea')).focus());   // (the toolbar is added just after)
      }
      if (btn.hasAttribute('data-fold')) {
        shown.details = !shown.details;
        btn.closest('.sp-details').classList.toggle('is-open', shown.details);
        btn.textContent = shown.details ? 'Hide' : 'Show';
        btn.setAttribute('aria-expanded', String(shown.details));
        return;
      }
      if (btn.hasAttribute('data-empty')) {
        shown.empty = !shown.empty;
        el.querySelector('#sp-empty').hidden = !shown.empty;
        btn.textContent = `${shown.empty ? 'Hide' : 'Show'} ${empty.length} empty field${empty.length === 1 ? '' : 's'}`;
        btn.setAttribute('aria-expanded', String(shown.empty));
        return;
      }
      if (btn.id === 'rename-card') {
        const name = await askText({ title: 'Rename this sponsor', label: 'Name', value: card.name, ok: 'Rename' });
        if (name && name.trim() !== card.name) await save({ name: name.trim().slice(0, 120) }, 'Name');
        return;
      }
      if (btn.id === 'claim' || btn.id === 'unclaim') {
        await api.claimSponsorCard(card.id, btn.id === 'claim');
        setFlash(btn.id === 'claim' ? `You're the lead for ${card.name}. Use "Log contact" once you've emailed them.` : `You're no longer the lead for ${card.name}.`);
        return rerender();
      }
      if (btn.id === 'log-contact' || btn.id === 'contact-cancel') {
        if (btn.id === 'log-contact') return (contactForm.hidden = false, contactForm.querySelector('#contact-note').focus());
        if (draft.text.contact?.trim() && !(await ask({ title: 'Throw away what you typed?', ok: 'Throw it away', cancel: 'Keep writing', danger: true }))) return;
        delete draft.text.contact;
        delete draft.follow;
        if (asksFollow) el.querySelector('[data-follow-box]').innerHTML = followHtml();
        for (const key of ['contact', 'contact-date']) dropDraft(box(key));
        contactForm.reset();
        contactForm.hidden = true;
        return;
      }
      if (btn.dataset.unlink) {
        await api.setSponsorKey([btn.dataset.unlink], `solo:${btn.dataset.unlink}`);
        return rerender();
      }
      if (btn.id === 'renew') {
        if (!(await ask({ title: `Add ${card.name} to the ${nextSeason} board?`, text: `Contacts, notes, tips and watchers are copied${promises.some((p) => !p.done_at) ? ', what we still owe them moves there' : ''}; it starts at "${stages[0].label}".`, ok: `Add to ${nextSeason}` }))) return;
        const id = await api.renewSponsorCard(card.id, nextSeason);
        setFlash(`Added ${card.name} to ${nextSeason}.`);
        location.hash = `#/sponsors/${id}`;
        return;
      }
      if (btn.id === 'delete-card') {
        // Deleted at once, with Undo on the toast (and Restore under Recently deleted for 90 days), instead of asking first.
        await api.deleteSponsorCard(card.id);
        releaseGuard();
        dropDraftsOf(location.hash);
        location.hash = '#/sponsors';
        toast(`Deleted ${card.name}. It's in Recently deleted for 90 days.`, 'ok', {
          undo: async () => {
            try {
              const out = await api.undoDelete('sponsor_card', card.id);
              toast(`${card.name} is back.`);
              location.hash = `#/sponsors/${out?.record_id || card.id}`;
            } catch (err) {
              toast(err.message, 'bad');
            }
          },
        });
      }
    } catch (err) {
      fail(err);
    }
  });

  // A detail being typed in while the page was drawn again: open here too, for its words to move to (keepTyping.js).
  for (const f of FIELDS) {
    const at = !f.pick && typingOn(`~sponsor:${card.id}:${f.key}`) && el.querySelector(`[data-f="${f.key}"]`);
    if (at) change(f, at);
  }
}
