/**
 * The made-up team of the usability test: 30 people in the middle of a season, on Tuesday 10 November 2026, five past ten in
 * the morning in Florida. Nobody and nothing here is real.
 *
 * Everything is saved through the same database functions the pages call, day by day, with a pretend clock. It takes about half a
 * minute and is kept in the computer's temporary folder until a migration or this file changes; every tester starts from a copy of it.
 *
 *   node tools/usability/world.mjs        makes it (if needed) and says who and what is in it
 *
 * For the checks: worldFile() gives the two files, openWorld() a copy to ask questions, dbOn() the same questions on another copy.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const HERE = fileURLToPath(import.meta.url);
export const TODAY = '2026-11-10';
/** The moment every tester starts, as the pages and the database see it. */
export const NOW = Date.parse('2026-11-10T15:05:00Z');
export const PASSWORD = ['made', 'up', '2026'].join('-');
const DAY = 864e5;

// ---- the people: key → name, home subsystem, roles ------------------------------------------------------------------
export const DIVISIONS = {
  Aerostructures: ['Shell', 'Canopy'], 'Vehicle Dynamics': ['Chassis', 'Suspension'], Powertrain: ['Battery Pack', 'Motor', 'Solar Array'],
  Electrical: ['Telemetry', 'Low Voltage'], Business: ['Sponsorship', 'Outreach'],
};
const divisionOf = (sub) => Object.keys(DIVISIONS).find((d) => DIVISIONS[d].includes(sub));
/** What each key is for is in README.md. `roles` leaves out "member", which everybody on the team has. */
export const PEOPLE = {
  admin: ['Avery Abbott', 'Telemetry', ['admin']],
  president: ['Elena Eriksen', 'Outreach', ['president', 'eboard']],
  treasurer: ['Camila Castellano', 'Sponsorship', ['treasurer', 'eboard']],
  sponsors: ['Dante Delgado', 'Sponsorship', ['coordinator']],
  ce: ['Blake Barros', 'Battery Pack', ['ce']],
  ceMech: ['Gianna Grier', 'Chassis', ['ce']],
  lead: ['Hassan Haddad', 'Battery Pack', ['subsystem_lead']],
  leadChassis: ['Imani Iyer', 'Chassis', ['subsystem_lead']],
  leadArray: ['Jonah Jennings', 'Solar Array', ['subsystem_lead']],
  leadTelemetry: ['Kavya Kowalski', 'Telemetry', ['subsystem_lead']],
  leadShell: ['Liam Lindqvist', 'Shell', ['subsystem_lead']],
  shopkeeper: ['Marisol Moreau', 'Low Voltage', ['inventory_manager']],
  member: ['Nadia Nakamura', 'Battery Pack', []],
  member2: ['Owen Okafor', 'Chassis', []],
  member3: ['Paloma Petrov', 'Telemetry', []],
  member4: ['Quinn Quintero', 'Shell', []],
  member5: ['Rafael Rahman', 'Battery Pack', []],
  member6: ['Sofia Santoro', 'Solar Array', []],
  member7: ['Tariq Thibault', 'Suspension', []],
  member8: ['Uma Ueda', 'Motor', []],
  member9: ['Victor Vasquez', 'Outreach', []],
  member10: ['Wren Whitlock', 'Low Voltage', []],
  member11: ['Ximena Xiong', 'Canopy', []],
  member12: ['Yusuf Yamada', 'Chassis', []],
  newMember: ['Zara Zielinski', 'Battery Pack', []],
  guest: ['Andre Achebe', null, null],
  guest2: ['Bianca Bergstrom', null, null],
  alum: ['Caleb Chaudhry', null, 'alum'],
  alum2: ['Daria Duarte', null, 'alum'],
  former: ['Emeka Estrada', 'Motor', []],
};
export const emailOf = (key) => { const [name, , roles] = PEOPLE[key]; const at = name.toLowerCase().replace(/\W+/g, '.'); return roles === 'alum' ? `${at}@example.com` : `${at}@practice.ufl.edu`; };

// ---- the files ---------------------------------------------------------------------------------------------------------
/** → { db: the database (a tarball), info: people and named things (JSON) }. Made when it isn't there. */
export async function worldFile({ say = () => {} } = {}) {
  const all = createHash('sha256').update(readFileSync(HERE)).update(readFileSync(join(ROOT, 'tools/fake-supabase.js')));
  const migrations = join(ROOT, 'supabase/migrations');
  for (const f of readdirSync(migrations).sort()) all.update(f).update(readFileSync(join(migrations, f)));
  const dir = join(tmpdir(), 'onesolar-usability');
  mkdirSync(dir, { recursive: true });
  const base = join(dir, `world-${all.digest('hex').slice(0, 16)}`), files = { db: `${base}.tar.gz`, info: `${base}.json` };
  if (existsSync(files.db) && existsSync(files.info)) return files;
  say('Making the made-up team (once, about half a minute)…');
  const made = await makeWorld(say);
  const mine = `.${process.pid}`;   // two at once: each writes its own, the last one stays
  writeFileSync(files.db + mine, made.tar);
  writeFileSync(files.info + mine, JSON.stringify(made.info, null, 1));
  renameSync(files.db + mine, files.db);
  renameSync(files.info + mine, files.info);
  return files;
}

/** People and named things: { people: { member: { id, name, email, … } }, things: { … } }. */
export const worldInfo = async () => JSON.parse(readFileSync((await worldFile()).info, 'utf8'));

/**
 * The questions a goal may ask. `run(sql, params, as)` is how they get to a database: as = a person's id, or null for its owner.
 *   q(sql, params) → rows · one(sql, params) → the first row · by(who, fn, …args) → calls a function as a person of the world
 */
export function dbOn(run, info) {
  const q = async (sql, params = []) => run(sql, params, null);
  return {
    q,
    one: async (sql, params) => (await q(sql, params))[0],
    by: async (who, fn, ...args) => {
      const id = info.people[who]?.id || who;
      return (await run(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args.map((a) => (Array.isArray(a) && a.some((x) => x && typeof x === 'object') ? JSON.stringify(a) : a)), id))[0]?.r;
    },
  };
}

/** A database from a file, in this process. `about`: what was known of the team it began as, when that isn't today's. → { db (dbOn), info, close } */
export async function openWorld(file, about) {
  const files = await worldFile(), info = JSON.parse(readFileSync(about || files.info, 'utf8'));
  const { PGlite } = await import(pathToFileURL(join(ROOT, 'node_modules/@electric-sql/pglite/dist/index.js')).href);
  const pg = new PGlite({ parsers: { 1082: (v) => v }, loadDataDir: new Blob([readFileSync(file || files.db)]) });
  return { db: dbOn(runOn(pg), info), info, close: () => pg.close() };
}
const runOn = (pg) => async (sql, params, as) => {
  if (!as) return (await pg.query(sql, params)).rows;
  await pg.query(`select set_config('request.jwt.claim.sub', $1, false)`, [as]);
  await pg.exec('set role authenticated');
  try {
    return (await pg.query(sql, params)).rows;
  } finally {
    await pg.exec('reset role');
    await pg.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
};

// ---- making it -----------------------------------------------------------------------------------------------------------
async function makeWorld(say) {
  // Postgres asks Date.now() what time it is: while the team is made, that is the day in the story.
  const real = Date.now;
  let T = Date.parse('2026-08-01T14:00:00Z');
  Date.now = () => T;
  try {
    return await story(say, { at: (t) => { T = Math.max(T, t); }, tick: () => { T += 20_000 + (T % 7) * 1000; }, now: () => T });
  } finally {
    Date.now = real;
  }
}

async function story(say, clock) {
  const { PGlite } = await import(pathToFileURL(join(ROOT, 'node_modules/@electric-sql/pglite/dist/index.js')).href);
  const pg = new PGlite({ parsers: { 1082: (v) => v } });
  await pg.exec(readFileSync(join(ROOT, 'tools/fake-supabase.js'), 'utf8').match(/const STUB = `([\s\S]*?)`;/)[1]);
  await pg.exec('create schema if not exists fake_meta; create table if not exists fake_meta.migrations (name text primary key)');
  const dir = join(ROOT, 'supabase/migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync(join(dir, f), 'utf8'));
    await pg.query('insert into fake_meta.migrations values ($1)', [f]);
  }
  const info = { today: TODAY, now: NOW, people: {}, things: {} }, { people, things } = info;
  const db = dbOn(runOn(pg), info), { q, one } = db;
  const by = async (who, fn, ...args) => {
    clock.tick();
    try { return await db.by(who, fn, ...args); } catch (e) { throw new Error(`${who} ${fn}(${JSON.stringify(args).slice(0, 300)}): ${e.message} ${e.detail || ''}`); }
  };
  /** What still has to happen, by day. The clock only goes forward, so what follows an order days later waits here for its day. */
  const agenda = [];
  let turn = 0;
  const later = (ago, act) => agenda.push({ ago: Math.max(0, ago), act, turn: ++turn });
  // The same "chance" every time: the team must not differ from one release to the next.
  let seed = 20261110;
  const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = (list) => list[Math.floor(random() * list.length)], int = (a, b) => a + Math.floor(random() * (b - a + 1)), chance = (p) => random() < p;
  const day = (n) => new Date(NOW + n * DAY).toISOString().slice(0, 10);
  /** n days from today at an hour in Florida (UTC-4 until 1 November, UTC-5 after). */
  const at = (n, hour, min = 0) => { const d = day(n); return Date.parse(`${d}T00:00:00Z`) + (hour + (d < '2026-11-01' ? 4 : 5)) * 36e5 + min * 6e4; };
  const iso = (t) => new Date(t).toISOString();
  const on = (n, hour = 14) => clock.at(at(n, hour));

  // ---- people
  const subs = {}, divs = {};
  const signUp = async (key) => {
    clock.tick();
    const [name, , roles] = PEOPLE[key], id = randomUUID(), email = emailOf(key);
    await q('insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, $3, $4)', [id, email, PASSWORD, { full_name: name, ...(roles === 'alum' ? { sgaa: 'alum' } : {}) }]);
    people[key] = { id, name, email, sub: PEOPLE[key][1], division: PEOPLE[key][1] && divisionOf(PEOPLE[key][1]), roles: Array.isArray(roles) ? ['member', ...roles] : [roles === 'alum' ? 'alumni' : 'guest'] };
  };
  on(-90);
  await signUp('admin');
  await q('delete from profile_roles where user_id = $1', [people.admin.id]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'admin'), ($1, 'member')`, [people.admin.id]);
  await q('update profiles set accepted_at = now() where id = $1', [people.admin.id]);
  for (const [i, d] of Object.keys(DIVISIONS).entries()) {
    divs[d] = (await one('select id from org_divisions where name = $1', [d]))?.id || await by('admin', 'org_save_division', null, d, i + 1);
    for (const [k, s] of DIVISIONS[d].entries()) subs[s] = await by('admin', 'org_save_subsystem', null, divs[d], s, k + 1);
  }
  things.divisions = divs; things.subsystems = subs;
  const admit = async (key, accepter = 'admin') => {
    const p = people[key];
    if (key !== 'admin') await by(accepter, 'accept_member', p.id);
    if (p.roles.length > 1 && key !== 'admin') await by('admin', 'set_user_roles', p.id, p.roles);
    await by('admin', 'set_person_org', p.id, JSON.stringify([{ division_id: divs[p.division], subsystem_id: subs[p.sub], main: true }]));
  };
  await admit('admin');
  const waiting = ['newMember', 'guest', 'guest2', 'alum', 'alum2'];
  for (const key of Object.keys(PEOPLE)) if (key !== 'admin' && !waiting.includes(key)) { await signUp(key); await admit(key); }
  for (const [s, key] of [['Battery Pack', 'lead'], ['Chassis', 'leadChassis'], ['Solar Array', 'leadArray'], ['Telemetry', 'leadTelemetry'], ['Shell', 'leadShell']]) await by('admin', 'org_choose_leads', subs[s], [people[key].id]);
  say('  the people');

  // ---- money: the order form's subsystems, budgets, where the money comes from
  const setting = async (key) => (await one('select value from app_settings where key = $1', [key])).value;
  const form = await setting('form');
  await by('admin', 'update_settings', 'form', { ...form, requestFields: form.requestFields.map((x) => (x.key === 'budget_line' ? { ...x, hidden: false } : x)), subsystems: [...Object.keys(subs), 'Other'] });
  const budgets = { 'Battery Pack': 14000, Motor: 6000, 'Solar Array': 12000, Chassis: 9000, Suspension: 7000, Shell: 10000, Canopy: 2500, Telemetry: 3000, 'Low Voltage': 3500, Outreach: 1200, Sponsorship: 600, Travel: 9000 };
  await by('treasurer', 'set_budgets', { rev: (await setting('workflow')).budgets.rev, block: false, field: 'budget_line', amounts: Object.fromEntries(Object.entries(budgets).map(([k, v]) => [k, String(v)])), order: Object.keys(budgets), parents: {} });
  things.budgets = budgets;
  things.funds = {};
  for (const [name, kind, expected, received, when] of [['Student Government', 'allocation', 18000, 18000, -60], ['College of Engineering', 'allocation', 12000, 6000, 20], ['Company sponsors', 'sponsor', 40000, 0, 45], ['Crowdfunding', 'other', 5000, 1210, 30]])
    things.funds[name] = await by('treasurer', 'save_fund', null, { name, kind, expected: String(expected), received: String(received), expected_on: day(when) });

  // ---- Inventory
  const places = {};
  places.Shop = await by('shopkeeper', 'inventory_save_location', null, { code: 'SHOP', name: 'Shop', kind: 'shop' });
  for (const [code, name] of [['CAB-A', 'Cabinet A: fasteners'], ['CAB-B', 'Cabinet B: electrical'], ['CAB-C', 'Cabinet C: composites'], ['RACK', 'Metal rack'], ['OFFICE', 'Office shelf']])
    places[name] = await by('shopkeeper', 'inventory_save_location', null, { code, name, kind: 'cabinet', parent_id: places.Shop });
  things.places = places;
  things.parts = {};
  const part = async (name, supplier, cost, qty, place, low = 5) => {
    const id = await by('shopkeeper', 'inventory_save_item', null, { name, unit: 'ea', unit_cost: cost, reorder_point: low, reorder_qty: low * 3, default_location_id: places[place], confirm_duplicate: true, supplier: { supplier } });
    if (qty) await by('shopkeeper', 'inventory_receive', randomUUID(), { item_id: id, location_id: places[place], qty, note: 'First count' });
    things.parts[name] = { id, place, qty };
  };
  for (const row of [
    ['Kapton tape 1 inch', 'McMaster-Carr', 13.5, 7, 'Cabinet B: electrical', 3], ['Zip ties 8 inch, pack of 100', 'McMaster-Carr', 6.4, 4, 'Cabinet A: fasteners', 2], ['Nickel strip 0.2 mm, 5 m roll', 'DigiKey', 27.95, 2, 'Cabinet B: electrical', 3],
    ['Heat shrink, assorted box', 'DigiKey', 11.98, 6, 'Cabinet B: electrical', 2], ['14 AWG silicone wire, red', 'DigiKey', 16.99, 3, 'Cabinet B: electrical', 2], ['14 AWG silicone wire, black', 'DigiKey', 16.99, 0, 'Cabinet B: electrical', 2],
    ['100 A fuse', 'DigiKey', 36.2, 5, 'Cabinet B: electrical', 2], ['CAN transceiver board', 'DigiKey', 4.88, 12, 'Cabinet B: electrical', 4], ['Carbon fiber cloth, yard', 'Fibre Glast', 42.95, 9, 'Cabinet C: composites', 4],
    ['Epoxy resin, quart', 'Fibre Glast', 48.4, 1, 'Cabinet C: composites', 2], ['Peel ply, yard', 'Fibre Glast', 4.1, 14, 'Cabinet C: composites', 5], ['Vacuum bag tape', 'Fibre Glast', 9.95, 8, 'Cabinet C: composites', 3],
    ['Aluminum tube 1 inch, 6 ft', 'OnlineMetals', 28.4, 6, 'Metal rack', 2], ['Steel plate 1/4 inch', 'OnlineMetals', 61.2, 2, 'Metal rack', 1], ['Safety glasses', 'McMaster-Carr', 3.2, 18, 'Office shelf', 6], ['Nitrile gloves, box', 'McMaster-Carr', 14.1, 3, 'Office shelf', 4],
  ]) await part(...row);
  for (const size of ['M3', 'M4', 'M5', 'M6', 'M8']) for (const kind of ['socket head screw', 'nylock nut', 'washer', 'button head screw']) for (const long of kind.includes('screw') ? [10, 16, 25] : ['']) await part(`${size} ${kind}${long ? ` ${long} mm` : ''}`, 'McMaster-Carr', Number((0.05 + random() / 3).toFixed(2)), int(0, 240), 'Cabinet A: fasteners', 20);
  say('  the stock');

  // ---- orders: [who, title, subsystem, [[item, vendor, qty, price, shipping]], days ago, how far it got, extra]
  things.orders = {};
  const order = async (name, who, sub, items, ago, state, more = {}) => {
    const req = { title: name, requester: people[who].name, subsystem: sub, priority: more.priority || 'Normal', needed_by: more.paid ? '' : day(more.due ?? 14 - ago), justification: more.why || 'For the next build day.', data: { budget_line: budgets[sub] ? sub : 'Travel' }, ...(more.paid ? { already_paid: true, paid_on: day(-ago - 1) } : {}) };
    const lines = items.map(([item_name, vendor, quantity, unit_price, shipping_cost = '']) => ({ item_name, vendor, quantity: String(quantity), unit_price: String(unit_price), shipping_cost: String(shipping_cost), product_link: `https://www.example.com/${vendor.toLowerCase().replace(/\W+/g, '-')}/${int(1000, 9999)}`, part_number: `P-${int(1000, 9999)}`, notes: '' }));
    const number = await by(who, 'save_request', null, req, JSON.stringify(lines), state === 'Draft' || more.paid ? 'draft' : 'submit');
    const { id } = await one('select id from requests where request_number = $1', [number]);
    things.orders[name] = { id, number, who, sub, total: items.reduce((sum, [, , n, p, s = 0]) => sum + n * p + Number(s || 0), 0) };
    if (more.paid) {   // money back needs a picture of the receipt before it is sent (the hands put a made-up picture at every such address)
      await by(who, 'add_attachment', 'request', id, `request/${id}/receipt.jpg`, null, 'receipt.jpg', 48000, 'image/jpeg', '');
      await by(who, 'save_request', id, req, JSON.stringify(lines), 'submit');
    }
    const ce = divisionOf(sub) === 'Vehicle Dynamics' || divisionOf(sub) === 'Aerostructures' ? 'ceMech' : 'ce';
    const step = (days, fn) => later(ago - days, fn);
    if (['Draft', 'Submitted'].includes(state)) return id;
    if (state === 'Changes Requested') { step(1, () => by(ce, 'review_request', id, 'request_changes', more.said || 'Please add how many we have left.')); return id; }
    if (state === 'Rejected') { step(1, () => by(ce, 'review_request', id, 'reject', more.said || 'We already have these in the shop.')); return id; }
    step(1, () => by(ce, 'review_request', id, 'approve', ''));
    if (state === 'Approved') return id;
    if (state === 'Cancelled') { step(3, () => by('treasurer', 'cancel_request', id, 'Out of stock everywhere')); return id; }
    if (state === 'Paid back') { step(3, () => by('treasurer', 'mark_paid_back', id, day(-Math.max(0, ago - 3)), things.orders[name].total)); return id; }
    step(3, () => by('treasurer', 'mark_ordered', id, day(-Math.max(0, ago - 3)), String(int(6000, 9999)), ''));
    if (state === 'Ordered') return id;
    if (state === 'Partly here') { step(8, async () => by('treasurer', 'set_items_arrived', id, [(await one('select id from request_items where request_id = $1 order by position limit 1', [id])).id], true, day(-Math.max(0, ago - 8)), 'First box')); return id; }
    step(9, () => by('treasurer', 'mark_received', id, day(-Math.max(0, ago - 9)), 'On the shelf by the door'));
    return id;
  };
  /** The older ones, so lists are as long as they would be. Oldest first: the clock only goes forward. */
  const usual = {
    'Battery Pack': [['Cell holders', 'DigiKey', 4.2], ['Nickel strip', 'DigiKey', 27.95], ['Fish paper sheet', 'McMaster-Carr', 12.88], ['Thermistors', 'DigiKey', 1.9]], Chassis: [['Steel tube 4130', 'OnlineMetals', 74.5], ['Welding rod', 'McMaster-Carr', 18.25], ['Rivet nuts M6', 'McMaster-Carr', 32.99]],
    Suspension: [['Rod ends 3/8 inch', 'McMaster-Carr', 11.42], ['Coil spring', 'McMaster-Carr', 62.5]], Shell: [['Carbon fiber cloth', 'Fibre Glast', 42.95], ['Epoxy resin', 'Fibre Glast', 48.4]], Canopy: [['Clear polycarbonate sheet', 'McMaster-Carr', 88]],
    Motor: [['Motor bearings', 'McMaster-Carr', 8.91], ['Hall sensors', 'DigiKey', 2.43]], 'Solar Array': [['Busbar ribbon', 'DigiKey', 22.4], ['Encapsulant film', 'McMaster-Carr', 96]], Telemetry: [['GPS module', 'DigiKey', 39.5], ['Antenna 915 MHz', 'DigiKey', 17.3]], 'Low Voltage': [['Connector kit', 'DigiKey', 12.71], ['Horn', 'McMaster-Carr', 21.4]], Outreach: [['Sticker sheets', 'VistaPrint', 29]],
  };
  const named = [
    [70, 'Cell tester clips', 'member', 'Battery Pack', [['Kelvin clips', 'DigiKey', 4, 9.5]], 'Received'],
    [41, 'Jack stands', 'member2', 'Chassis', [['Jack stand, pair', 'McMaster-Carr', 2, 54]], 'Cancelled'],
    [30, 'Folding table for the pit', 'member9', 'Outreach', [['Folding table 6 ft', 'McMaster-Carr', 1, 79]], 'Rejected'],
    [27, 'Ice and water for test day', 'member5', 'Battery Pack', [['Ice and water', 'Corner store', 1, 18.6]], 'Paid back', { paid: true, why: 'We ran out during the test.' }],
    [19, 'Battery box hinges and latches', 'member', 'Battery Pack', [['Stainless hinge', 'McMaster-Carr', 4, 7.85], ['Draw latch', 'McMaster-Carr', 4, 12.4, 9]], 'Partly here'],
    [16, 'Brake lines', 'member7', 'Suspension', [['Brake line kit', 'McMaster-Carr', 1, 64.5, 8]], 'Ordered'],
    [12, 'Cell spacers', 'member', 'Battery Pack', [['3D printed cell spacer', 'Protolabs', 40, 1.6, 12]], 'Ordered'],
    [9, 'Wheel bearings', 'member12', 'Chassis', [['Wheel bearing 6205', 'McMaster-Carr', 8, 8.91]], 'Approved', { due: 3 }],
    [7, 'Coolant fittings', 'member5', 'Battery Pack', [['Push fitting 1/4 inch', 'McMaster-Carr', 12, 5.1, 7]], 'Changes Requested', { said: 'Which size are the hoses? Please check and send it again.' }],
    [6, 'Pit display screen', 'member3', 'Telemetry', [['10 inch screen', 'DigiKey', 1, 118]], 'Approved', { due: 10 }],
    [5, 'Crimp tool', 'member', 'Battery Pack', [['Hex crimp tool', 'McMaster-Carr', 1, 46.2, 6]], 'Changes Requested', { said: 'Low Voltage has one already. Can you borrow theirs, or say why not?' }],
    [4, 'Parking for test day', 'member10', 'Low Voltage', [['Parking, two cars', 'City parking', 1, 24]], 'Submitted', { paid: true, why: 'The lot behind the stadium wanted money this time.' }],
    [3, 'Bus bar copper', 'member', 'Battery Pack', [['Copper bar 3 mm x 20 mm', 'OnlineMetals', 6, 21.3, 14]], 'Submitted', { due: 9, priority: 'High', why: 'For modules 5 and 6. We start on Saturday the 21st.' }],
    [2, 'Array test leads', 'member6', 'Solar Array', [['MC4 test leads', 'DigiKey', 3, 16.8]], 'Submitted', { due: 8 }],
    [2, 'Seat foam', 'member2', 'Chassis', [['Seat foam kit', 'McMaster-Carr', 1, 88]], 'Submitted', { due: 12 }],
    [1, 'Spare fuses', 'member', 'Battery Pack', [['100 A fuse', 'DigiKey', 3, 36.2]], 'Draft', { due: 20 }],
  ];
  const older = [];
  for (let i = 0; i < 44; i++) {
    const sub = pick(Object.keys(usual)), who = pick(Object.keys(people).filter((k) => people[k].sub === sub && k !== 'former')) || 'member', lead = pick(usual[sub])[1], items = usual[sub].filter((x) => x[1] === lead).slice(0, int(1, 3)).map(([n, v, p]) => [n, v, int(1, 9), p, chance(0.4) ? int(5, 25) : '']);
    const ago = 84 - i * 1.7;
    older.push([Math.round(ago), `${items[0][0]}${items.length > 1 ? ' and more' : ''} (${i + 1})`, who, sub, items, ago > 30 ? (chance(0.9) ? 'Received' : 'Rejected') : ago > 16 ? pick(['Received', 'Ordered', 'Ordered']) : pick(['Ordered', 'Approved', 'Approved']), {}]);
  }
  const orderWork = [...older, ...named].map(([ago, name, who, sub, items, state, more]) => [ago, () => order(name, who, sub, items, ago, state, more)]);

  // ---- Workbench
  things.spaces = {}; things.items = {};
  for (const [name, id] of Object.entries(subs)) things.spaces[name] = await one('select id, key, name from pm_projects where subsystem_id = $1', [id]);
  const kinds = {};
  for (const [name, s] of Object.entries(things.spaces)) if (s) kinds[name] = await q('select id, name, level, workflow_id from pm_types where project_id = $1 order by level, sort', [s.id]);
  /** `to`: how many steps along its way (0 = not started, 'done' = all of it). */
  const item = async (title, { who = 'lead', space = 'Battery Pack', owner = null, start, due, to = 0, kind = /task/i, under, blocked, steps = [], text = '', priority = 'medium', say: said } = {}) => {
    const type = kinds[space].find((t) => kind.test(t.name)) || kinds[space][0];
    const made = await by(who, 'pm_create_item', randomUUID(), { project_id: things.spaces[space].id, type_id: type.id, title, description: text, owner_id: owner ? people[owner].id : undefined, priority, start_date: start === undefined ? undefined : day(start), due_date: due === undefined ? undefined : day(due), parent_id: under ? things.items[under].id : undefined });
    things.items[title] = { id: made.id, key: made.key, space, owner };
    if (steps.length) for (const [t, done] of steps) { const id = randomUUID(); await by(who, 'pm_add_check', made.id, id, t); if (done) await by(who, 'pm_tick_check', made.id, id, true); }
    for (let i = 0; i < (to === 'done' ? 8 : to); i++) {
      const now = await one('select i.status_id, i.category, s.sort from pm_items i join pm_statuses s on s.id = i.status_id where i.id = $1', [made.id]);
      if (now.category === 'done') break;
      const [next] = await q(`select t.id from pm_transitions t join pm_statuses s on s.id = t.to_status where t.workflow_id = $1 and (t.from_status is null or t.from_status = $2) and s.sort > $3 and s.category <> 'cancelled' order by s.sort limit 1`, [type.workflow_id, now.status_id, now.sort]);
      if (!next) break;
      await by(who, 'pm_transition', made.id, next.id, {});
    }
    if (blocked) await by(who, 'pm_update_item', made.id, null, { blocked: true, blocked_reason: blocked });
    for (const [w, t] of said || []) await by(w, 'pm_comment', made.id, t, []);
    return made.id;
  };
  const big = /project|epic/i;
  const work = [
    [60, () => item('Build pack number 2', { kind: big, owner: 'lead', start: -60, due: 45, text: 'The whole pack: eight modules, the box, the wiring.' })],
    [58, () => item('Sort the cells by capacity', { owner: 'member5', under: 'Build pack number 2', start: -55, due: -30, to: 'done' })],
    [40, () => item('Weld modules 1 to 4', { owner: 'member', under: 'Build pack number 2', start: -38, due: -12, to: 'done' })],
    [20, () => item('Draw the bus bars', { owner: 'member', under: 'Build pack number 2', start: -18, due: -4, to: 1, priority: 'high', steps: [['Measure the gap between modules', true], ['Draw the bar', true], ['Add the bolt sizes', false], ['Ask somebody to check it', false]], say: [['lead', 'The gap is 22 mm on the real one, not 20.']] })],
    [18, () => item('Weld modules 5 to 8', { owner: 'member', under: 'Build pack number 2', start: 4, due: 18 })],
    [15, () => item('Test the fuse box at full load', { owner: 'member5', under: 'Build pack number 2', start: -10, due: 6, to: 1, blocked: 'Waiting for the crimp tool' })],
    [12, () => item('Weigh the finished pack', { under: 'Build pack number 2', due: 40 })],
    [10, () => item('Clean up the welding corner', { who: 'member', due: 2 })],
    [0.9, () => item('Order spare cell holders', { owner: 'newMember', due: 9, text: 'Find out how many are left on the shelf first.' })],
    [48, () => item('Frame for the new car', { who: 'leadChassis', space: 'Chassis', kind: big, owner: 'leadChassis', start: -45, due: 60 })],
    [44, () => item('Roll hoop drawing', { who: 'leadChassis', space: 'Chassis', owner: 'member2', under: 'Frame for the new car', due: -20, to: 'done' })],
    [22, () => item('Cut the floor tubes', { who: 'leadChassis', space: 'Chassis', owner: 'member12', under: 'Frame for the new car', start: -15, due: -2, to: 1 })],
    [14, () => item('Seat mounts', { who: 'leadChassis', space: 'Chassis', owner: 'member2', due: 12 })],
    [33, () => item('Array wiring, left side', { who: 'leadArray', space: 'Solar Array', owner: 'member6', start: -28, due: 5, to: 1 })],
    [21, () => item('Test the pit display', { who: 'leadTelemetry', space: 'Telemetry', owner: 'member3', due: 8, to: 1 })],
    [26, () => item('Sand the nose mold', { who: 'leadShell', space: 'Shell', owner: 'member4', due: -6, to: 1 })],
  ];
  const jobs = ['Photograph', 'Label', 'Measure', 'Clean', 'Check'], what = { 'Battery Pack': ['the cell holders', 'the sensor wires', 'the lid seal'], Chassis: ['the weld fixtures', 'the seat rails', 'the jack points'], 'Solar Array': ['the cell stringing', 'the bypass diodes'], Telemetry: ['the antenna mast', 'the data logger'], Shell: ['the layup table', 'the old mold'], Suspension: ['the uprights', 'the steering stops'], 'Low Voltage': ['the horn wiring', 'the brake lights'], Motor: ['the spare hub', 'the phase wires'] };
  const leadOf = { 'Battery Pack': 'lead', Chassis: 'leadChassis', 'Solar Array': 'leadArray', Telemetry: 'leadTelemetry', Shell: 'leadShell', Suspension: 'member7', 'Low Voltage': 'shopkeeper', Motor: 'member8' };
  for (let i = 0; i < 56; i++) { const space = pick(Object.keys(what)), ago = int(1, 70), owner = chance(0.75) ? pick(Object.keys(people).filter((k) => people[k].sub === space && !['former', 'newMember', 'member'].includes(k))) : null; work.push([ago, () => item(`${pick(jobs)} ${pick(what[space])}`, { who: leadOf[space], space, owner, due: chance(0.7) ? int(-8, 40) : undefined, to: ago > 35 ? 'done' : int(0, 2) }).then(() => {})]); }

  // ---- Events: past ones with who came, coming ones, a meeting-time poll, shifts
  const cats = Object.fromEntries((await q('select id, name from ev_categories')).map((c) => [c.name, c.id]));
  things.events = {};
  const event = async (title, who, n, hour, hours, cat, invite, location, more = {}) => {
    const e = await by(who, 'ev_save_event', null, { title, category_id: cats[cat], starts_at: iso(at(n, hour)), ends_at: iso(at(n, hour + hours)), location, invite, ask_rsvp: true, allow_walkins: true, late_after_min: 15, ...more });
    things.events[title] = { id: e.id, who, starts: iso(at(n, hour)) };
    return e.id;
  };
  const past = (title, who, n, hour, hours, cat, invite, location, came = 0.7) => [[-n + 6, () => event(title, who, n, hour, hours, cat, invite, location)], [-n, async () => {
    const { id } = things.events[title];
    clock.at(at(n, hour));
    await by(who, 'ev_set_checkin', id, true);
    for (const { user_id } of await q('select i.user_id from ev_invitees i join profiles p on p.id = i.user_id where i.event_id = $1 order by p.full_name', [id])) if (chance(user_id === people.member.id ? 1 : came) && (n < -30 || user_id !== people.former.id)) await by(who, 'ev_host_check_in', id, user_id, chance(0.12), {});
    await by(who, 'ev_set_checkin', id, false);
  }]];
  const everyone = { all: true }, pack = { subsystems: [subs['Battery Pack']] };
  const calendar = [
    ...past('General meeting, September', 'president', -56, 18, 1, 'Town hall', everyone, 'Engineering building, room 100', 0.85),
    ...past('Battery workday 1', 'lead', -45, 10, 5, 'Workday', pack, 'Shop'),
    ...past('General meeting, October', 'president', -28, 18, 1, 'Town hall', everyone, 'Engineering building, room 100', 0.7),
    ...past('First drive of the old car', 'ce', -17, 9, 6, 'Testing day', { divisions: [divs.Powertrain, divs.Electrical] }, 'Parking lot behind the stadium', 0.6),
    ...past('Battery workday 2', 'lead', -10, 10, 5, 'Workday', pack, 'Shop', 0.9),
    [5, () => event('General meeting, November', 'president', 2, 18, 1, 'Town hall', everyone, 'Engineering building, room 100')],
    [4, () => event('Battery workday 3', 'lead', 4, 10, 5, 'Workday', pack, 'Shop', { notes: 'We weld. Closed shoes, please.' })],
    [4, () => event('Test day before Thanksgiving', 'ce', 11, 9, 7, 'Testing day', everyone, 'Parking lot behind the stadium')],
    [3, () => event('Pizza night', 'president', 9, 19, 2, 'Social', everyone, 'Shop')],
  ];
  const plans = async () => {
    things.poll = {};
    const dates = [day(6), day(7), day(8)];
    const poll = await by('lead', 'ev_save_poll', null, { title: 'When do we review the bus bars?', dates, day_start: 960, day_end: 1200, slot_min: 60, invite: pack });
    things.poll = { id: poll.id, title: 'When do we review the bus bars?', dates };
    await by('member5', 'ev_save_availability', poll.id, { [dates[0]]: '0022', [dates[1]]: '2200', [dates[2]]: '0000' }, '');
    const s = await by('leadTelemetry', 'ev_save_schedule', null, { title: 'Shop desk shifts', notes: 'Somebody at the desk while the shop is open.', invite: everyone, mode: 'self', per_member_max: 3 });
    things.shifts = { id: s.id, title: 'Shop desk shifts', list: {} };
    for (const [label, n, hour] of [['Wednesday evening', 1, 17], ['Friday afternoon', 3, 13], ['Monday evening', 6, 17], ['Tuesday evening', 7, 17]]) {
      const shift = await by('leadTelemetry', 'ev_save_shift', null, { schedule_id: s.id, starts_at: iso(at(n, hour)), ends_at: iso(at(n, hour + 3)), label, roles: [{ name: 'Desk', min: 1, max: 2 }] });
      things.shifts.list[label] = { event: shift.id, role: (await one('select id from ev_shift_roles where event_id = $1', [shift.id])).id };
    }
    await by('leadTelemetry', 'ev_publish_schedule', s.id, 'published', false);
    await by('member', 'ev_sign_up', things.shifts.list['Wednesday evening'].role, '');
    await by('member10', 'ev_sign_up', things.shifts.list['Wednesday evening'].role, '');
    await by('member3', 'ev_sign_up', things.shifts.list['Friday afternoon'].role, '');
    for (const title of ['General meeting, November', 'Battery workday 3', 'Pizza night']) for (const k of ['lead', 'ce', 'member5', 'member3', 'member6', 'president']) if (await one('select 1 as x from ev_invitees where event_id = $1 and user_id = $2', [things.events[title].id, people[k].id])) await by(k, 'ev_rsvp', things.events[title].id, pick(['yes', 'yes', 'yes', 'maybe', 'no']), '');
  };

  // ---- sponsors, purchases that weren't orders, a trip, evals, alumni, files
  things.sponsors = {};
  const sponsor = async (name, stage, kind, amount, more = {}) => {
    const id = await by('sponsors', 'save_sponsor_card', null, { name, stage: 'prospect', kind, amount: String(amount), owner_id: people[more.owner || 'sponsors'].id, contact_name: more.contact || 'Pat Example', contact_email: 'pat@example.com', follow_up: more.follow === undefined ? '' : day(more.follow), tags: [], fund_id: things.funds['Company sponsors'] });
    for (const s of ['contacted', 'talks', 'committed', 'received', 'thanked']) { if (stage === 'prospect') break; await by('sponsors', 'move_sponsor_card', id, stage === 'declined' ? 'declined' : s, int(1, 90)); if (s === stage || stage === 'declined') break; }
    if (stage !== 'prospect') await by('sponsors', 'log_sponsor_contact', id, iso(clock.now()).slice(0, 10), pick(['Sent the packet', 'Called, left a message', 'Talked online, they want to see the car']));
    things.sponsors[name] = { id, stage, amount };
    return id;
  };
  const money = [
    [50, async () => { for (const s of [['Heron Metals', 'received', 'Sponsorship', 5000], ['Palm Robotics', 'thanked', 'In-kind (parts or services)', 1200], ['Cypress Bank', 'declined', 'Donation', 1000]]) await sponsor(...s); }],
    [25, async () => {
      for (const s of [['Osprey Energy', 'talks', 'Sponsorship', 10000, { follow: -3 }], ['Manatee Tools', 'contacted', 'Discount', 500, { follow: 1 }], ['Magnolia Plastics', 'committed', 'Sponsorship', 2500, { follow: 14 }], ['Prairie Print Shop', 'prospect', 'In-kind (parts or services)', 300], ['Lakeside Motors', 'prospect', 'Sponsorship', 3000], ['Sunrise Composites', 'contacted', 'Sponsorship', 4000, { follow: 6 }]]) await sponsor(...s);
      await by('sponsors', 'save_sponsor_promise', null, things.sponsors['Heron Metals'].id, { what: 'Their logo on the car', due_on: day(25), owner_id: people.sponsors.id });
      await by('sponsors', 'save_sponsor_promise', null, things.sponsors['Magnolia Plastics'].id, { what: 'A post about them', due_on: day(-2), owner_id: people.sponsors.id });
    }],
    [35, async () => { for (const [description, amount, category, ago] of [['Trailer rental', 340, 'Travel', 36], ['Shop towels', 42.5, 'Shell', 38], ['Laser cutting', 186, 'Chassis', 37]]) await by('treasurer', 'save_purchase', null, { description, amount: String(amount), category, dept_status: 'paid', purchased_on: day(-ago) }); }],
    [8, async () => {
      const kinds172 = ['Car parts', 'Food', 'Gas', 'Camping'];
      const id = await by('treasurer', 'save_trip', null, JSON.stringify({ name: 'Fall test trip', starts_on: day(-3), ends_on: day(4), category: 'Travel', free_limit: '400', kinds: kinds172.map((name) => ({ name, line: 'Travel' })) }));
      things.trip = { id, name: 'Fall test trip' };
    }],
    [2, async () => { for (const [who, amount, what, kind, shop] of [['member5', '38.20', 'Gas for the trailer', 'Gas', 'Gas station'], ['member3', '14.50', 'Sandwiches', 'Food', 'Corner store']]) await by(who, 'trip_add', randomUUID(), things.trip.id, JSON.stringify({ amount, what, kind, shop, paid_on: day(-2), team_card: false })); }],
  ];
  const evals = [[12, async () => {
    const [form0] = await q(`select id from eval_templates where track_id = 'master' order by created_at desc, label desc limit 1`);
    things.evals = {};
    for (const [who, sent] of [['member5', true], ['member3', true], ['member2', false]]) {
      const ce = ['member2'].includes(who) ? 'ceMech' : 'ce', asked = await by(who, 'eval_questions_for', people[ce].id), list = Array.isArray(asked) ? asked : asked?.questions || [];
      const id = await by(who, 'eval_self_save', null, { type_id: 'member', template_id: form0.id, semester: 'Fall 2026', ce_id: people[ce].id, division: people[who].division, subsystem: people[who].sub, answers: Object.fromEntries(list.map((x, i) => [x.id ?? x.key ?? i, 'I helped on most build days and wrote down what we did.'])) });
      if (sent) await by(who, 'eval_self_submit', id, true);
      things.evals[who] = { self: id };
    }
    things.evals.member3.review = await by('ce', 'eval_start_review', things.evals.member3.self);
  }]];
  const others = [[14, async () => {
    for (const k of ['alum', 'alum2']) { await signUp(k); }
    await by('sponsors', 'sgaa_review_alum', people.alum.id, true, '');
    people.alum.roles = ['alumni'];
    const contact = await by('sponsors', 'sgaa_save_contact', null, { userId: people.sponsors.id, title: 'Business Coordinator', blurb: 'Money and parts', topics: ['giving'] });
    things.needs = {};
    for (const [title, summary, cost, quantity] of [['Battery cells', 'About 400 cells for the new pack', '2400', 'about 400'], ['Somebody who knows brakes', 'An hour with our suspension people', '', '']]) things.needs[title] = await by('sponsors', 'sgaa_save_need', null, { title, summary, body: summary, cost, quantity, status: 'open', contactId: contact, kind: cost ? 'parts' : 'expertise' });
    things.reunion = await by('sponsors', 'sgaa_save_event', null, { title: 'Alumni open shop', body: 'Come and see the car.', location: 'Shop', startsAt: iso(at(25, 11)), endsAt: iso(at(25, 14)), capacity: '40', published: true, rsvpOpen: true });
  }], [6, async () => {
    const { demoProject } = await import(pathToFileURL(join(ROOT, 'tests/support/gatorwire-demo.mjs')).href);
    const made = await by('admin', 'gw_start', 'Practice car wiring', null, 'file', null, JSON.stringify(demoProject()));
    things.wiring = { id: made.car?.id || made.id || made, name: 'Practice car wiring' };
    for (const [folder, sub] of [['Battery', 'Battery Pack'], ['Frame', 'Chassis']]) await q(`insert into sharepoint_channels (library, folder, division_id, subsystem_id) values ('Documents', $1, $2, $3) on conflict (library, folder) do nothing`, [folder, divs[divisionOf(sub)], subs[sub]]);
    for (const [i, [name, folder]] of [['Bus bar drawing.pdf', 'Battery'], ['Pack photos.zip', 'Battery'], ['Cell test results.xlsx', 'Battery'], ['Frame drawing rev B.pdf', 'Frame'], ['How to weld safely.docx', 'Frame']].entries())
      await q(`insert into sharepoint_files (library, item_id, is_folder, last_change, name, ext, folder_path, link, channel, modified_at) values ('Documents', $1, false, 'updated', $2, $3, $4, $5, $4, now())`, [String(i + 1), name, name.split('.').pop(), folder, `https://files.example.com/${i + 1}`]);
  }], [30, () => by('admin', 'deactivate_person', people.former.id, 'Moved away')],
  [2, () => signUp('guest')], [1, () => signUp('guest2')],
  [1, async () => { await signUp('newMember'); await admit('newMember', 'ce'); }]];

  // Everything in the order of its day.
  for (const [ago, act] of [...orderWork, ...work, ...calendar, [1.5, plans], ...money, ...evals, ...others]) later(ago, act);
  while (agenda.length) {
    const next = agenda.reduce((a, b) => (b.ago > a.ago || (b.ago === a.ago && b.turn < a.turn) ? b : a));
    agenda.splice(agenda.indexOf(next), 1);
    on(-next.ago, next.ago < 1 ? 7 : 12);
    await next.act();
  }
  say(`  ${orderWork.length} orders, ${work.length} pieces of work, ${Object.keys(things.events).length} events, ${Object.keys(things.parts).length} parts`);
  clock.at(NOW - 60_000);
  for (const key of ['member', 'lead']) await by(key, 'my_updates_read', null);
  for (const o of Object.values(things.orders)) Object.assign(o, await one('select request_number as number, status from requests where id = $1', [o.id]));
  const tar = Buffer.from(await (await pg.dumpDataDir('gzip')).arrayBuffer());
  await pg.close();
  return { tar, info };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const began = Date.now(), files = await worldFile({ say: console.log }), info = JSON.parse(readFileSync(files.info, 'utf8'));
  console.log(`${files.db}\n${files.info}\n${((Date.now() - began) / 1000).toFixed(1)} s\n`);
  for (const [k, p] of Object.entries(info.people)) console.log(`${k.padEnd(14)}${p.name.padEnd(20)}${(p.sub || '').padEnd(14)}${p.roles.join(', ')}`);
  process.exit(0);
}
