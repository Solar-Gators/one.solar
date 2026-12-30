/**
 * Where "I bought something" keeps what isn't sent yet, photos included (IndexedDB; orders/js/tripOutbox.js fills it). It's apart
 * so that signing out on any page can empty it (forget.js).
 */
export const STORE = 'bought';
let opened = null;
export const openBought = () => (opened ||= new Promise((resolve, reject) => {
  const ask = indexedDB.open('onesolar-bought', 1);
  ask.onupgradeneeded = () => ask.result.createObjectStore(STORE, { keyPath: 'id' });
  ask.onsuccess = () => resolve(ask.result);
  ask.onerror = ask.onblocked = () => reject(ask.error || new Error('No storage'));
}).catch((err) => { opened = null; throw err; }));

/** Nothing of it is left. Resolves when it's gone, or can't be reached (nothing was kept then). */
export async function clearBought() {
  try {
    if (!globalThis.indexedDB) return;
    const db = await openBought();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    });
  } catch { /* storage blocked: nothing was kept */ }
}
