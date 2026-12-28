/**
 * The 3D car's file (about 5 MB), kept in this browser so opening Workbench again doesn't download it again: the free
 * plan's downloads are limited, and a browser may not keep a file it had to sign in for.
 *
 * One cache, one file: the model shown now, under the person it was fetched for. Its path never changes for a file, so a
 * new path is a new model and the older one goes. The caller asks the database for the path every time: someone without
 * access gets no path, so no file either. It's emptied when they sign out themselves and when anyone else signs in
 * (drafts.js). The service worker (sw.js) leaves this cache alone. Whatever goes wrong here (a private window, a full
 * disk), the file is simply downloaded.
 */
const CACHE = 'onesolar-car';
const at = (who, path) => new URL(`/__car/${encodeURIComponent(who)}/${encodeURIComponent(path)}`, location.origin).href;

/** Is it a whole .glb? It says its own length. */
async function whole(blob) {
  const head = new DataView(await blob.slice(0, 12).arrayBuffer());
  return head.byteLength === 12 && head.getUint32(0, true) === 0x46546c67 && head.getUint32(8, true) === blob.size;
}

/** The file at `path` for `who`. `fetchIt()` downloads it; `still()`: are they still signed in, so it may be kept? */
export async function carFile(path, who, fetchIt, still = () => true) {
  let box = null;
  try {
    box = who && globalThis.caches ? await caches.open(CACHE) : null;
    const kept = await (await box?.match(at(who, path)))?.blob();
    if (kept && await whole(kept)) return kept;
  } catch { box = null; }
  let blob = await fetchIt();
  if (!(await whole(blob))) blob = await fetchIt();   // cut short: once more
  if (box && still() && await whole(blob)) {
    (async () => {   // the car needn't wait for this
      for (const old of await box.keys()) await box.delete(old);
      await box.put(at(who, path), new Response(blob));
      if (!still()) await dropCarFile();
    })().catch(() => {});
  }
  return blob;
}

export async function dropCarFile() {
  try { await globalThis.caches?.delete(CACHE); } catch { /* nothing was kept */ }
}

/** `who` is signed in: a file kept for anyone else goes. */
export async function carFileOf(who) {
  try {
    if (!globalThis.caches || !(await caches.has(CACHE))) return;
    const box = await caches.open(CACHE);
    for (const k of await box.keys()) if (!k.url.startsWith(at(who, ''))) await box.delete(k);
  } catch { /* nothing was kept */ }
}
