/**
 * one.solar: push notifications on this phone or computer (189). Every app calls startPush once someone is signed in.
 *
 *   startPush(db, uid)      db: the Supabase client. Looks after a device that is on: a new address, or a new key
 *   pushHere()              { on, may, mine, devices, here, blocked, needs: '' | 'app' | 'browser' } for My account and the offer
 *   turnOnHere() / turnOffHere()   turnOnHere straight from a click: the browser asks the person, and an iPhone only after a tap
 *   offerPush(place, what)  asks once, at a moment it helps ("Get a reminder on this computer?"). Never on arrival
 *   forgetPush()            signing out: this browser isn't theirs any more (forget.js)
 *
 * sw.js shows the messages. What's in them, and who gets them, is decided in the database.
 */
import { appUrl } from './onesolar.js';
import { device, deviceName, installApp, installed, thisOne, unblock } from './install.js';

const KEPT = 'onesolar-push';   // localStorage: whose device this is, its address and when that was last looked at
const WANTED = 'onesolar-push-wanted';   // localStorage: who pressed Turn on while there was no key yet (the minutes after the update)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let db = null, uid = null, key = '';

const kept = () => { try { return JSON.parse(localStorage.getItem(KEPT)) || null; } catch { return null; } };
const keep = (v) => { try { if (v) localStorage.setItem(KEPT, JSON.stringify(v)); else localStorage.removeItem(KEPT); } catch { /* storage blocked */ } };
/**
 * sw.js can't read localStorage. It shows a message's words only when it's for this person. The full address: a short one would mean
 * another place in every app (account/who), and sw.js reads one (the same there).
 */
const WHO = appUrl('who');
async function tellWorker(who) {
  try {
    const c = await caches.open('onesolar-push');
    for (const old of await c.keys()) if (!who || old.url !== WHO) await c.delete(old);
    if (who) await c.put(WHO, new Response(who));
  } catch { /* no caches: sw.js says "sign in to see it" */ }
}
const call = async (name, args = {}) => {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.message || 'It didn\'t work. Try again.');
  return data;
};
export const supported = () => 'serviceWorker' in navigator && 'PushManager' in globalThis && 'Notification' in globalThis;
const registration = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('The page is still loading. Try again in a moment.')), 10_000))]);
const subscribed = async () => { try { return await (await navigator.serviceWorker.getRegistration(appUrl('')))?.pushManager?.getSubscription() || null; } catch { return null; } };
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const text = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function save(sub) {
  await call('push_add_device', { p_endpoint: sub.endpoint, p_p256dh: text(sub.getKey('p256dh')), p_auth: text(sub.getKey('auth')), p_name: deviceName() });
  keep({ who: uid, at: sub.endpoint, looked: Date.now() });
  wanted('');
  await tellWorker(uid);
}
async function subscribe() {
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  const theirs = sub?.options?.applicationServerKey;
  if (sub && theirs && text(theirs) !== key) { await sub.unsubscribe(); sub = null; }   // made for another key: it could never be reached
  return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
}

export function startPush(client, person) {
  db = client;
  uid = person || null;
  const k = kept();
  if (!k && uid && supported() && wanted() === uid) finishWanted();
  if (!k || !supported()) return;
  if (!uid) { tellWorker(''); return; }   // the session ran out: no more words on this screen until they sign in again
  if (k.who !== uid) { dropHere(); return; }   // a shared computer: the last person's messages stop here
  tellWorker(uid);
  // once a day: browsers change the address now and then, without telling the site; and the database hears the device is still used
  // (after 60 days of silence it's removed, and My account offers it again)
  if (Notification.permission === 'granted' && Date.now() - k.looked > 86_400_000) (async () => {
    const s = await call('push_state', { p_endpoint: k.at });
    if (!s.may || !s.key) return;
    key = s.key;
    if (!s.devices.some((d) => d.here)) { await dropHere(); return; }   // removed in My account on another device, or after 60 days
    const sub = await subscribe();
    if (sub.endpoint !== k.at) await call('push_remove_device', { p_endpoint: k.at });
    await save(sub);
  })().catch(() => {});
}
const wanted = (v) => { try { if (v === '') localStorage.removeItem(WANTED); else if (v) localStorage.setItem(WANTED, v); return localStorage.getItem(WANTED); } catch { return null; } };
/** They said yes before the sender had made its key: it turns on by itself once it has, on this page or the next one. */
async function finishWanted() {
  const who = uid;
  try {
    if (Notification.permission !== 'granted') { wanted(''); return; }
    key = (await call('push_state', { p_endpoint: '' })).key || '';
    if (key && uid === who && wanted() === who && !kept()) await save(await subscribe());
  } catch { /* My account still has Turn on */ }
  if (!key && uid === who && wanted() === who) setTimeout(finishWanted, 300_000);
}
/** The sender makes its key when it runs: ask it to, without waiting long. One from before the update just sends what waits. */
const askForKey = async () => {
  try { await Promise.race([db.functions.invoke('send-notifications', { body: {} }), new Promise((ok) => setTimeout(ok, 8000))]); } catch { /* the schedule runs it too */ }
  return (await call('push_state', { p_endpoint: '' })).key || '';
};
/** Only in this browser: the sender finds out by itself that the device is gone. */
async function dropHere() {
  keep(null);
  await tellWorker('');
  await (await subscribed())?.unsubscribe().catch(() => {});
}

export async function pushHere() {
  const sub = supported() ? await subscribed() : null;
  const s = await call('push_state', { p_endpoint: sub?.endpoint || '' });
  key = s.key || '';
  const d = device();
  return { ...s, here: s.devices.find((x) => x.here) || null, blocked: supported() && Notification.permission === 'denied',
    needs: supported() ? '' : d.os === 'ios' && !installed() ? 'app' : 'browser' };
}

/** Resolves 'on', or 'no' when the person said no to the browser. */
export async function turnOnHere() {
  if (await Notification.requestPermission() !== 'granted') return 'no';
  if (!key) key = (await call('push_state', { p_endpoint: '' })).key || '';
  if (!key) key = await askForKey();
  if (!key) {
    wanted(uid);
    setTimeout(finishWanted, 60_000);
    throw new Error('Push notifications are still being set up. They turn on here by themselves in a few minutes, or the next time you open one.solar.');
  }
  let sub;
  try { sub = await subscribe(); } catch (err) {
    throw new Error(`This browser couldn't turn it on (${err.message}).`);
  }
  await save(sub);
  return 'on';
}
export async function turnOffHere() {
  wanted('');
  const sub = await subscribed();
  if (sub) await call('push_remove_device', { p_endpoint: sub.endpoint });
  await dropHere();
}
export async function forgetPush() {
  if (!kept()) return;
  const sub = supported() ? await subscribed() : null;
  const slow = new Promise((ok) => setTimeout(ok, 3000));   // signing out never waits for a bad connection
  if (db && sub) await Promise.race([call('push_remove_device', { p_endpoint: sub.endpoint }).catch(() => {}), slow]);
  await Promise.race([dropHere(), slow]);
}

/**
 * Asked once, right where it helps: after "Going", after taking a shift, or with a first request to approve. A card that stood there for
 * three seconds counts as asked in this browser, answered or not. `team`: config.notifications. `onOpen`: nobody pressed anything, the
 * page was only opened, so not on the first page of a visit.
 * what: 'Get a reminder on' … "this computer?". place(): the element it goes under, looked up late, since the page is often drawn again meanwhile.
 */
let asking = false;
/** Is this still the page a visit began with? */
let arrived = false;
try { arrived = !sessionStorage.getItem('onesolar-push-visit'); sessionStorage.setItem('onesolar-push-visit', '1'); } catch { /* storage blocked */ }
globalThis.addEventListener?.('hashchange', () => { arrived = false; });
/** Safari on an iPhone and the app on its Home Screen each have their own memory. */
const askedHere = (now) => { try { if (now) localStorage.setItem('onesolar-push-shown', '1'); return !!localStorage.getItem('onesolar-push-shown'); } catch { return false; } };
export async function offerPush(place, { team, event, what = 'Get a reminder on', onOpen = false } = {}) {
  if (asking || onOpen && arrived || askedHere() || !db || !team?.enabled || !team.push?.on || team.events?.[event]?.push !== true) return;
  const d = device();
  if (supported() ? Notification.permission === 'denied' : d.os !== 'ios' || d.old) return;
  asking = true;
  try {
    const s = await pushHere();
    if (!s.may || !s.key || s.asked || s.here || s.devices.length || !s.mine || !place() || document.querySelector('.push-ask')) return;
    const card = document.createElement('section');
    card.className = 'card push-ask';
    card.setAttribute('role', 'status');
    card.innerHTML = `<strong>${esc(what)} ${thisOne(d)}?</strong><span class="push-ask-do"><button type="button" class="btn btn-primary" data-yes>${s.needs === 'app' ? 'Show me how' : 'Turn on'}</button><button type="button" class="btn btn-ghost" data-no>No thanks</button></span>`;
    card.querySelector('[data-no]').onclick = () => { askedHere(true); card.remove(); call('push_no_thanks').catch(() => {}); };
    card.querySelector('[data-yes]').onclick = async (e) => {
      if (s.needs === 'app') { askedHere(true); card.remove(); installApp(); return; }   // asked once more in the app itself, where it can be turned on
      e.target.disabled = true;
      try {
        const r = await turnOnHere();
        if (r === 'no') call('push_no_thanks').catch(() => {});
        card.innerHTML = r === 'on' ? `<span>Push notifications are on. <a href="${esc(appUrl('account/#/account?spot=push'))}">My account</a> has what you get.</span>` : `<span>${esc(unblock(d))}</span>`;
      } catch (err) {
        card.innerHTML = `<span>${esc(err.message)}</span>`;
      }
    };
    place().after(card);
    setTimeout(() => { if (card.isConnected) askedHere(true); }, 3000);
  } catch { /* an offer can wait */ } finally { asking = false; }
}
