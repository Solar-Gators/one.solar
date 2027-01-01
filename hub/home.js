/**
 * one.solar home screen, "Today": what is waiting on you, starting with one thing (shared/waiting.js decides which, the same as in the
 * Inbox), then your week (hub/week.js), your open requests, and the apps, shown or hidden by who's signed in.
 *
 * The cards are hub/apps.js (the built-in apps) plus what admins change on the page itself
 * (✎ Edit home screen, needs "Customize lists & appearance", site.customize):
 *   - add a link to any other site (or a new app's folder), with its own name, icon and description,
 *   - drag cards (or use the arrows) to reorder them, and move them between sections,
 *   - add, rename, reorder and remove sections,
 *   - rename / re-describe / re-icon any card, and choose who sees it.
 * Saved in the database's settings "onesolar" (migration 029_onesolar.sql):
 *   { cards:    { [id]: { show, roles, name, blurb, icon, section } },   // changes to any card
 *     links:    [ { id, name, href, icon, blurb } ],                     // cards admins added
 *     order:    [ id, … ],                                               // card order
 *     sections: [ { id, name }, … ] }                                    // headings, in order
 *
 * The team sees the cards as one row of small buttons, under what is waiting on them; visitors and guests see them as
 * cards with their descriptions. Everyone can also star them (★): favourites go first, in this browser. The ones you see are
 * remembered for the sidebar and the app switcher (shared/app-switcher.js) in every app.
 *
 * Signing in happens on the shared sign-in page (orders/), which sends you back here.
 * On localhost, ?fake (or ?fake=admin, ?fake=treasurer, ?fake=coordinator, ?fake=guest, ?fake=out)
 * uses a made-up account with made-up cards. Without it, `npm run dev:fake` uses the same pretend database as every
 * other app, and `npm run dev` uses the real one.
 */
// A namespace import, so a browser still holding an older cached apps.js (GitHub Pages caches files
// for 10 minutes) gets the default sections instead of a blank page.
import * as appList from './apps.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, appUrl, isLocal, signInUrl, rememberBrand, registerServiceWorker } from '../shared/onesolar.js';

registerServiceWorker(); // the installable app (manifest.webmanifest, sw.js) opens here
import { renderAccount, syncLogo, roleLabelOf } from '../shared/account-menu.js';
import { ask, askText } from '../shared/ask.js';
import { touched } from '../shared/half-filled.js';
import { safeHref, mountPalette } from '../shared/app-switcher.js';
import { notShown, rememberApps } from '../shared/remembered-apps.js';
import { setAccess } from '../shared/command-palette.js';
import { showWayBack } from '../shared/way-back.js';
import { mountFrame, setInboxCount } from '../shared/frame.js';
import { keepTrips, tripsNow, onNow, notSent } from '../shared/trip-open.js';
import { recentVisits } from '../shared/recent.js';
import { startPlaces } from '../orders/js/keepPlace.js';
import { fromEarlier, requestWay } from '../shared/open-requests.js';
import { appIcon } from '../shared/icons.js';
import { dateChip, kindTile, nextCard } from '../shared/look.js';
import { heldWords, inOrder, readNear, waitingRows, nextUp, isStopped, lineOf, tileOf, wayHtml } from '../shared/waiting.js';
import { weekOf, weekHTML, hereToo } from './week.js';
import { leadWork, leadNumbers, leadHtml } from './leadGroups.js';
import { groupsSoon } from '../shared/my-groups.js';
import { moreMenu } from '../shared/more-menu.js';
import { startVersionCheck } from '../shared/version-check.js';
import { startErrorReporter } from '../shared/error-reporter.js';
import { easyMoves, press, stuck, unstick, undoMove, notSaved } from '../orders/js/easyMoves.js';
import { toast } from '../shared/toast.js';
import { pageFor, personFetch, isLocked } from '../shared/person-lock.js';
import { startPush } from '../shared/push.js';
import { tickable, tickHTML, placeOptions, barHTML, askWhere, acceptSeveral, acceptedWords } from '../shared/accept-several.js';

const APPS = (appList.APPS || []).filter((a) => a.access !== 'nobody');
const SECTIONS = appList.SECTIONS || [{ id: 'apps', name: 'Team apps' }, { id: 'tools', name: 'Engineering tools' }, { id: 'links', name: 'Links' }];

// npm run dev:fake: its server (tools/dev-server.mjs) puts this made-up address in place of the real database's.
const PRACTICE = SUPABASE_URL.endsWith('.invalid');
const FAKE = isLocal && new URLSearchParams(location.search).has('fake');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (sel, root = document) => root.querySelector(sel);

const sb = FAKE
  ? (await import('./fake.js')).createFakeClient(new URLSearchParams(location.search).get('fake'))
  : PRACTICE ? (await import('../orders/js/supabase.js')).supabase   // npm run dev:fake: the pretend database every app shares
  : (await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm')).createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: false },
      global: { fetch: personFetch },
    });

startVersionCheck(sb);
startErrorReporter(sb, 'hub');
mountPalette({ supabase: sb }); // Ctrl/⌘ + K: go to any app or page, or find a request, part, sponsor… (066)

const me = { user: null, name: '', roles: [], perms: new Set(), roleLabel: '', guest: false };
let waiting = []; // 040: people who signed up and wait to be accepted (for those who can accept them)
let settings = { cards: {} };
let appearance = {}; // Admin → one.solar → Logo & accent, Banner & messages
let positions = []; // [{ key, label }]: the positions, for "Only these positions…"
let editing = false;
let draft = null; // a copy of the settings while editing; saved with Save changes
let draftStart = ''; // the draft as it started, to tell whether anything changed

let settingsFailed = false;   // then nobody edits the home screen: saving would replace what couldn't be read
async function loadSettings() {
  const [{ data, error }, { data: look }] = await Promise.all([
    sb.from('app_settings').select('value').eq('key', 'onesolar').maybeSingle(),
    sb.from('app_settings').select('value').eq('key', 'appearance').maybeSingle(),
  ]);
  settingsFailed = !!error;
  settings = { cards: {}, ...(data?.value || {}) };
  appearance = look?.value || {};
  // The logo and accent, for every app. Only when the settings could be read (signed out they may
  // not be), so a signed-out visit doesn't forget them.
  if (look) {
    rememberBrand(appearance);
    syncLogo();
  }
}

/** The announcement banner (Admin → one.solar → Banner & messages), for signed-in people, until its end date. */
function drawAnnouncement() {
  const box = $('#announcement');
  const ann = appearance.announcement;
  const today = new Date().toLocaleDateString('en-CA'); // 2027-01-20, on this device's clock;
  const show = !!me.user && !!ann?.text && (!ann.until || today <= ann.until);
  box.hidden = !show;
  const tone = ['info', 'warning', 'success', 'error'].includes(ann?.tone) ? ann.tone : 'info';
  box.className = `announcement announcement-${tone}`;
  // Plain text with line breaks (the apps' banner also allows **bold** and links; kept simple here).
  box.innerHTML = show ? `<div class="container">${String(ann.text).split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>` : '';
}

/** Same as Orders: roles from profile_roles, permissions from role_permissions. */
async function loadMe() {
  const { data, error: unchecked } = await sb.auth.getSession();
  me.user = data?.session?.user || null;
  me.failed = didNotLoad(unchecked);   // couldn't find out who this is or what they may see: say so, never "you're a guest"
  me.perms = new Set();
  me.roles = [];
  me.guest = false;
  waiting = [];
  inbox = today = firstWeek = null;
  inboxFailed = todayFailed = ledFailed = false;
  led = [];
  ledWork = null;
  if (!me.failed) startPush(sb, me.user?.id);
  if (!me.user) return;
  pageFor(me.user.id);
  const leading = loadLed();   // beside the questions below: no step more
  const [{ data: profile }, { data: roles, error: noRoles }] = await Promise.all([
    sb.from('profiles').select('full_name, email, created_at, accepted_at').eq('id', me.user.id).maybeSingle(),
    sb.from('profile_roles').select('role').eq('user_id', me.user.id),
  ]);
  me.name = profile?.full_name || me.user.email || '';
  if (noRoles) return void (me.failed = true);
  me.joinedAt = profile?.accepted_at || profile?.created_at || null;
  me.roles = (roles || []).map((r) => r.role);
  if (!me.roles.length) me.roles = ['guest'];
  me.guest = me.roles.every((r) => r === 'guest' || r === 'alumni'); // not on the team: not accepted yet (040) or deactivated (044)
  me.former = me.roles.includes('alumni');
  // 052: an alum (a former member who graduated) or someone waiting to be approved as one: their place is SGAA.
  me.alum = null;
  if (me.guest) {
    const { data: a } = await sb.from('sgaa_alumni').select('status').eq('user_id', me.user.id).maybeSingle();
    me.alum = a?.status || null;   // 'alum', 'pending' (signed up on "Join as an alum") or 'declined'
  }
  const [{ data: perms, error: noPerms }, { data: labels }] = await Promise.all([
    sb.from('role_permissions').select('permission').in('role', me.roles.some((r) => r !== 'guest' && r !== 'alumni') ? [...me.roles, 'member'] : me.roles),   // 096: everyone on the team has Member's
    sb.from('roles').select('key, label, sort').in('key', me.roles),
  ]);
  if (noPerms) return void (me.failed = true);
  me.perms = new Set((perms || []).map((p) => p.permission));
  me.roleLabel = roleLabelOf(me.roles, labels);   // same order as the other apps
  await Promise.all([loadWaiting(), loadInbox(), loadToday(), loadFirstWeek(), leading]);
  if (!me.guest) keepTrips(openTrips).then(drawTrip);
  await countOnTheWay();
}
/** "5 from earlier seasons", for whoever has orders on their way in the list. */
async function countOnTheWay() {
  onTheWayNow = null;
  if (!today?.season || !inbox?.some(onTheWay)) return;
  const { data, error } = await sb.from('requests').select('status').eq('season', today.season).eq('status', 'Ordered');
  if (!error && data) onTheWayNow = data.length;
}

// ---- "Waiting on you" (067): what needs me, from every app --------------------------------------

let inbox = null;   // null: not loaded (signed out, not on the team, the database is older than 067, or inboxFailed)
let inboxFailed = false;
/** A real failure (a dropped connection), not a database that doesn't have this function yet. */
const didNotLoad = (error) => !!error && !/schema cache|does not exist/i.test(error.message || '');
const INBOX_ALL = 'onesolar:inbox-all';
const INBOX_SHOWN = 6;
// What the groups I lead need (leadGroups.js). Nobody else has any of it.
let led = [], ledWork = null, ledFailed = false;
async function loadLed() {
  try {
    ledWork ??= await leadWork(sb, await groupsSoon(sb, me.user.id));
    led = await leadNumbers(sb, ledWork);
    ledFailed = false;
  } catch (error) {
    led = [];
    ledFailed = didNotLoad(error);
  }
}
const ledHTML = () => (me.guest || me.failed ? '' : ledFailed ? `<div class="today-card ld">${againHTML("Couldn't load what your group needs.")}</div>` : leadHtml(led));
let mineOpen = null;   // my unfinished requests with their items, for "Your open requests"; null: only what my_today() says is known
async function loadInbox() {
  inbox = null;
  inboxFailed = false;
  if (!me.user || me.guest) return;
  const near = readNear(sb, me.user.id);
  const { data, error } = await sb.rpc('my_inbox', {});
  inboxFailed = didNotLoad(error);
  const { rows, requests } = await waitingRows(sb, me.user.id, !error && Array.isArray(data) ? data.filter((r) => safeHref(r.href)) : [], near, { moves: (keys) => easyMoves(rpc, { keys }) });
  mineOpen = requests;
  if (!error && Array.isArray(data)) inbox = rows;
}

// Start, Done and Stuck on my Workbench items in that list (151). Without an answer the row has Open, as before.
const rpc = async (fn, args) => {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw error;
  return data;
};
const keyOf = (r) => r.key;
/** What can be done with an item now, asked again after something was. */
async function loadMove(r) {
  r.move = (await easyMoves(rpc, { keys: [r.key] }).catch(() => new Map())).get(r.key) || null;
  r.blocked = isStopped(r);
  r.line = lineOf(r);
}
const DID = { doing: 'Started just now', done: 'Done just now', pending: 'Asked for approval just now' };
const LABEL = { doing: 'Start', done: 'Done', stuck: 'Stuck', undo: 'Undo' };
/** What can be pressed on one of my items, the likely one first; the others are under its three dots. None: the line opens it. */
function actsOf(r) {
  const m = r.move;
  if (!m || m.process || r.did === 'pending') return [];
  if (r.did === 'done') return ['undo'];
  return [r.did && 'undo', m.start && 'doing', m.done && 'done', m.edit && r.did !== 'stuck' && 'stuck'].filter(Boolean);
}
const actButton = (r, k, cls = 'btn btn-sm') => `<button type="button" class="${cls}" data-act="${k}" aria-label="${esc(`${LABEL[k]}: ${r.title}`)}">${LABEL[k]}</button>`;
async function act(btn) {
  const r = inbox.find((x) => keyOf(x) && keyOf(x) === btn.closest('[data-do]').dataset.do);
  const what = btn.dataset.act;
  btn.closest('[data-do]').querySelectorAll('button').forEach((x) => (x.disabled = true));
  try {
    if (what === 'undo') {
      await (r.did === 'stuck' ? unstick(rpc, r.before) : undoMove(rpc, r.move));
      r.did = null;
    } else if (what === 'stuck') {
      const why = await stuck(rpc, r.move);
      if (why !== null) Object.assign(r, { did: 'stuck', before: r.move, why });
    } else {
      const done = await press(rpc, r.move, what);
      if (done?.open) return void (location.href = appUrl(r.href));
      if (done) r.did = done.pending ? 'pending' : what;
    }
    await Promise.all([loadMove(r), ledWork?.length && loadLed()]);
  } catch (err) {
    toast(notSaved(err), 'bad');
  }
  draw();
  $(`[data-do="${CSS.escape(keyOf(r))}"] button`)?.focus({ preventScroll: true });
}
/** My week: the events that are answered there aren't also lines here (the Inbox has them). */
const myWeek = () => weekOf((today?.coming || []).filter((r) => safeHref(r.href)), inbox || []);
const linesHere = (week = myWeek()) => inbox.filter((r) => !hereToo(r, week));
/** Finished here just now: still shown (for Undo), no longer counted. */
const waitingCount = (rows = inbox) => rows.filter((r) => r.did !== 'done').length;
/** The line under a row's title. */
const metaOf = (r) => (r.did && r.did !== 'stuck' ? DID[r.did] : r.did ? `Waiting on: ${r.why}` : onTheWay(r) && onTheWayNow !== null ? [r.line, fromEarlier(r.count - onTheWayNow)].filter(Boolean).join(' · ') : r.line);
const onTheWay = (r) => /show=delivery$/.test(r.href);
let onTheWayNow = null;   // this season's orders on their way; the line in "Waiting on you" counts every season's

// ---- Today (078): coming up, my requests, recently visited --------------------------

let today = null;   // my_today(): null until loaded (signed out, not on the team, the database is older than 078, or todayFailed)
let todayFailed = false;
const openTrips = () => sb.rpc('trips_open', {}).then(({ data, error }) => { if (error) throw error; return data; });
async function loadToday() {
  today = null;
  todayFailed = false;
  if (!me.user || me.guest) return;
  const { data, error } = await sb.rpc('my_today', {});
  todayFailed = didNotLoad(error);
  if (!error && data && typeof data === 'object') today = data;
  // 107: a new season's welcome; asked for only until this season's was seen
  seasonHello = null;
  if (today?.season && seenSeason() !== today.season) {
    const { data: hello, error: failed } = await sb.rpc('season_welcome', {});
    if (hello?.season) seasonHello = hello;
    else if (!failed) sawSeason(today.season);
  }
}

const ACTION = { join: 'Review', queue: 'Review', approval: 'Decide', approve: 'Decide', rsvp: 'Reply', poll: 'Answer', shift: 'Confirm', swap: 'Answer', eval: 'Continue', follow_up: 'Follow up', season_question: 'Answer', season_work: 'Choose', season_orders: 'Answer', ai_request: 'Decide', wiring_access: 'Decide', space_access: 'Decide', offer: 'Answer' };
/** What its button says, and where it goes: a request to change opens in the form. */
const goOf = (r) => {
  if (r.kind === 'join') return ['Review', '#waiting'];
  if (r.kind === 'request' && !r.toMe) return [r.back ? 'Fix it' : 'Finish it', appUrl(`${r.href}/edit`)];
  return [r.toMe ? 'Decide' : onTheWay(r) ? 'Open' : ACTION[r.kind] || 'Open', appUrl(r.href)];
};
const tz = { timeZone: 'America/New_York' };
const dayLine = () => new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...tz });
/** The strip has no calendar square beside it, so it says the date: "Sun, Jan 4, 10 AM". */
const whenDated = (iso) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...tz }).replace(':00', '');
/** "Going" and "Can't" in the week: saved as on the event's own page, where Maybe and a reason are. */
async function answerEvent(btn) {
  const id = btn.closest('[data-event]').dataset.event;
  const e = today.coming.find((x) => x.kind === 'event' && x.href.endsWith(`/e/${id}`));
  btn.parentElement.querySelectorAll('button').forEach((x) => (x.disabled = true));
  const say = async (answer) => {
    try {
      await rpc('ev_rsvp', { p_event: id, p_answer: answer, p_note: '' });
      e.going = answer;
      const line = (inbox || []).findIndex((r) => r.kind === 'rsvp' && r.href.endsWith(`/e/${id}`));
      if (answer && line >= 0) e.line = inbox.splice(line, 1)[0];
      else if (!answer && e.line) inbox = inOrder([...inbox, e.line]);
      if (answer) toast(answer === 'yes' ? `You're going to ${e.title}.` : `You can't make it to ${e.title}.`, 'ok', { undo: () => say(null) });
    } catch (err) {
      toast(notSaved(err), 'bad');
    }
    draw();
    $(`[data-event="${CSS.escape(id)}"] ${e.going ? 'a' : 'button'}`)?.focus({ preventScroll: true });
  };
  await say(btn.dataset.coming);
}

function requestsHTML() {
  const rows = (mineOpen || today?.requests || []).slice(0, 6);
  return `<h2 class="today-card-head">Your open requests<a class="today-head-link" href="${esc(appUrl('orders/#/requests?owner=mine'))}">All</a></h2>${rows.length ? rows.map((r) => {
    const number = r.request_number || r.number;
    return `<a class="today-row today-req" href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(number)}`))}" title="${esc(number)}"><span class="today-text"><span class="today-title">${esc(r.title || 'Untitled request')}</span>${wayHtml(r.way || requestWay(r), me.name)}</span></a>`;
  }).join('') : `<p class="today-empty">Nothing open. <a href="${esc(appUrl('orders/#/new'))}">New request</a></p>`}`;
}

function recentHTML() {
  const rows = recentVisits().slice(0, 8);
  return rows.length ? `<h2 class="today-label">Recently visited</h2><div class="today-chips">${rows.map((v) => `<a href="${esc(appUrl(safeHref(v.href) || ''))}">${v.id ? `<span class="today-id">${esc(v.id)}</span>` : ''}${esc(v.title)}</a>`).join('')}</div>` : '';
}

/** During a competition: one line to add what somebody bought there, or that some of it hasn't left this device yet. */
function drawTrip() {
  const box = $('#trip-line');
  const trip = me.user && !me.guest ? onNow(tripsNow(), new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())) : null;
  const n = me.user && !me.guest ? notSent(me.user.id) : 0;
  box.hidden = editing || !(trip || n);
  if (box.hidden) return;
  box.innerHTML = `${kindTile('purchase', { name: '' })}<span>${n ? `${n === 1 ? '1 purchase' : `${n} purchases`} on this device ${n === 1 ? 'isn\'t' : 'aren\'t'} sent yet.` : `<strong>${esc(trip.name)}</strong> <span class="muted">Bought something yourself?</span>`}</span><a class="btn btn-sm" href="${esc(appUrl('orders/#/bought'))}">${n ? 'Send now' : 'I bought something'}</a>`;
}

function drawToday() {
  const box = $('#today');
  box.hidden = editing || !(today || todayFailed || inbox || inboxFailed || me.failed);
  if (box.hidden) return;
  const mine = $('#my-requests');
  const week = today ? weekHTML(myWeek(), { url: appUrl }) : '';
  $('#coming').hidden = !week && !todayFailed;
  if (!today) {
    mine.hidden = $('#recent').hidden = true;
    $('#coming').innerHTML = todayFailed ? `<h2 class="today-card-head">Your week</h2>${againHTML("Couldn't load your events and requests.")}` : '';
    return bindAgain($('#coming'));
  }
  $('#coming').innerHTML = week;
  $('#coming').querySelectorAll('[data-coming]').forEach((b) => (b.onclick = () => answerEvent(b)));
  mine.hidden = !(today.requests || []).length && today.counts?.open_requests == null;
  mine.innerHTML = requestsHTML();
  const recent = recentHTML();
  $('#recent').hidden = !recent;
  $('#recent').innerHTML = recent;
}

/** What a card says when its part didn't load. */
const againHTML = (what) => `<p class="today-empty" role="alert" data-missed>${what} Check your connection. <button type="button" class="btn btn-sm" data-again>Try again</button></p>`;
/** Loads again what's missing, then draws the page. */
function bindAgain(box) {
  const btn = box.querySelector('[data-again]');
  if (btn) btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = 'Trying…';
    if (me.failed) return location.reload();   // the side menu was drawn without knowing what they may see: start over
    await Promise.all([inboxFailed && loadInbox(), todayFailed && loadToday(), ledFailed && loadLed()]).then(countOnTheWay).catch(() => {});
    draw();
  };
}

const chipOf = (r) => dateChip(r.due, { what: r.what, done: r.did === 'done' });

/** The one to start on, with the page's orange button. */
function firstCard(r) {
  const acts = actsOf(r);
  const [label, href] = goOf(r);
  const main = acts.find((k) => k !== 'undo' && k !== 'stuck');
  const rest = acts.filter((k) => k !== main);
  const plain = rest.includes('undo') ? 'undo' : rest.includes('stuck') ? 'stuck' : '';
  const card = nextCard({
    level: 3, why: 'Start here', title: r.title, href: r.kind === 'join' ? '#waiting' : appUrl(r.href), tileHtml: tileOf(r, 'lg'), chipHtml: chipOf(r),
    factsHtml: `<span class="today-meta" title="${esc(!r.did && r.holding.length ? heldWords(r) : metaOf(r))}">${esc(!r.did && r.holding.length ? heldWords(r) : metaOf(r))}</span>`,
    actionsHtml: `${main ? actButton(r, main, 'btn btn-primary') : `<a class="btn btn-primary" href="${esc(href)}">${esc(label)}</a>`}${plain ? actButton(r, plain, 'btn') : ''}${
      moreMenu(rest.filter((k) => k !== plain).map((k) => actButton(r, k, '')), `More for ${r.title}`)}`,
  });
  return r.key ? `<div class="today-do" data-do="${esc(r.key)}">${card}</div>` : card;
}

function rowHTML(r) {
  const acts = r.move?.blocked && !r.did ? [] : actsOf(r);   // someone said it can't go on: open it; what else can be done is under the dots
  const [label, href] = goOf(r);
  const to = r.kind === 'join' ? '#waiting' : appUrl(r.href);
  const rest = (acts.length ? acts.slice(1) : actsOf(r)).map((k) => actButton(r, k, ''));
  return `<li class="today-line${r.key ? ' today-do' : ''}"${r.key ? ` data-do="${esc(r.key)}"` : ''}><a class="today-row inbox-row today-wait${r.group === 'late' && !r.did ? ' is-urgent' : ''}" href="${esc(to)}">
      ${tileOf(r)}<span class="today-text" title="${esc([r.title, metaOf(r)].filter(Boolean).join(' · '))}"><span class="today-title">${esc(r.title)}</span><span class="today-meta">${esc(metaOf(r))}</span></span>${chipOf(r)}</a>
    <span class="today-acts">${acts.length ? actButton(r, acts[0]) : `<a class="btn btn-sm" href="${esc(href)}" aria-label="${esc(`${label}: ${r.title}`)}">${esc(label)}</a>`}${moreMenu(rest, `More for ${r.title}`)}</span></li>`;
}

function drawInbox() {
  const box = $('#inbox');
  box.hidden = editing || !(inbox || inboxFailed || me.failed);
  if (box.hidden) return;
  const week = myWeek(), lines = inbox && linesHere(week);
  const asked = inbox ? inbox.length - lines.length : 0, events = `${asked} event${asked === 1 ? '' : 's'}`;   // answered in the week beside it
  const head = `<h2 class="today-card-head">Waiting on you${inbox?.length ? ` <span class="inbox-n">${[lines.length ? String(waitingCount(lines)) : '', asked ? events : ''].filter(Boolean).join(', and ')}</span>` : ''}<a class="today-head-link" href="${esc(appUrl('inbox/'))}">Open Inbox</a></h2>`;
  if (!inbox) {
    box.innerHTML = `${ledFailed ? '' : ledHTML()}${head}<div class="today-card">${againHTML(me.failed ? "Couldn't load your account, so some apps and what's waiting on you are missing." : "Couldn't load what's waiting on you.")}</div>`;
    return bindAgain(box);
  }
  let all = false;
  try { all = localStorage.getItem(INBOX_ALL) === '1'; } catch {}
  const first = nextUp(lines.filter((r) => !['done', 'pending'].includes(r.did)));
  // someone else can't go on without some of them: those are never folded behind "Show all"
  const rows = lines.filter((r, i) => r !== first && (all || i < INBOX_SHOWN || (r.holds && r.kind !== 'item')));
  const folded = lines.length - rows.length - (first ? 1 : 0);
  box.innerHTML = `${ledHTML()}${head}
    ${lines.length
      ? `${first ? firstCard(first) : ''}${rows.length ? `<ul class="inbox-list today-card">${rows.map(rowHTML).join('')}</ul>` : ''}
        ${folded || (all && lines.length > INBOX_SHOWN) ? `<button type="button" class="link-btn small" id="inbox-more">${all ? 'Show fewer' : `Show all ${lines.length}`}</button>` : ''}`
      : askingSubsystem() ? '<p class="today-card today-empty">Nothing yet. Start with the question at the top.</p>'
      : asked ? `<p class="today-card today-empty">Only ${events}: say if you're coming, in your week.</p>`
      : '<p class="today-card today-empty inbox-clear">✓ You\'re all caught up. Nothing is waiting on you in any app.</p>'}`;
  box.querySelectorAll('[data-act]').forEach((x) => (x.onclick = () => act(x)));
  bindAgain(box);
  $('#inbox-more')?.addEventListener('click', () => {
    try { localStorage.setItem(INBOX_ALL, all ? '0' : '1'); } catch {}
    drawInbox();
    $('#inbox-more')?.focus();
  });
}

/** Who is waiting to be accepted into the team (040), for anyone who can accept them. */

let canTick = null;            // who can be ticked, to accept several at once (shared/accept-several.js)
let ticked = new Set();        // nobody to start with
let notAccepted = '';          // who "Accept 4" didn't work for, and why (kept while the page is drawn again)
let putIn = null, places_ = [];   // the subsystem they go in, and the ones to choose from

async function loadWaiting() {
  waiting = [];
  ticked = new Set();
  canTick = putIn = null;
  notAccepted = '';
  if (!me.user || me.guest || !me.perms.has('people.accept')) return;
  // 043 adds whether they confirmed their email; before 043 only waiting_guests exists.
  let { data, error } = await sb.rpc('waiting_people', {});
  if (error && /waiting_people|function|schema cache/i.test(error.message || '')) ({ data, error } = await sb.rpc('waiting_guests', {}));
  if (!error && Array.isArray(data)) waiting = data;
  if (!waiting.length) return;
  [canTick, places_] = await Promise.all([tickable(sb), loadPlaces()]);
}

/** The subsystems this person may put others in: all of them, or those of their own divisions (person_org_may_edit). */
async function loadPlaces() {
  const all = me.perms.has('users.manage');
  if (!all && !me.perms.has('people.subsystems')) return [];
  const [divs, subs, mine] = await Promise.all([
    sb.from('org_divisions').select('id, name, archived_at').order('sort').order('name'),
    sb.from('org_subsystems').select('id, division_id, name, archived_at').order('sort').order('name'),
    sb.from('person_org').select('division_id').eq('user_id', me.user.id),
  ]).catch(() => [{}, {}, {}]);
  const list = placeOptions(divs.data || [], subs.data || [], all ? 'all' : new Set((mine.data || []).map((r) => r.division_id)));
  return list.length > 1 ? list : [];
}

const tickedPeople = () => waiting.filter((w) => ticked.has(w.id));
const acceptBar = () => barHTML({ people: tickedPeople(), place: putIn, mayPlace: places_.length > 0 });
function drawAcceptBar() {
  const box = $('#accept-bar');
  if (box) box.innerHTML = acceptBar();
}

async function pickPlace(btn) {
  const { openPicker } = await import('../orders/js/views/projects/pick.js');
  const v = await openPicker(btn, { label: 'Put them in', options: places_, value: putIn?.value || '', search: true, placeholder: 'Type a subsystem' });
  if (v === undefined) return;
  putIn = v ? places_.find((o) => o.value === v) : null;
  drawAcceptBar();
  $('[data-accept-place]')?.focus();
}

async function acceptTicked(btn) {
  const people = tickedPeople();
  document.querySelectorAll('#waiting button, #waiting input').forEach((x) => (x.disabled = true));
  const done = await acceptSeveral(sb, people, putIn, (n) => (btn.textContent = `Accepting ${n} of ${people.length}…`));
  const { said, problems } = acceptedWords(done, putIn, (e) => e?.message || "It didn't save. Try again.");
  waiting = waiting.filter((w) => !done.accepted.includes(w));
  ticked = new Set(done.failed.map((f) => f.person.id));   // who didn't work out stays ticked
  notAccepted = waiting.length ? problems.join(' ') : '';
  drawWaiting();
  loadInbox().then(draw);
  const note = $('#waiting-done');
  note.textContent = waiting.length ? said : [said, ...problems].join(' ');   // the list is gone when everybody was accepted
  note.hidden = !note.textContent;
}

function drawWaiting() {
  const box = $('#waiting');
  box.hidden = editing || !waiting.length;
  if (box.hidden) return (box.innerHTML = '');
  const ago = (d) => {
    const days = Math.floor((Date.now() - new Date(d)) / 864e5);
    return days < 1 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  };
  const several = waiting.some((w) => canTick?.get(w.id) === true);
  const tag = several ? 'label' : 'span';
  box.innerHTML = `<h2 class="section-title">Waiting to join the team (${waiting.length})</h2>
    <p class="muted small">They signed up for one.solar. Until someone accepts them they only see the public tools.
      Only accept people you know are on Solar Gators.</p>
    <ul class="waiting-list">${waiting.map((w) => `<li data-guest="${esc(w.id)}">
      <${tag} class="waiting-who">${several ? tickHTML(w, canTick.get(w.id), ticked.has(w.id)) : ''}<span><strong>${esc(w.full_name || w.email)}</strong>${w.full_name ? ` <span class="muted">${esc(w.email)}</span>` : ''}
        <span class="muted small">· signed up ${ago(w.created_at)}</span></span></${tag}>
      <span class="waiting-actions">${canTick?.get(w.id) === 'removed' ? '<span class="field-tag" title="Ask someone who manages people before you accept them">Was removed before</span>' : ''}${w.email_confirmed === false
        ? `<span class="field-tag" title="They need to click the link in the email one.solar sent them before they can be accepted">Email not confirmed yet</span>
          <button type="button" class="btn btn-sm btn-ghost" data-resend="${esc(w.id)}" title="Send the confirm-your-email message again (it may be in their Junk folder)">Resend email</button>`
        : `<button type="button" class="btn btn-sm" data-accept="${esc(w.id)}">Accept as Member</button>`}
      ${'email_confirmed' in w ? `<button type="button" class="btn btn-sm btn-ghost danger-link" data-decline="${esc(w.id)}">Not on the team…</button>` : ''}</span></li>`).join('')}</ul>
    ${several ? `<div id="accept-bar">${acceptBar()}</div>` : ''}
    <p class="alert alert-error" id="waiting-error" role="alert"${notAccepted ? '' : ' hidden'}>${esc(notAccepted)}</p>`;
}

async function accept(btn) {
  const w = waiting.find((x) => x.id === btn.dataset.accept);
  if (!w) return;
  notAccepted = '';
  btn.disabled = true;
  btn.textContent = 'Accepting…';
  const { error } = await sb.rpc('accept_member', { p_user: w.id });
  if (error) {
    btn.disabled = false;
    btn.textContent = 'Accept as Member';
    const e = $('#waiting-error');
    e.textContent = error.message;
    e.hidden = false;
    return;
  }
  waiting = waiting.filter((x) => x !== w);
  drawWaiting();
  loadInbox().then(draw);   // its line in "Waiting on you" (102)
  const note = $('#waiting-done');
  note.hidden = true;
  if (await askWhere(sb, w, { options: places_, pick: async (...a) => (await import('../orders/js/views/projects/pick.js')).openPicker(...a) })) return;
  note.textContent = `${w.full_name || w.email} is on the team now, as a Member. Give them other roles in People if they need them.`;
  note.hidden = false;
}

/**
 * Send someone's confirm-your-email message again (Supabase sends it, like the first one; it isn't in the
 * one.solar delivery log). The new link replaces the old one, and it opens the sign-in page's
 * "Confirm my email" button, so Outlook's link scanner can't use it up.
 */
async function resendConfirm(btn) {
  const w = waiting.find((x) => x.id === btn.dataset.resend);
  if (!w?.email) return;
  btn.disabled = true;
  btn.textContent = 'Sending…';
  const { error } = await sb.auth.resend({ type: 'signup', email: w.email, options: { emailRedirectTo: appUrl('orders/') } })
    .catch((e) => ({ error: e }));
  if (error) {
    btn.disabled = false;
    btn.textContent = 'Resend email';
    const e = $('#waiting-error');
    e.textContent = /rate|seconds|too many/i.test(error.message || '')
      ? `Couldn't send it yet: ${error.message} Try again in a minute.`
      : error.message;
    e.hidden = false;
    return;
  }
  btn.textContent = 'Sent ✓';
  const done = $('#waiting-done');
  done.textContent = `Sent ${w.full_name || w.email} a new confirm-your-email message. Only the newest one works; tell them to check Junk if it doesn't show up.`;
  done.hidden = false;
}

/** 043: turn away someone who isn't on Solar Gators (their account is deleted; a new sign-up is flagged). */
async function decline(btn) {
  const w = waiting.find((x) => x.id === btn.dataset.decline);
  if (!w) return;
  const who = w.full_name || w.email;
  const note = await askText({ title: `Turn away ${who}?`, text: 'Their account is deleted. If they sign up again, People flags it.', label: 'Why (optional; only people who manage people see it)', ok: 'Turn away', required: false, danger: true });
  if (note === null) return;
  btn.disabled = true;
  const { error } = await sb.rpc('decline_guest', { p_user: w.id, p_note: note });
  if (error) {
    btn.disabled = false;
    const e = $('#waiting-error');
    e.textContent = error.message;
    e.hidden = false;
    return;
  }
  waiting = waiting.filter((x) => x !== w);
  drawWaiting();
  loadInbox().then(draw);   // its line in "Waiting on you" (102)
  const done = $('#waiting-done');
  done.textContent = `${who} was turned away.`;
  done.hidden = false;
}

const canCustomize = () => me.perms.has('site.customize');

// ---- The cards: apps.js + the admins' changes ------------------------------------------------

const isExternal = (href) => /^https?:/i.test(href);
const newId = (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

/** Every card, with the admins' changes applied, in order. */
function cardsOf(s) {
  const links = (s.links || [])
    .filter((l) => l && l.id && safeHref(l.href))
    .map((l) => ({ id: l.id, name: l.name || 'Link', blurb: l.blurb || '', href: l.href, icon: l.icon || '🔗', access: 'public', section: 'links', added: true }));
  const all = [...APPS, ...links].map((a) => {
    const o = s.cards?.[a.id] || {};
    return { ...a, name: o.name || a.name, blurb: o.blurb ?? a.blurb, icon: o.icon || a.icon, section: o.section || a.section || 'apps', base: a };
  });
  const order = s.order || [];
  const rank = (id) => (order.includes(id) ? order.indexOf(id) : 1000 + all.findIndex((a) => a.id === id));
  return all.sort((a, b) => rank(a.id) - rank(b.id));
}

/** The sections, in order; any a card uses that isn't listed comes last. */
function sectionsOf(s, cards) {
  const list = (s.sections?.length ? s.sections : SECTIONS).map((x) => ({ ...x }));
  for (const c of cards) if (!list.some((x) => x.id === c.section)) list.push({ id: c.section, name: SECTIONS.find((x) => x.id === c.section)?.name || 'More' });
  return list;
}

// A Guest (040) counts as signed out here: they only get the public cards.
const onTeam = () => !!me.user && !me.guest;
const allowed = (access = 'public') =>
  access === 'public' || (onTeam() && (access === 'signedIn' || (Array.isArray(access) && access.some((p) => me.perms.has(p)))));
const choiceOf = (s, id) => s.cards?.[id] || {};
/** Whether this person sees the card: the admins' choice, or else the app list's own rule. */
function sees(card, s = settings) {
  const c = choiceOf(s, card.id);
  if (c.show === 'hidden') return false;
  if (c.show === 'everyone') return true;
  if (c.show === 'signedIn') return onTeam();
  if (c.show === 'roles') return onTeam() && (c.roles || []).some((r) => me.roles.includes(r));
  return allowed(card.access);
}

const PERM_WORDS = {
  'sponsors.view': 'see Sponsors', 'sponsors.edit': 'edit Sponsors', 'finances.view': 'see Finances', 'finances.edit': 'edit Finances',
  'request.review': 'review requests', 'request.order': 'order requests', 'evals.view': 'see evaluations', 'evals.write': 'write evaluations',
  'users.manage': 'manage people', 'settings.edit': 'edit settings', 'site.customize': 'customize the site', 'seasons.manage': 'manage seasons', 'workflow.edit': 'edit approval rules', 'site.admin': 'run one.solar',
  'inventory.view': 'see Inventory', 'inventory.use': 'use parts', 'inventory.receive': 'receive stock', 'inventory.count': 'count stock', 'inventory.manage': 'manage Inventory',
  'projects.view': 'see Workbench', 'projects.create': 'create projects', 'projects.manage': 'manage all projects',
  'events.create': 'create events', 'events.attendance': 'see attendance',
};
const defaultWords = (access = 'public') =>
  access === 'public' ? 'everyone' : access === 'signedIn' ? 'anyone signed in' : `people who can ${access.map((p) => PERM_WORDS[p] || p).join(' or ')}`;
/** Who sees a card, in a few words (shown on each card while editing). */
function whoWords(card, s) {
  const c = choiceOf(s, card.id);
  if (c.show === 'hidden') return 'Hidden from everyone';
  if (c.show === 'everyone') return 'Everyone';
  if (c.show === 'signedIn') return 'Anyone signed in';
  if (c.show === 'roles') return `Only ${(c.roles || []).map((r) => positions.find((p) => p.key === r)?.label || r).join(', ')}`;
  return `Who sees it: ${defaultWords(card.access)}`;
}

// ---- Favourites (★, in this browser) ------------------------------------------------------------

const FAV_KEY = 'onesolar:favorites';
let favs = (() => {
  try { return JSON.parse(localStorage.getItem(FAV_KEY)) || []; } catch { return []; }
})();
function toggleFav(id) {
  favs = favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id];
  try { localStorage.setItem(FAV_KEY, JSON.stringify(favs)); } catch {}
  draw();
  $(`[data-fav="${CSS.escape(id)}"]`)?.focus();
}

// ---- Drawing ----------------------------------------------------------------------------------

function greeting() {
  const h = new Date().getHours();
  const part = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return me.user ? `${part}, ${esc(me.name.split(' ')[0])}` : 'Welcome to one.solar';
}

function cardHTML(a, { edit = false, s = settings } = {}) {
  const href = safeHref(a.href) || '#';
  const ext = isExternal(href);
  const links = edit ? [] : (a.links || []).filter((l) => allowed(l.access || a.access));
  const fav = favs.includes(a.id);
  const inner = `<span class="app-icon" aria-hidden="true">${esc(a.icon)}</span>
    <span class="app-text">
      <span class="app-name">${esc(a.name)}${ext ? ' <span class="app-ext" title="Opens in a new tab">↗</span>' : ''}</span>
      <span class="app-blurb">${esc(a.blurb)}</span>
      ${a.note && !edit ? `<span class="app-note">${esc(a.note)}</span>` : ''}
      ${edit ? `<span class="app-who">${esc(whoWords(a, s))}</span>` : ''}
    </span>`;
  if (edit) {
    const hidden = choiceOf(s, a.id).show === 'hidden';
    return `<article class="app-card is-editing${hidden ? ' is-hidden' : ''}" draggable="true" data-card="${esc(a.id)}">
      <div class="app-main"><span class="drag-handle" aria-hidden="true" title="Drag to move">⠿</span>${inner}</div>
      <div class="card-tools">
        <button type="button" class="btn btn-sm" data-edit-card="${esc(a.id)}">✎ Edit</button>
        <span class="spacer"></span>
        <button type="button" class="btn btn-sm btn-ghost" data-move="-1" data-id="${esc(a.id)}" aria-label="Move ${esc(a.name)} earlier" title="Move earlier">↑</button>
        <button type="button" class="btn btn-sm btn-ghost" data-move="1" data-id="${esc(a.id)}" aria-label="Move ${esc(a.name)} later" title="Move later">↓</button>
      </div>
    </article>`;
  }
  return `<article class="app-card app-${esc(a.id)}" data-card="${esc(a.id)}">
    <a class="app-main" href="${esc(ext ? href : appUrl(href))}"${ext ? ' target="_blank" rel="noopener"' : ''}>${inner}</a>
    <button type="button" class="fav${fav ? ' on' : ''}" data-fav="${esc(a.id)}" aria-pressed="${fav}"
      aria-label="Favorite ${esc(a.name)}" title="${fav ? 'Remove from your favorites' : 'Add to your favorites (they go to the top)'}">${fav ? '★' : '☆'}</button>
    ${links.length ? `<nav class="app-links" aria-label="${esc(a.name)} shortcuts">${links.map((l) => `<a href="${esc(appUrl(l.href))}">${esc(l.label)}</a>`).join('')}</nav>` : ''}
  </article>`;
}

function draw() {
  drawAnnouncement();
  renderAccount($('#account'), { user: me.user, name: me.name, role: me.roleLabel, ai: !me.guest, onSignOut: signOut });
  // Signed in: the one.solar sidebar (shared/frame.js), with this page as "Today".
  if (!me.user) setAccess(null);
  if (!me.user) window.osBootDone?.(me.failed ? undefined : false);
  if (me.user) mountFrame({ app: 'today', account: $('#account'), can: (p) => me.perms?.has(p), member: !me.guest, trips: openTrips, mine: { db: sb, uid: me.user.id } });
  if (inbox) setInboxCount(waitingCount());
  $('#hello').innerHTML = greeting();
  // Today: the date and how much is waiting, under the greeting (team members).
  $('#lede').innerHTML = me.alum === 'alum' && me.former
    ? `Welcome back! As a Solar Gators alum, your place is the <a href="${esc(appUrl('sgaa/'))}">Alumni page</a>: what the team needs, how to help, updates and events.`
    : me.alum === 'pending'
    ? `Your alumni account is waiting for approval. You don't have to wait to help: the <a href="${esc(appUrl('sgaa/'))}">Alumni page</a> shows what the team needs.`
    : esc(me.former
    ? "Your one.solar access has ended: you're listed as a former member. If that's a mistake, ask an Admin. The public tools are below."
    : me.guest
    ? "You're signed up! Someone on the team needs to accept you before you can use the team's apps. Ask your Chief Engineer or anyone on the e-board. Until then, here are the public tools."
    : me.user && inbox
    ? dayLine()
    : me.failed || inboxFailed
    ? `${dayLine()} · part of this page couldn't load`
    : me.user
    ? 'Everything Solar Gators, in one place. Pick an app.'
    : 'Solar Gators\' team apps, in one place. Sign in with your one.solar account to see everything you have access to.');
  $('#edit-open').hidden = !canCustomize() || settingsFailed || editing;
  document.body.classList.toggle('editing-home', editing);
  drawWaiting();
  drawInbox();
  drawToday();
  drawTrip();
  if (editing) return drawEditing();
  drawWelcome();
  drawSeasonWelcome();

  const cards = cardsOf(settings);
  const shown = cards.filter((c) => sees(c));
  if (!me.failed && !settingsFailed) rememberApps(shown.map((c) => ({ ...c, href: safeHref(c.href) })), favs, sectionsOf(settings, cards),
    cards.filter((c) => !sees(c) && allowed(c.access)).map((c) => c.id), notShown(cards, settings, sees)); // for the sidebar and the app switcher in every app's top bar
  if (onTeam()) return drawAppRow(cards, shown);

  const favCards = shown.filter((c) => favs.includes(c.id)).sort((a, b) => favs.indexOf(a.id) - favs.indexOf(b.id));
  const groups = [
    ...(favCards.length ? [{ id: 'favorites', name: '★ Your favorites', cards: favCards }] : []),
    ...sectionsOf(settings, cards).map((x) => ({ ...x, cards: shown.filter((c) => c.section === x.id && !favs.includes(c.id)) })),
  ].filter((g) => g.cards.length);
  const titled = groups.length > 1;
  $('#apps').innerHTML = groups.length
    ? groups.map((g) => `<section class="app-section" aria-label="${esc(g.name)}">
        ${titled ? `<h2 class="section-title">${esc(g.name)}</h2>` : ''}
        <div class="apps">${g.cards.map((c) => cardHTML(c)).join('')}</div>
      </section>`).join('')
    : `<p class="muted">No apps to show${me.user ? ' for your role yet' : ''}.</p>`;

  const locked = cards.filter((c) => !sees(c) && choiceOf(settings, c.id).show !== 'hidden');
  const forAll = locked.filter((c) => {
    const show = choiceOf(settings, c.id).show || 'default';
    return show === 'signedIn' || (show === 'default' && c.access === 'signedIn');
  });
  $('#more').innerHTML = !me.user && !me.failed && locked.length
    ? `<p class="muted"><a class="link-btn" href="${esc(signInUrl())}">Sign in</a> for ${forAll.length ? `${forAll.map((c) => esc(c.name)).join(', ')}, and ` : ''}the apps your role can use.</p>`
    : '';
}

/** Someone on the team knows the apps: one row of small buttons, their favorites first, then in the order of the sections. */
function drawAppRow(cards, shown) {
  const place = sectionsOf(settings, cards).map((x) => x.id);
  const at = (c) => (favs.includes(c.id) ? favs.indexOf(c.id) - 1000 : place.indexOf(c.section));
  const row = [...shown].sort((a, b) => at(a) - at(b));
  $('#more').innerHTML = '';
  $('#apps').innerHTML = row.length ? `<h2 class="today-card-head">Apps</h2><ul class="app-row">${row.map((a) => {
    const href = safeHref(a.href) || '#';
    const ext = isExternal(href);
    const fav = favs.includes(a.id);
    return `<li class="app-chip${fav ? ' is-fav' : ''}"><a href="${esc(ext ? href : appUrl(href))}" title="${esc([a.blurb, a.note].filter(Boolean).join(' '))}"${ext ? ' target="_blank" rel="noopener"' : ''}>${appIcon(a)}<span class="app-chip-name">${esc(a.name)}${ext ? ' <span class="app-ext" title="Opens in a new tab">↗</span>' : ''}</span></a><button type="button" class="fav${fav ? ' on' : ''}" data-fav="${esc(a.id)}" aria-pressed="${fav}"
      aria-label="Favorite ${esc(a.name)}" title="${fav ? 'Remove from your favorites' : 'Add to your favorites (they go first)'}">${fav ? '★' : '☆'}</button></li>`;
  }).join('')}</ul>` : '<p class="muted">No apps to show for your role yet.</p>';
}

// ---- "You're in" (U-1, 118): once, for someone newly on the team: which subsystem, then who and what to start with ----

const WELCOME_DAYS = 45; // people who joined longer ago than this were on the team before this card existed
const welcomeKey = () => `onesolar:welcomed:${me.user?.id}`;
const notSureKey = () => `onesolar:subsystem-not-sure:${me.user?.id}`;
function welcomed() {
  try { return !!localStorage.getItem(welcomeKey()); } catch { return true; } // no storage: don't nag
}
const newHere = () => !!me.user && !me.guest && !!me.joinedAt && Date.now() - new Date(me.joinedAt).getTime() < WELCOME_DAYS * 864e5 && !welcomed();
function notSure() {
  try { return !!localStorage.getItem(notSureKey()); } catch { return false; }
}
let firstWeek = null;   // my_first_week(): null when this card isn't due (or the database is older than 118)
async function loadFirstWeek() {
  firstWeek = null;
  if (!newHere()) return;
  const { data, error } = await sb.rpc('my_first_week', {});
  if (!error && data) firstWeek = data;
}
/** Still to answer: the card is a question, and nothing else on the page should say "all done". */
const askingSubsystem = () => newHere() && !!firstWeek?.ask && !!firstWeek.subsystems.length && !notSure();
const andList = (names) => names.map((n) => `<strong>${esc(n)}</strong>`).join(' and ');

function drawWelcome() {
  const box = $('#welcome');
  box.hidden = !newHere();
  if (box.hidden) return;
  const first = esc(me.name.split(' ')[0] || '');
  const hi = first ? `, ${first}` : '';
  if (askingSubsystem()) {
    const twice = (s) => firstWeek.subsystems.filter((x) => x.name === s.name).length > 1;
    box.innerHTML = `<div class="welcome-head"><h2>You're in${hi}! Which subsystem are you in?</h2></div>
      <div class="welcome-pick" role="group" aria-label="Your subsystem">
        ${firstWeek.subsystems.map((s) => `<button type="button" class="btn" data-my-sub="${esc(s.id)}" title="${esc(s.division)}">${esc(s.name)}${twice(s) ? ` (${esc(s.division)})` : ''}</button>`).join('')}
        <button type="button" class="btn btn-ghost" id="welcome-not-sure">Not sure yet</button></div>
      <p class="muted small">You can then work in its Workbench Space, and you're invited to its events. Change it any time in My account.</p>
      <p class="alert alert-error" id="welcome-error" role="alert" hidden></p>`;
    box.querySelectorAll('[data-my-sub]').forEach((b) => (b.onclick = () => pickSubsystem(b)));
    $('#welcome-not-sure').onclick = () => {
      try { localStorage.setItem(notSureKey(), '1'); } catch { firstWeek.subsystems = []; }
      draw();
      $('#welcome-done').focus();
    };
    return;
  }
  const places = firstWeek?.places || [];
  const next = firstWeek?.next;
  const chiefs = (firstWeek?.chiefs || []).slice(0, 3);
  const space = (p) => (p.space ? `<li>Its work is in the <a href="${esc(appUrl(`projects/#/projects/p/${encodeURIComponent(p.space.key)}/list${p.space.unowned ? '?show=noowner' : ''}`))}">${esc(p.space.name)} Space</a>${p.space.unowned
    ? `: ${p.space.unowned} item${p.space.unowned === 1 ? ' has' : 's have'} no owner yet. Ask which one suits you.` : '.'}</li>` : '');
  box.innerHTML = `<div class="welcome-head"><h2>${places.length ? `You're in ${places.map((p) => esc(p.name)).join(' and ')}${hi}!` : `You're in${hi}!`}</h2>
      <button type="button" class="btn btn-sm btn-ghost" id="welcome-done">Got it</button></div>
    <ul class="welcome-next">
      ${places.map((p) => `${p.leads.length ? `<li>${andList(p.leads)} lead${p.leads.length === 1 ? 's' : ''} ${esc(p.name)}. Say hello, and ask what needs doing.</li>` : ''}${space(p)}`).join('')}
      ${firstWeek && !places.length ? `<li>No subsystem yet? Ask at the next meeting${chiefs.length ? `, or message a Chief Engineer: ${esc(chiefs.join(', '))}` : ''}. ${firstWeek.ask
        ? '<button type="button" class="link-btn" id="welcome-pick-now">Pick one now</button>' : 'They add you to it.'}</li>` : ''}
      ${next ? `<li>Next event: <a href="${esc(appUrl(safeHref(next.href) || 'events/'))}">${esc(next.title)}</a>, ${esc(whenDated(next.starts_at))}${next.location ? `, ${esc(next.location)}` : ''}.${next.going ? '' : ' Open it to say if you\'re coming.'}</li>` : ''}
      <li><a href="${esc(appUrl('help/'))}">Your first week</a> has the rest. <a href="${esc(appUrl('account/'))}">My account</a> is where you change your subsystem and choose your messages.</li>
      <li>Something looks broken? Use <strong>Report a problem</strong>, at the end of the list behind the orange button at the top (<strong>+ Create</strong>, <strong>+ New</strong>, or the arrow beside it).</li>
    </ul>`;
  $('#welcome-pick-now')?.addEventListener('click', () => {
    try { localStorage.removeItem(notSureKey()); } catch {}
    draw();
    $('[data-my-sub]')?.focus();
  });
  $('#welcome-done').onclick = () => {
    try { localStorage.setItem(welcomeKey(), new Date().toISOString()); } catch {}
    box.hidden = true;
  };
}

/** One press saves it (the same setting as My account), and Today follows: its events, its lead, its Space. */
async function pickSubsystem(btn) {
  const all = document.querySelectorAll('#welcome button');
  all.forEach((b) => (b.disabled = true));
  const { error } = await sb.rpc('set_person_org', { p_user: me.user.id, p_items: [{ subsystem_id: btn.dataset.mySub, main: true }] })
    .catch((e) => ({ error: e }));
  if (error) {
    all.forEach((b) => (b.disabled = false));
    const e = $('#welcome-error');
    e.textContent = `That didn't save: ${error.message}`;
    e.hidden = false;
    return;
  }
  await Promise.all([loadFirstWeek(), loadToday(), loadInbox()]);
  draw();
  $('#welcome-done')?.focus();
}

// ---- A new season's welcome (107): your subsystem, who leads it, what you still have open ---------

let seasonHello = null;
const seasonKey = () => `onesolar:season-seen:${me.user?.id}`;
function seenSeason() {
  try { return localStorage.getItem(seasonKey()); } catch { return today?.season; } // no storage: don't nag
}
function sawSeason(season) {
  try { localStorage.setItem(seasonKey(), season); } catch {}
}
function drawSeasonWelcome() {
  const box = $('#welcome');
  if (!seasonHello || !me.user || me.guest || !box.hidden) return;   // "You're in" comes first
  const { season, places, open } = seasonHello;
  const led = (p) => (p.leads.length ? `, led by <strong>${p.leads.map(esc).join(' and ')}</strong>` : '');
  box.hidden = false;
  box.innerHTML = `<div class="welcome-head"><h2>Welcome to ${esc(season)}${me.name ? `, ${esc(me.name.split(' ')[0])}` : ''}!</h2>
      <button type="button" class="btn btn-sm btn-ghost" id="welcome-done">Got it</button></div>
    <ul class="welcome-next">
      ${places.length ? places.map((p) => `<li>You're in <strong>${esc(p.name)}</strong>${led(p)}.</li>`).join('') : "<li>You aren't in a subsystem yet. Ask a Chief Engineer to add you to one.</li>"}
      <li>${open ? `You still have <a href="${esc(appUrl('projects/#/projects'))}">${open} open item${open === 1 ? '' : 's'}</a> in Workbench from last season.` : 'You have no open work from last season.'}</li>
    </ul>`;
  $('#welcome-done').onclick = () => {
    sawSeason(season);
    seasonHello = null;
    box.hidden = true;
  };
}

// ---- Editing the home screen (admins) ---------------------------------------------------------

function drawEditing() {
  const cards = cardsOf(draft);
  const sections = sectionsOf(draft, cards);
  $('#more').innerHTML = '';
  $('#apps').innerHTML = `<div class="edit-bar card" role="region" aria-label="Editing the home screen">
      <div class="edit-intro"><strong>Editing the home screen</strong>
        <div class="muted small">Drag cards to move them, within or between sections (or use ↑ ↓). ✎ Edit a card to rename it,
        change its icon or choose who sees it. Everyone sees your changes once you save.</div>
        <div class="small edit-banner">A message for everyone? <a href="${esc(appUrl('admin/#/admin/text'))}">Banner &amp; messages</a></div></div>
      <div class="edit-actions">
        <button type="button" class="btn btn-sm" id="add-link">+ Add a link</button>
        <button type="button" class="btn btn-sm" id="add-section">+ Add a section</button>
        <span class="spacer"></span>
        <button type="button" class="btn btn-sm btn-ghost" id="edit-cancel">Cancel</button>
        <button type="button" class="btn btn-sm btn-primary" id="edit-save">Save changes</button>
      </div>
      <p class="alert alert-error" id="edit-error" role="alert" hidden></p>
    </div>
    ${sections.map((x, i) => {
      const inIt = cards.filter((c) => c.section === x.id);
      return `<section class="app-section is-editing" data-section="${esc(x.id)}">
        <div class="section-edit">
          <input type="text" class="section-name" value="${esc(x.name)}" data-section-name="${esc(x.id)}" maxlength="40" aria-label="Section name">
          <button type="button" class="btn btn-sm btn-ghost" data-move-section="-1" data-id="${esc(x.id)}" ${i === 0 ? 'disabled' : ''} title="Move this section up" aria-label="Move ${esc(x.name)} up">↑</button>
          <button type="button" class="btn btn-sm btn-ghost" data-move-section="1" data-id="${esc(x.id)}" ${i === sections.length - 1 ? 'disabled' : ''} title="Move this section down" aria-label="Move ${esc(x.name)} down">↓</button>
          ${inIt.length ? '' : `<button type="button" class="btn btn-sm btn-ghost" data-remove-section="${esc(x.id)}">Remove section</button>`}
        </div>
        <div class="apps drop-zone" data-drop-section="${esc(x.id)}">
          ${inIt.map((c) => cardHTML(c, { edit: true, s: draft })).join('') || '<p class="muted small drop-hint">Empty: drag a card here, or remove the section.</p>'}
        </div>
      </section>`;
    }).join('')}`;
}

/** Card order as a list of ids, section by section (so moving between sections keeps its place). */
function orderedIds() {
  const cards = cardsOf(draft);
  return sectionsOf(draft, cards).flatMap((x) => cards.filter((c) => c.section === x.id).map((c) => c.id));
}
const override = (id) => (draft.cards[id] ||= {});

function moveCard(id, { before = null, section = null, step = 0 } = {}) {
  const cards = cardsOf(draft);
  const card = cards.find((c) => c.id === id);
  const sectionOf = (x) => (x === id ? card.section : cards.find((c) => c.id === x).section);
  let ids = orderedIds();
  if (step) {
    // Up / down within its section; past either end it moves into the neighbouring section.
    const same = ids.filter((x) => sectionOf(x) === card.section);
    const at = same.indexOf(id) + step;
    if (at >= 0 && at < same.length) {
      const i = ids.indexOf(id), j = ids.indexOf(same[at]);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    } else {
      const secs = sectionsOf(draft, cards).map((x) => x.id);
      const next = secs[secs.indexOf(card.section) + step];
      if (!next) return;
      override(id).section = next;
      ids = ids.filter((x) => x !== id);
      const inNext = ids.filter((x) => sectionOf(x) === next);
      // Going up: last in the section above. Going down: first in the section below.
      const pos = step < 0
        ? (inNext.length ? ids.indexOf(inNext[inNext.length - 1]) + 1 : ids.length)
        : (inNext.length ? ids.indexOf(inNext[0]) : ids.length);
      ids.splice(pos, 0, id);
    }
  } else {
    if (section) override(id).section = section;
    ids = ids.filter((x) => x !== id);
    ids.splice(before ? ids.indexOf(before) : ids.length, 0, id);
  }
  draft.order = ids;
  drawEditing();
  if (step) $(`[data-card="${CSS.escape(id)}"] [data-move="${step}"]`)?.focus();
}

function startEditing() {
  draft = structuredClone({ cards: {}, links: [], order: [], ...settings });
  draft.sections = sectionsOf(draft, cardsOf(draft));
  draftStart = JSON.stringify(cleaned());
  editing = true;
  draw();
}
function stopEditing() {
  editing = false;
  draft = null;
  draw();
}
const unsaved = () => editing && JSON.stringify(cleaned()) !== draftStart;

/** Keep only what differs from the defaults, so later apps.js changes still show through. */
function cleaned() {
  const cards = {};
  const all = cardsOf(draft);
  for (const [id, o] of Object.entries(draft.cards || {})) {
    const card = all.find((c) => c.id === id);
    if (!card) continue;
    const base = card.base;
    const c = {};
    if (o.show && o.show !== 'default') c.show = o.show;
    if (c.show === 'roles') c.roles = o.roles || [];
    if (!card.added) {
      if (o.name && o.name !== base.name) c.name = o.name;
      if (o.blurb !== undefined && o.blurb !== base.blurb) c.blurb = o.blurb;
      if (o.icon && o.icon !== base.icon) c.icon = o.icon;
    }
    if (o.section && o.section !== (base.section || 'apps')) c.section = o.section;
    if (Object.keys(c).length) cards[id] = c;
  }
  return {
    ...draft,
    cards,
    order: orderedIds(),
    sections: draft.sections.map((x) => ({ id: x.id, name: x.name.trim() || 'Untitled section' })),
  };
}

async function save(btn) {
  const err = $('#edit-error');
  const value = cleaned();
  btn.disabled = true;
  btn.textContent = 'Saving…';
  const { error } = await sb.rpc('update_settings', { p_key: 'onesolar', p_value: value });
  btn.disabled = false;
  btn.textContent = 'Save changes';
  if (error) {
    err.textContent = /Unknown settings key/.test(error.message) ? 'The database needs 029_onesolar.sql first (Supabase → SQL Editor).' : error.message;
    err.hidden = false;
    return;
  }
  settings = value;
  stopEditing();
}

// ---- The card dialog: add a link, or change a card ----------------------------------------------

const SHOW = [
  ['default', 'Default'],
  ['everyone', 'Everyone, even signed out'],
  ['signedIn', 'Anyone signed in'],
  ['roles', 'Only these roles…'],
  ['hidden', 'Hidden from everyone'],
];
const ICONS = ['🔗', '🌐', '📦', '💵', '🤝', '📝', '🔌', '🗺️', '⚙️', '📊', '📅', '📁', '🧰', '🔋', '☀️', '🏎️', '🛠️', '📣', '🎓', '💬'];

function openCardDialog(id) {
  const isNew = !id;
  const card = isNew
    ? { id: newId('link'), name: '', blurb: '', href: 'https://', icon: '🔗', access: 'public', section: 'links', added: true, base: {} }
    : cardsOf(draft).find((c) => c.id === id);
  const o = choiceOf(draft, card.id);
  const show = o.show || 'default';
  const sections = sectionsOf(draft, cardsOf(draft));
  if (isNew && !sections.some((x) => x.id === 'links')) card.section = sections[sections.length - 1]?.id || 'links';
  const dlg = document.createElement('dialog');
  dlg.className = 'card-dialog';
  dlg.setAttribute('aria-labelledby', 'cd-title');
  dlg.innerHTML = `<form novalidate>
    <h2 id="cd-title">${isNew ? 'Add a link' : `Edit ${esc(card.name)}`}</h2>
    ${isNew ? '<p class="muted small">A card for another site, a shared drive folder, or a new one.solar app (its folder, e.g. <code>parts/</code>).</p>' : ''}
    <div class="field"><label for="cd-name">Name</label><input id="cd-name" maxlength="40" value="${esc(card.name)}" required></div>
    <div class="field"><label for="cd-blurb">Description <span class="muted">(one line)</span></label><input id="cd-blurb" maxlength="140" value="${esc(card.blurb)}"></div>
    <div class="field"><label for="cd-href">Link</label>
      ${card.added ? `<input id="cd-href" value="${esc(card.href)}" placeholder="https://… or my-app/" spellcheck="false" inputmode="url">`
        : `<input id="cd-href" value="${esc(card.href)}" disabled><div class="hint">Built-in apps keep their address.</div>`}</div>
    <div class="field"><label for="cd-icon">Icon</label>
      <div class="icon-row"><input id="cd-icon" class="icon-input" maxlength="8" value="${esc(card.icon)}" aria-describedby="cd-icon-hint">
        <div class="icon-picks">${ICONS.map((i) => `<button type="button" class="icon-pick" data-icon="${i}" aria-label="Use ${i}">${i}</button>`).join('')}</div></div>
      <div class="hint" id="cd-icon-hint">Pick one, or type any emoji (Windows: Win + . · Mac: Ctrl + Cmd + Space).</div></div>
    <div class="field"><label for="cd-section">Section</label>
      <select id="cd-section">${sections.map((x) => `<option value="${esc(x.id)}" ${x.id === card.section ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="cd-show">Who sees it</label>
      <select id="cd-show">${SHOW.map(([k, l]) => `<option value="${k}" ${k === show ? 'selected' : ''}>${esc(k === 'default' ? `Default (${defaultWords(card.access)})` : l)}</option>`).join('')}</select>
      <div class="cd-roles" ${show === 'roles' ? '' : 'hidden'}>${positions.map((p) => `<label><input type="checkbox" value="${esc(p.key)}" ${(o.roles || []).includes(p.key) ? 'checked' : ''}> ${esc(p.label)}</label>`).join('')}</div>
      <div class="hint">This only tidies the home screen: each app's own permissions still decide what people can do in it.</div></div>
    <p class="alert alert-error" id="cd-error" role="alert" hidden></p>
    <div class="form-actions">
      ${card.added && !isNew ? '<button type="button" class="btn btn-danger" id="cd-delete">Delete link</button>' : ''}
      ${!card.added && Object.keys(o).length ? '<button type="button" class="btn btn-ghost" id="cd-reset">Back to default</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost" id="cd-cancel">Cancel</button>
      <button type="submit" class="btn btn-primary">${isNew ? 'Add link' : 'Done'}</button>
    </div>
  </form>`;
  document.body.append(dlg);
  const f = (sel) => $(sel, dlg);
  const close = () => (dlg.close(), dlg.remove());
  const after = () => {
    close();
    drawEditing();
    $(`[data-card="${CSS.escape(card.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  f('#cd-show').onchange = () => (f('.cd-roles').hidden = f('#cd-show').value !== 'roles');
  dlg.addEventListener('click', (e) => {
    const pick = e.target.closest('[data-icon]');
    if (pick) (f('#cd-icon').value = pick.dataset.icon, touched(dlg));
  });
  f('#cd-cancel').onclick = close;
  dlg.addEventListener('cancel', () => setTimeout(() => dlg.remove()));
  f('#cd-delete')?.addEventListener('click', async () => {
    if (!(await ask({ title: `Delete the ${card.name} link?`, text: "It's gone once you save.", ok: 'Delete link', danger: true }))) return;
    draft.links = draft.links.filter((l) => l.id !== card.id);
    delete draft.cards[card.id];
    draft.order = (draft.order || []).filter((x) => x !== card.id);
    close();
    drawEditing();
  });
  f('#cd-reset')?.addEventListener('click', () => {
    delete draft.cards[card.id];
    after();
  });
  f('form').onsubmit = (e) => {
    e.preventDefault();
    const err = f('#cd-error');
    const name = f('#cd-name').value.trim();
    const href = card.added ? safeHref(f('#cd-href').value) : card.href;
    const pick = f('#cd-show').value;
    const roles = [...dlg.querySelectorAll('.cd-roles input:checked')].map((i) => i.value);
    const problem = !name ? 'Give it a name.'
      : !href ? 'The link must start with https:// (another site), or be a folder of this site such as my-app/.'
      : pick === 'roles' && !roles.length ? 'Pick at least one role, or choose another option.' : '';
    if (problem) {
      err.textContent = problem;
      err.hidden = false;
      return;
    }
    const icon = f('#cd-icon').value.trim() || '🔗';
    const blurb = f('#cd-blurb').value.trim();
    const section = f('#cd-section').value;
    if (card.added) {
      const link = { id: card.id, name, href, icon, blurb };
      draft.links = isNew ? [...(draft.links || []), link] : draft.links.map((l) => (l.id === card.id ? link : l));
      draft.cards[card.id] = { show: pick, roles, section };
      if (isNew) draft.order = [...orderedIds().filter((x) => x !== card.id), card.id];
    } else {
      draft.cards[card.id] = { show: pick, roles, name, blurb, icon, section };
    }
    after();
  };
  dlg.showModal();
  f('#cd-name').focus();
}

// ---- Events -------------------------------------------------------------------------------------

async function loadPositions() {
  if (positions.length) return;
  const { data } = await sb.from('roles').select('key, label').order('sort');
  positions = data || [];
}

document.addEventListener('change', (e) => {
  const id = e.target.dataset?.tickPerson;
  if (!id) return;
  ticked[e.target.checked ? 'add' : 'delete'](id);
  drawAcceptBar();
});

document.addEventListener('click', async (e) => {
  const t = e.target;
  if (t.closest('[data-fav]')) return toggleFav(t.closest('[data-fav]').dataset.fav);
  if (t.closest('[data-accept-place]')) return pickPlace(t.closest('[data-accept-place]'));
  if (t.closest('[data-accept-all]')) return acceptTicked(t.closest('[data-accept-all]'));
  if (t.closest('[data-accept]')) return accept(t.closest('[data-accept]'));
  if (t.closest('[data-decline]')) return decline(t.closest('[data-decline]'));
  if (t.closest('[data-resend]')) return resendConfirm(t.closest('[data-resend]'));
  if (t.closest('#edit-open')) {
    await loadPositions();
    startEditing();
    return $('#apps').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  if (!editing || t.closest('dialog')) return;
  if (t.closest('#edit-cancel')) {
    if (unsaved() && !(await ask({ title: 'Throw away your changes to the home screen?', ok: 'Throw them away', cancel: 'Keep editing', danger: true }))) return;
    return stopEditing();
  }
  if (t.closest('#edit-save')) return save(t.closest('#edit-save'));
  if (t.closest('#add-link')) return openCardDialog(null);
  if (t.closest('[data-edit-card]')) return openCardDialog(t.closest('[data-edit-card]').dataset.editCard);
  if (t.closest('[data-move]')) {
    const b = t.closest('[data-move]');
    return moveCard(b.dataset.id, { step: Number(b.dataset.move) });
  }
  if (t.closest('#add-section')) {
    const id = newId('section');
    draft.sections.push({ id, name: 'New section' });
    drawEditing();
    const input = $(`[data-section-name="${id}"]`);
    input?.scrollIntoView({ block: 'center' });
    input?.focus();
    input?.select();
    return;
  }
  if (t.closest('[data-move-section]')) {
    const b = t.closest('[data-move-section]');
    const i = draft.sections.findIndex((x) => x.id === b.dataset.id);
    const j = i + Number(b.dataset.moveSection);
    if (j < 0 || j >= draft.sections.length) return;
    [draft.sections[i], draft.sections[j]] = [draft.sections[j], draft.sections[i]];
    drawEditing();
    return $(`[data-section="${CSS.escape(b.dataset.id)}"] [data-move-section="${b.dataset.moveSection}"]:not(:disabled)`)?.focus();
  }
  if (t.closest('[data-remove-section]')) {
    draft.sections = draft.sections.filter((x) => x.id !== t.closest('[data-remove-section]').dataset.removeSection);
    return drawEditing();
  }
});
document.addEventListener('input', (e) => {
  if (editing && e.target.dataset.sectionName) {
    const x = draft.sections.find((s) => s.id === e.target.dataset.sectionName);
    if (x) x.name = e.target.value;
  }
});
// Drag and drop while editing: drop on a card to go before it, or on a section's empty space to go last.
let dragging = null;
const clearMarks = () => document.querySelectorAll('.drop-before, .drop-into').forEach((el) => el.classList.remove('drop-before', 'drop-into'));
document.addEventListener('dragstart', (e) => {
  const card = e.target.closest?.('.app-card.is-editing');
  if (!card) return;
  dragging = card.dataset.card;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragging);
  requestAnimationFrame(() => card.classList.add('is-dragging'));
});
document.addEventListener('dragend', () => {
  dragging = null;
  clearMarks();
  document.querySelectorAll('.is-dragging').forEach((el) => el.classList.remove('is-dragging'));
});
document.addEventListener('dragover', (e) => {
  if (!dragging) return;
  const zone = e.target.closest?.('[data-drop-section]');
  if (!zone) return;
  e.preventDefault();
  clearMarks();
  const over = e.target.closest('.app-card.is-editing');
  if (over && over.dataset.card !== dragging) over.classList.add('drop-before');
  else if (!over) zone.classList.add('drop-into');
});
document.addEventListener('drop', (e) => {
  if (!dragging) return;
  const zone = e.target.closest?.('[data-drop-section]');
  if (!zone) return;
  e.preventDefault();
  const over = e.target.closest('.app-card.is-editing');
  const id = dragging;
  dragging = null;
  moveCard(id, { section: zone.dataset.dropSection, before: over && over.dataset.card !== id ? over.dataset.card : null });
});

// Leaving with unsaved changes asks first.
addEventListener('beforeunload', (e) => {
  if (unsaved()) e.preventDefault();
});

// ---- Sign out -----------------------------------------------------------------------------------

async function signOut() {
  await sb.auth.signOut();
  await loadMe();
  pageFor(me.user?.id);   // nobody's now: whoever signs in next, in any tab, may have it
  editing = false;
  draw();
}

const places = startPlaces();   // Back to Today returns to the same spot
try {
  await Promise.all([loadMe(), loadSettings()]);
} catch {
  // Database unreachable: still show the public apps.
}
draw();
places.shown();
window.addEventListener('hashchange', () => { places.heard(); places.shown(); });
if (location.hash === '#waiting') $('#waiting').scrollIntoView({ block: 'center' });   // from the Inbox (102)
// Admin → Home screen → "Open the home screen editor" comes here with ?edit.
if (new URLSearchParams(location.search).has('edit') && canCustomize() && !settingsFailed) {
  await loadPositions();
  startEditing();
}
// Signing in or out in another tab (e.g. Orders) updates this one. (Somebody else instead: person-lock.js locked it.)
window.addEventListener('storage', async (e) => {
  if (e.key && e.key.startsWith('sb-') && !isLocked()) {
    await loadMe();
    if (editing || isLocked()) return;
    draw();
    pageFor(me.user?.id);   // signed out: nobody's any more
  }
});
document.body.classList.add('ready');
showWayBack($('main'));   // back from a setting that was found with Ctrl/⌘ + K here
