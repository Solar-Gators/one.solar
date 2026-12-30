/**
 * "I bought something" at a track without signal: every purchase is written on this device first and leaves it only once the
 * site has answered that it (and its photo) is saved. Sent again, it's still one purchase: each has its own id (trip_add).
 * What's in the form is kept here too until it's added, photo included.
 *
 * One waiting: { id, uid, trip, tripName, fields, file, request, state, why, at }
 *   request   it's saved, as this request; only its photo is still to go
 *   state     'waiting', 'sending', or 'refused' (the site said no: `why`)
 */
import { api } from './api.js';
import { isNoAnswer } from './messages.js';
import { sayNotSent } from '../../shared/trip-open.js';

const STORE = 'bought';
let opened = null;
const memory = new Map();   // when this browser keeps nothing (a private window): only as long as the page is open
export let keeps = true;

const open = () => (opened ||= new Promise((resolve, reject) => {
  const ask = indexedDB.open('onesolar-bought', 1);
  ask.onupgradeneeded = () => ask.result.createObjectStore(STORE, { keyPath: 'id' });
  ask.onsuccess = () => resolve(ask.result);
  ask.onerror = ask.onblocked = () => reject(ask.error || new Error('No storage'));
}));
async function store(mode, run) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const ask = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(ask?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
async function put(row) {
  try {
    await store('readwrite', (s) => s.put(row));
    memory.delete(row.id);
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

// ---- What's in the form ----
export const keepForm = (uid, value) => put({ id: `form:${uid}`, uid, form: true, ...value });
export const readForm = async (uid) => (await all(uid)).find((r) => r.form) || null;
export const dropForm = (uid) => drop(`form:${uid}`);

// ---- What waits to be sent ----
export async function waiting(uid) {
  const rows = (await all(uid)).filter((r) => !r.form).sort((a, b) => b.at - a.at);
  sayNotSent(uid, rows.length);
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
      const away = isNoAnswer(err) || /timeout|timed out/i.test(err.message);
      await put({ ...now, state: away ? 'waiting' : 'refused', why: away ? '' : err.message });
      await waiting(now.uid);
      return { saved, done: false, away, why: err.message };
    } finally {
      sending.delete(row.id);
    }
  })();
  sending.set(row.id, work);
  return work;
}
/** All that wait, one after the other. Stops at the first without an answer: the others won't get one either. */
export async function sendAll(uid) {
  let sent = 0;
  for (const row of (await waiting(uid)).reverse()) {
    if (row.state === 'refused') continue;
    const r = await send(row);
    if (r.done) sent += 1;
    else if (r.away) break;
  }
  return sent;
}
