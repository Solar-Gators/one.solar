/**
 * An ordered request: the card that asks "Is it here?" and its items as one line each, with a circle to press when only
 * some came. Used by the request's page (views/requestDetail.js), also for a received request, where the circles only show.
 * The card is highlighted from 3 days before the date it's needed; before that nothing is asked of anybody yet.
 */
import { api } from './api.js';
import { auth } from './auth.js';
import { typed } from './keepTyping.js';
import { STATUS, esc, fmtMoney, fmtDate, todayISO, errorBox } from './ui.js';
import { getValue, displayValue, isVisible } from './formFields.js';
import { canAddToInventory } from './views/receiveButtons.js';
import { daysTo, kindTile } from '../../shared/look.js';
import { limit } from '../../shared/limits.js';
import { icon } from '../../shared/icons.js';

/** Items arrive one by one (025): on its way or received, and not something a person already bought. */
export const arrivals = (r) => !r.already_paid && [STATUS.ORDERED, STATUS.RECEIVED].includes(r.status) && r.items.some((i) => 'arrived_on' in i);
/** The Treasurer, or whoever asked for it and picked it up (019). */
const marks = (r) => r.status === STATUS.ORDERED && (auth.can('request.order') || r.created_by === auth.user.id);
/** Who puts it in Inventory says what came in that window, so their circles only show. */
const pressable = (r, config) => marks(r) && arrivals(r) && !canAddToInventory(config);

const receiveForm = (r, { inventory, main }) => {
  const treasurer = auth.can('request.order');
  const where = `<input id="d-notes" class="here-where" type="text" data-typing="request:${esc(r.id)}:received" name="received_notes" required maxlength="2000" autocomplete="off"
      aria-label="Where is it now?" placeholder="Where is it now? e.g. receiving room">`;
  return `<form id="receive-form" novalidate>
    <div class="here-do">${where}<button type="submit" class="btn ${main}">${inventory ? 'Received, not in inventory' : 'All of it is here'}</button></div>
    ${treasurer ? `<details class="here-more"><summary>More</summary><div class="here-more-in">
      <div class="field"><label for="d-date">Arrived on</label><input id="d-date" data-typing="~${esc(r.id)}:d-date" name="received_date" type="date" value="${todayISO()}" max="${todayISO()}"></div>
      <div class="field"><label for="arrive-note">Note</label><input id="arrive-note" data-typing="~${esc(r.id)}:arrive-note" name="note" type="text" maxlength="500" placeholder="e.g. 1 bag short"></div>
    </div></details>` : ''}
    <div id="here-errors" data-errors role="alert"></div></form>`;
};

/** "Is it here?", for whoever can say so. '' for everyone else. */
export function hereCard(r, config) {
  const inventory = canAddToInventory(config);
  if (r.status !== STATUS.ORDERED || r.already_paid || !(inventory || marks(r))) return '';
  const done = r.items.filter((i) => i.arrived_on).length;
  const days = daysTo(r.needed_by);
  const now = (days !== null && days <= limit('needed_soon')) || (done > 0 && done === r.items.length);
  const main = now ? 'btn-primary' : '';
  const said = [arrivals(r) ? `${done} of ${r.items.length} arrived.` : '',
    inventory ? 'This adds it to inventory too. Only some? Untick the rest there.'
      : !arrivals(r) || r.items.length < 2 ? '' : done === r.items.length ? 'Say where it is.' : 'Only some? Press their circles.'].filter(Boolean).join(' ');
  return `<section class="os-next here-card${now ? '' : ' is-plain'}"${now ? ' data-next' : ''} id="here-card" aria-labelledby="here-title">
    <div class="here-top">${kindTile('request', { size: 'lg', name: '' })}<div class="os-next-main"><h2 class="os-next-title" id="here-title">Is it here?</h2>
      ${said ? `<p class="here-said" data-here-said>${said}</p>` : ''}</div>
      ${inventory ? `<div class="os-next-do"><button type="button" class="btn ${main}" id="it-arrived">All of it is here</button></div>` : ''}</div>
    ${!inventory ? receiveForm(r, { main }) : marks(r) ? `<details class="here-more"><summary>Mark it received without adding it to inventory</summary>${receiveForm(r, { inventory, main: '' })}</details>` : ''}
  </section>`;
}

/** What is said after "Is it here?" about one item: when it came and the note. */
const cameOn = (i, canPress) => {
  if (!i.arrived_on) return '';
  const words = `Arrived ${fmtDate(i.arrived_on)}`;
  return `<span class="here-came">${canPress ? `<button type="button" class="link-btn" data-came="${esc(i.id)}" title="Another day? Change it" aria-label="${esc(`${words}. Change the day for ${i.item_name || 'this item'}`)}">${words}</button>` : words}</span>${
    i.arrived_note ? `<span class="here-note">${esc(i.arrived_note)}</span>` : ''}`;
};

/**
 * The items, one line each. fields: the columns this person sees (Admin → Request page); copyFor(field, value): the copy
 * buttons, or ''; shown: how many before "Show all"; total: the request's total, in words.
 */
export function itemLines(r, config, { fields, copyFor, shown, total }) {
  const press = pressable(r, config);
  const by = new Map(fields.map((f) => [f.key, f]));
  const OWN = ['item_name', 'notes', 'quantity', 'part_number', 'product_link', 'unit_price'];
  const folded = r.items.length > shown + 5;
  const has = (key, i) => by.has(key) && isVisible(by.get(key), r, i) && ![null, undefined, ''].includes(getValue(i, by.get(key)));
  const line = (i, n) => {
    const name = i.item_name || `Item ${n + 1}`;
    const here = !!i.arrived_on || r.status === STATUS.RECEIVED;
    const url = has('product_link', i) && /^https?:\/\//i.test(i.product_link) ? i.product_link : '';
    const part = has('part_number', i) ? `<span class="mono">${esc(i.part_number)}</span>` : '';
    const more = fields.filter((f) => !OWN.includes(f.key) && has(f.key, i));
    const sub = [part + (part ? copyFor(by.get('part_number'), i.part_number) : ''),
      url ? `<a class="here-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(`Open the link for ${name}`)}">${part ? '' : 'Link '}↗</a>${copyFor(by.get('product_link'), i.product_link)}` : '',
      ...more.map((f) => `<span>${esc(f.label)}: ${displayValue(f, getValue(i, f))}</span>`), cameOn(i, press)].filter(Boolean).join(' ');
    return `<li class="here-line${here ? ' is-here' : ''}${folded && n >= shown ? ' item-extra' : ''}"${folded && n >= shown ? ' hidden' : ''} data-item="${esc(i.id)}">
      ${press ? `<button type="button" class="here-circle" data-here="${esc(i.id)}" aria-pressed="${here}" aria-label="${esc(`${name} is here`)}"><span>${icon('check', 16)}</span></button>`
        : `<span class="here-circle"><span>${icon('check', 16)}</span><span class="sr-only">${here ? 'Here' : 'Not here yet'}</span></span>`}
      <span class="here-qty mono">${has('quantity', i) ? `${displayValue(by.get('quantity'), i.quantity)} ×` : ''}</span>
      <div class="here-what"><strong>${esc(name)}</strong>${copyFor(by.get('item_name'), i.item_name)}${sub ? `<div class="here-sub">${sub}</div>` : ''}${has('notes', i) ? `<div class="here-sub">${esc(i.notes)}</div>` : ''}</div>
      <strong class="here-price mono"${has('unit_price', i) ? ` title="${fmtMoney(i.unit_price)} each"` : ''}>${fmtMoney(i.item_total)}</strong></li>`;
  };
  return `<ul class="here-lines" aria-label="Items">${r.items.map(line).join('')}${folded ? `<li class="here-rest items-more-row"><button type="button" class="btn btn-sm" data-show-items>Show all ${r.items.length} items</button></li>` : ''}</ul>
    ${r.items.length === 1 && !r.shipping ? '' : `<p class="here-total">${r.shipping ? `<span class="muted">Shipping ${fmtMoney(r.shipping)}</span> ` : ''}<strong class="mono"><span class="sr-only">Request total </span>${total}</strong></p>`}`;
}

/** Make the circles and their dates work. Each press is saved at once; pressing it again takes it back. */
export function bindLines(el, r, rerender) {
  const box = el.querySelector('#items-body');
  const errs = el.querySelector('#here-errors');
  const note = () => el.querySelector('#arrive-note')?.value || '';
  const all = el.querySelector('#receive-form [type="submit"]');
  let saving = 0, failed = false;
  // The page is drawn again when the last press is saved: pressing three quickly doesn't move them under the finger.
  const save = async (id, here, how, focus) => {
    saving += 1;
    if (saving === 1) failed = false;
    if (all) all.disabled = true;
    if (errs) errs.innerHTML = '';
    try {
      await api.setItemsArrived(r.id, [id], here, how);
      const item = r.items.find((i) => i.id === id);
      if (item) item.arrived_on = here ? how.date || todayISO() : null;
      return true;
    } catch (err) {
      failed = true;
      if (errs) errs.innerHTML = errorBox(err);
      return false;
    } finally {
      saving -= 1;
      if (!saving) {
        if (all) all.disabled = false;
        if (!failed && el.isConnected) {
          if (note()) typed(`~${r.id}:arrive-note`);
          await rerender();
          const everything = here && r.items.every((i) => i.arrived_on);
          document.querySelector(everything ? '#d-notes' : focus)?.focus({ preventScroll: !everything });   // on the new page: el is the old one
        }
      }
    }
  };
  box.addEventListener('click', async (e) => {
    const circle = e.target.closest('button[data-here]');
    if (circle) {
      if (circle.disabled) return;
      const id = circle.dataset.here;
      const here = circle.getAttribute('aria-pressed') !== 'true';
      const draw = (yes) => { circle.setAttribute('aria-pressed', yes); circle.closest('li').classList.toggle('is-here', yes); };
      draw(here);
      circle.disabled = true;
      const ok = await save(id, here, here ? { date: el.querySelector('#d-date')?.value || todayISO(), note: note() } : {}, `button[data-here="${id}"]`);
      circle.disabled = false;
      if (!ok) { draw(!here); circle.focus(); }
      return;
    }
    const came = e.target.closest('[data-came]');
    if (!came) return;
    const item = r.items.find((i) => i.id === came.dataset.came);
    const day = document.createElement('input');
    Object.assign(day, { type: 'date', value: item.arrived_on, max: todayISO(), className: 'here-day' });
    day.setAttribute('aria-label', `The day ${item.item_name || 'this item'} arrived`);
    came.replaceWith(day);
    day.focus();
    let done = false;
    const finish = async () => {
      if (done) return;
      done = true;
      if (day.value && day.value !== item.arrived_on && await save(item.id, true, { date: day.value, note: item.arrived_note || '' }, `[data-came="${item.id}"]`)) return;
      day.replaceWith(came);
    };
    day.addEventListener('blur', finish);   // typing a date goes through half-typed ones: saved when they leave the box
    day.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); day.blur(); }
      if (ev.key === 'Escape') { ev.stopPropagation(); done = true; day.replaceWith(came); came.focus(); }
    });
  });
}
