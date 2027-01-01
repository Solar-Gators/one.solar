/**
 * "I bought something" (172): what somebody buys themselves at a competition, #/bought. Made for a phone at the track: a photo of the
 * receipt is enough, the amount can come later. Beside it (under it on a phone) what I bought so far, what I'm owed and what's missing.
 * #/bought/SG27-012 is one of them, to change or delete.
 *
 * Pressing "Add it" writes it on this device first (tripOutbox.js), then sends it. Without signal it stays there, says so, and goes
 * by itself once there is some. Nobody sees what others spent here, nor how much is set aside: that's on Finances.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, fmtMoney, errorBox, takeFlash, setFlash, todayISO, softReads, STATUS } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { ask } from '../../../shared/ask.js';
import { icon } from '../../../shared/icons.js';
import { emptyPage } from '../../../shared/look.js';
import { keepTrips } from '../../../shared/trip-open.js';
import { readyFile } from '../attachments.js';
import { smaller } from '../textPictures.js';
import { suggestNames } from '../suggestNames.js';
import { isNoAnswer } from '../messages.js';
import { team, paidBackWords } from '../journey.js';
import { stateOf, stateChips, mayChange, whenBought, tripDays, amountOf, sumOf, moneyWords, plural } from '../trips.js';
import * as outbox from '../tripOutbox.js';

let live = null;   // the page on screen: { el, draw }, so coming back online can send what waits
globalThis.addEventListener?.('online', () => live?.el.isConnected && live.sendWaiting(true));

const chips = (name, options, picked) => `<div class="tb-chips">${options.map((o) => `<label class="tb-chip"><input type="radio" name="${name}" value="${esc(o.value)}"${o.value === picked ? ' checked' : ''}><span>${esc(o.label)}</span></label>`).join('')}</div>`;

/** The form. v: what's in it. editing: the purchase it changes, else a new one. */
function formHTML(v, { trips, editing, photo }) {
  const kinds = [...new Set([...(editing ? editing.kinds : trips.find((t) => t.id === v.trip)?.kinds || []), v.kind].filter(Boolean))];
  const more = v.shop || (v.paid_on && v.paid_on !== todayISO());
  return `<form class="tb-form" novalidate>
    ${!editing && trips.length > 1 ? `<label class="field"><span>Trip</span><select name="trip">${trips.map((t) => `<option value="${esc(t.id)}"${t.id === v.trip ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>` : ''}
    <div class="tb-photo" data-photo>${photoHTML(photo, editing)}</div>
    <div class="field"><label for="tb-amount">Amount</label><div class="tb-amount"><span aria-hidden="true">$</span><input id="tb-amount" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" maxlength="12" value="${esc(v.amount)}"></div></div>
    <div class="field"><label for="tb-what">What it was</label><input id="tb-what" name="what" maxlength="200" autocomplete="off" placeholder="e.g. Zip ties" value="${esc(v.what)}"></div>
    ${kinds.length ? `<fieldset class="field"><legend>Kind</legend>${chips('kind', kinds.map((k) => ({ value: k, label: k })), v.kind)}</fieldset>` : ''}
    <fieldset class="field"><legend>Paid with</legend>${chips('card', [{ value: '', label: 'My own money' }, { value: '1', label: 'Team card' }], v.team_card ? '1' : '')}</fieldset>
    <details class="tb-more"${more ? ' open' : ''}><summary>Shop, or another day</summary><div class="tb-two">
      <div class="field"><label for="tb-shop">Shop</label><input id="tb-shop" name="shop" maxlength="120" autocomplete="off" value="${esc(v.shop)}"></div>
      <div class="field"><label for="tb-on">Bought on</label><input id="tb-on" name="paid_on" type="date" max="${todayISO()}" value="${esc(v.paid_on || todayISO())}"></div></div></details>
    <div data-form-errors></div>
    <button type="submit" class="btn btn-primary tb-go">${editing ? 'Save' : 'Add it'}</button>
    <p class="tb-later muted small" data-later hidden></p>
    ${editing ? `<div class="tb-edit-more"><a class="btn" href="#/bought">Back</a><button type="button" class="link-btn is-danger" data-delete>Delete it</button></div>` : ''}
  </form>`;
}
const photoHTML = (photo, editing) => `${photo ? `<div class="tb-shot"><img src="${esc(photo)}" alt="The receipt"><button type="button" class="btn btn-sm" data-no-photo>Remove</button></div>` : ''}
  <label class="tb-camera${photo ? ' is-small' : ''}">${icon('camera', photo ? 18 : 28)}<span>${photo ? 'Take it again' : editing?.receipt ? 'Add another receipt' : 'Photo of the receipt'}</span><input type="file" accept="image/*,.pdf" data-camera></label>`;

/** One of mine. A press opens it, as long as it can still be changed. */
function rowHTML(p) {
  const s = stateOf(p);
  const under = [p.what && p.kind, p.shop, whenBought(p.paid_on, p.created_at)].filter(Boolean).join(' · ');
  const said = p.said && [STATUS.CHANGES_REQUESTED, STATUS.REJECTED, STATUS.CANCELLED].includes(p.status) ? `<span class="tb-said">${esc(p.said)}</span>` : '';
  const inner = `<span class="tb-row-text"><strong>${esc(p.what || p.kind || 'Something bought')}</strong><span class="muted small">${esc(under)}</span>${said}</span>
    <span class="tb-row-end"><span class="num">${esc(moneyWords(p))}</span><span class="tb-row-chips">${stateChips(p)}</span></span>`;
  return `<li class="tb-row${s?.needs ? ' needs' : ''}">${mayChange(p) ? `<a href="#/bought/${esc(p.number)}" aria-label="${esc(`Change ${p.what || 'this purchase'}`)}">${inner}</a>` : `<div>${inner}</div>`}</li>`;
}
function unsentHTML(row) {
  const f = row.fields || {};
  const busy = outbox.isSending(row.id);
  const why = row.why && !busy ? `<span class="tb-said">${esc(row.why)}</span>` : '';
  const words = busy ? 'Sending…' : row.request ? 'Its photo isn\'t sent yet' : 'Not sent yet';
  return `<li class="tb-row is-unsent" data-unsent="${esc(row.id)}"><div><span class="tb-row-text"><strong>${esc(f.what || row.name || 'A receipt')}</strong><span class="muted small">${esc([f.kind, row.file && 'with its photo'].filter(Boolean).join(' · '))}</span>${why}</span>
    <span class="tb-row-end"><span class="num">${f.amount ? fmtMoney(f.amount) : ''}</span><span class="chip-tone tone-amber">${words}</span></span></div>
    ${busy ? '' : `<div class="tb-row-acts"><button type="button" class="btn btn-sm" data-again>Try again</button>${row.request ? '' : '<button type="button" class="btn btn-sm" data-change>Change</button>'}<button type="button" class="link-btn" data-throw>${row.request ? 'Leave the photo out' : 'Delete'}</button></div>`}</li>`;
}

export async function renderBought(el, ctx) {
  const uid = auth.user?.id;
  const number = ctx.params?.id || ctx.params?.parts?.[0] || '';
  const load = softReads();
  let [trips, mine, who] = await Promise.all([keepTrips(() => api.openTrips(), { fresh: true }), load(api.myTripPurchases(), null, 'what you bought so far'), team()]);
  let waiting = await outbox.waiting(uid);
  const editing = number ? (mine || []).find((p) => p.number === number) : null;
  if (number && mine && !editing) {
    setFlash('That purchase isn\'t one you can change here.', 'error');
    return void location.replace('#/bought');
  }
  if (editing && !mayChange(editing)) return void location.replace(`#/requests/${encodeURIComponent(number)}`);

  // ---- What's in the form: what was typed before a reload comes back, its photo too ----
  const blank = () => ({ trip: trips[0]?.id || '', amount: '', what: '', kind: '', team_card: false, shop: '', paid_on: '' });
  const kept = editing ? null : await outbox.readForm(uid);
  let values = editing ? { trip: editing.trip_id, amount: editing.amount === null ? '' : Number(editing.amount).toFixed(2), what: editing.what, kind: editing.kind, team_card: editing.team_card, shop: editing.shop || '', paid_on: editing.paid_on }
    : { ...blank(), ...(kept?.values || {}) };
  if (!editing && !trips.some((t) => t.id === values.trip)) values.trip = trips[0]?.id || '';
  let file = kept?.file || null;
  let once = kept?.once || crypto.randomUUID();
  let shot = file ? URL.createObjectURL(file) : '';
  let busy = false;
  let picked = 0;         // which photo the form waits for: one that's ready later than the next, or than "Add it", isn't put in
  let getting = null;     // it's being made smaller → is it in the form?

  const title = editing ? 'Change what you bought' : 'I bought something';
  const trip = () => trips.find((t) => t.id === values.trip);
  el.innerHTML = `<div class="tb-page">${takeFlash()}${load.note('What you bought so far may be missing here.')}
    <div class="page-header"><div><h1>${title}</h1><p class="subtitle" data-trip></p></div></div>
    <div class="tb-cols"><section class="card tb-card" data-form></section><section class="tb-mine" data-mine aria-label="What you bought"></section></div></div>`;
  const formBox = el.querySelector('[data-form]');
  const mineBox = el.querySelector('[data-mine]');
  const errors = () => el.querySelector('[data-form-errors]');
  live = { el, sendWaiting };

  function drawTrip() {
    const t = editing ? null : trip();
    el.querySelector('[data-trip]').textContent = editing ? `${editing.trip} · ${editing.number}` : t ? `${t.name} · ${tripDays(t.starts_on, t.ends_on)}` : '';
  }
  function drawForm() {
    drawTrip();
    if (!editing && !trips.length) {
      formBox.innerHTML = emptyPage({ icon: 'cart', title: 'No competition is on right now', text: 'This is for things people buy themselves at a competition. The Treasurer opens it before the trip. For anything else, make a request.',
        actionHtml: '<a class="btn" href="#/new">New request</a>' });
      return;
    }
    formBox.innerHTML = formHTML(values, { trips, editing, photo: shot });
    if (editing?.receipt) showReceipts();
    bindForm();
    says();
  }
  /** The receipts it has already. */
  async function showReceipts() {
    const list = (await api.listAttachments('request', editing.id).catch(() => null)) || [];
    const shots = list.filter((a) => a.path);
    if (!shots.length || !formBox.isConnected) return;
    const box = document.createElement('div');
    box.className = 'tb-has';
    box.innerHTML = shots.map((a) => `<a href="${esc(a.href)}" target="_blank" rel="noopener">${/^image\//.test(a.mime) ? `<img src="${esc(a.href)}" alt="Receipt">` : `${icon('file', 18)} ${esc(a.file_name)}`}</a>`).join('');
    formBox.querySelector('[data-photo]').prepend(box);
  }
  function readValues() {
    const f = formBox.querySelector('form').elements;
    values = { trip: f.trip?.value || values.trip, amount: f.amount.value.trim(), what: f.what.value.trim(), kind: f.kind?.value || '', team_card: f.card.value === '1', shop: f.shop.value.trim(), paid_on: f.paid_on.value };
  }
  /** Without an amount: what the button does then. */
  function says() {
    const p = formBox.querySelector('[data-later]');
    if (!p || editing) return;
    const photoOnly = !!file && !values.amount;
    formBox.querySelector('.tb-go').textContent = photoOnly ? 'Save the photo' : 'Add it';
    p.hidden = !photoOnly;
    p.textContent = photoOnly ? 'Add the amount later. Until then it isn\'t counted.' : '';
  }
  let keeping = 0;
  let later = 0;
  let tries = 0;   // in a row that sent nothing: the next one waits longer
  const keep = () => {
    if (editing) return;
    clearTimeout(keeping);
    keeping = setTimeout(() => outbox.keepForm(uid, { values, file, once }), 250);
  };
  function bindForm() {
    const form = formBox.querySelector('form');
    suggestNames(form.elements.shop, { kinds: ['vendor', 'bought'], label: 'Shops', mark: false });
    form.addEventListener('input', () => (readValues(), says(), keep()));
    form.addEventListener('change', (e) => {
      if (e.target.matches('[name="trip"]')) return (readValues(), values.kind = '', drawForm(), keep());
      if (!e.target.matches('[data-camera]') || !e.target.files.length) return;
      errors().innerHTML = '';
      const work = takePhoto(e.target.files[0]).finally(() => { if (getting === work) getting = null; });
      getting = work;
    });
    form.addEventListener('click', (e) => {
      if (e.target.closest('[data-no-photo]')) (picked += 1, file = null, shot = '', drawPhoto());
      if (e.target.closest('[data-delete]')) remove();
    });
    form.addEventListener('submit', (e) => (e.preventDefault(), submit()));
  }
  async function takePhoto(from) {
    const mine = ++picked;
    try {
      const { file: ready, problem } = await readyFile(from, { size: false });
      if (problem) throw new Error(problem);
      const small = /^image\//.test(ready.type) ? await smaller(ready) : ready;
      if (mine !== picked) return true;
      if (small.size > 10 * 1024 * 1024) throw new Error(`"${small.name}" is over 10 MB.`);
      file = small;
      shot = /^image\//.test(file.type) ? URL.createObjectURL(file) : '';
    } catch (err) {
      if (mine !== picked) return true;
      file = null;
      shot = '';
      errors().innerHTML = errorBox(/createImageBitmap|null/.test(err.message) ? new Error('That photo couldn\'t be read. Try another one.') : err);
    }
    drawPhoto();
    return !!file;
  }
  function drawPhoto() {
    const has = formBox.querySelector('.tb-has');
    const box = formBox.querySelector('[data-photo]');
    box.innerHTML = photoHTML(shot, editing);
    if (has) box.prepend(has);
    if (file && !shot) box.insertAdjacentHTML('afterbegin', `<p class="tb-file">${icon('file', 18)} ${esc(file.name)} <button type="button" class="link-btn" data-no-photo>Remove</button></p>`);
    says();
    keep();
  }

  // ---- Adding, changing, deleting ----
  /** What to send, or null when something is missing (it says what). */
  function checked() {
    readValues();
    const amount = amountOf(values.amount);
    const wrong = amount === null ? [`"${values.amount}" isn't an amount. Type it like 25 or 25.50.`, 'amount']
      : amount && !values.what ? ['Say what it was.', 'what']
      : !amount && editing && editing.status !== STATUS.DRAFT ? ['Say how much it was.', 'amount']
      : !amount && !file && !editing ? ['Take a photo of the receipt, or say how much it was.', 'amount'] : null;
    if (wrong) {
      errors().innerHTML = errorBox(new Error(wrong[0]));
      formBox.querySelector(`[name="${wrong[1]}"]`).focus();
      return null;
    }
    const { trip: _, ...fields } = values;
    return { ...fields, amount };
  }
  async function submit() {
    if (busy) return;
    const btn = formBox.querySelector('.tb-go');
    if (getting) {   // the photo belongs to this one: wait for it
      busy = true;
      btn.disabled = true;
      btn.textContent = 'Getting the photo ready…';
      while (getting) if (!(await getting)) {   // it says why
        busy = false;
        btn.disabled = false;
        btn.textContent = editing ? 'Save' : 'Add it';
        return says();
      }
      busy = false;
      btn.disabled = false;
      btn.textContent = editing ? 'Save' : 'Add it';
      says();
    }
    errors().innerHTML = '';
    const fields = checked();
    if (!fields) return;
    busy = true;
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      if (editing) return await change(fields);
      clearTimeout(keeping);
      const row = { id: once, uid, trip: values.trip, tripName: trip()?.name || '', fields, file };
      await outbox.addToOutbox(row);
      await outbox.dropForm(uid);
      once = crypto.randomUUID();
      file = null;
      shot = '';
      values = { ...blank(), trip: values.trip, kind: values.kind, team_card: values.team_card };
      waiting = await outbox.waiting(uid);
      busy = false;
      drawForm();
      await sendRow(row, fields);
    } catch (err) {
      errors().innerHTML = errorBox(err);
      btn.disabled = false;
      btn.textContent = editing ? 'Save' : 'Add it';
    } finally {
      busy = false;
    }
  }
  /** Sends one and says how that went. */
  async function sendRow(row, fields = row.fields) {
    const going = outbox.send(row);
    drawMine();
    const r = await going;
    if (r.done) toast(r.saved?.status === STATUS.SUBMITTED ? 'Saved. Waiting for approval.' : row.request || !fields ? 'The photo is saved too.' : fields.amount ? `Added ${fmtMoney(fields.amount)}.` : 'Photo saved. Add the amount when you can.');
    else if (!r.offline && r.away) toast('The site couldn\'t save it just now. It\'s kept on this device and tried again by itself.');
    else if (r.away) toast(outbox.keeps ? 'No connection. It\'s kept on this device and goes by itself later.' : 'No connection. Keep this page open: it goes by itself once you\'re online.');
    else toast(r.why, 'bad');
    await reload();
  }
  async function change(fields) {
    try {
      const r = await api.changeTripPurchase(editing.id, fields, editing.updated_at);
      if (file) {
        const row = { id: crypto.randomUUID(), uid, request: editing.id, name: fields.what, fields: null, file };
        await outbox.addToOutbox(row);
        await outbox.send(row);
      }
      setFlash(r.status === STATUS.SUBMITTED ? 'Saved. Waiting for approval.' : 'Saved.');
      location.hash = '#/bought';
    } catch (err) {
      if (isNoAnswer(err)) throw new Error('No connection, so this isn\'t saved yet. What you changed is still here: try again in a moment.');
      throw err;
    }
  }
  async function remove() {
    const name = editing.what || 'this one';
    if (!(await ask({ title: `Delete ${editing.what ? `"${name}"` : name}?`, text: 'It won\'t be counted or paid back.', ok: 'Delete', danger: true }))) return;
    try {
      await api.removeTripPurchase(editing.id);
      location.hash = '#/bought';
      toast('Deleted.', 'ok', { undo: () => api.putBackTripPurchase(editing.id).then(() => (live?.el.isConnected ? live.reload?.() : null)).catch((err) => toast(err.message, 'bad')) });
    } catch (err) {
      errors().innerHTML = errorBox(err);
    }
  }

  // ---- What I bought ----
  function drawMine() {
    if (editing) return void (mineBox.hidden = true);
    const list = mine || [];
    const owed = sumOf(list, (p) => p.owed);
    const back = sumOf(list, (p) => p.paid_back_amount);
    const missing = list.filter((p) => p.owed > 0 && !p.receipt).length;
    const handed = list.filter((p) => p.owed > 0).every((p) => p.handed_in_on);
    const done = !waiting.length && !list.some((p) => stateOf(p)?.needs);
    if (!list.length && !waiting.length) return void (mineBox.innerHTML = '');
    mineBox.innerHTML = `<div class="tb-mine-head"><h2>What you bought</h2>${owed ? `<p><strong class="num">${fmtMoney(owed)}</strong> <span class="muted">owed to you</span></p>` : back ? `<p class="muted"><span class="num">${fmtMoney(back)}</span> paid back</p>` : ''}</div>
      ${owed ? `<p class="muted small owed-words" data-owed-words>${esc(paidBackWords(who, { start: true, done, handed }))}</p>` : ''}
      ${missing ? `<p class="muted small">${missing === 1 ? 'One has no receipt yet. Add it and you can be paid back for it too.' : `${missing} have no receipt yet. Add them and you can be paid back for those too.`}</p>` : ''}
      ${waiting.length ? `<ul class="tb-rows" data-waiting>${waiting.map(unsentHTML).join('')}</ul>
        <p class="muted small" role="status">${outbox.keeps ? 'These are kept on this device until the site has them. They go by themselves when this page is open and you\'re online.' : 'This browser keeps nothing: leave this page open until these are sent.'}</p>` : ''}
      <ul class="tb-rows card">${list.map(rowHTML).join('')}</ul>`;
    if (!list.length) mineBox.querySelector('.tb-rows.card').remove();
  }
  mineBox.addEventListener('click', async (e) => {
    const row = waiting.find((r) => r.id === e.target.closest('[data-unsent]')?.dataset.unsent);
    if (!row) return;
    if (e.target.closest('[data-again]')) return void sendRow({ ...row, state: 'waiting' });
    if (e.target.closest('[data-throw]')) {
      if (!(await ask({ title: row.request ? 'Leave the photo out?' : 'Delete it?', text: row.request ? 'The purchase stays. You can add another photo to it.' : 'It was never sent, so nothing of it is left.', ok: row.request ? 'Leave it out' : 'Delete', danger: true }))) return;
      await outbox.takeOut(row);
      waiting = await outbox.waiting(uid);
      return drawMine();
    }
    if (e.target.closest('[data-change]')) {   // back into the form, still the same purchase
      readValues();
      if ((values.amount || values.what || file) && !(await ask({ title: 'Replace what\'s in the form?', text: 'What you typed there isn\'t added yet.', ok: 'Replace it' }))) return;
      picked += 1;
      ({ file } = row);
      once = row.id;
      shot = file && /^image\//.test(file.type) ? URL.createObjectURL(file) : '';
      values = { ...blank(), ...row.fields, trip: row.trip };
      await outbox.keepForm(uid, { values, file, once });
      await outbox.takeOut(row);
      waiting = await outbox.waiting(uid);
      (drawForm(), drawMine(), scrollTo(0, 0));
    }
  });
  async function reload() {
    waiting = await outbox.waiting(uid);
    mine = await api.myTripPurchases().catch(() => mine);
    if (!el.isConnected) return;
    drawMine();
    clearTimeout(later);
    if (waiting.some((r) => r.state === 'waiting')) later = setTimeout(() => el.isConnected && sendWaiting(), outbox.waitFor(tries));
  }
  async function sendWaiting(online = false) {
    if (online) tries = 0;
    if (!waiting.some((r) => r.state === 'waiting')) return;
    const n = await outbox.sendAll(uid);
    tries = n ? 0 : tries + 1;
    if (n) toast(`${plural(n, 'purchase')} sent.`);
    await reload();
  }
  live.reload = reload;

  drawForm();
  drawMine();
  sendWaiting();
}
