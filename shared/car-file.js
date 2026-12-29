/**
 * The 3D car's file (about 5 MB), kept in this browser so opening Workbench again doesn't download it again: the free
 * plan's downloads are limited, and a browser may not keep a file it had to sign in for.
 *
 * One cache, one file: the model shown now, under the person it was fetched for. Its path never changes for a file, so a
 * new path is a new model and the older one goes. The caller asks the database for the path every time: someone without
 * access gets no path, so no file either. It's emptied when they sign out themselves and when anyone else signs in
 * (drafts.js). The service worker (sw.js) leaves this cache alone. Whatever goes wrong here (a private window, a full
 * disk), the file is simply downloaded.
 *
 * Beside it, by the same rules, the last picture of the car this person saw (it has the names of their Spaces on it): shown
 * at once the next time, while the car itself is put together. The file is stored zipped (a third of the size) and kept unzipped.
 */
const CACHE = 'onesolar-car';
const at = (who, path) => new URL(`/__car/${encodeURIComponent(who)}/${encodeURIComponent(path)}`, location.origin).href;

/** Is it a whole .glb? It says its own length. */
async function whole(blob) {
  const head = new DataView(await blob.slice(0, 12).arrayBuffer());
  return head.byteLength === 12 && head.getUint32(0, true) === 0x46546c67 && head.getUint32(8, true) === blob.size;
}

const through = (blob, stream, type) => new Response(blob.stream().pipeThrough(stream)).blob().then((b) => new Blob([b], { type }));
const TYPE = 'model/gltf-binary';
/** The model's file made smaller for storing; as it is where the browser can't. */
export const packed = async (blob) => (globalThis.CompressionStream ? through(blob, new CompressionStream('gzip'), TYPE) : blob);
/** The model's file as it was, whether it was stored smaller or not. */
export async function unpacked(blob) {
  const [a, b] = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return a === 0x1f && b === 0x8b ? through(blob, new DecompressionStream('gzip'), TYPE) : blob;
}

/** The file at `path` for `who`. `fetchIt()` downloads it; `still()`: are they still signed in, so it may be kept? */
export async function carFile(path, who, fetchIt, still = () => true) {
  let box = null;
  try {
    box = who && globalThis.caches ? await caches.open(CACHE) : null;
    const kept = await (await box?.match(at(who, path)))?.blob();
    if (kept && await whole(kept)) return kept;
  } catch { box = null; }
  const get = async () => unpacked(await fetchIt()).catch(() => new Blob());   // cut short: can't be unzipped
  let blob = await get();
  if (!(await whole(blob))) blob = await get();   // cut short: once more
  if (box && still() && await whole(blob)) {
    (async () => {   // the car needn't wait for this
      for (const old of await box.keys()) if (!old.url.startsWith(at(who, path))) await box.delete(old);
      await box.put(at(who, path), new Response(blob));
      if (!still()) await dropCarFile();
    })().catch(() => {});
  }
  return blob;
}

/** Is a car kept here? Then the page will want it, and can start on it early. */
export const carKept = async () => { try { return !!(await globalThis.caches?.has(CACHE)); } catch { return false; } };
/** The last picture of the car at `path` that `who` saw, or null. */
export async function carPicture(path, who) {
  try { return who && (await carKept()) ? (await (await (await caches.open(CACHE)).match(`${at(who, path)}?picture`))?.blob()) || null : null; } catch { return null; }
}
export async function keepCarPicture(path, who, blob, still = () => true) {
  try {
    if (!who || !blob || !still() || !(await carKept())) return;   // only beside a kept file, so they always go together
    await (await caches.open(CACHE)).put(`${at(who, path)}?picture`, new Response(blob));
    if (!still()) await dropCarFile();
  } catch { /* not kept */ }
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
