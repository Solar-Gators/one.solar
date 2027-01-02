/**
 * GatorWire: the team's wiring, kept in one.solar's database (migration 134). One project per car; everyone on the team
 * can look, and who may change it is decided there, not here.
 *
 * Two ways to be open, chosen in the car picker:
 *   a car        the team's project. Saves by itself a few seconds after a change, and brings in what others saved.
 *   on my own    the project in this browser only (what GatorWire always did). Also what someone signed out gets.
 *
 * The build is minified, so tools/gatorwire/team-hooks.mjs only makes it call `GatorWireTeam`: where it opened a project
 * (boot), kept its copy in this browser (keep), shared through GitHub (useProject: the same merge, another place to save),
 * and changed anything (guard, blocked). The windows are in team-windows.js.
 *
 * What's kept in this browser, for each person and car: the version last seen from the team, and changes not saved yet.
 * So a failed save, a lost connection or a closed tab loses nothing.
 */
import { askAccess, bringIn, carPanel, closeWindows, notReady, oldSharing, pickCar, say, whoCanEdit } from './team-windows.js';
import { ask } from '../../shared/ask.js';
import { beforeCleared, isLocked, pageFor } from '../../shared/person-lock.js';
import { dropWiring } from '../../shared/forget.js';
import { halfTyped } from './ui.js';
import { answered, onlyClashes } from './facts.js';

const OWN_DRAFT = 'gatorwire:workspace:draft';   // GatorWire's own; "On my own" keeps using it
const CARS = 'gatorwire:car:';
const LOOK_EVERY = 30_000;
const SAVE_AFTER = 5_000;

let React;
let kit;   // the build's own { merge, same, parse, serialise, empty }

/** Everything the windows and the two buttons show. `S.home` is what gw_home said (or what it said last time, offline). */
export const S = {
  mode: 'own', home: null, car: null, base: null, offline: false, signedOut: false, roomLeft: true,
  notReady: false,  // the page is newer than the database: for the few minutes of an update
  sync: null,       // what useProject gives back: { status, message, saveNow, checkNow, current … }
  status: 'local', message: '',
};
const listeners = new Set();
export function changed() {
  document.documentElement.dataset.gwEdit = may() ? 'yes' : 'no';
  for (const f of [...listeners]) f();
}

// ---- This browser's storage ----------------------------------------------------------------------------------------

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const put = (key, text) => { try { localStorage.setItem(key, text); return true; } catch { return false; } };
const drop = (key) => { try { localStorage.removeItem(key); } catch { /* private window */ } };
const keyOf = (car) => `${CARS}${S.home.me.id}:${car}`;
const draftOf = (car) => `${keyOf(car)}:draft`;

/** It's all saved. Signed out while that save was on its way: then the copy beside it has no reason to stay either. */
const noDraft = () => { drop(draftOf(S.car.id)); if (isLocked()) dropWiring(); };
const writeBase = () => (S.roomLeft = put(keyOf(S.car.id), JSON.stringify({ version: S.base.version, text: S.base.text, name: S.car.name, at: Date.now() })));

/** GatorWire keeps a copy after every change. In a car, beside the version it was made from (another tab may have moved that on). */
function keep(key, text) {
  if (isLocked()) return undefined;   // it was put away
  if (S.mode !== 'car') return localStorage.setItem(key, text);
  if (readJson(keyOf(S.car.id))?.version !== S.base.version) writeBase();
  localStorage.setItem(draftOf(S.car.id), text);
}

/** They signed out (in another tab: GatorWire has no Sign out). What isn't saved yet stays under their own id, and is saved when they're back. */
beforeCleared(() => {
  dropWiring();   // opened while the sign-out was under way: this page put its copies back
  if (S.mode !== 'car' || !S.sync?.unsaved() || !may()) return '';
  try {
    const mine = kit.serialise(S.sync.here());
    localStorage.setItem(keyOf(S.car.id), JSON.stringify({ version: S.base.version, text: S.base.text, name: S.car.name, at: Date.now() }));
    localStorage.setItem(draftOf(S.car.id), mine);
    return 'Your last changes are kept for you.';
  } catch { return 'Your last changes could not be kept.'; }
});

// ---- The database -----------------------------------------------------------------------------------------------------

const signedIn = () => { try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$|^sg-orders-fake-session$/.test(k)); } catch { return false; } };
const within = (ms, work) => Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error('No answer.')), ms))]);
let client = null;
const connect = async () => (client ??= (await import('../../orders/js/supabase.js')).supabase);

/** One database function. Its own message for a refusal; `offline` when there was no answer at all. */
export async function call(fn, args) {
  const { data, error } = await within(30_000, connect().then((c) => c.rpc(fn, args))).catch((e) => ({ error: { message: String(e?.message ?? e), offline: true } }));
  if (!error) return data;
  const out = new Error(error.message);
  out.code = error.code;
  out.signedOut = ['42501', 'PGRST301', 'PGRST302', 'PGRST303'].includes(error.code);
  out.offline = !out.signedOut && (error.offline || !error.code || /fetch|network|timed? ?out/i.test(error.message));
  if (out.offline) out.message = 'Couldn\'t reach one.solar. Check the connection and try again.';
  if (out.signedOut) out.message = 'You\'re signed out. Sign in again and try once more.';
  throw out;
}

// ---- Opening ------------------------------------------------------------------------------------------------------------

export const own = () => S.mode === 'own';
const remembered = () => read('gatorwire:open');

/** The project to open with. Always gives one: without a connection it's this browser's copy. `mine` opens "On my own". */
async function boot(mine) {
  const project = await opening(mine);
  changed();
  return project;
}
async function opening(mine) {
  const asked = location.hash, thing = asked.startsWith('#show=');   // from the site's search: something of the car everybody opens
  try {
    if (!signedIn()) return mine();
    S.home = await within(navigator.onLine === false ? 1 : 30_000, home());
    if (!S.home) return mine();
    if (!S.home.member) return mine();
    if (!signedIn()) { S.home = null; return mine(); }   // signed out meanwhile
    put('gatorwire:team', JSON.stringify(S.home));
  } catch (e) {
    if (missing(e)) { S.notReady = true; S.home = null; return mine(); }
    S.home = readJson('gatorwire:team');
    S.offline = true;
    if (!S.home?.member) { S.home = null; return mine(); }
  } finally {
    if (!S.home?.member && !S.notReady) dropWiring();
  }
  pageFor(S.home.me.id);   // someone else signs in in another tab: this page locks, and saves nothing as them
  const open = remembered();
  const car = (thing ? null : S.home.cars.find((c) => c.id === open)) ?? (open === 'own' && asked !== '#access' && !thing ? null : firstCar(S.home.cars));
  if (!car) { dropWiring(); return mine(); }
  try {
    const project = await openCar(car);
    S.mode = 'car';
    dropWiring(keyOf(car.id));
    return project;
  } catch (e) {
    S.car = null;
    S.trouble = `Couldn't open ${car.name}, so this is your own copy. ${e.message}`;
    return mine();
  }
}
/** The car to open for someone who hasn't chosen one: this season's, or else the newest with something in it (not one just started). */
export const firstCar = (cars) => cars.find((c) => c.current) ?? cars.find((c) => Object.values(c.counts ?? {}).some((n) => n > 0)) ?? cars[0];
/** The database doesn't know the function yet. */
const missing = (e) => ['PGRST202', '42883'].includes(e.code);
/** While it's being updated: true once the team's wiring is there. */
export const readyNow = () => home().then(() => true, () => false);
async function home() {
  const { data } = await (await connect()).auth.getSession();
  return data?.session ? call('gw_home', {}) : null;
}

async function openCar(car) {
  S.car = car;
  const kept = readJson(keyOf(car.id));
  const draft = read(draftOf(car.id));
  let mine = null;
  if (draft && kept?.text) {
    try {
      const d = kit.parse(draft);
      if (!kit.same(d, kit.parse(kept.text))) mine = d;
    } catch { /* not readable: nothing to keep */ }
  }
  if (S.offline) {
    if (!kept?.text) throw new Error('There is no connection, and it wasn\'t opened on this computer before.');
    S.base = kept;
  } else if (mine || kept?.version === car.version) {
    S.base = kept;                       // my changes start from the version I had; what others saved since is merged in
  } else {
    S.base = await call('gw_open', { p_car: car.id, p_id: null });
  }
  const project = mine ?? kit.parse(S.base.text);
  if (!mine) drop(draftOf(car.id));
  writeBase();
  return project;
}

/** Open another car, or 'own'. What isn't saved yet stays in this browser, and is saved when that car is opened again. */
export async function switchTo(id) {
  if (S.mode === 'car' && S.sync?.unsaved() && may()) await within(8000, S.sync.saveNow()).catch(() => {});
  put('gatorwire:open', id);
  history.replaceState(null, '', location.pathname);
  location.reload();
}

// ---- Who may change it ------------------------------------------------------------------------------------------------------

/**
 * The one answer to "can this person change what's on screen, now?" Everything asks this: code calls GatorWireTeam.may(),
 * React code GatorWireTeam.useMay() (it draws again when the answer changes), styles :root[data-gw-edit="no"].
 * Rights can change while the page is open: they're looked at again with every check for changes.
 */
export const may = () => S.mode !== 'car' || (!!S.home.edit && !S.car.locked);
let could = false;   // could change it at some point on this page, so something may be half done

class NotAllowed extends Error {}
addEventListener('error', (e) => { if (e.error instanceof NotAllowed) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
addEventListener('unhandledrejection', (e) => { if (e.reason instanceof NotAllowed) e.preventDefault(); });

/** True (and the box that says why, with "Ask for access") when this can't be changed. Nothing on screen has moved yet. */
function blocked() {
  if (may()) return false;
  askAccess();
  return true;
}
/** GatorWire's store, where every change goes through. Without access the change stops here, before it's made. */
const guarded = new WeakMap();
function guard(store) {
  if (S.mode !== 'car') return store;
  if (may()) could = true;
  let g = guarded.get(store.batch);
  if (!g) {
    const stop = (fn) => (...args) => {
      if (!blocked()) return fn(...args);
      if (!could) throw new NotAllowed('You need access to change the wiring.');   // also stops the "Saved" that would follow
    };
    g = { update: stop(store.update), create: stop(store.create), remove: stop(store.remove), batch: stop(store.batch), persist: async () => (may() ? store.persist() : undefined) };
    guarded.set(store.batch, g);
  }
  return { ...store, ...g, undo: store.undo && (() => { if (!blocked()) store.undo(); }) };
}

// The board's names and pins are buttons that begin a change. The mouse can't reach them without access (panel.css), and
// neither does the keyboard.
document.addEventListener('focusin', (e) => { if (!may() && e.target.matches?.('.gw-main :is(.ce-node-name, .ce-contact)')) e.target.blur(); });
document.addEventListener('click', (e) => { if (!may() && e.target.closest?.('.gw-main :is(button.ce-node-name, .ce-contact)')) { e.preventDefault(); e.stopPropagation(); } }, true);

// ---- Keeping in step with the team ------------------------------------------------------------------------------------------------

const compact = (project) => { const o = JSON.parse(kit.serialise(project)); delete o.saved_at; return JSON.stringify(o); };
export const textOf = compact;
export const parse = (text) => kit.parse(text);
export const isSame = (a, b) => kit.same(a, b) && a.svg === b.svg;
export const emptyProject = () => kit.empty();

/** Stands in for the build's own "shared project". Same shape, so its windows for clashes and a changed drawing work as they are. */
function useProject(args) {
  const [state, setState] = React.useState({ status: S.mode === 'car' ? 'synced' : 'local', message: '', conflicts: [] });
  const live = React.useRef(args);
  live.current = args;
  const r = React.useRef(null);
  if (!r.current) r.current = engine(live, setState);
  const sync = r.current;

  React.useEffect(() => { if (S.trouble) say(S.trouble); if (S.notReady) notReady(); else oldSharing(kit); }, []);
  React.useEffect(() => (S.mode === 'car' ? sync.start() : undefined), []);
  React.useEffect(() => (S.mode === 'car' ? sync.edited() : undefined), [args.dataset, args.drawio]);
  return { config: null, login: null, hasToken: false, lastSynced: null, connect() {}, disconnect() {}, updateToken() {}, ...state, resolve: sync.resolve, applyDrawing: sync.applyDrawing, saveNow: sync.saveNow, checkNow: sync.checkNow };
}

function engine(live, setState) {
  let busy = null;            // one piece of work at a time
  let pending = null;         // a clash waiting for someone to choose
  let drawing = null;         // a merge with another drawing, waiting for the page to be reloaded
  let known = null;           // what's on screen that equals the version in S.base (by identity, so asking is free)
  let failed = 0;
  let held = false;           // a newer version waits until what's half typed is saved or put back
  let timer;

  const here = () => live.current.current();
  const unsaved = () => !known || live.current.dataset !== known.dataset || live.current.drawio !== known.drawio;
  const mark = (p) => { known = { dataset: p.dataset, drawio: p.drawio }; if (!unsaved()) noDraft(); };
  const show = (status, message = '') => { Object.assign(S, { status, message }); setState((was) => ({ ...was, status, message })); changed(); };
  const clash = (conflicts) => setState((was) => ({ ...was, conflicts }));
  const settle = () => show(pending ? 'conflict' : drawing ? 'drawing' : unsaved() ? (may() ? 'unsaved' : 'stuck') : S.offline ? 'offline' : 'synced');

  /** What the database says about the car and me right now. */
  function noted(look) {
    const could_ = may();
    Object.assign(S.home, { edit: look.edit, give: look.give });
    Object.assign(S.car, { name: look.name, saved: look.saved, by: look.by, locked: look.locked, locked_by: look.locked_by });
    S.offline = S.signedOut = false;
    if (!could_ && may()) { S.home.request = null; closeWindows('ask'); live.current.notify(`You can edit ${S.car.name} now.`); }
    if (could_ && !may()) live.current.notify(S.car.locked ? `${S.car.locked_by} locked ${S.car.name}.` : 'Your access to edit has ended. You can still look at everything.');
  }
  async function look() {
    const now = await call('gw_look', { p_car: S.car.id });
    if (!now) throw new Error('This car isn\'t there any more.');
    noted(now);
    return now.version;
  }

  async function push(mine, attempt = 0) {
    const text = compact(mine);
    const before = here().dataset;
    try {
      const { version } = await call('gw_save', { p_car: S.car.id, p_version: S.base.version, p_text: text });
      S.base = { version, text };
      Object.assign(S.car, { saved: new Date().toISOString(), by: S.home.me.name });
      S.offline = false;
      writeBase();
      mark(mine);
    } catch (e) {
      if (e.code !== 'OS409' || attempt >= 4) throw e;
      const newest = await call('gw_open', { p_car: S.car.id, p_id: null });
      const now = here();   // changed again while that was on its way: that counts too
      await integrate(newest, [before, mine.dataset].includes(now.dataset) ? mine : now, attempt + 1);
    }
  }

  /** Both people's changes in one project, or the clashes to ask about. */
  function together(mine, theirs, choices) {
    const base = kit.parse(S.base.text);
    const said = answered(base.dataset, mine.dataset, theirs.dataset, choices ?? {});
    const result = kit.merge(base, choices ? { ...mine, dataset: said.mine } : mine, theirs, said.choices);
    return { ...result, conflicts: onlyClashes(result.conflicts, base.dataset, mine.dataset, theirs.dataset) };
  }

  /** Bring a newer version into what's on screen; `attempt` 0 only looks, more goes on to save. */
  async function integrate(newest, mine, attempt = 0, choices = null) {
    if (!choices && halfTyped(document.activeElement)) { held = true; return; }
    held = false;
    const theirs = kit.parse(newest.text);
    const result = together(mine, theirs, choices);
    if (result.conflicts.length) {
      pending = { newest, attempt };
      return clash(result.conflicts);
    }
    const base = { version: newest.version, text: newest.text };
    if (result.drawingChanged) {
      drawing = { newest, choices };
      return;
    }
    S.base = base;
    Object.assign(S.car, { saved: newest.saved, by: newest.by });
    writeBase();
    // What's on screen stays the same object when nothing changed, so it's known to be saved.
    const next = kit.same(result.merged, mine) ? mine : result.merged;
    if (next !== mine) live.current.reloadData(next.dataset);
    const done = kit.same(next, theirs);
    if (done) { known = { dataset: next.dataset, drawio: next.drawio }; noDraft(); } else known = null;
    if (result.pulled) live.current.notify(`${newest.by || 'Someone'} changed ${result.pulled} ${result.pulled === 1 ? 'thing' : 'things'}. It's on your screen now.`);
    if (!done && attempt) await push(next, attempt);
  }

  function run(work, showing) {
    if (busy) return busy;
    if (showing) show(showing);
    busy = (async () => {
      try {
        await work();
        failed = 0;
        busy = null;
        settle();
      } catch (e) {
        busy = null;
        failed++;
        S.offline = !!e.offline;
        S.signedOut = !!e.signedOut;
        if (['OS403', 'OS423'].includes(e.code)) await look().catch(() => {});
        if (!may()) settle();
        else show(unsaved() ? 'error' : S.offline ? 'offline' : 'error', e.message);
      }
      clearTimeout(timer);
      if (failed && !document.hidden) timer = setTimeout(tick, Math.min(60_000, 5000 * 2 ** (failed - 1)));
    })();
    return busy;
  }
  const saveNow = () => run(async () => { if (!pending && !drawing && may() && unsaved()) await push(here()); }, may() && unsaved() && !pending && !drawing ? 'saving' : null);
  const checkNow = () => run(async () => {
    if (pending || drawing) return;
    if ((await look()) !== S.base.version) await integrate(await call('gw_open', { p_car: S.car.id, p_id: null }), here());
  }, null);
  async function tick() {
    await checkNow();
    if (unsaved() && may() && !failed) await saveNow();
  }

  return (S.sync = {
    unsaved, saveNow, checkNow, tick, here,
    start() {
      const now = here();
      if (kit.same(kit.parse(S.base.text), now)) mark(now);
      settle();
      if (location.hash === '#access') openAccess();
      void tick();
      const every = setInterval(() => { if (!document.hidden && !failed) void tick(); }, LOOK_EVERY);
      const seen = () => (document.hidden ? void (unsaved() && may() && saveNow()) : void tick());
      const back = () => void tick();
      document.addEventListener('visibilitychange', seen);
      addEventListener('online', back);
      const left = () => setTimeout(() => { if (held) void tick(); });   // out of the box: what waited comes in, or is asked about
      document.addEventListener('focusout', left);
      return () => { clearInterval(every); clearTimeout(timer); document.removeEventListener('focusout', left); document.removeEventListener('visibilitychange', seen); removeEventListener('online', back); };
    },
    edited() {
      if (busy) { busy.then(() => setTimeout(() => this.edited(), 0)); return undefined; }
      if (pending) {   // changed while the window is open: it asks about what's there now
        const { newest, attempt } = pending;
        const { conflicts } = together(here(), kit.parse(newest.text));
        if (!conflicts.length) { pending = null; void run(() => integrate(newest, here(), Math.max(attempt, 1)), 'saving'); }
        return void clash(conflicts);
      }
      if (drawing) return undefined;
      if (S.status !== 'error') settle();
      if (!unsaved() || !may()) return undefined;
      const wait = setTimeout(() => void saveNow(), held ? 0 : SAVE_AFTER);
      return () => clearTimeout(wait);
    },
    resolve(choices) {
      const waiting = pending;
      if (!waiting) return;
      pending = null;
      clash([]);
      void run(() => integrate(waiting.newest, here(), may() ? Math.max(waiting.attempt, 1) : 0, choices), 'saving');   // against what's on screen now
    },
    applyDrawing() {
      if (!drawing) return;
      // Merged again: something may have been changed since the button came up.
      const { newest, choices } = drawing;
      drawing = null;
      const result = together(here(), kit.parse(newest.text), choices);
      if (result.conflicts.length) { pending = { newest, attempt: 1 }; clash(result.conflicts); return settle(); }
      S.base = { version: newest.version, text: newest.text };
      if (!writeBase()) return show('error', 'This browser has no room left to keep the project. Clear some site data and try again.');
      live.current.replaceAll(result.merged);
    },
  });
}
const openAccess = () => { history.replaceState(null, '', location.pathname); if (S.home?.give) void whoCanEdit(); };
addEventListener('hashchange', async (e) => {
  if (location.hash === '#access') return openAccess();
  const car = firstCar(S.home?.cars ?? []);
  if (!location.hash.startsWith('#show=') || !car || (S.mode === 'car' && S.car.id === car.id)) return;   // toolbar.js shows it
  e.stopImmediatePropagation();   // it's in another car: toolbar.js would look here and tidy the address, and then this car opens again
  document.activeElement?.blur?.();   // what is half typed counts too
  await new Promise((ok) => { setTimeout(ok, 50); });
  if (S.mode === 'car' && S.sync?.unsaved() && may()) await within(8000, S.sync.saveNow()).catch(() => {});   // what isn't saved yet stays in this browser
  location.reload();
});

// ---- Opening a file, and what doesn't go with a car ---------------------------------------------------------------------------------------

/** "Open file" while a car is open: the file opens on my own, never over the team's project. True when it was dealt with here. */
async function openFile(project) {
  if (S.mode !== 'car') return false;
  const text = kit.serialise(project);
  const had = read(OWN_DRAFT);
  if (!(await ask({ title: 'Open this file on your own?', text: `It opens only in this browser. ${S.car.name} stays as it is.${had ? '\n\nIt replaces the project you had on your own here.' : ''}`, ok: 'Open the file' }))) return true;
  if (!put(OWN_DRAFT, text)) { say('This browser has no room left for that file.'); return true; }
  await switchTo('own');
  return true;
}
/** "Clear all" starts an empty project: only on my own. */
function clearing() {
  if (S.mode !== 'car') return false;
  void ask({ title: `${S.car.name} can't be cleared`, text: 'It belongs to the whole team. To begin with an empty drawing, start a new car, or switch to "On my own" at the top left.', ok: 'Got it', cancel: '' });
  return true;
}

// ---- The two buttons in the toolbar ----------------------------------------------------------------------------------------------------------

const h = (tag, props, ...children) => React.createElement(tag, props, ...children);
function useChanges() {
  const [, again] = React.useState(0);
  React.useEffect(() => { const f = () => again((n) => n + 1); listeners.add(f); return () => listeners.delete(f); }, []);
}

function CarPicker() {
  useChanges();
  const inCar = S.mode === 'car';
  return h('button', { type: 'button', className: 'gwt-car', 'aria-haspopup': 'dialog', title: 'Choose a car', onClick: (e) => void pickCar(e.currentTarget) },
    h('span', null, inCar ? S.car.name : 'On my own'), inCar && S.car.locked ? h('i', { className: 'gwt-tag' }, 'Locked') : null);
}

const agoOf = (iso) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 60 * 24 ? `${Math.round(min / 60)} h ago` : new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
};
export const lastSaved = () => (S.car?.by ? `Saved by ${S.car.by === S.home.me.name ? 'you' : S.car.by}, ${agoOf(S.car.saved)}` : '');
const WORDS = { local: 'Only in this browser', synced: 'Saved', unsaved: 'Saving soon', saving: 'Saving…', conflict: 'Needs a decision', drawing: 'Drawing changed', stuck: 'Not saved', error: 'Not saved', offline: 'No connection' };
export const statusWords = () => (S.mode === 'car' && S.status === 'synced' && !may() ? (S.car.locked ? 'Locked' : 'View only') : WORDS[S.status]);

function Status() {
  useChanges();
  React.useEffect(() => { const t = setInterval(changed, 60_000); return () => clearInterval(t); }, []);
  const look = S.mode === 'car' && S.status === 'synced' && !may() ? 'readonly' : S.status === 'stuck' || S.status === 'offline' ? 'error' : S.status;
  const small = S.mode !== 'car' ? '' : ['error', 'stuck'].includes(S.status) ? 'Kept in this browser' : lastSaved();
  const asking = S.home?.give && S.home.waiting ? S.home.waiting : 0;
  return h('button', { type: 'button', className: `save-state gwt-state sync-${look}`, title: S.message || small, 'aria-haspopup': 'dialog', onClick: () => void carPanel() },
    h('i', null), h('span', null, h('b', null, statusWords()), small ? h('small', null, small) : null),
    asking ? h('em', { title: `${asking} asking to edit` }, asking) : null);
}

function useMay() { useChanges(); return may(); }

/** Under the details, for someone who can only look: why, and the one thing to do about it. */
function LookOnly() {
  useChanges();
  if (may()) return null;
  const { request, edit, give } = S.home;
  const asked = !edit && !S.car.locked && request?.state === 'waiting';
  return h('div', { className: 'gw-look' },
    h('p', null, S.car.locked ? `${S.car.locked_by} locked ${S.car.name}, so nobody can change it.` : asked ? `You can look at the wiring. You asked to change it on ${dayOf(request.at)}.` : 'You can look at the wiring, but not change it.'),
    S.car.locked ? (give ? h('button', { type: 'button', onClick: askAccess }, 'Unlock') : null) : asked ? null : h('button', { type: 'button', onClick: askAccess }, 'Ask for access'));
}
const dayOf = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });

globalThis.GatorWireTeam = {
  use(react, its) { React = react; kit = its; },
  boot, keep, guard, blocked, useProject, openFile, clearing, may, useMay, LookOnly, CarPicker, Status,
};
export { bringIn, OWN_DRAFT };
