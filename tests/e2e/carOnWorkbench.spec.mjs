/**
 * The 3D car on the first page of Workbench (140): the Spaces are there at once as links; pointing at a subsystem names it and one
 * click opens its Space; one without a Space the person can see is only named; and without a model, without WebGL or when it
 * fails, the page works. A garage lights up its division, and the names painted on it open Spaces. A panel opens when it's pointed at.
 * The car here is made of six boxes. No console errors.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const P = ['cw', 'fake', 'mode', 'only', '7712'].join('-');
const uuid = (x) => `00000000-0000-4000-8000-0000000000${x}`;
const D = uuid('c1'), PACK = uuid('ca'), SEAT = uuid('cb'), HIDDEN = uuid('cc'), NONE = uuid('cd'), NOTON = uuid('ce');
const PATH = `${uuid('cf')}.glb`;

/** A car of boxes in a row, each with an area, as a .glb. */
function boxCar(areas, lid = -1) {   // lid: the box that lifts, like a panel
  const at = [], idx = [];
  for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) at.push(x, y, z);
  for (const f of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) idx.push(f[0], f[1], f[2], f[0], f[2], f[3]);
  const lift = [0, 1, ...[0, 2.2].flatMap((y) => [(lid - areas.length / 2) * 1.3, y, 0])];
  const bin = Buffer.concat([Buffer.from(new Float32Array(at).buffer), Buffer.from(new Uint16Array(idx).buffer), Buffer.from(new Float32Array(lift).buffer)]);
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 72 }, { buffer: 0, byteOffset: 168, byteLength: 8 }, { buffer: 0, byteOffset: 176, byteLength: 24 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }, { bufferView: 2, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] }, { bufferView: 3, componentType: 5126, count: 2, type: 'VEC3' }],
    ...(lid < 0 ? {} : { animations: [{ name: 'Lift lid', samplers: [{ input: 2, output: 3 }], channels: [{ sampler: 0, target: { node: lid + 1, path: 'translation' } }] }] }),
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.6, 0.65, 1] }, doubleSided: true }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    nodes: [{ name: 'Car', children: areas.map((_, i) => i + 1) }, ...areas.map((area, i) => ({ name: `Box ${i}`, mesh: 0, translation: [(i - areas.length / 2) * 1.3, 0, 0], extras: { componentId: `b${i}`, area } }))],
  };
  const pad = (b, c) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, c)]), json = pad(Buffer.from(JSON.stringify(doc)), 0x20), body = pad(bin, 0);
  const head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + body.length, 8); head.writeUInt32LE(json.length, 12); head.write('JSON', 16);
  mid.writeUInt32LE(body.length, 0); mid.write('BIN\0', 4);
  return Buffer.concat([head, json, mid, body]);
}
const putFile = (page, bytes) => page.evaluate(([path, b64]) => new Promise((ok, bad) => {
  const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]), r = indexedDB.open('sg-fake-files', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onerror = () => bad(r.error);
  r.onsuccess = () => { const q = r.result.transaction('files', 'readwrite').objectStore('files').put(blob, `vault-models/${path}`); q.onsuccess = () => (r.result.close(), ok()); q.onerror = () => bad(q.error); };
}), [PATH, bytes.toString('base64')]);

/** A member and five subsystems: two with a Space, one whose Space is private, one without, one that isn't on the car. */
async function setUp(page) {
  await signUp(page, { name: 'Mel Member', email: 'cw-mel@ufl.edu', password: P });
  const q = (s, p) => sql(page, s, p);
  await q(`delete from profile_roles where user_id in (select id from profiles where email = 'cw-mel@ufl.edu')`);
  await q(`insert into profile_roles (user_id, role) select id, 'member' from profiles where email = 'cw-mel@ufl.edu'`);
  await q(`insert into org_divisions (id, name, sort) values ('${D}', 'CW Power', -5)`);
  await q(`insert into org_subsystems (id, division_id, name, sort) values ('${PACK}', '${D}', 'CW Pack', 1), ('${SEAT}', '${D}', 'CW Seat', 2), ('${HIDDEN}', '${D}', 'CW Hidden', 3), ('${NONE}', '${D}', 'CW None', 4), ('${NOTON}', '${D}', 'CW Not on the car', 5)`);
  await q(`update pm_projects set visibility = 'private', name = 'Top secret' where subsystem_id = '${HIDDEN}'`);
  await q(`update pm_projects set archived_at = now() where subsystem_id = '${NONE}'`);
  const spaces = await q(`select key, subsystem_id from pm_projects where subsystem_id is not null`);
  return Object.fromEntries(spaces.map((s) => [s.subsystem_id, `#/projects/p/${s.key}`]));
}
/** The pack goes by the id a lead chose (the file calls it something else); the rest by name. */
async function addCar(page, bytes = boxCar([['CW Power', 'Cells', 'Modules'], ['CW Power', 'Cells', 'Box'], ['CW Power', 'CW Seat'], ['CW Power', 'CW Hidden'], ['CW Power', 'CW None'], []])) {
  await sql(page, `insert into vault_models (path, name) values ($1, 'x')`, [PATH]);
  await sql(page, `insert into vault_parts (part, subsystem_id) values ('CW Power / Cells', '${PACK}')`);
  await putFile(page, bytes);
}
const tip = (page) => page.locator('.pm-car-tip');
const D1 = `d:${D}`;
/** The garages stand and the picture is drawn. */
const ready = async (page) => { await expect(page.locator('.pm-car-wait')).toHaveCount(0, { timeout: 30000 }); await expect.poll(() => page.evaluate((k) => !!document.querySelector('[data-car]').car?.spot(k, ''), D1), { timeout: 30000 }).toBe(true); await page.waitForTimeout(500); };
/** Where a name is on the division's board ('': the division itself): x, y, how high its letters are. */
const sign = async (page, name) => { const b = await page.locator('.pm-car-canvas').boundingBox(), s = await page.evaluate(([k, n]) => document.querySelector('[data-car]').car.spot(k, n), [D1, name]); return [b.x + s.x, b.y + s.y, s.high]; };
/** Move the mouse over the car until it names this; returns where. */
async function pointAt(page, name) {
  const box = await page.locator('.pm-car-canvas').boundingBox();
  for (let fy = 0.94; fy > 0.55; fy -= 0.05) for (let fx = 0.05; fx < 0.96; fx += 0.04) {
    const x = box.x + box.width * fx, y = box.y + box.height * fy;
    await page.mouse.move(x, y);
    await page.waitForTimeout(70);   // it looks at most every 60 ms
    if (await tip(page).isVisible() && (await tip(page).locator('strong').innerText()) === name) return { x, y };
  }
  throw new Error(`${name} isn't on the car`);
}

test('pointing names a subsystem, and one click opens its Space', async ({ page }) => {
  test.setTimeout(200000);
  const problems = await watch(page);
  const href = await setUp(page);
  await addCar(page);
  await page.evaluate(() => localStorage.setItem('pm-car-list', '1'));   // the list kept open
  await open(page, '/projects/#/projects', '.pm-car-list a');
  const list = page.locator('.pm-car-list');
  await expect(list.getByRole('link', { name: 'CW Not on the car' })).toHaveAttribute('href', href[NOTON]);
  await expect(page.locator('main')).not.toContainText('Top secret');
  await expect(list).not.toContainText('CW None');
  await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
  await expect(page.locator('.pm-car-canvas')).toBeVisible({ timeout: 30000 });

  // the garage of its division: every subsystem's name on the board, to point at and to click. Nothing lies over the picture.
  await ready(page);
  await expect(page.locator('main')).not.toContainText('Top secret');
  const lit = (name) => expect(list.getByRole('link', { name })).toHaveClass('is-on');
  await page.mouse.move(...await sign(page, 'CW Pack'));
  await lit('CW Pack');
  await page.mouse.move(...await sign(page, 'CW Hidden'));
  await expect(tip(page)).toContainText('No Space you can open');
  for (const name of ['CW Pack', 'CW Seat', 'CW None', 'CW Not on the car']) expect((await sign(page, name))[2], `${name} can be read`).toBeGreaterThan(12.5);
  // a click on the division keeps it lit; the same from the list, for the keyboard
  const division = list.getByRole('button', { name: 'CW Power' });
  await page.mouse.click(...(await sign(page, '')).slice(0, 2));
  await expect(division).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/#\/projects$/);
  await division.focus();
  await page.keyboard.press('Enter');
  await expect(division).toHaveAttribute('aria-pressed', 'false');
  await page.mouse.click(...(await sign(page, 'CW Seat')).slice(0, 2));
  await expect.poll(() => new URL(page.url()).hash).toBe(href[SEAT]);
  await page.goBack();
  await expect(page.locator('.pm-car-canvas')).toBeVisible({ timeout: 20000 });
  await ready(page);

  // another sky for fun, by the small button; back to now with one click
  const sky = page.locator('.pm-car-sky');
  await sky.locator('summary').click();
  await sky.getByRole('button', { name: 'Dusk' }).click();
  await sky.getByRole('button', { name: 'Cloudy' }).click();
  await expect(sky.locator('[aria-pressed="true"]')).toHaveText(['Dusk', 'Cloudy']);
  await sky.getByRole('button', { name: 'Back to now' }).click();
  await expect(sky.locator('.pm-car-sky-pop')).toBeHidden();
  await expect(sky.locator('[aria-pressed="true"]')).toHaveCount(0);

  // a subsystem no Space of which they can open is named, and a click stays here. A hidden Space and none read the same.
  for (const name of ['CW Hidden', 'CW None']) {
    const at = await pointAt(page, name);
    await expect(tip(page).locator('small')).toHaveText('No Space you can open');
    expect(await page.locator('.pm-car-canvas').evaluate((c) => c.style.cursor)).toBe('');
    await page.mouse.click(at.x, at.y);
    await expect(page).toHaveURL(/#\/projects$/);
  }
  // redrawn, the page keeps the same car
  await page.evaluate(() => { document.querySelector('.pm-car-canvas').dataset.same = '1'; });
  await page.selectOption('#mw-group', 'project');
  await expect(page.locator('.pm-car-canvas[data-same]')).toBeVisible();

  // the mouse wheel is still the page's
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.locator('.pm-car-canvas').hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await page.evaluate(() => scrollTo(0, 0));
  await page.setViewportSize({ width: 1280, height: 720 });

  // a drag turns it and goes nowhere; a click goes
  await pointAt(page, 'CW Seat');
  await expect(list.getByRole('link', { name: 'CW Seat' })).toHaveClass('is-on');
  const at = await pointAt(page, 'CW Pack');
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y);
  await page.mouse.up();
  await expect(page).toHaveURL(/#\/projects$/);
  const pack = await pointAt(page, 'CW Pack');
  await page.mouse.click(pack.x, pack.y);
  await expect.poll(() => new URL(page.url()).hash).toBe(href[PACK]);
  await expect(page.locator('.pm-car-canvas')).toHaveCount(0);

  // back again, and the keyboard's way in
  await page.goBack();
  await expect(page.locator('.pm-car-canvas')).toBeVisible({ timeout: 20000 });
  await list.getByRole('link', { name: 'CW Seat' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => new URL(page.url()).hash).toBe(href[SEAT]);
  expect(problems).toEqual([]);
});

test('pointing at a panel opens it, leaving closes it, and a click opens the Space of what is lit', async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 814, height: 842 });
  const problems = await watch(page);
  const href = await setUp(page);
  await addCar(page, boxCar([['CW Power', 'CW Seat'], ['CW Power', 'CW Seat'], ['CW Power', 'CW Seat']], 1));
  await open(page, '/projects/#/projects', '.pm-car-canvas');
  await ready(page);
  const stage = page.locator('[data-car]'), up = () => stage.evaluate((s) => s.car.lifted), box = await stage.boundingBox();
  expect(box.height, 'most of the first screen').toBeGreaterThan(500);
  expect((await page.getByRole('heading', { name: 'My work' }).boundingBox()).y, 'and My work shows under it').toBeLessThan(842 - 40);
  expect(await up()).toEqual([]);
  let at = null;
  for (let fy = 0.92; fy > 0.6 && !at; fy -= 0.04) for (let fx = 0.2; fx < 0.8 && !at; fx += 0.05) {
    await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(350);
    if ((await up()).length) at = [box.x + box.width * fx, box.y + box.height * fy];
  }
  expect(at, 'the lid opens, without a click first').not.toBeNull();
  await expect(tip(page)).toContainText('CW Seat');
  await page.waitForTimeout(900);
  expect(await up(), 'it stays open under a mouse that rests').toEqual(['Lift lid']);
  await page.mouse.move(box.x + 6, box.y + box.height - 6);
  await expect.poll(up).toEqual([]);
  await expect(tip(page)).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(...at);
  await expect(tip(page)).toContainText('CW Seat');
  await page.waitForTimeout(600);
  expect(await up(), 'named, but nothing moves').toEqual([]);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.mouse.move(at[0] + 1, at[1]);
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(() => new URL(page.url()).hash).toBe(href[SEAT]);
  expect(problems).toEqual([]);
});

test('no model, no WebGL, or one that fails: the Spaces and the rest of the page are there', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  const libs = [];
  page.on('request', (r) => { if (/three@/.test(r.url())) libs.push(r.url()); });
  const href = await setUp(page);
  const fine = async () => {
    await open(page, '/projects/#/projects', '.pm-car-list a');
    await expect(page.locator('.pm-car-list').getByRole('link', { name: 'CW Pack' })).toHaveAttribute('href', href[PACK]);
    await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
  };
  await fine();
  await expect(page.locator('[data-car]')).toHaveCount(0);

  await addCar(page, Buffer.from('not a model'));
  await page.reload();
  await fine();
  await expect(page.locator('[data-car]')).toContainText('didn\'t load', { timeout: 30000 });
  await putFile(page, boxCar([['CW Power', 'CW Seat']]));
  await page.reload();
  await expect(page.locator('.pm-car-canvas')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.pm-car-list')).toBeHidden();   // folded up while the picture works
  await page.getByText('All Spaces as a list').click();
  await fine();
  await page.evaluate(() => localStorage.removeItem('pm-car-list'));

  libs.length = 0;
  await page.addInitScript(() => { const was = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...a) { return /webgl/.test(kind) ? null : was.call(this, kind, ...a); }; });
  await page.reload();
  await fine();
  await expect(page.locator('[data-car]')).toContainText('can\'t show the car in 3D');
  expect(libs, 'nothing is fetched for a browser that can\'t draw it').toEqual([]);
  expect(problems).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 560 }, hasTouch: true, isMobile: true });
  test('the subsystems are buttons under the picture, a tap on one opens its Space, a finger still scrolls, and nothing runs off the side', async ({ page }) => {
    test.setTimeout(90000);
    const problems = await watch(page);
    const href = await setUp(page);
    await addCar(page, boxCar([['CW Power', 'CW Seat']]));
    await open(page, '/projects/#/projects', '.pm-car-canvas');
    const canvas = page.locator('.pm-car-canvas');
    await expect(canvas).toBeVisible({ timeout: 30000 });
    await expect(page.locator('.pm-car-how')).toContainText('Tap a part of the car');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    expect(await canvas.evaluate((c) => c.style.touchAction)).toBe('pan-y pinch-zoom');
    const box = await canvas.boundingBox(), touch = await page.context().newCDPSession(page), x = box.x + box.width / 2, y = box.y + box.height / 2;
    const finger = (type, ...at) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: at.map((dy) => ({ x, y: y - dy })) });
    await finger('touchStart', 0);
    for (let dy = 10; dy <= 90; dy += 10) { await finger('touchMove', dy); await page.waitForTimeout(16); }
    await finger('touchEnd');
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(40);
    await expect(page).toHaveURL(/#\/projects$/);
    await page.evaluate(() => scrollTo(0, 0));
    // too small a picture to read the subsystems on the boards: they're buttons right under it
    const seat = page.locator('.pm-car-list').getByRole('link', { name: 'CW Seat' });
    await expect(seat).toBeVisible();
    expect((await seat.boundingBox()).height).toBeGreaterThanOrEqual(30);
    await seat.tap();
    await expect.poll(() => new URL(page.url()).hash).toBe(href[SEAT]);
    expect(problems).toEqual([]);
  });
});
