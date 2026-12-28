/** The 3D car's file (shared/car-file.js): stored zipped, kept unzipped, and the last picture beside it goes when it goes. */
import assert from 'node:assert/strict';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`✓ ${name}`); };

// a browser's cache, as far as this file uses it
const boxes = new Map();
globalThis.location = { origin: 'https://example.test' };
globalThis.caches = {
  has: async (n) => boxes.has(n),
  delete: async (n) => boxes.delete(n),
  open: async (n) => {
    if (!boxes.has(n)) boxes.set(n, new Map());
    const m = boxes.get(n), url = (k) => (typeof k === 'string' ? k : k.url);
    return { match: async (k) => m.get(url(k))?.clone(), put: async (k, r) => { m.set(url(k), r); }, delete: async (k) => m.delete(url(k)), keys: async () => [...m.keys()].map((u) => ({ url: u })) };
  },
};
const { carFile, carPicture, keepCarPicture, dropCarFile, carFileOf, carKept, packed, unpacked } = await import('../shared/car-file.js');

const glb = (fill, size = 4000) => { const b = new Uint8Array(size).fill(fill), v = new DataView(b.buffer); v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, size, true); return new Blob([b], { type: 'model/gltf-binary' }); };
const same = async (a, b) => assert.deepEqual(new Uint8Array(await a.arrayBuffer()), new Uint8Array(await b.arrayBuffer()));
const settle = () => new Promise((ok) => { setTimeout(ok, 30); });

await test('zipped it is smaller, and unzipping gives the same file; one that was never zipped stays as it is', async () => {
  const car = glb(7), small = await packed(car);
  assert.ok(small.size < car.size / 2);
  assert.equal(small.type, 'model/gltf-binary');
  await same(await unpacked(small), car);
  await same(await unpacked(car), car);
});
await test('a zipped file is downloaded once, and kept unzipped', async () => {
  const car = glb(1), small = await packed(car);
  let asked = 0;
  await same(await carFile('a.glb', 'mel', async () => { asked++; return small; }), car);
  await settle();
  await same(await carFile('a.glb', 'mel', async () => { asked++; return small; }), car);
  assert.equal(asked, 1);
});
await test('a zipped file that was cut short is fetched once more', async () => {
  const car = glb(2), small = await packed(car);
  let asked = 0;
  await same(await carFile('b.glb', 'mel', async () => (++asked === 1 ? small.slice(0, 20) : small)), car);
  assert.equal(asked, 2);
  await settle();
});
await test('the picture is for the same person and the same car only, and goes with a new car', async () => {
  await keepCarPicture('b.glb', 'mel', new Blob(['pic']));
  assert.equal(await (await carPicture('b.glb', 'mel')).text(), 'pic');
  assert.equal(await carPicture('b.glb', 'sam'), null);
  assert.equal(await carPicture('a.glb', 'mel'), null);
  await carFile('c.glb', 'mel', async () => glb(3));
  await settle();
  assert.equal(await carPicture('b.glb', 'mel'), null);
});
await test('it goes when someone else signs in, and when they sign out', async () => {
  await keepCarPicture('c.glb', 'mel', new Blob(['pic']));
  await carFileOf('sam');
  assert.equal(await carPicture('c.glb', 'mel'), null);
  await carFile('c.glb', 'sam', async () => glb(3));
  await settle();
  await keepCarPicture('c.glb', 'sam', new Blob(['pic']));
  await dropCarFile();
  assert.equal(await carKept(), false);
  await keepCarPicture('c.glb', 'sam', new Blob(['pic']));
  assert.equal(await carKept(), false, 'no picture without the file');
  await keepCarPicture('c.glb', 'sam', new Blob(['pic']), () => false);
  assert.equal(await carPicture('c.glb', 'sam'), null);
});
console.log(`${passed} passed`);
