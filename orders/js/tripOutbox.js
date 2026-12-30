/**
 * "I bought something" at a track without signal: every purchase is written on this device first and leaves it only once the
 * site has answered that it (and its photo) is saved. Sent again, it's still one purchase: each has its own id (trip_add).
 * What's in the form is kept here too until it's added, photo included.
 *
 * One waiting: { id, uid, trip, tripName, fields, file, request, state, why, at }
 *   request   it's saved, as this request; only its photo is still to go
 *   state     'waiting', or 'refused' (the site itself said no: `why`). Anything else that goes wrong is tried again (`why` too, unless it's only the connection).
 */
import { api } from './api.js';
import { friendlyMessage, isNoAnswer } from './messages.js';
import { sayNotSent } from '../../shared/trip-open.js';
import { openBought, STORE } from '../../shared/bought-store.js';
import { isHere } from '../../shared/forget.js';

const memory = new Map();   // when this browser keeps nothing (a private window): only as long as the page is open
export let keeps = true;

async function store(mode, run) {
  const db = await openBought();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const ask = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(ask?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
async function put(row) {
  if (!isHere(row.uid)) return void memory.set(row.id, row);   // signed out meanwhile: nothing of it stays on this device
  try {
    await store('readwrite', (s) => s.put(row));
    memory.delete(row.id);
    if (!isHere(row.uid)) await drop(row.id);
  } catch {
    keeps = false;
    memory.set(row.id, row);
  }
}
async function drop(id) {
  memory.delete(id);
  try { await store('readwrite', (s) => s.delete(id)); } catch { keeps = false; }
}
async function all(uid) {
  let rows = [];
  try { rows = await store('readonly', (s) => s.getAll()); } catch { keeps = false; }
  return [...rows, ...memory.values()].filter((r) => r.uid === uid);
}

/** Our own functions said no, in words for people. An expired sign-in, a busy or broken server and no signal aren't an answer. */
const isRefusal = (err) => /^OS\d/.test(err.code || '') || err.code === 'P0001' || (err.code === '42501' && !/^permission denied|row-level security/i.test(err.message));

// ---- What's in the form ----
export const keepForm = (uid, value) => put({ id: `form:${uid}`, uid, form: true, ...value });
export const readForm = async (uid) => (await all(uid)).find((r) => r.form) || null;
export const dropForm = (uid) => drop(`form:${uid}`);

// ---- What waits to be sent ----
export async function waiting(uid) {
  const rows = (await all(uid)).filter((r) => !r.form).sort((a, b) => b.at - a.at);
  if (isHere(uid)) sayNotSent(uid, rows.length);
  return rows;
}
const sending = new Map();
/** Puts it with the ones that wait. It's safe from here on; send() is the next step. */
export async function addToOutbox(row) {
  await put({ state: 'waiting', why: '', request: null, at: Date.now(), ...row });
  await waiting(row.uid);
}
export async function takeOut(row) {
  await drop(row.id);
  await waiting(row.uid);
}
export const isSending = (id) => sending.has(id);

/** Sends one. → { saved: what trip_add answered (or null), done: everything has arrived }. It never throws: what went wrong is on the row. */
export function send(row) {
  if (sending.has(row.id)) return sending.get(row.id);
  const work = (async () => {
    const now = { ...row };
    let saved = null;
    try {
      if (!now.request) {
        saved = await api.addTripPurchase(now.id, now.trip, now.fields);
        now.request = saved.id;
        await put({ ...now, state: 'waiting', why: '' });   // from here on only the photo is still to go
      }
      if (now.file) await api.addTripReceipt(now.request, now.id, now.file);
      await takeOut(now);
      return { saved, done: true };
    } catch (err) {
      const away = !isRefusal(err), offline = isNoAnswer(err);
      const why = offline ? '' : friendlyMessage(err);
      await put({ ...now, state: away ? 'waiting' : 'refused', why });
      await waiting(now.uid);
      return { saved, done: false, away, offline, why };
    } finally {
      sending.delete(row.id);
    }
  })();
  sending.set(row.id, work);
  return work;
}
/** How long until the next try, after this many that sent nothing. */
export const waitFor = (tries) => [30, 60, 120, 300][Math.min(tries, 3)] * 1000;
/** All that wait, one after the other. Stops at the first when there is no connection: the others won't get through either. */
export async function sendAll(uid) {
  let sent = 0;
  for (const row of (await waiting(uid)).reverse()) {
    if (row.state === 'refused') continue;
    const r = await send(row);
    if (r.done) sent += 1;
    else if (r.offline) break;
  }
  return sent;
}
