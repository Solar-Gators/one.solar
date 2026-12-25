/**
 * "We already have this" while filling in a request (migration 111, js/requestHints.js): what counts as the same item,
 * what is never said (drafts, the shelf to people without Inventory, things already here), and the vendor's usual time.
 *
 *   node tests/requestHints.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`); process.exitCode = 1; }
}
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
let n = 0;
async function person(email, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: email }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const member = await person('h-mem@ufl.edu', ['member']);
const other = await person('h-other@ufl.edu', ['member']);
const ce = await person('h-ce@ufl.edu', ['ce']);
const guest = await person('h-guest@ufl.edu', []);

let r = 0;
/** A request as it ends up in the database; days: ordered that many days ago; here: received that many days after ordering. */
async function request(status, items, { by = other, days = null, here = null, age = 1 } = {}) {
  const number = `H-${String(++r).padStart(3, '0')}`;
  const { id } = await one(`insert into requests (request_number, created_by, title, requester, subsystem, priority, status, season, created_at)
    values ($1, $2, $1, 'x', '', '', $3, '2026-2027', now() - make_interval(days => $4)) returning id`, [number, by, status, age]);
  for (const [i, x] of items.entries()) {
    await db.query(`insert into request_items (request_id, position, item_name, vendor, product_link, part_number, quantity, unit_price, arrived_on) values ($1, $2, $3, $4, $5, $6, 1, 1, $7)`,
      [id, i, x.name || '', x.vendor || '', x.link || '', x.part || '', x.arrived || null]);
  }
  if (days !== null) await db.query(`insert into order_information (request_id, order_date, received_date) values ($1, current_date - $2::int, current_date - $2::int + $3::int)`, [id, days, here]);
  return { id, number };
}
const hints = async (uid, items, vendor = '', id = null) => as(uid, async () => (await one('select request_hints($1, $2, $3) h', [JSON.stringify(items), vendor, id])).h);
/** The requests said to have one typed item. */
const has = async (item, uid = member) => ((await hints(uid, [item])).lines[0]?.requests || []).map((x) => x.number);

const link = async (a) => (await one('select request_link_key($1) k', [a])).k;
await test('links: the same product page, however it was reached', async () => {
  const same = [
    ['https://www.mcmaster.com/91292A113/', 'http://mcmaster.com/#91292a113'],
    ['https://www.amazon.com/Some-Long-Name/dp/B07XYZ1234/ref=sr_1_3?crid=9&keywords=tape&qid=1', 'https://amazon.com/dp/b07xyz1234?th=1', 'https://www.amazon.com/gp/product/B07XYZ1234'],
    ['https://www.digikey.com/en/products/detail/ti/SN65HVD230/404366?s=N4IgTCBcDa', 'www.digikey.com/en/products/detail/ti/SN65HVD230/404366'],
    ['https://shop.example.com/p?variant=12&utm_source=x&gclid=abc#reviews', 'https://shop.example.com/p?fbclid=1&variant=12'],
  ];
  for (const set of same) { const k = await Promise.all(set.map(link)); assert.ok(k[0] && k.every((x) => x === k[0]), JSON.stringify(k)); }
});
await test('links: a different option is a different product; carts, searches and home pages are none', async () => {
  assert.notEqual(await link('https://shop.example.com/p?variant=12'), await link('https://shop.example.com/p?variant=13'));
  assert.notEqual(await link('https://shop.example.com/p?id=12'), await link('https://shop.example.com/p?id=13'));
  for (const x of ['', null, 'see notes', 'https://www.mcmaster.com/', 'https://www.mcmaster.com/products/screws/', 'https://www.amazon.com/gp/cart/view.html', 'https://www.amazon.com/s?k=tape',
    'https://www.digikey.com/ordering/shoppingcart', 'https://www.digikey.com/en/products/filter/resistors/52?s=abc', 'https://x.com/search?q=bolt']) assert.equal(await link(x), '', String(x));
});
await test('names and part numbers: case and spaces only', async () => {
  const name = async (x) => (await one('select request_name_key($1) k', [x])).k, part = async (x, v = '') => (await one('select request_part_key($1, $2) k', [x, v])).k;
  assert.equal(await name(' M3 x 8  Screw'), await name('m3x8 screw'));
  assert.notEqual(await name('Tube 1 1/4'), await name('Tube 11/4'));
  assert.notEqual(await name('M3x8 screw'), await name('M3x10 screw'));
  assert.equal(await name('Shipping'), '');
  assert.equal(await part('91292 a113'), await part('91292A113'));
  assert.notEqual(await part('ABC-1234'), await part('ABC12-34'));
  for (const x of ['N/A', 'none', 'TBD', '12', '-']) assert.equal(await part(x, 'DigiKey'), '', x);
  assert.equal(await part('1206', 'Digi-Key'), await part('1206', 'DigiKey'));
  assert.notEqual(await part('1206', 'DigiKey'), await part('1206', 'Mouser'), 'short numbers only within a vendor');
});

const PN = 'SN65HVD230DR';
await test('another open or lately ordered request has it', async () => {
  const waiting = await request('Submitted', [{ name: 'CAN chip', part: PN, vendor: 'DigiKey' }]);
  const ordered = await request('Ordered', [{ name: 'Transceiver', part: PN.toLowerCase(), vendor: 'Mouser' }], { days: 3 });
  const h = await hints(member, [{ name: 'nothing like it' }, { name: 'x', part: PN, vendor: 'DigiKey' }]);
  assert.deepEqual(h.lines.map((l) => l.n), [1], 'only the item that matches has a line');
  assert.deepEqual(h.lines[0].requests.map((x) => x.number), [ordered.number, waiting.number]);
  assert.equal(h.lines[0].requests[0].status, 'Ordered');
  assert.deepEqual(await has({ part: 'SN65HVD23' }), [], 'nearly the same is not the same');
});
await test('not said: drafts (to anyone), rejected, cancelled, received, arrived, long ago, and the request itself', async () => {
  const it = (part) => ({ name: '', part, vendor: 'V' });
  await request('Draft', [it('DRAFT-0001')]);
  await request('Draft', [it('DRAFT-0001')], { by: member });
  for (const uid of [member, other, ce]) assert.deepEqual(await has(it('DRAFT-0001'), uid), []);
  for (const s of ['Rejected', 'Cancelled']) await request(s, [it('GONE-0001')]);
  await request('Received', [it('GONE-0001')], { days: 9, here: 5 });
  await request('Ordered', [{ ...it('GONE-0001'), arrived: '2026-01-01' }], { days: 9 });
  await request('Ordered', [it('GONE-0001')], { days: 200 });
  await request('Submitted', [it('GONE-0001')], { age: 300 });
  assert.deepEqual(await has(it('GONE-0001')), []);
  const me = await request('Submitted', [it('MINE-0001')]);
  assert.deepEqual((await hints(ce, [it('MINE-0001')], '', me.id)).lines, []);
});
await test('one vendor\'s two different part numbers are two parts, even with one name', async () => {
  const a = await request('Submitted', [{ name: 'Zip ties', part: 'ZT-100-BLK', vendor: 'McMaster-Carr' }]);
  assert.deepEqual(await has({ name: 'zip ties', part: 'ZT-200-BLK', vendor: 'mcmaster carr' }), []);
  assert.deepEqual(await has({ name: 'Zip Ties', vendor: 'McMaster-Carr' }), [a.number]);
  assert.deepEqual(await has({ name: 'Zip Ties', part: 'B0ABC12345', vendor: 'Amazon' }), [a.number]);
});
await test('a link shared by several items is a cart, not a product', async () => {
  const cart = 'https://www.digikey.com/short/abc123';
  const a = await request('Submitted', [{ name: 'aaa1', link: cart }, { name: 'aaa2', link: cart }]);
  assert.deepEqual(await has({ link: cart }), []);
  const b = await request('Submitted', [{ name: 'bbb1', link: 'https://shop.example.com/p/9' }]);
  assert.deepEqual(await has({ link: 'https://shop.example.com/p/9/?utm_source=mail' }), [b.number]);
  assert.deepEqual((await hints(member, [{ link: 'https://shop.example.com/p/9' }, { link: 'https://shop.example.com/p/9' }])).lines, []);
  assert.ok(a.id);
});
await test('at most two requests, then how many more', async () => {
  for (let i = 0; i < 4; i++) await request('Submitted', [{ part: 'MANY-00001' }]);
  const [l] = (await hints(member, [{ part: 'MANY-00001' }])).lines;
  assert.equal(l.requests.length, 2);
  assert.equal(l.more, 2);
});

const cat = (await one(`insert into inventory_locations (code, name, kind) values ('H-A', 'Cabinet H', 'cabinet') returning id`)).id;
const cat2 = (await one(`insert into inventory_locations (code, name, kind) values ('H-B', 'Rack H', 'cabinet') returning id`)).id;
let k = 0;
async function shelf(name, qty, { mpn = '', status = 'active', state = 'available', at = cat } = {}) {
  const { id } = await one(`insert into inventory_items (sku, name, mpn, unit, status) values ($1, $2, $3, 'ea', $4) returning id`, [`H-${++k}`, name, mpn, status]);
  if (qty) await db.query(`insert into inventory_stock (item_id, location_id, status, qty) values ($1, $2, $3, $4)`, [id, at, state, qty]);
  return id;
}
const onShelf = async (item, uid = member) => (await hints(uid, [item])).lines[0]?.shelf;
await test('on the shelf: by name, maker\'s part number, supplier\'s part number or link; how many and where', async () => {
  const id = await shelf('M5 Lock nut', 12, { mpn: 'LN-M5-0008' });
  await db.query(`insert into inventory_stock (item_id, location_id, status, qty) values ($1, $2, 'available', 3)`, [id, cat2]);
  await db.query(`insert into inventory_supplier_parts (item_id, supplier, supplier_pn, url) values ($1, 'McMaster-Carr', '90576A104', 'https://www.mcmaster.com/90576A104/')`, [id]);
  for (const x of [{ name: 'm5 lock  NUT' }, { part: 'ln-m5-0008' }, { part: '90576a104', vendor: 'McMaster-Carr' }, { link: 'https://www.mcmaster.com/90576A104' }]) {
    const s = await onShelf(x);
    assert.ok(s, JSON.stringify(x));
    assert.deepEqual([s.id, Number(s.qty), s.place, s.places], [id, 15, 'Cabinet H', 2]);
    assert.ok(s.changed && !s.counted);
  }
  assert.equal(await onShelf({ name: 'M5 lock nut', part: '90576A999', vendor: 'McMaster-Carr' }), undefined, 'another McMaster number is another part');
});
await test('on the shelf: not when it\'s out, set aside or archived', async () => {
  await shelf('Empty thing', 0); await shelf('Held thing', 4, { state: 'quarantine' }); await shelf('Old thing', 4, { status: 'archived' });
  for (const name of ['Empty thing', 'Held thing', 'Old thing']) assert.equal(await onShelf({ name }), undefined, name);
});
await test('on the shelf: a part number an earlier order was received under', async () => {
  const id = await shelf('Hall sensor', 6);
  const old = await request('Received', [{ name: 'Sensor, Hall', part: 'SS411A-XYZ', vendor: 'DigiKey' }], { days: 100, here: 104 });
  await db.query(`insert into inventory_order_links (request_item_id, item_id) select id, $1 from request_items where request_id = $2`, [id, old.id]);
  assert.equal((await onShelf({ part: 'SS411A-XYZ', vendor: 'DigiKey' })).id, id);
});

await test('who: the team only; the shelf only with an Inventory permission; signed out nothing', async () => {
  await assert.rejects(hints(guest, [{ name: 'M5 lock nut' }]), /on the team/);
  await assert.rejects(hints(null, [{ name: 'M5 lock nut' }]), /permission denied/);
  // everyone on the team has Member's permissions, so take Inventory away from Member for a moment
  const { rows: inv } = await db.query(`delete from role_permissions where role = 'member' and permission like 'inventory.%' returning role, permission`);
  assert.ok(inv.length);
  const h = await hints(member, [{ name: 'M5 lock nut' }, { part: PN }]);
  for (const x of inv) await db.query('insert into role_permissions (role, permission) values ($1, $2)', [x.role, x.permission]);
  assert.deepEqual(h.lines.map((l) => [l.n, !!l.shelf, l.requests?.length]), [[1, false, 2]]);
  for (const fn of [`request_part_key('a', 'b')`, `request_name_key('a')`, `request_link_key('a')`]) await assert.rejects(as(member, () => db.query(`select ${fn}`)), /permission denied/);
});

await test('the vendor\'s usual time: the middle one, from three received orders on', async () => {
  const from = (vendor) => [{ name: 'v', vendor }];
  await request('Received', from('Slow Co'), { days: 50, here: 5 });
  await request('Received', from('slow co.'), { days: 40, here: 60 });
  await request('Ordered', from('Slow Co'), { days: 4 });
  assert.equal((await hints(member, [], 'Slow Co')).vendor, null, 'two are not enough');
  await request('Received', from('Slow Co'), { days: 30, here: 7 });
  assert.deepEqual((await hints(member, [], 'SLOW CO')).vendor, { days: 7, orders: 3 });
  assert.equal((await hints(member, [], '')).vendor, null);
});
await test('odd input is answered with nothing, not an error', async () => {
  for (const x of [null, {}, 'x', [null], [{}], [5]]) assert.deepEqual(await hints(member, x), { lines: [], vendor: null });
});

// ---- the words ----
globalThis.location ||= { hostname: 'localhost', href: 'http://localhost/orders/' };
const src = readFileSync(new URL('../orders/js/requestHints.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
const words = new Function('api', 'esc', 'fmtDate', 'todayISO', 'plainQty', 'appUrl', `${src}; return { ago, hintLine, vendorHint, askHints };`)(
  { requestHints: async () => { throw new Error('offline'); } }, (s) => String(s).replace(/</g, '&lt;'), (d) => d, () => '2027-02-01', (q) => String(q), (p) => `/${p}`);
const plain = (html) => html.replace(/<[^>]+>/g, '');
await test('the words: shelf, requests and vendor', async () => {
  assert.equal(plain(words.hintLine({ shelf: { id: 'i', name: 'N', qty: 12, reserved: 0, place: 'Cabinet A', places: 1, counted: '2027-01-11T15:00:00Z' } })), '12 on the shelf in Cabinet A (counted 3 weeks ago)');
  assert.equal(plain(words.hintLine({ shelf: { id: 'i', name: 'N', qty: 12, reserved: 5, place: 'Cabinet A', places: 2, changed: '2027-01-31T15:00:00Z' } })), '12 on the shelf in Cabinet A and 1 other place (last changed yesterday), 5 reserved for Workbench items');
  assert.equal(plain(words.hintLine({ requests: [{ number: 'SG27-041', status: 'Ordered', ordered: '2027-01-29' }, { number: 'SG27-050', status: 'Submitted' }], more: 1 })),
    'SG27-041 has this too, ordered 3 days ago · SG27-050 has this too, waiting for approval · 1 more request has it');
  assert.equal(plain(words.hintLine({ shelf: { id: 'i', name: 'N', qty: 1, place: 'A', places: 1, counted: '2027-02-01T15:00:00Z' }, requests: [{ number: 'S-1', status: 'Approved' }, { number: 'S-2', status: 'Submitted' }], more: 1 })),
    '1 on the shelf in A (counted today) · S-1 has this too, approved, not ordered yet · 2 more requests have it');
  assert.equal(words.hintLine(undefined), '');
  assert.equal(words.vendorHint({ days: 6, orders: 9 }, '').text, 'Usually here about 6 days after ordering (last 9 orders).');
  assert.deepEqual(['2027-02-07', '2027-02-06', '2027-01-20'].map((d) => words.vendorHint({ days: 6, orders: 9 }, d).late), [false, true, false], 'the day itself is fine; a past date has its own note');
});
await test('a database from before 111, or one that doesn\'t answer: nothing is said', async () => {
  assert.equal(await words.askHints({ schemaVersion: 110 }, [{ name: 'x' }], '', null), null);
  assert.equal(await words.askHints({ schemaVersion: 111 }, [{ name: 'x' }], '', null), null);
});

console.log(`\n${passed} passed`);
