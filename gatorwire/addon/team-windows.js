/**
 * GatorWire: the windows of the team's wiring (tools/gatorwire/team.js): the car picker, asking for access, who can edit,
 * older versions, a new car, bringing in a file, and what's left from the old GitHub sharing. Plain page code, in
 * one.solar's look (team.css), with one.solar's own questions (shared/ask.js) and picker (projects/pick.js).
 */
import { ask, askText } from '../../shared/ask.js';
import { kept } from '../../shared/half-filled.js';
import { S, call, changed, emptyProject, firstCar, isSame, lastSaved, may, own, parse, readyNow, statusWords, switchTo, textOf } from './team.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const picker = () => import('../../orders/js/views/projects/pick.js');
const names = (list) => (list.length < 3 ? list.join(' or ') : list.length === 3 ? `${list[0]}, ${list[1]} or ${list[2]}` : `${list[0]}, ${list[1]} or ${list.length - 2} others`);
const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A short notice at the bottom. */
export function say(text, kind = '') {
  document.querySelector('.gwt-say')?.remove();
  const el = document.createElement('div');
  el.className = `gwt gwt-say${kind ? ` is-${kind}` : ''}`;
  el.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), Math.max(5000, text.length * 70));
}

const open = new Map();
export const closeWindows = (name) => open.get(name)?.close();
/** One window. `draw(body, again)` fills it; again() draws it anew. Resolves when it's closed. */
function windowFor(name, title, draw, wide = false) {
  if (open.has(name)) return Promise.resolve();
  return new Promise((resolve) => {
    const el = document.createElement('dialog');
    el.className = `gwt gwt-window${wide ? ' is-wide' : ''}`;
    el.innerHTML = `<header><h2>${esc(title)}</h2><button type="button" class="gwt-x" aria-label="Close">×</button></header><div class="gwt-body"></div>`;
    el.setAttribute('aria-label', title);
    // GatorWire listens for keys and clicks on the whole page: it hears nothing from in here.
    for (const type of ['click', 'pointerdown', 'mousedown', 'keydown']) el.addEventListener(type, (e) => e.stopPropagation());
    let from = null;
    el.addEventListener('pointerdown', (e) => { from = e.target; });
    el.addEventListener('click', (e) => { if (e.target.closest('.gwt-x') || (e.target === el && from === el && !el.querySelector('input:not([type=checkbox], [type=radio]), textarea'))) el.close(); });
    // Gone at once: the browser's own "close" can come late, and until then this window couldn't be opened again. Esc has only that.
    const gone = () => { if (open.get(name) === el) open.delete(name); el.remove(); resolve(); };
    el.close = () => { HTMLDialogElement.prototype.close.call(el); gone(); };
    el.addEventListener('close', gone);
    open.set(name, el);
    document.body.append(el);
    el.showModal();
    const body = el.querySelector('.gwt-body');
    const again = async () => {
      kept(el);   // drawn anew: what was filled in has been sent, so closing has nothing to ask
      try { await draw(body, again, () => el.close()); } catch (e) {
        body.innerHTML = `<p class="gwt-bad" role="alert">${esc(e.message)}</p><div class="form-actions"><button type="button" class="btn" data-again>Try again</button></div>`;
        body.querySelector('[data-again]').onclick = again;
      }
    };
    body.innerHTML = '<p class="gwt-quiet">Loading…</p>';
    void again();
  });
}
/** Run what a button does: it waits meanwhile, and says what went wrong under it. */
async function press(button, work) {
  const body = button.closest('.gwt-body');
  body.querySelector('.gwt-bad.is-late')?.remove();
  button.disabled = true;
  try { return await work(); } catch (e) {
    if (!button.isConnected) return say(e.message, 'bad');
    const p = Object.assign(document.createElement('p'), { className: 'gwt-bad is-late', textContent: e.message });
    p.setAttribute('role', 'alert');
    (button.closest('.form-actions, li') ?? button).after(p);
  } finally { button.disabled = false; }
}
const refresh = async () => { const now = await call('gw_home', {}); if (now?.member) { Object.assign(S.home, now); const c = now.cars.find((x) => x.id === S.car?.id); if (c && S.car) { const { version, ...rest } = c; Object.assign(S.car, rest); } changed(); } };

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fileName = (name) => `${String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'wiring'}-${today()}.json`;

// ---- The car picker --------------------------------------------------------------------------------------------------

export async function pickCar(anchor) {
  const { openPicker } = await picker();
  const cars = S.home?.cars ?? [];
  const options = [
    ...cars.map((c) => ({ value: c.id, label: c.name, group: 'The team\'s cars', hint: [c.current && 'current', c.locked && 'locked'].filter(Boolean).join(', ') })),
    { value: 'own', label: 'On my own', group: 'Only in this browser', hint: 'nobody else sees it' },
    ...(S.home?.give ? [{ value: '+new', label: 'Start a new car…', group: 'Set up' }, { value: '+file', label: 'Bring in a file…', group: 'Set up' }] : []),
    ...(!S.home && !S.notReady ? [{ value: '+sign', label: 'Sign in to see the team\'s cars', group: 'The team\'s cars' }] : []),
  ];
  const now = own() ? 'own' : S.car.id;
  const got = await openPicker(anchor, { label: 'Choose a car', options, value: now, search: cars.length > 7, width: 300 });
  if (!got || got === now) return;
  if (got === '+new') return void startCar();
  if (got === '+file') return void bringIn();
  if (got === '+sign') return void signIn();
  await switchTo(got);
}
const signIn = () => { location.href = '../sign-in/?next=/gatorwire/'; };

// ---- Asking for access ---------------------------------------------------------------------------------------------------

/** What someone sees the moment they try to change something they can't. */
export function askAccess() {
  if (S.car.locked && (S.home.edit || S.home.give)) return void lockedBox();
  void windowFor('ask', S.car.locked ? `${S.car.name} is locked` : 'Editing needs access', async (body, again, close) => {
    const r = S.home.request;
    const waits = r?.state === 'waiting';
    const later = r?.state === 'declined' && Date.parse(r.again) > Date.now();
    const who = S.home.askable?.length ? names(S.home.askable) : 'An Admin';
    body.innerHTML = `
      ${S.car.locked ? `<p>${esc(S.car.locked_by)} locked it on ${esc(day(S.car.locked))}, so nobody can change it for now.</p>` : `<p>You can look at everything in ${esc(S.car.name)}. To change something, ask for access.</p>`}
      ${waits ? `<p class="gwt-good"><b>Asked on ${esc(day(r.at))}.</b> ${esc(who)} will answer. You'll hear in your Inbox.</p>`
    : later ? `<p class="gwt-note"><b>${esc(r.by)} said not now</b> on ${esc(day(r.decided))}. You can ask again on ${esc(day(r.again))}.</p>`
      : `<div class="field"><label for="gwt-why">What do you want to change? <span class="gwt-quiet">(optional)</span></label><textarea id="gwt-why" rows="2" maxlength="300"></textarea></div>
      <p class="gwt-quiet">${esc(who)} will see it.</p>`}
      <div class="form-actions"><button type="button" class="btn${waits || later ? ' btn-primary' : ''}" data-close>${waits || later ? 'Keep looking' : 'Not now'}</button>
        ${waits || later ? '' : '<button type="button" class="btn btn-primary" data-ask>Ask for access</button>'}</div>`;
    body.querySelector('[data-close]').onclick = close;
    body.querySelector('[data-ask]')?.addEventListener('click', (e) => press(e.currentTarget, async () => {
      const got = await call('gw_ask', { p_car: S.car.id, p_note: body.querySelector('#gwt-why').value });
      if (got.state === 'allowed') { await S.sync.checkNow(); return close(); }
      S.home.request = got;
      changed();
      await again();
      body.querySelector('[data-close]').focus();
    }));
    (body.querySelector('#gwt-why') ?? body.querySelector('[data-close]')).focus();
  });
}
async function lockedBox() {
  const unlock = S.home.give;
  if (document.querySelector('.ask-dialog[open]')) return;
  const yes = await ask({ title: `${S.car.name} is locked`, text: `${S.car.locked_by} locked it on ${day(S.car.locked)}, so it can't be changed.${unlock ? ' You can unlock it.' : ' A Chief Engineer or lead can unlock it.'}`, ok: unlock ? 'Unlock' : 'Got it', cancel: unlock ? 'Cancel' : '' });
  if (yes && unlock) await call('gw_lock', { p_car: S.car.id, p_on: false }).then(() => S.sync.checkNow(), (e) => say(e.message, 'bad'));
}

// ---- This car: who saved it, and everything you can do with it ---------------------------------------------------------------

export function carPanel() {
  if (own()) return ownPanel();
  return windowFor('car', S.car.name, async (body, again, close) => {
    const stuck = S.sync.unsaved();
    const edit = S.home.edit;
    const give = S.home.give;
    body.innerHTML = `
      <p class="gwt-line"><b>${esc(statusWords())}</b> <span class="gwt-quiet">${esc(lastSaved())}</span></p>
      ${S.message && stuck ? `<p class="gwt-bad">${esc(S.message)}</p>` : ''}
      ${stuck ? `<p class="gwt-note">${may() ? 'Your latest changes are kept in this browser until they\'re saved.' : 'You have changes that weren\'t saved, and you can\'t save them now. They are kept in this browser.'}
        ${S.signedOut ? '<a href="../sign-in/?next=/gatorwire/">Sign in again</a>' : ''}</p>` : ''}
      ${S.car.locked ? `<p class="gwt-quiet">${esc(S.car.locked_by)} locked it on ${esc(day(S.car.locked))}.</p>` : ''}
      <ul class="gwt-menu">
        ${stuck && may() ? '<li><button type="button" data-do="save">Save now</button></li>' : ''}
        ${stuck && !may() ? '<li><button type="button" data-do="copy">Save my changes as a file</button></li><li><button type="button" data-do="undo">Throw my changes away</button></li>' : ''}
        ${!edit ? '<li><button type="button" data-do="ask">Ask for access to edit</button></li>' : ''}
        <li><button type="button" data-do="old">Older versions</button></li>
        ${give ? `<li><button type="button" data-do="who">Who can edit${S.home.waiting ? ` <em>${S.home.waiting} asking</em>` : ''}</button></li>
        <li><button type="button" data-do="name">Rename</button></li>
        <li><button type="button" data-do="lock">${S.car.locked ? 'Unlock' : 'Lock, so nobody can change it'}</button></li>` : ''}
      </ul>`;
    const does = {
      save: async () => { await S.sync.saveNow(); await again(); },
      copy: async () => download(fileName(`${S.car.name} my changes`), textOf(S.sync.here())),
      undo: async () => {
        if (!(await ask({ title: 'Throw your changes away?', text: `You'll see ${S.car.name} as the team has it.`, ok: 'Throw away', danger: true }))) return;
        for (const k of Object.keys(localStorage)) if (k.includes(`:${S.car.id}:draft`) && k.includes(S.home.me.id)) localStorage.removeItem(k);
        location.reload();
      },
      ask: async () => { close(); askAccess(); },
      old: async () => { close(); await versions(); },
      who: async () => { close(); await whoCanEdit(); },
      name: async () => {
        const name = await askText({ title: 'Rename this car', label: 'Name', value: S.car.name, ok: 'Rename' });
        if (!name || name === S.car.name) return;
        await call('gw_rename', { p_car: S.car.id, p_name: name, p_program: S.car.program ?? null });
        await refresh();
        body.closest('dialog').querySelector('h2').textContent = S.car.name;
        await again();
      },
      lock: async () => {
        if (!S.car.locked && S.sync.unsaved()) await S.sync.saveNow();
        await call('gw_lock', { p_car: S.car.id, p_on: !S.car.locked });
        await refresh();
        await again();
      },
    };
    for (const b of body.querySelectorAll('[data-do]')) b.onclick = () => press(b, does[b.dataset.do]);
  });
}
function ownPanel() {
  return windowFor('car', 'On my own', async (body, _, close) => {
    const team = S.home?.cars?.length;
    const outside = S.home?.member === false;   // a guest, or someone who was on the team before
    body.innerHTML = `<p>This project is only in this browser. Nobody else sees it, and it isn't backed up: use <b>Save file</b> to keep a copy.</p>${outside ? '<p>The team\'s wiring is for people on the team. A new account sees it once someone on the team accepts it.</p>' : ''}
      <div class="form-actions">${!S.home && !S.notReady ? `<button type="button" class="btn btn-primary" data-sign>Sign in to see the team's wiring</button>` : team ? '<button type="button" class="btn btn-primary" data-team>Open the team\'s wiring</button>' : '<button type="button" class="btn" data-close>Close</button>'}</div>`;
    body.querySelector('[data-sign]')?.addEventListener('click', signIn);
    body.querySelector('[data-team]')?.addEventListener('click', () => switchTo(firstCar(S.home.cars).id));
    body.querySelector('[data-close]')?.addEventListener('click', close);
  });
}

// ---- Who can edit ----------------------------------------------------------------------------------------------------------------

export function whoCanEdit() {
  return windowFor('who', 'Who can edit the wiring', async (body, again) => {
    const a = await call('gw_access', {});
    S.home.waiting = a.waiting.length;
    changed();
    const on = a.divisions.filter((d) => d.on).map((d) => d.name);
    body.innerHTML = `
      ${a.waiting.length ? `<h3>Asking</h3><ul class="gwt-people">${a.waiting.map((r) => `<li><span><b>${esc(r.name)}</b><small>${r.note ? esc(r.note) : 'No reason given'} · ${esc(day(r.at))}</small></span>
        <button type="button" class="btn btn-sm" data-no="${r.id}">Not now</button><button type="button" class="btn btn-sm btn-primary" data-yes="${r.id}">Allow</button></li>`).join('')}</ul>` : ''}
      <h3>Given access</h3>
      ${a.editors.length ? `<ul class="gwt-people">${a.editors.map((p) => `<li><span><b>${esc(p.name)}</b><small>${esc(p.by)} gave it on ${esc(day(p.at))}</small></span><button type="button" class="btn btn-sm" data-end="${p.id}" data-name="${esc(p.name)}">End access</button></li>`).join('')}</ul>` : '<p class="gwt-quiet">Nobody yet.</p>'}
      <div><button type="button" class="btn btn-primary" data-give>Give someone access</button></div>
      <h3>Always, because of their role</h3>
      <p>${a.leads.length ? esc(a.leads.map((p) => p.name).join(', ')) : 'Nobody right now.'}</p>
      <p class="gwt-quiet">Chief Engineers and leads in ${on.length ? esc(on.join(' and ')) : 'no division yet'}, and Admins. They can also give access. It covers every car.</p>
      ${a.admin ? '<div><button type="button" class="btn btn-sm" data-divisions>Choose the divisions</button></div>' : ''}`;
    const each = (sel, fn) => { for (const b of body.querySelectorAll(sel)) b.onclick = () => press(b, () => fn(b)); };
    each('[data-yes]', async (b) => { await call('gw_answer', { p_request: b.dataset.yes, p_yes: true }); await again(); });
    each('[data-no]', async (b) => { await call('gw_answer', { p_request: b.dataset.no, p_yes: false }); await again(); });
    each('[data-end]', async (b) => {
      if (!(await ask({ title: `End ${b.dataset.name}'s access?`, text: 'They can still look at everything.', ok: 'End access', danger: true }))) return;
      await call('gw_take', { p_user: b.dataset.end });
      await again();
    });
    body.querySelector('[data-give]').onclick = async (e) => {
      const b = e.currentTarget;
      const { openPicker } = await picker();
      const id = await openPicker(b, { label: 'Give access to', search: true, placeholder: 'Type a name', width: 320, options: a.people.map((p) => ({ value: p.id, label: p.name, hint: p.name === p.email ? '' : p.email })) });
      if (id) await press(b, async () => { await call('gw_give', { p_user: id }); await again(); });
    };
    const pickDivisions = body.querySelector('[data-divisions]');
    if (pickDivisions) pickDivisions.onclick = async () => {
      const { openPicker } = await picker();
      const ids = await openPicker(pickDivisions, { label: 'Divisions that look after the wiring', width: 280, multi: a.divisions.filter((d) => d.on).map((d) => d.id), options: a.divisions.map((d) => ({ value: d.id, label: d.name })) });
      if (ids) await press(pickDivisions, async () => { await call('gw_set_divisions', { p_ids: ids }); await again(); });
    };
  });
}

// ---- Older versions -----------------------------------------------------------------------------------------------------------------

export function versions() {
  return windowFor('old', `Older versions of ${S.car.name}`, async (body, again, close) => {
    const list = await call('gw_history', { p_car: S.car.id });
    body.innerHTML = `<p class="gwt-quiet">Every save from the last week, then one a day, then one a week. A version with a name is always kept.</p>
      <ol class="gwt-versions">${list.map((v, i) => `<li><span><b>${esc(v.name || when(v.at))}</b><small>${v.name ? `${esc(when(v.at))} · ` : ''}${esc(v.by)}${v.summary ? ` · ${esc(v.summary)}` : ''}</small></span>
        <span class="gwt-acts">${i ? `${may() ? `<button type="button" class="btn btn-sm" data-back="${v.id}">Bring back</button>` : ''}` : '<em>In use</em>'}
        ${S.home.edit ? `<button type="button" class="btn btn-sm btn-ghost" data-name="${v.id}">${v.name ? 'Rename' : 'Name it'}</button>` : ''}
        <button type="button" class="btn btn-sm btn-ghost" data-file="${v.id}">Save file</button></span></li>`).join('')}</ol>`;
    const of = (id) => list.find((v) => String(v.id) === id);
    const each = (sel, fn) => { for (const b of body.querySelectorAll(sel)) b.onclick = () => press(b, () => fn(b)); };
    each('[data-back]', async (b) => {
      const v = of(b.dataset.back);
      if (!(await ask({ title: `Bring back the version from ${when(v.at)}?`, text: `It becomes the newest version for everyone. The one in use now stays in this list, so you can go back to it.\n\nThis one has ${some(v.counts.wires, 'wire')}, ${some(v.counts.connectors, 'connector')} and ${some(v.counts.items, 'item')}.`, ok: 'Bring back' }))) return;
      if (S.sync.unsaved()) await S.sync.saveNow();
      if (S.sync.unsaved()) throw new Error('Your latest changes aren\'t saved yet. Save them first.');
      const { version } = await call('gw_look', { p_car: S.car.id });
      await call('gw_restore', { p_car: S.car.id, p_id: Number(v.id), p_version: version });
      close();
      location.reload();
    });
    each('[data-name]', async (b) => {
      const v = of(b.dataset.name);
      const name = await askText({ title: 'Name this version', label: 'Name', placeholder: 'e.g. As raced', value: v.name, required: false, ok: 'Save' });
      if (name === null) return;
      await call('gw_name_version', { p_id: Number(v.id), p_name: name });
      await again();
    });
    each('[data-file]', async (b) => { const v = of(b.dataset.file); download(fileName(`${S.car.name} ${v.name || day(v.at)}`), (await call('gw_open', { p_car: S.car.id, p_id: Number(v.id) })).text); });
  }, true);
}

// ---- A new car ------------------------------------------------------------------------------------------------------------------------

const programField = () => {
  const taken = new Set(S.home.cars.map((c) => c.program).filter(Boolean));
  const free = S.home.programs.filter((p) => !taken.has(p.id));
  return free.length ? `<div class="field"><label for="gwt-program">Car cycle</label><select id="gwt-program"><option value="">None</option>${free.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>` : '';
};
/** The project as the new car's own: its name, and (for a copy) every length to be measured again, with the old one in the notes. */
export function forNewCar(project, name, { recheck, from } = {}) {
  const ds = structuredClone(project.dataset);
  ds.project = { ...ds.project, id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'car', name, vehicle: name, created: today() };
  if (recheck) for (const w of ds.segments) {
    if (w.length_mm?.state !== 'VALUE') continue;
    w.notes = [w.notes, `Length on ${from}: ${w.length_mm.value} mm. Check it again.`].filter(Boolean).join('\n');
    w.length_mm = { state: 'TBD' };
  }
  return { ...project, dataset: ds };
}

export function startCar() {
  return windowFor('new', 'Start a new car', async (body, _, close) => {
    const cars = S.home.cars;
    body.innerHTML = `<form><div class="field"><label for="gwt-name">Name</label><input id="gwt-name" type="text" maxlength="80" autocomplete="off" placeholder="e.g. Car 6"></div>${programField()}
      <div class="field"><label for="gwt-from">Start with</label><select id="gwt-from">${cars.map((c) => `<option value="${c.id}">A copy of ${esc(c.name)}</option>`).join('')}<option value="">An empty drawing</option></select></div>
      <div data-copy><p class="gwt-quiet">Keeps the drawing, the connectors and every part's details. The first car isn't touched.</p>
      <label class="gwt-check"><input type="checkbox" id="gwt-lengths" checked> <span>Mark every wire length "To be decided"<small>The new car is a different shape. The old length goes in the wire's notes.</small></span></label></div>
      <div class="form-actions"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn btn-primary">Start the car</button></div></form>`;
    const $ = (id) => body.querySelector(`#gwt-${id}`);
    const draw = () => { body.querySelector('[data-copy]').hidden = !$('from').value; };
    $('from').onchange = draw;
    draw();
    body.querySelector('[data-close]').onclick = close;
    $('name').focus();
    body.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const from = cars.find((c) => c.id === $('from').value);
      const name = $('name').value.trim();
      void press(body.querySelector('[type=submit]'), async () => {
        if (!name) { $('name').focus(); throw new Error('Give the car a name.'); }
        if (from && from.id === S.car?.id && S.sync?.unsaved()) await S.sync.saveNow();
        const project = from ? parse((await call('gw_open', { p_car: from.id, p_id: null })).text) : emptyProject();
        const made = await call('gw_start', { p_name: name, p_program: $('program')?.value || null, p_how: from ? 'copy' : 'blank', p_from: from?.id ?? null, p_text: textOf(forNewCar(project, name, { recheck: from && $('lengths').checked, from: from?.name })) });
        await switchTo(made.id);
      });
    };
  });
}

// ---- Bringing in a file -------------------------------------------------------------------------------------------------------------------

const ROWS = [['wires', 'Wires', 'segments'], ['connectors', 'Connectors', 'connectors'], ['items', 'Items', 'components'], ['splices', 'Splices', 'junctions']];
const countsOf = (project) => Object.fromEntries(ROWS.map(([k, , list]) => [k, project.dataset[list].length]));

/** A project file becomes a car. Afterwards it's read back from one.solar and compared with the file, everything in it. */
export function bringIn() {
  return windowFor('file', 'Bring in a file', async (body, _, close) => {
    body.innerHTML = `<form><p>A file from GatorWire's <b>Save file</b> becomes a car for the whole team.</p>
      <div class="field"><label for="gwt-file">File</label><input id="gwt-file" type="file" accept=".json,application/json"></div>
      <div data-rest hidden><table class="gwt-counts"><tr><th></th><th>In the file</th></tr></table>
      <div class="field"><label for="gwt-name">Name of the car</label><input id="gwt-name" type="text" maxlength="80" autocomplete="off"></div>${programField()}</div>
      <div class="form-actions"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn btn-primary" disabled>Bring it in</button></div></form>`;
    const $ = (id) => body.querySelector(`#gwt-${id}`);
    const go = body.querySelector('[type=submit]');
    let project = null;
    body.querySelector('[data-close]').onclick = close;
    $('file').onchange = () => press($('file'), async () => {
      project = null;
      go.disabled = true;
      body.querySelector('[data-rest]').hidden = true;
      const file = $('file').files[0];
      if (!file) return;
      project = parse(await file.text());
      const n = countsOf(project);
      body.querySelector('.gwt-counts').innerHTML = `<tr><th></th><th>In the file</th></tr>${ROWS.map(([k, label]) => `<tr><td>${label}</td><td>${n[k]}</td></tr>`).join('')}`;
      if (!$('name').value) $('name').value = project.dataset.project?.name ?? '';
      body.querySelector('[data-rest]').hidden = false;
      go.disabled = false;
    });
    body.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      void press(go, async () => {
        const made = await call('gw_start', { p_name: $('name').value, p_program: $('program')?.value || null, p_how: 'file', p_from: null, p_text: textOf(project) });
        const back = parse((await call('gw_open', { p_car: made.id, p_id: null })).text);
        const [a, b] = [countsOf(project), countsOf(back)];
        const all = isSame(project, back);
        await refresh().catch(() => {});
        kept(body.closest('dialog'));   // the car is there now
        body.innerHTML = `<table class="gwt-counts"><tr><th></th><th>In the file</th><th>On one.solar</th><th></th></tr>${ROWS.map(([k, label]) => `<tr><td>${label}</td><td>${a[k]}</td><td>${b[k]}</td><td>${a[k] === b[k] ? '✓' : '✗'}</td></tr>`).join('')}
          <tr><td>Everything else, and the drawing</td><td colspan="2">compared</td><td>${all ? '✓' : '✗'}</td></tr></table>
          ${all ? '<p class="gwt-good"><b>It all matches the file.</b> The team can see it now.</p>' : '<p class="gwt-bad" role="alert"><b>It doesn\'t match the file.</b> Keep the file, and don\'t use this car until someone has looked at it.</p>'}
          <div class="form-actions"><button type="button" class="btn btn-primary" data-open>Open it</button></div>`;
        body.querySelector('[data-open]').onclick = () => switchTo(made.id);
        body.querySelector('[data-open]').focus();
      });
    };
  });
}

// ---- While one.solar is being updated -------------------------------------------------------------------------------------

/** The page is live and the database isn't there yet (a few minutes): say so calmly, look again every minute, offer it when it's there. */
export function notReady() {
  const bar = document.createElement('div');
  bar.className = 'gwt gwt-old is-calm';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<p><b>GatorWire is being updated.</b> The team\'s cars will be here in a few minutes. Until then, this is your own copy in this browser.</p>';
  document.body.append(bar);
  const look = setInterval(async () => {
    if (!(await readyNow())) return;
    clearInterval(look);
    bar.innerHTML = '<p><b>The update is done.</b> The team\'s cars are here now.</p><div><button type="button" class="btn btn-sm btn-primary">Open them</button></div>';
    bar.querySelector('button').onclick = () => location.reload();
  }, 60_000);
}

// ---- What's left from sharing through GitHub ----------------------------------------------------------------------------------------------------

const OLD = ['gatorwire:shared', 'gatorwire:shared:base', 'gatorwire:shared:api'];
/** Someone shared through GitHub in this browser: their copy is still "On my own". Say so, and offer it as a file, until they put it away. */
export function oldSharing(kit) {
  // The key to GitHub goes first, whatever else is left: neither saving here nor saving the old copy as a file needs it.
  try { localStorage.removeItem('gatorwire:shared:token'); } catch { /* no storage, so nothing kept */ }
  let base; let draft;
  try {
    if (!localStorage.getItem('gatorwire:shared')) return;
    base = JSON.parse(localStorage.getItem('gatorwire:shared:base') || 'null')?.text;
    draft = localStorage.getItem('gatorwire:workspace:draft');
  } catch { /* a copy that can't be read is treated as unsent */ }
  let unsent = !!draft;
  try { if (draft && base) unsent = !kit.same(kit.parse(draft), kit.parse(base)); } catch { /* as above */ }
  const bar = document.createElement('div');
  bar.className = 'gwt gwt-old';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<p><b>The wiring moved from GitHub to one.solar.</b> ${unsent ? 'This browser has changes that were never sent. Save them as a file.' : draft || base ? 'This browser still has its old copy.' : 'The old settings aren\'t needed any more.'}</p>
    <div>${draft || base ? '<button type="button" class="btn btn-sm btn-primary" data-save>Save as a file</button>' : ''}<button type="button" class="btn btn-sm" data-done>Put it away</button></div>`;
  let saved = false;
  bar.querySelector('[data-save]')?.addEventListener('click', () => { download(fileName('gatorwire old copy'), draft || base); saved = true; });
  bar.querySelector('[data-done]').onclick = async () => {
    if (unsent && !saved && !(await ask({ title: 'Put it away without a file?', text: 'The changes that were never sent stay under "On my own", in this browser only.', ok: 'Put it away' }))) return;
    for (const k of OLD) localStorage.removeItem(k);   // the copy itself stays under "On my own"
    bar.remove();
  };
  document.body.append(bar);
}
