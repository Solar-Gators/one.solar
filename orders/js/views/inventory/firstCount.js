/**
 * "Count a shelf": pick the place, then say for each thing whether it's still last time's number, or how many there are now.
 * A finished one gets a tick and becomes one short line. Something that isn't on the list is typed in at the end. The rules
 * (what is on the list, what is done, whose number stays hidden) are in inventory/shelfCount.js.
 */
import { esc, takeFlash, errorBox, softReads } from '../../ui.js';
import { inv } from '../../inventory/api.js';
import { soundsLikeChemical, guessUnit, plainQty, datedLot, isChemical } from '../../inventory/simple.js';
import { countLists, stepped, COUNTED_DAYS } from '../../inventory/shelfCount.js';
import { appTitle, icon } from '../../../../shared/icons.js';
import { loadBase, invalidate, header, needsDatabase, can, itemHref, newOpId, starRequired } from './kit.js';
import { placeField, bindPlace, placeNamed } from './place.js';
import { unitOptions } from './arrive.js';
import { addPreset, categoryNamed } from './presetList.js';
import { PRESETS, presetNamed } from '../../inventory/presets.js';

const WHY = 'Counted in the shop';
/** "Still 8" changes nothing in stock, so there is nothing in the history to go by: this device remembers it. */
const KEY = 'onesolar:shelf-counted';
const kept = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
function keep(key) {
  const since = Date.now() - COUNTED_DAYS * 864e5;
  try { localStorage.setItem(KEY, JSON.stringify({ ...Object.fromEntries(Object.entries(kept()).filter(([, t]) => Date.parse(t) > since)), [key]: new Date().toISOString() })); } catch { /* it's asked again next time */ }
}
const capital = (s) => s[0].toUpperCase() + s.slice(1);

/** Set how many of an item are in one place (one without lots). */
async function setCount(op, itemId, place, amount) {
  const was = (await inv.stock({ itemId })).filter((s) => s.location_id === place && s.status === 'available' && !s.lot_id).reduce((t, s) => t + Number(s.qty), 0);
  if (amount > was && was === 0) await inv.receive(op, { item_id: itemId, location_id: place, qty: amount, source: WHY });
  else if (amount !== was) await inv.adjust(op, { item_id: itemId, location_id: place, set_to: amount, expected: was, reason: WHY });
  return was;
}

let shown = '';   // the place that was picked, when the page is drawn again

export async function renderInvFirstCount(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  if (!can.receive()) {
    el.innerHTML = '<section class="card no-access"><h1>Adding stock needs "Receive & move stock"</h1><p>Ask an inventory manager or an Admin.</p></section>';
    return;
  }
  const load = softReads();
  const [b, stock, lately] = await Promise.all([loadBase({ fresh: true }), inv.stock(),
    load(inv.countedSince(new Date(Date.now() - COUNTED_DAYS * 864e5).toISOString()), {}, 'what was counted already')]);
  const items = b.items.filter((i) => i.status !== 'archived');
  const names = new Map(items.map((i) => [i.name.toLowerCase(), i]));
  let n = 0;
  el.innerHTML = `${takeFlash()}${header(appTitle('inventory', 'Count a shelf'), '', '<a class="btn" href="#/inventory">Done</a>')}
    ${load.note()}
    <div class="shelf-counting" data-lists></div>
    <button type="button" class="btn" data-more>+ Something not on the list</button>
    <section class="card first-count" data-else hidden><h2>Something not on the list</h2><form novalidate>
      ${placeField(b, { label: 'I\'m looking at' })}
      <div class="first-row">
        <div class="field first-name"><label for="fc-name">What is it?</label><input id="fc-name" name="name" list="fc-names" maxlength="120" required autocomplete="off" placeholder="e.g. Acetone, 1 gal">
          <datalist id="fc-names">${items.map((i) => `<option value="${esc(i.name)}"></option>`).join('')}</datalist></div>
        <div class="field"><label for="fc-qty">How many? <span class="muted small">(0.5 = half full)</span></label><input id="fc-qty" name="qty" type="number" inputmode="decimal" min="0" step="any" value="1" required></div>
        <div class="field"><label for="fc-unit">Counted in</label><select id="fc-unit" name="unit">${unitOptions('ea')}</select></div>
      </div>
      <div class="first-row first-more">
        <label class="inline-check"><input type="checkbox" name="chem"> Chemical</label>
        <label class="inline-check">Expires <input type="date" name="expires"></label>
        <label class="inline-check">Tell us it's low at <input type="number" name="low" min="0" step="any" inputmode="decimal" placeholder="1"></label>
      </div>
      <div data-hint class="hint" aria-live="polite"></div><div data-error aria-live="polite"></div>
      <button type="submit" class="btn btn-primary btn-lg">Add</button>
    </form></section>
    <section class="card first-count" data-new hidden><div class="card-head"><h2>Added just now</h2><span class="muted small" data-total></span></div><ul class="plain-list first-list" data-added></ul></section>`;
  const f = el.querySelector('form');
  starRequired(f);
  const readPlace = bindPlace(f, b);
  let touched = {};
  let op = newOpId();
  let madeId = null;   // the item was made but putting it on the shelf failed: don't make it twice

  const added = (item, amount, place) => {
    n++;
    const box = el.querySelector('[data-added]');
    el.querySelector('[data-new]').hidden = false;
    box.insertAdjacentHTML('afterbegin', `<li><a href="${itemHref(item.id)}">${esc(item.name)}</a>${item.hazardous ? ' <span class="inv-hazard-dot" title="Hazardous">⚠</span>' : ''} · ${esc(plainQty(amount, item.unit))} · <span class="muted">${esc(b.locById.get(place)?.name || '')}</span></li>`);
    el.querySelector('[data-total]').textContent = `${n} so far`;
  };

  // ---- the list ----
  const lists = countLists({ presets: PRESETS, items, stock, locations: b.tree, categories: b.categories, counted: { ...lately, ...kept() }, now: Date.now(), blind: b.settings.blindCounts });
  const box = el.querySelector('[data-lists]');
  const all = () => lists.flatMap((p) => p.lines);
  const left = (p) => p.lines.filter((l) => !l.done).length;
  let at = lists.find((p) => p.name === shown) || lists.find(left) || lists[0];

  const words = (l) => [l.size, l.notes].filter(Boolean).join(' · ');
  /** What the wide button says: the number to agree with, or the one that's now in the box. */
  const press = (l, typed = '') => {
    if (typed !== '' && !(typeof l.last === 'number' && !l.hidden && Number(typed) === l.last)) return `<button type="button" class="btn count-still is-new" data-save>Save ${esc(plainQty(typed, l.unit))}</button>`;
    if (typeof l.last === 'number' && !l.hidden) return `<button type="button" class="btn count-still" data-save>Still ${esc(plainQty(l.last, l.unit))}</button>`;
    return `<span class="count-still">${l.last && !l.hidden ? esc(capital(l.last)) : 'Count it'}</span>`;
  };
  const row = (l) => (l.done
    ? `<li class="count-row is-done" data-key="${esc(l.key)}"><span class="count-tick" aria-hidden="true">${icon('check', 15)}</span><div class="count-what"><b>${esc(l.name)}</b><small>${esc(words(l))}</small></div>
        <button type="button" class="count-n" data-redo title="Change it" aria-label="${esc(`${l.name}: ${plainQty(l.qty, l.unit)}, counted. Change it`)}">${esc(plainQty(l.qty, l.unit))}</button></li>`
    : `<li class="count-row" data-key="${esc(l.key)}"><div class="count-what"><b>${esc(l.name)}</b><small>${esc(words(l))}</small></div>
        <div class="count-do" role="group" aria-label="${esc(`${l.name} ${l.size}`)}"><span data-press>${press(l)}</span>
          ${l.lots ? `<a class="btn count-lots" href="${itemHref(l.item.id)}">It changed</a>` : `<button type="button" class="btn" data-step="-1" aria-label="One less">−</button>
          <input type="number" inputmode="decimal" enterkeyhint="next" min="0" step="any" placeholder="–" aria-label="How many ${esc(l.name)}">
          <button type="button" class="btn" data-step="1" aria-label="One more">+</button>`}</div>
        <div class="count-error text-danger small" role="alert"></div></li>`);
  const drawTop = () => {
    box.querySelectorAll('[data-shelf]').forEach((x, i) => {
      x.setAttribute('aria-pressed', String(lists[i] === at));
      x.querySelector('small').textContent = `${lists[i].lines.length - left(lists[i])} of ${lists[i].lines.length}`;
    });
    const n = at.lines.length, togo = left(at);
    box.querySelector('[data-far]').innerHTML = `<p><b>${n - togo} counted</b><span data-left>${togo ? `${togo} to go` : 'All done'}</span></p><i aria-hidden="true"><i style="width:${(((n - togo) / n) * 100).toFixed(1)}%"></i></i>`;
  };
  const drawList = () => {
    drawTop();
    const kinds = [...new Set(at.lines.map((l) => l.category))];
    box.querySelector('[data-lines]').innerHTML = kinds.map((c) => {
      const mine = at.lines.filter((l) => l.category === c);
      return `${kinds.length > 1 || c ? `<h2>${esc(c || 'Everything else')} <span>${mine.length}</span></h2>` : ''}<ul class="card count-list">${mine.map(row).join('')}</ul>`;
    }).join('');
  };
  const drawAll = () => {
    if (!at) return;
    box.innerHTML = `<div class="count-shelves${lists.length > 4 ? ' is-many' : ''}" role="group" aria-label="Where are you?">${lists.map((p, i) => `<button type="button" class="card" data-shelf="${i}"><span class="os-tile tone-teal" aria-hidden="true">${icon(p.lines.filter((l) => (l.preset ? l.preset.chemical : isChemical(l.item, l.category))).length * 2 > p.lines.length ? 'flask' : 'orders', 18)}</span><span><b>${esc(p.name)}</b><small></small></span></button>`).join('')}</div>
      <div class="count-far" data-far></div><p class="sr-only" aria-live="polite" data-said></p><div data-lines></div>`;
    drawList();
  };
  const lineOf = (li) => at.lines.find((l) => l.key === li.dataset.key);
  const redraw = (li, l) => {
    const wrap = document.createElement('ul');
    wrap.innerHTML = row(l);
    li.replaceWith(wrap.firstElementChild);
    return [...box.querySelectorAll('.count-row')].find((x) => x.dataset.key === l.key);
  };
  const typedIn = (li) => li.querySelector('input')?.value ?? '';
  const drawPress = (li) => (li.querySelector('[data-press]').innerHTML = press(lineOf(li), typedIn(li)));

  /** Save one line. how: 'type' goes on to the next box, 'press' to the next button (the page doesn't jump under a thumb). */
  const save = async (li, how) => {
    const l = lineOf(li);
    if (l.busy) return;
    const typed = typedIn(li), error = li.querySelector('.count-error');
    const amount = typed === '' ? l.last : Math.round(Number(typed) * 100) / 100;
    error.textContent = '';
    if (typeof amount !== 'number' || !(amount >= 0) || (typed === '' && l.hidden)) {
      error.textContent = 'Type how many there are (0 if none).';
      return li.querySelector('input')?.focus();
    }
    l.busy = true;
    li.querySelectorAll('button, input').forEach((x) => (x.disabled = true));
    const rows = [...box.querySelectorAll('.count-row')];
    const next = rows.slice(rows.indexOf(li) + 1).find((x) => !x.matches('.is-done') && !lineOf(x).busy);
    (how === 'type' ? next?.querySelector('input') : next?.querySelector('.count-do button'))?.focus({ preventScroll: how === 'press' });
    try {
      l.state ||= { op: newOpId(), id: null };
      if (l.preset) {
        const place = await placeNamed(b, at.name);
        if (!place) throw new Error(`Ask an inventory manager to add "${l.preset.place}" as a place first.`);
        lists.find((p) => p.lines.includes(l)).id = place;
        await addPreset(b, l.preset, amount, place, l.state);
        l.item = { id: l.state.id, name: l.preset.name, unit: l.unit, hazardous: l.preset.chemical, track_lots: false, available: amount, status: 'active', default_location_id: place };
        l.preset = null;
        names.set(l.item.name.toLowerCase(), l.item);
        items.push(l.item);
        readPlace.sync();   // its place may be new
      } else if (!l.lots && !(typed === '' || amount === l.last)) l.item.available = Number(l.item.available) + amount - (await setCount(l.state.op, l.item.id, lists.find((p) => p.lines.includes(l)).id, amount));
      keep(`${l.item.id}@${lists.find((p) => p.lines.includes(l)).id}`);
      if (amount !== l.last) invalidate();
      Object.assign(l, { done: true, qty: amount, last: amount, state: null });
      if (li.isConnected) redraw(li, l);
      drawTop();
      box.querySelector('[data-said]').textContent = `${l.name}: ${plainQty(amount, l.unit)}. ${box.querySelector('[data-left]').textContent}.`;
    } catch (err) {
      li.querySelectorAll('button, input').forEach((x) => (x.disabled = false));
      error.textContent = err.conflict ? `${err.message} Count it again.` : err.message;
      l.state = l.state?.id ? l.state : null;   // the same try again keeps what was made
    } finally {
      l.busy = false;
    }
  };
  box.addEventListener('click', (e) => {
    const shelf = e.target.closest('[data-shelf]');
    if (shelf) {
      at = lists[shelf.dataset.shelf];
      shown = at.name;
      return drawList();
    }
    const li = e.target.closest('.count-row');
    if (!li) return;
    const step = e.target.closest('[data-step]');
    if (step) {
      const l = lineOf(li), input = li.querySelector('input');
      input.value = stepped(input.value, l.hidden ? undefined : l.last, Number(step.dataset.step));
      drawPress(li);
    } else if (e.target.closest('[data-save]')) save(li, 'press');
    else if (e.target.closest('[data-redo]')) {
      const l = lineOf(li);
      l.done = false;
      const again = redraw(li, l);
      drawTop();
      (again.querySelector('input') || again.querySelector('button')).focus();
    }
  });
  box.addEventListener('input', (e) => e.target.matches('.count-row input') && drawPress(e.target.closest('li')));
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('.count-row input')) return;
    e.preventDefault();
    save(e.target.closest('li'), 'type');
  });
  /** Something typed in at the end: it's a line of its place from now on. */
  const listed = (item, amount, place) => {
    const known = all().find((l) => (l.preset ? l.preset.name.toLowerCase() === item.name.toLowerCase() : l.key === `${item.id}@${place}`));
    if (!known) return;
    Object.assign(known, { preset: null, item, done: true, qty: item.track_lots ? (Number(known.qty) || 0) + amount : amount, last: amount });
    keep(`${item.id}@${place}`);
    const li = [...box.querySelectorAll('.count-row')].find((x) => x.dataset.key === known.key);
    if (li) redraw(li, known);
    drawTop();
  };

  const more = el.querySelector('[data-more]');
  const openElse = (focus) => {
    more.hidden = true;
    el.querySelector('[data-else]').hidden = false;
    const want = at && [at.id, `ready:${at.name}`].find((v) => v && [...f.place.options].some((o) => o.value === v));
    if (want) {
      f.place.value = want;
      f.place.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (focus) f.elements.name.focus();
  };
  more.addEventListener('click', () => openElse(true));

  // ---- something not on the list ----
  f.elements.name.addEventListener('input', () => {
    const value = f.elements.name.value;
    const item = names.get(value.trim().toLowerCase());
    if (!touched.chem) f.chem.checked = item ? !!item.hazardous : soundsLikeChemical(value);
    if (!touched.unit) f.unit.value = item && [...f.unit.options].some((o) => o.value === item.unit) ? item.unit : guessUnit(value);
    for (const x of [f.chem, f.unit, f.low]) x.disabled = !!item;
    el.querySelector('[data-hint]').textContent = item ? `Already in inventory (${plainQty(item.available, item.unit)} in all). This sets how many are in this place.` : '';
  });
  f.chem.addEventListener('change', () => (touched.chem = true));
  f.unit.addEventListener('change', () => (touched.unit = true));

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = f.querySelector('[type="submit"]');
    if (btn.disabled) return;
    if (!f.checkValidity()) return f.reportValidity();
    const error = el.querySelector('[data-error]');
    error.innerHTML = '';
    btn.disabled = true;
    try {
      const name = f.elements.name.value.trim().replace(/\s+/g, ' ');
      const place = await readPlace();
      const day = new Date().toLocaleDateString('en-CA');
      const amount = Number(f.qty.value);
      let item = names.get(name.toLowerCase());
      let was = null;
      if (item && !madeId) {
        if (item.track_lots) {
          if (!(amount > 0)) throw new Error('To take some away, use − on the Inventory page.');
          await inv.receive(op, { item_id: item.id, location_id: place, qty: amount, lot: datedLot(day, f.expires.value), source: WHY });
        } else {
          was = await setCount(op, item.id, place, amount);
        }
      } else {
        const preset = presetNamed(name);
        const lots = f.chem.checked && !!f.expires.value;
        madeId ||= await inv.saveItem(null, { name, unit: f.unit.value, decimals: 2, hazardous: f.chem.checked, track_lots: lots, default_location_id: place, reorder_point: f.low.value,
          ...(preset ? { category_id: await categoryNamed(b, preset.category), manufacturer: preset.brand, description: preset.notes } : {}) });
        if (amount > 0) await inv.receive(op, { item_id: madeId, location_id: place, qty: amount, source: WHY, ...(lots ? { lot: datedLot(day, f.expires.value) } : {}) });
        item = { id: madeId, name, unit: f.unit.value, hazardous: f.chem.checked, track_lots: lots, available: 0 };
        names.set(name.toLowerCase(), item);
        f.querySelector('datalist').append(Object.assign(document.createElement('option'), { value: name }));
      }
      invalidate();
      item.available = item.track_lots || was === null ? Number(item.available) + amount : Number(item.available) - was + amount;
      added({ ...item, name }, amount, place);
      listed({ ...item, name }, amount, place);
      op = newOpId();
      madeId = null;
      touched = {};
      for (const x of [f.chem, f.unit, f.low]) x.disabled = false;
      Object.assign(f.elements.name, { value: '' });
      f.qty.value = '1';
      f.low.value = '';
      f.expires.value = '';
      f.chem.checked = false;
      f.unit.value = 'ea';
      el.querySelector('[data-hint]').textContent = '';
      f.elements.name.focus();
    } catch (err) {
      error.innerHTML = errorBox(err);
    } finally {
      btn.disabled = false;
    }
  });
  drawAll();
  if (!lists.length) openElse(true);
}
