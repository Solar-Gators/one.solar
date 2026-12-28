/**
 * The 3D car on the first page of Workbench (140): the Spaces are there at once as links; pointing at a subsystem names it and one
 * click opens its Space; one without a Space the person can see is only named; and without a model, without WebGL or when it
 * fails, the page works. A garage lights up its division and lists its subsystems under its name. The picture zooms, and leaves a strip
 * of My work in the window. A panel opens when it's pointed at.
 * The Build Space (key MAKE) has a small garage of its own. The car here is made of six boxes. No console errors.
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
/** Gainesville's weather is made up: the tests don't wait for the weather service, or fail when it does. */
const CLEAR = { properties: { textDescription: 'Clear', cloudLayers: [], presentWeather: [] } };
test.beforeEach(({ context }) => context.route('https://api.weather.gov/**', (r) => r.fulfill({ json: CLEAR, headers: { 'access-control-allow-origin': '*' } })));
const tip = (page) => page.locator('.pm-car-tip');
const D1 = `d:${D}`;
/** The garages stand and the picture is drawn. */
const ready = async (page) => { await expect(page.locator('.pm-car-wait')).toHaveCount(0, { timeout: 30000 }); await expect.poll(() => page.evaluate((k) => !!document.querySelector('[data-car]').car?.board(k), D1), { timeout: 30000 }).toBe(true); await page.waitForTimeout(500); };
/** The middle of a division's name over its door. */
const sign = async (page) => { const b = await page.locator('.pm-car-canvas').boundingBox(), s = await page.evaluate((k) => document.querySelector('[data-car]').car.board(k), D1); return [b.x + s.x, b.y + (s.top + s.bottom) / 2]; };
const door = (page) => page.locator('.pm-car-doors').getByRole('button', { name: 'CW Power' });
const menu = (page) => page.locator('.pm-car-menu');
/** How far the camera is from what it looks at, once it stands still. */
const far = async (page) => {
  const eye = () => page.evaluate(() => document.querySelector('[data-car]').car.eye.flat());
  let was = await eye();
  for (let i = 0; i < 40; i++) { await page.waitForTimeout(150); const now = await eye(); if (now.every((x, k) => Math.abs(x - was[k]) < 0.002)) break; was = now; }
  return Math.hypot(...[0, 1, 2].map((i) => was[i] - was[i + 3]));
};
/** Move the mouse over the car until it names this; returns where. */
async function pointAt(page, name) {
  let box = null;
  await expect.poll(async () => {
    box = await page.locator('.pm-car-canvas').boundingBox({ timeout: 5000 }).catch(() => null);
    if (!box) console.log(`no picture while looking for ${name}:`, await page.evaluate(() => `${location.hash} ${document.querySelector('.pm-car')?.outerHTML.slice(0, 600)}`));
    return !!box;
  }, { timeout: 20000 }).toBe(true);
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

  // the garage of its division lights it up; a click lists its subsystems under the name
  await ready(page);
  await expect(page.locator('main')).not.toContainText('Top secret');
  await page.mouse.move(...await sign(page));
  await expect.poll(() => page.locator('.pm-car-canvas').evaluate((c) => c.style.cursor)).toBe('pointer');
  await expect(menu(page)).toHaveCount(0);
  await page.mouse.click(...await sign(page));
  await expect(door(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(menu(page).locator('li')).toHaveText(['CW Pack', 'CW Seat', /^CW Hidden\s*No Space you can open$/, /^CW None\s*No Space you can open$/, 'CW Not on the car']);
  await expect(page).toHaveURL(/#\/projects$/);
  const inside = async () => { const a = await page.locator('[data-car]').boundingBox(), m = await menu(page).boundingBox(); return m.x >= a.x && m.y >= a.y && m.x + m.width <= a.x + a.width && m.y + m.height <= a.y + a.height; };
  const name = await door(page).boundingBox(), under = await menu(page).boundingBox();
  expect(await inside()).toBe(true);
  expect(Math.abs(under.x + under.width / 2 - name.x - name.width / 2), 'right under its name').toBeLessThan(3);
  expect(under.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
  // pointing at one lights up its own parts, and one that isn't on the car nothing
  await menu(page).getByRole('link', { name: 'CW Seat' }).hover();
  await expect(menu(page).locator('.is-on')).toHaveText(['CW Seat']);
  expect(await page.evaluate(() => document.querySelector('[data-car]').car.lit)).toEqual([SEAT]);
  await menu(page).getByRole('link', { name: 'CW Not on the car' }).hover();
  await expect.poll(() => page.evaluate(() => document.querySelector('[data-car]').car.lit)).toEqual([]);
  // zoomed, it stays in the picture; the name, Escape and a click elsewhere close it
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await far(page);
  expect(await inside()).toBe(true);
  await page.getByRole('button', { name: 'Whole picture' }).click();
  await far(page);
  await page.mouse.click(...await sign(page));
  await expect(menu(page)).toHaveCount(0);
  await page.mouse.click(...await sign(page));
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await page.mouse.click(...await sign(page));
  await page.getByRole('heading', { name: 'My work' }).click();
  await expect(menu(page)).toHaveCount(0);
  // by keyboard: Enter on the name, Tab to a subsystem; Escape goes back to the name
  await door(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(menu(page).getByRole('link', { name: 'CW Pack' })).toBeFocused();
  expect(await page.evaluate(() => document.querySelector('[data-car]').car.lit)).toEqual([PACK]);
  await page.keyboard.press('Escape');
  await expect(door(page)).toBeFocused();
  await expect(door(page)).toHaveAttribute('aria-expanded', 'false');
  await page.mouse.click(...await sign(page));
  await menu(page).getByRole('link', { name: 'CW Seat' }).click();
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

  // the mouse wheel is still the page's; with Ctrl it zooms
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.locator('.pm-car-canvas').hover();
  const before = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 120);
  const settled = () => page.evaluate(async () => { const y = scrollY; await new Promise((r) => setTimeout(r, 250)); return scrollY === y ? y : -1; });
  await expect.poll(settled).toBeGreaterThan(before);   // and at rest: a scroll still under way would go on after the next line
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  const start = await far(page);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  expect(await far(page)).toBeLessThan(start * 0.95);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.getByRole('button', { name: 'Whole picture' }).click();
  expect(Math.abs(await far(page) - start)).toBeLessThan(0.05);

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

/** Spaces that belong to no division, by key: { KEY: name }. */
const alone = (page, all) => sql(page, `insert into pm_projects (key, name, visibility) select key, value, 'team' from jsonb_each_text($1::jsonb) on conflict (key) do update set name = excluded.name, archived_at = null, visibility = 'team'`, [JSON.stringify(all)]);
const smallDoors = (page) => page.locator('.pm-car-doors [data-door]:not([data-door^="d:"])');

test('the Build Space has a garage by its key, whatever it is called, and none for someone who can\'t see it', async ({ page }) => {
  test.setTimeout(200000);
  const problems = await watch(page);
  await setUp(page);
  await sql(page, `update pm_projects set archived_at = now() where division_id is null and subsystem_id is null`);
  await addCar(page);
  await alone(page, { CWVDR: 'VDR', CWA: 'CW Alpha', CWB: 'CW Beta' });
  const again = async () => { await page.goto('about:blank'); await open(page, '/projects/#/projects', '.pm-car-canvas'); await ready(page); };
  await again();
  await expect(smallDoors(page)).toHaveText(['CW Alpha', 'CW Beta', 'VDR']);   // no Build Space yet: no garage that leads nowhere

  await alone(page, { MAKE: 'CW Zebra shop' });
  await again();
  await expect(smallDoors(page)).toHaveText(['CW Alpha', 'CW Beta', 'CW Zebra shop', 'VDR']);
  const shop = page.locator('.pm-car-doors').getByRole('link', { name: 'CW Zebra shop' });
  await expect(shop).toHaveAttribute('href', '#/projects/p/MAKE');
  // no sign covers another, all are in the picture, and the car is under them
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [width, height] of [[1280, 800], [1920, 900], [2400, 900], [814, 842], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(700);
    const { w, h, all } = await page.evaluate(() => { const s = document.querySelector('[data-car]'); return { w: s.clientWidth, h: s.clientHeight, all: [...s.querySelectorAll('[data-door]')].map((d) => ({ name: d.textContent, ...s.car.board(d.dataset.door) })) }; });
    all.forEach((a, i) => {
      expect(a.x - a.w / 2 >= 0 && a.x + a.w / 2 <= w && a.top >= 0 && a.bottom < h * 0.65, `${width}: ${a.name} is in the picture`).toBe(true);
      expect(a.letters, `${width}: ${a.name} can be read`).toBeGreaterThan(10);
      for (const c of all.slice(i + 1)) expect(Math.abs(a.x - c.x) >= (a.w + c.w) / 2 - 1 || a.bottom <= c.top + 1 || c.bottom <= a.top + 1, `${width}: ${a.name} and ${c.name}`).toBe(true);
    });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(700);
  // a click on its sign, and Enter on its name
  const goes = async (act) => { await act(); await expect.poll(() => new URL(page.url()).hash).toBe('#/projects/p/MAKE'); await page.goBack(); await expect(page.locator('.pm-car-canvas')).toBeVisible({ timeout: 20000 }); await ready(page); };
  const box = await page.locator('.pm-car-canvas').boundingBox(), at = await page.evaluate(() => { const s = document.querySelector('[data-car]'), d = [...s.querySelectorAll('[data-door]')].find((x) => x.textContent === 'CW Zebra shop'); return s.car.board(d.dataset.door); });
  await goes(() => page.mouse.click(box.x + at.x, box.y + (at.top + at.bottom) / 2));
  await goes(async () => { await shop.focus(); await page.keyboard.press('Enter'); });

  // more Spaces than small garages: the shop and VDR keep theirs
  await alone(page, { CWC: 'CW Gamma' });
  await again();
  await expect(smallDoors(page)).toHaveText(['CW Alpha', 'CW Zebra shop', 'VDR', 'Other Spaces']);
  // one they can't see has no garage, and isn't in the list
  await sql(page, `update pm_projects set visibility = 'private' where key = 'MAKE'`);
  await again();
  await expect(smallDoors(page)).toHaveText(['CW Alpha', 'CW Beta', 'CW Gamma', 'VDR']);
  await expect(page.locator('main')).not.toContainText('CW Zebra shop');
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

test('the picture fills the window down to a strip of My work, and zooms within limits', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  await setUp(page);
  await addCar(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/projects/#/projects', '.pm-car-canvas');
  await ready(page);
  const stage = page.locator('[data-car]'), whole = page.getByRole('button', { name: 'Whole picture' });
  for (const [width, height] of [[1920, 1080], [1366, 768], [814, 842], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const bottom = height - (width < 760 ? 60 : 0), left = () => stage.boundingBox().then((b) => Math.round(bottom - b.y - b.height));
    await expect.poll(left, { message: `${width} x ${height}: the strip` }).toBeGreaterThanOrEqual(80);
    await expect.poll(left).toBeLessThanOrEqual(100);
    await expect.poll(() => page.getByRole('heading', { name: 'My work' }).boundingBox().then((h) => h.y + h.height), { message: 'its heading is in it' }).toBeLessThan(bottom);
    await expect.poll(async () => (await stage.boundingBox()).width - await page.evaluate(() => document.querySelector('main').clientWidth)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.waitForTimeout(400);
  await expect(whole).toBeHidden();
  const start = await far(page), ratio = () => page.locator('.pm-car-canvas').evaluate((c) => c.width / c.clientWidth), sharp = await ratio();
  const nearer = page.getByRole('button', { name: 'Zoom in' }), further = page.getByRole('button', { name: 'Zoom out' });
  await nearer.focus();
  await page.keyboard.press('Enter');
  await expect(whole).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('[data-car]').car.eye[0][2]), 'at once with less movement').toBeLessThan(start);
  for (let i = 0; i < 14; i++) await nearer.click();
  const [eye] = await page.evaluate(() => document.querySelector('[data-car]').car.eye);
  expect(Math.abs(eye[0]) > 4 || eye[1] > 0.5 || eye[2] > 0.5, 'in front of the car, not in it').toBe(true);
  expect(eye[1], 'over the ground').toBeGreaterThan(-0.5);
  expect(await ratio()).toBe(sharp);
  for (let i = 0; i < 20; i++) await further.click();
  expect(Math.abs(await far(page) - start), 'no further than the whole picture').toBeLessThan(0.05);
  await expect(whole).toBeHidden();
  // onto the garages: never into them
  const at = await sign(page);
  await page.mouse.move(...at);
  await page.keyboard.down('Control');
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await page.waitForTimeout(400);
  expect((await page.evaluate(() => document.querySelector('[data-car]').car.eye))[0][2], 'in front of the doors').toBeGreaterThan(-12.6);
  await whole.focus();
  await page.keyboard.press('Enter');
  await expect(whole).toBeHidden();
  expect(problems).toEqual([]);
});

test('the car\'s file is downloaded once and kept; a new model replaces it, a broken one is fetched again, and signing out empties it', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await setUp(page);
  await addCar(page);
  const file = (path, bytes) => page.evaluate(([p, b64]) => new Promise((ok, bad) => {   // null: gone from the server
    const r = indexedDB.open('sg-fake-files', 1);
    r.onsuccess = () => {
      const s = r.result.transaction('files', 'readwrite').objectStore('files'), key = `vault-models/${p}`;
      const q = b64 ? s.put(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]), key) : s.delete(key);
      q.onsuccess = () => (r.result.close(), ok()); q.onerror = () => bad(q.error);
    };
  }), [path, bytes && bytes.toString('base64')]);
  const kept = () => page.evaluate(async () => ((await caches.has('onesolar-car')) ? (await (await caches.open('onesolar-car')).keys()).map((k) => decodeURIComponent(k.url.split('/').pop())) : []));
  const again = async () => { await page.goto('about:blank'); await open(page, '/projects/#/projects', '[data-car]'); await expect(page.locator('.pm-car-canvas')).toBeVisible({ timeout: 30000 }); };
  await again();
  await expect.poll(kept).toEqual([PATH]);
  // a new page load, and the server hasn't got it any more: it comes from here
  await file(PATH, null);
  await again();
  // a new model is fetched, and the older one goes
  const NEW = `${uuid('d0')}.glb`, car = boxCar([['CW Power', 'CW Seat']]);
  await file(NEW, car);
  await sql(page, `insert into vault_models (path, name, created_at) values ($1, 'y', now() + interval '1 minute')`, [NEW]);
  await again();
  await expect.poll(kept).toEqual([NEW]);
  // half a file, and one that is whole but can't be read, are thrown away and fetched once more
  const odd = Buffer.from(car);
  odd.write('????', 20);
  for (const bad of [car.subarray(0, 200), odd]) {
    await page.evaluate(async (b64) => { const box = await caches.open('onesolar-car'), [k] = await box.keys(); await box.put(k, new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))); }, bad.toString('base64'));
    await again();
    await expect.poll(() => page.evaluate(async () => { const box = await caches.open('onesolar-car'), [k] = await box.keys(); if (!k) return ''; const f = await (await box.match(k)).blob(); return (await f.slice(20, 24).text()) + f.size; })).toBe(`{"as${car.length}`);
  }
  // someone else signs in: it goes; the same person: it stays
  await page.evaluate(async () => { const d = await import('/shared/drafts.js'); d.draftsFor(d.draftOwner()); });
  await page.waitForTimeout(300);
  expect(await kept()).toEqual([NEW]);
  await page.evaluate(async () => (await import('/shared/drafts.js')).draftsFor('a-third-person'));
  await expect.poll(kept).toEqual([]);
  // signing out themselves empties it
  await again();
  await expect.poll(kept).toEqual([NEW]);
  await page.evaluate(async () => (await import('/orders/js/auth.js')).auth.signOut());
  await expect.poll(() => page.evaluate(() => caches.has('onesolar-car'))).toBe(false);
  expect(problems).toEqual([]);
});

test('a browser that can\'t keep files still shows the car', async ({ page }) => {
  test.setTimeout(120000);
  const problems = await watch(page);
  await setUp(page);
  await addCar(page);
  await page.addInitScript(() => { if (globalThis.CacheStorage) CacheStorage.prototype.open = () => Promise.reject(new DOMException('No', 'SecurityError')); });
  await page.goto('about:blank');
  await open(page, '/projects/#/projects', '[data-car]');
  await expect(page.locator('.pm-car-canvas')).toBeVisible({ timeout: 30000 });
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
  await page.getByText('All Spaces', { exact: true }).click();
  await fine();
  await page.evaluate(() => localStorage.removeItem('pm-car-list'));

  libs.length = 0;
  await alone(page, { MAKE: 'Build' });
  await page.addInitScript(() => { const was = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...a) { return /webgl/.test(kind) ? null : was.call(this, kind, ...a); }; });
  await page.reload();
  await fine();
  await expect(page.locator('[data-car]')).toContainText('can\'t show the car in 3D');
  await expect(page.locator('.pm-car-list').getByRole('link', { name: 'Build', exact: true })).toHaveAttribute('href', '#/projects/p/MAKE');
  expect(libs, 'nothing is fetched for a browser that can\'t draw it').toEqual([]);
  expect(problems).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 560 }, hasTouch: true, isMobile: true });
  test('a tap on a division lists its subsystems, two fingers zoom, one still scrolls, and nothing runs off the side', async ({ page }) => {
    test.setTimeout(120000);
    const problems = await watch(page);
    const href = await setUp(page);
    await addCar(page, boxCar([['CW Power', 'CW Seat']]));
    await open(page, '/projects/#/projects', '.pm-car-canvas');
    const canvas = page.locator('.pm-car-canvas');
    await expect(canvas).toBeVisible({ timeout: 30000 });
    await ready(page);
    await expect(page.locator('.pm-car-how')).toContainText('Tap a division');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    expect(await canvas.evaluate((c) => c.style.touchAction)).toBe('pan-y');
    await page.touchscreen.tap(...await sign(page));
    const seat = menu(page).getByRole('link', { name: 'CW Seat' });
    await expect(seat).toBeVisible();
    expect((await seat.boundingBox()).height).toBeGreaterThanOrEqual(40);
    await page.touchscreen.tap(...await sign(page));
    await expect(menu(page)).toHaveCount(0);

    const box = await canvas.boundingBox(), touch = await page.context().newCDPSession(page), x = box.x + box.width / 2, y = box.y + box.height / 2;
    const fingers = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: touchPoints.map(([dx, dy], id) => ({ x: x + dx, y: y + dy, id })) });
    const start = await far(page);
    await fingers('touchStart', [-30, 0], [30, 0]);
    for (let d = 35; d <= 70; d += 5) { await fingers('touchMove', [-d, 0], [d, 0]); await page.waitForTimeout(16); }
    await fingers('touchEnd');
    expect(await far(page)).toBeLessThan(start * 0.9);   // this small car is near already
    expect(await page.evaluate(() => [scrollY, visualViewport.scale])).toEqual([0, 1]);
    await expect(page).toHaveURL(/#\/projects$/);
    await page.getByRole('button', { name: 'Whole picture' }).tap();
    expect(Math.abs(await far(page) - start)).toBeLessThan(0.05);

    await fingers('touchStart', [0, 0]);
    for (let dy = 10; dy <= 90; dy += 10) { await fingers('touchMove', [0, -dy]); await page.waitForTimeout(16); }
    await fingers('touchEnd');
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(40);
    await expect(page).toHaveURL(/#\/projects$/);
    await page.reload();   // a made-up swipe eats the next tap
    await expect(canvas).toBeVisible({ timeout: 30000 });
    await ready(page);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(40);   // a reload keeps the place too
    await page.evaluate(() => scrollTo(0, 0));   // (the sign was under the top bar)
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await page.touchscreen.tap(...await sign(page));
    await seat.tap();
    await expect.poll(() => new URL(page.url()).hash).toBe(href[SEAT]);
    // the Build Space's garage opens it with one tap
    await alone(page, { MAKE: 'Build' });
    await page.goto('about:blank');
    await open(page, '/projects/#/projects', '.pm-car-canvas');
    await ready(page);
    const c = await canvas.boundingBox(), b = await page.evaluate(() => { const s2 = document.querySelector('[data-car]'); return s2.car.board([...s2.querySelectorAll('[data-door]')].find((x) => x.textContent === 'Build').dataset.door); });
    await page.touchscreen.tap(c.x + b.x, c.y + (b.top + b.bottom) / 2);
    await expect.poll(() => new URL(page.url()).hash).toBe('#/projects/p/MAKE');
    expect(problems).toEqual([]);
  });
});
