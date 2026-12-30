/**
 * The made-up team of the practice site (tools/clearer-practice.mjs): a year of 60 members using one.solar, day by day,
 * through the same database functions the pages call. Nobody and nothing here is real. Prints how far it is; saves the
 * database to the file given as the first argument.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
const W = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const SAVE_TO = process.argv[2];
const src = readFileSync(W + '/tools/fake-supabase.js', 'utf8');
const { PGlite } = await import(pathToFileURL(W + '/node_modules/@electric-sql/pglite/dist/index.js').href);
const stub = src.match(/const STUB = `([\s\S]*?)`;/)[1];
const names = readdirSync(W + '/supabase/migrations').filter((n) => n.endsWith('.sql')).sort();
const db = new PGlite({ parsers: { 1082: (v) => v } });
await db.exec(`create schema sim;
 create function sim.now() returns timestamptz language sql stable as $$ select pg_catalog.now() + coalesce(nullif(current_setting('sim.offset', true), ''), '0')::interval $$;
 create function sim.today() returns date language sql stable as $$ select sim.now()::date $$;`);
// The pretend clock: every "now" in the rules reads it. With no offset set it is the real time.
const clock = (s) => s.replace(/(?<![\w.])now\(\)/g, 'sim.now()').replace(/(?<![\w.'])current_date\b/g, 'sim.today()');
await db.exec(stub + '\n grant usage on schema sim to anon, authenticated;');
await db.exec('create schema fake_meta; create table fake_meta.migrations (name text primary key)');
for (const n of names) { await db.exec(readFileSync(`${W}/supabase/migrations/${n}`, 'utf8')); await db.query('insert into fake_meta.migrations values ($1)', [n]); }
for (const r of (await db.query(`select pg_get_functiondef(p.oid) d from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f'`)).rows) { const d = clock(r.d); if (d !== r.d) await db.exec(d); }
for (const r of (await db.query(`select c.oid::regclass::text t, a.attname c, pg_get_expr(d.adbin, d.adrelid) e from pg_attrdef d join pg_class c on c.oid=d.adrelid join pg_attribute a on a.attrelid=c.oid and a.attnum=d.adnum where c.relnamespace in ('public'::regnamespace,'auth'::regnamespace) and a.attgenerated=''`)).rows) { const e = clock(r.e.replace(/CURRENT_DATE/g, 'current_date')); if (e !== r.e) await db.exec(`alter table ${r.t} alter column "${r.c}" set default ${e}`); }
console.log('database ready');

// ---- helpers ----
let seed = 20260105; const R = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const chance = (p) => R() < p, pick = (a) => a[Math.floor(R() * a.length)], int = (a, b) => a + Math.floor(R() * (b - a + 1));
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const DAY = 864e5; const iso = (t) => new Date(t).toISOString(), ymd = (t) => iso(t).slice(0, 10);
let T = Date.parse('2026-01-05T14:00:00Z');
const q = async (s, p = []) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const setClock = () => db.query(`select set_config('sim.offset', $1, false)`, [`${Math.round((T - Date.now()) / 1000)} seconds`]);
const stats = {}, refused = {};
const log = []; // what happened, for the report
/** Do something as a person, the way the page would. Refusals are counted, not hidden. */
async function by(p, fn, ...args) {
  T += int(5, 60) * 1000; await setClock();
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [p?.id || '']);
  await db.exec('set role authenticated');
  try {
    const r = (await db.query(`select public.${fn}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args)).rows[0]?.r;
    stats[fn] = (stats[fn] || 0) + 1; return r;
  } catch (e) {
    const k = `${fn}: ${e.message.slice(0, 170)}`; (refused[k] ||= { n: 0, first: ymd(T), who: p?.name, roles: p?.roles }).n++;
    return undefined;
  } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); }
}
const hour = (h) => { T = Math.max(T, Math.floor(T / DAY) * DAY + h * 36e5 + int(0, 40) * 6e4); };

// ---- the team ----
const FIRST = 'Avery Blake Camila Dante Elena Felix Gianna Hassan Imani Jonah Kavya Liam Marisol Nadia Owen Paloma Quinn Rafael Sofia Tariq Uma Victor Wren Ximena Yusuf Zara Andre Bianca Caleb Daria Emeka Fiona Gabriel Hana Ivan Jasmine Kofi Leila Mateo Noor Oscar Penelope Ravi Simone Theo Valeria Wesley Yara Zane Aisha Bruno Clara Diego Esther Finn Grace Hugo Isla Javier Kira Leo Mei Nolan Olive Pedro Rosa Silas Tessa'.split(' ');
const LAST = 'Abbott Barros Castellano Delgado Eriksen Fontaine Grier Haddad Iyer Jennings Kowalski Lindqvist Moreau Nakamura Okafor Petrov Quintero Rahman Santoro Thibault Ueda Vasquez Whitlock Xiong Yamada Zielinski Achebe Bergstrom Chaudhry Duarte Estrada Ferreira Gallagher Holloway Ibarra Jaramillo Kessler Lombardi Mbeki Navarro Ostrowski Pacheco Rosales Sandoval Tran Villareal Weatherby Yilmaz Zapata Ackerman Bellamy Corrigan Dimitrov Espinoza Friedman Guerrero Hartwell Ishikawa Jorgensen Kaplan Lacroix Montague Novak Ortega Prescott Reyes Stavros Tamura'.split(' ');
const ORG = { Mechanical: ['Chassis', 'Suspension', 'Aero', 'Cockpit'], Electrical: ['Battery', 'Solar Array', 'Motor', 'Telemetry', 'Electrical'], Business: ['Sponsorship', 'Outreach'] };
const SUBS = Object.values(ORG).flat(); const divOf = (s) => Object.keys(ORG).find((d) => ORG[d].includes(s));
const people = []; const subs = {}, divs = {};
async function signUp(i, sub, roles, extra = {}) {
  const name = `${FIRST[i]} ${LAST[i]}`; const email = `${FIRST[i]}.${LAST[i]}@ufl.edu`.toLowerCase(); const id = randomUUID();
  await setClock();
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, 'practice-2026', $3)`, [id, email, { full_name: name }]);
  // habits: how much they do, how careless they are, how often they read messages
  const p = { id, name, email, sub, roles, joined: T, energy: 0.35 + R() * 0.65, sloppy: R() * R(), replies: 0.3 + R() * 0.7, active: false, ...extra };
  people.push(p); return p;
}
const admin = await signUp(0, 'Telemetry', ['member', 'admin', 'ce'], { energy: 0.8, sloppy: 0.05 });
await q(`delete from profile_roles where user_id=$1`, [admin.id]); await q(`insert into profile_roles select $1, unnest($2::text[]) on conflict do nothing`, [admin.id, ['admin', 'ce', 'member']]); admin.active = true;
const gen = (await one(`select value from app_settings where key='general'`)).value;
await q(`update app_settings set value=$1 where key='general'`, [{ ...gen, season: '2025-2026', requestIdPrefix: 'SG', seasonPrefix: 'SG25' }]);
for (const d of Object.keys(ORG)) { divs[d] = await by(admin, 'org_save_division', null, d, Object.keys(ORG).indexOf(d) + 1); for (const s of ORG[d]) subs[s] = await by(admin, 'org_save_subsystem', null, divs[d], s, ORG[d].indexOf(s) + 1); }
async function admit(p, accepter = admin) {
  await by(accepter, 'accept_member', p.id);
  await by(admin, 'set_user_roles', p.id, p.roles); p.active = true;
  await by(admin, 'set_person_org', p.id, JSON.stringify([{ division_id: divs[divOf(p.sub)], subsystem_id: subs[p.sub], main: true }]));
}
await by(admin, 'set_person_org', admin.id, JSON.stringify([{ division_id: divs.Electrical, subsystem_id: subs.Telemetry, main: true }]));
const SPECIAL = [['Battery', ['member', 'ce']], ['Chassis', ['member', 'ce']], ['Sponsorship', ['member', 'treasurer', 'eboard']], ['Sponsorship', ['member', 'coordinator']], ['Motor', ['member', 'president', 'eboard']], ['Aero', ['member', 'vp', 'eboard']], ['Outreach', ['member', 'secretary', 'eboard']], ['Electrical', ['member', 'inventory_manager']]];
let idx = 1; for (const [s, r] of SPECIAL) { T += 6e5; await admit(await signUp(idx++, s, r, { energy: 0.7 + R() * 0.3 })); }
for (const s of SUBS) { T += 6e5; await admit(await signUp(idx++, s, ['member', 'subsystem_lead'], { energy: 0.6 + R() * 0.4 })); }
while (idx < 45) { T += 3e5; await admit(await signUp(idx++, SUBS[idx % 11], ['member'], { senior: idx % 6 === 0 })); }
const has = (r) => people.filter((p) => p.active && p.roles.includes(r)); const active = () => people.filter((p) => p.active);
const lead = (s) => has('subsystem_lead').find((p) => p.sub === s) || has('ce')[0];
const treasurer = () => has('treasurer')[0], invMgr = () => has('inventory_manager')[0], coord = () => has('coordinator')[0], ceFor = (s) => { const c = has('ce'); return c.find((p) => divOf(p.sub) === divOf(s)) || c[0]; };
console.log('team', people.length);

// ---- settings: budgets, form, funds ----
const f = (await one(`select value from app_settings where key='form'`)).value;
await by(admin, 'update_settings', 'form', { ...f, requestFields: f.requestFields.map((x) => x.key === 'budget_line' ? { ...x, hidden: false } : x), subsystems: [...SUBS, 'Other'] });
const BUD = { Chassis: 9000, Suspension: 7500, Aero: 11000, Cockpit: 2500, Battery: 16000, 'Solar Array': 14000, Motor: 8000, Telemetry: 3500, Electrical: 5000, Outreach: 1500, Sponsorship: 500, Travel: 12000 };
const budget = async (k) => { const v = (await one(`select value from app_settings where key='workflow'`)).value.budgets; await by(treasurer(), 'set_budgets', { rev: v.rev, block: false, field: v.field || 'budget_line', amounts: Object.fromEntries(Object.entries(BUD).map(([a, b]) => [a, String(Math.round(b * k))])), order: Object.keys(BUD), parents: {} }); };
await budget(1);
const funds = {}; for (const [n, k, e, rc] of [['Student Government', 'allocation', 18000, 18000], ['College of Engineering', 'allocation', 12000, 6000], ['Sponsors', 'sponsor', 40000, 0], ['Crowdfunding', 'other', 5000, 1210]]) funds[n] = await by(treasurer(), 'save_fund', null, { name: n, kind: k, expected: String(e), received: String(rc), expected_on: '2026-02-15' });

// ---- things people buy ----
const PARTS = {
  Chassis: [['1.25" x 0.065" 4130 tube, 8 ft', 'Aircraft Spruce', 74.5], ['TIG filler rod ER70S-2, 1 lb', 'Airgas', 18.25], ['3M DP420 epoxy, 50 mL', 'McMaster-Carr', 24.13], ['Rivnut kit M6', 'Amazon', 32.99], ['Nomex honeycomb core 1/2"', 'ACP Composites', 189]],
  Suspension: [['Rod end 3/8"-24 RH', 'McMaster-Carr', 11.42], ['Spherical bearing COM-6T', 'Aircraft Spruce', 9.8], ['Coilover spring 350 lb', 'Summit Racing', 62.5], ['7075 aluminium plate 12x12x1', 'OnlineMetals', 148.77], ['Grade 8 bolt pack 3/8', 'McMaster-Carr', 14.6]],
  Aero: [['Carbon fibre 2x2 twill, 5 yd', 'Fibre Glast', 214.95], ['West System 105/206 kit', 'Fibre Glast', 129.4], ['Peel ply, 10 yd', 'Fibre Glast', 41], ['Foam tooling board', 'Freeman Supply', 310], ['Vacuum bag tape', 'Fibre Glast', 9.95]],
  Cockpit: [['5-point harness SFI 16.1', 'Summit Racing', 119.99], ['Racing seat foam kit', 'BSCI', 88], ['Steering quick release', 'Summit Racing', 64.5], ['Driver fan 12 V', 'Amazon', 21.49]],
  Battery: [['Molicel P45B 21700 cell', '18650 Battery Store', 5.49], ['Nickel strip 0.2 x 30 mm, 5 m', 'Amazon', 27.95], ['BMS cell board', 'Orion BMS', 412], ['Pack fuse 100 A 170 V', 'DigiKey', 36.2], ['Fish paper sheet', 'McMaster-Carr', 12.88], ['Kapton tape 1"', 'Amazon', 13.5]],
  'Solar Array': [['Maxeon Gen 3 cell', 'SunPower', 6.75], ['EVA encapsulant roll', 'Alibaba', 96], ['MPPT charge controller', 'Elmar Solar', 545], ['Busbar ribbon 5 mm', 'DigiKey', 22.4]],
  Motor: [['Hub motor bearing 6205-2RS', 'McMaster-Carr', 8.91], ['Motor phase cable 6 AWG, 10 ft', 'McMaster-Carr', 39.2], ['Hall sensor SS411A', 'DigiKey', 2.43], ['Magnet wire 18 AWG', 'DigiKey', 28.6]],
  Telemetry: [['ESP32-S3 dev board', 'DigiKey', 14.95], ['CAN transceiver SN65HVD230', 'DigiKey', 2.88], ['915 MHz antenna', 'DigiKey', 17.3], ['PCB order, rev C', 'JLCPCB', 63.4]],
  Electrical: [['Deutsch DT 6-pin kit', 'DigiKey', 12.71], ['14 AWG silicone wire, red 25 ft', 'Amazon', 16.99], ['Anderson PP45 pair', 'DigiKey', 1.62], ['Heat shrink assortment', 'Amazon', 11.98], ['DC-DC converter 96 V to 12 V', 'Vicor', 231]],
  Sponsorship: [['Sponsor packet printing', 'UF Printing', 85]], Outreach: [['Table banner 6 ft', 'VistaPrint', 74.99], ['Sticker sheets, 500', 'StickerMule', 129]] };
const WHY = ['Needed for the next build day.', 'Ours are worn out and we fail inspection without them.', 'For the design in our VDR. Checked the drawing with our lead.', 'asap please', 'We are down to the last two and use about ten a week, so this covers us until spring break.', 'Replacing the one we broke on Saturday.', 'See the cart link, price is with the student discount.'];
const reqs = []; const receivedLines = [];
async function newRequest(p) {
  const sub = p.sub, items = shuffle(PARTS[sub] || PARTS.Electrical); const vendor = items[0][1]; const same = items.filter((x) => x[1] === vendor);
  const list = same.map(([n, v, c]) => ({ item_name: n, vendor: v, product_link: chance(0.8) ? `https://www.example.com/${encodeURIComponent(v.toLowerCase())}/${int(1000, 99999)}` : '', part_number: chance(0.6) ? `${v.slice(0, 2).toUpperCase()}-${int(1000, 9999)}` : '', quantity: String(c < 10 ? int(4, c < 7 && sub === 'Battery' ? 420 : 40) : int(1, 4)), unit_price: String(c), shipping_cost: chance(0.4) ? String(int(5, 38)) : '', notes: chance(0.2) ? pick(['Pack of 10', 'Ship to the shop, not the office', '10% off code on the site']) : '' }));
  const sloppy = chance(p.sloppy * 0.5);
  const req = { title: sloppy ? pick(['parts', 'stuff for saturday', list[0].item_name.toUpperCase(), 'order']) : `${list[0].item_name.split(',')[0]}${list.length > 1 ? ` and ${list.length - 1} more` : ''}`, requester: p.name, subsystem: SUBS.includes(sub) ? sub : 'Other', priority: pick(['Normal', 'Normal', 'Normal', 'High', 'Urgent']), needed_by: sloppy && chance(0.5) ? '' : ymd(T + int(3, 35) * DAY), justification: pick(WHY), data: {} };
  let act = chance(0.08) ? 'draft' : 'submit'; let num = await by(p, 'save_request', null, req, JSON.stringify(list), act);
  if (!num && act === 'submit') { num = await by(p, 'save_request', null, { ...req, needed_by: ymd(T + 14 * DAY) }, JSON.stringify(list), 'submit'); }
  if (!num) return; const r = await one(`select id, status from requests where request_number = $1`, [num]); if (r) reqs.push({ id: r.id, num, p, sub, at: T, st: r.status, next: T + int(0, 4) * DAY + int(1, 9) * 36e5 });
}
const TICKET = () => `${int(6000, 9999)}`;
async function moveOrders() {
  for (const r of reqs) {
    if (T < r.next || r.end) continue;
    const db1 = await one(`select status from requests where id=$1`, [r.id]); if (!db1) { r.end = 1; continue; } r.st = db1.status;
    if (r.st === 'Draft') { if (chance(0.3)) { r.end = 1; } else { r.next = T + 6 * DAY; if (chance(0.25)) await by(r.p, 'delete_request', r.id); } }
    else if (r.st === 'Submitted') { const c = ceFor(r.sub); const who = c.id === r.p.id ? has('ce').find((x) => x.id !== c.id) || c : c; const d = R();
      await by(who, 'review_request', r.id, d < 0.83 ? 'approve' : d < 0.94 ? 'request_changes' : 'reject', d < 0.83 ? (chance(0.3) ? 'Looks good' : '') : d < 0.94 ? pick(['Please add the part numbers', 'Can we get this from McMaster instead? Shipping is faster', 'Quantity looks too high, check with your lead']) : 'We already have these in the shop');
      const s = (await one(`select status from requests where id=$1`, [r.id])).status; r.next = T + int(1, 6) * DAY; if (s === 'Submitted') r.next = T + 2 * DAY; if (s === 'Rejected') r.end = 1; }
    else if (r.st === 'Changes Requested') { if (chance(r.p.sloppy * 0.4) || !r.p.active) { r.end = 1; continue; }
      const its = await q(`select id, item_name, vendor, product_link, part_number, quantity::text, unit_price::text, shipping_cost::text, notes from request_items where request_id=$1 order by position`, [r.id]); const rq = await one(`select title, requester, subsystem, priority, needed_by::text, justification, data from requests where id=$1`, [r.id]);
      await by(r.p, 'save_request', r.id, { ...rq, needed_by: ymd(T + 12 * DAY) }, JSON.stringify(its.map((i) => ({ ...i, part_number: i.part_number || `PN-${int(100, 999)}`, quantity: String(Math.max(1, Math.ceil(i.quantity * 0.8))) }))), 'submit'); r.next = T + int(1, 4) * DAY; }
    else if (r.st === 'Approved') { if (![1, 4].includes(new Date(T).getUTCDay()) || chance(ymd(T) >= '2026-11-28' ? 0.95 : 0.25)) continue; const t = treasurer(); if (!t) continue;
      if (chance(0.03)) { await by(t, 'cancel_request', r.id, 'Out of stock everywhere, talk to me about another part'); r.end = 1; continue; }
      if (chance(0.12)) await by(t, 'update_item_costs', r.id, JSON.stringify((await q(`select id, unit_price from request_items where request_id=$1 limit 1`, [r.id])).map((i) => ({ id: i.id, unit_price: String((i.unit_price * 1.07).toFixed(2)) }))), 'Price went up at checkout');
      await by(t, 'mark_ordered', r.id, ymd(T), TICKET(), chance(0.2) ? 'Split shipment' : ''); await by(t, 'save_purchase', null, { request_id: r.id, dept: pick(['M', 'E']), dept_status: 'sent' }); r.next = T + int(3, 24) * DAY; }
    else if (r.st === 'Ordered') { if (chance(0.1)) { r.end = 1; continue; } const m = invMgr(); const lines = await q(`select id, item_name, quantity, unit_price from request_items where request_id=$1`, [r.id]);
      if (lines.length > 1 && chance(0.25) && !r.part) { r.part = 1; await by(treasurer(), 'set_items_arrived', r.id, [lines[0].id], true, ymd(T), 'First box'); r.next = T + int(2, 12) * DAY; continue; }
      await by(treasurer(), 'mark_received', r.id, ymd(T), pick(['On the shelf by the door', 'Shop, blue bin', 'In the office'])); if (chance(0.7) && m) receivedLines.push({ r, lines, on: T + int(0, 6) * DAY });
      r.end = 1; r.got = 1; }
    else r.end = 1;
  }
}
// ---- inventory ----
const locs = []; const inv = [];
async function openInventory() {
  const m = invMgr(); const shop = await by(m, 'inventory_save_location', null, { code: 'SHOP', name: 'Shop', kind: 'shop' });
  for (const [c, n] of [['CAB-A', 'Cabinet A: fasteners'], ['CAB-B', 'Cabinet B: electrical'], ['CAB-C', 'Cabinet C: composites'], ['FLAM', 'Flammables cabinet'], ['RACK', 'Metal rack'], ['OFFICE', 'Office shelf']]) locs.push(await by(m, 'inventory_save_location', null, { code: c, name: n, kind: 'cabinet', parent_id: shop }));
  const seen = new Set(); for (const [s, l] of Object.entries(PARTS)) for (const [n, v, c] of l) { if (seen.has(n)) continue; seen.add(n); await addItem(m, n, v, c, int(0, 60)); }
  for (let i = 0; i < 90; i++) await addItem(m, `${pick(['M3', 'M4', 'M5', 'M6', 'M8', '1/4-20', '10-32'])} ${pick(['socket head screw', 'nylock nut', 'washer', 'button head screw', 'standoff'])} ${int(6, 60)} mm`, 'McMaster-Carr', 0.05 + R(), int(0, 300));
}
async function addItem(m, name, supplier, cost, qty) { const loc = pick(locs); const id = await by(m, 'inventory_save_item', null, { name, unit: 'ea', unit_cost: +cost.toFixed(2), reorder_point: int(2, 15), reorder_qty: int(10, 50), default_location_id: loc, confirm_duplicate: true, supplier: { supplier } }); if (!id) return; inv.push({ id, name, loc }); if (qty) await by(m, 'inventory_receive', randomUUID(), { item_id: id, location_id: loc, qty, note: 'First count' }); return id; }
async function dailyInventory(k) {
  for (const x of receivedLines.filter((x) => x.on <= T).splice(0)) { receivedLines.splice(receivedLines.indexOf(x), 1); const m = invMgr(); if (!m) continue;
    for (const l of x.lines) { const it = inv.find((i) => i.name === l.item_name); if (it) await by(m, 'inventory_receive', randomUUID(), { item_id: it.id, location_id: it.loc, qty: +l.quantity, note: `From ${x.r.num}` }); } }
  for (const p of active()) if (chance(0.05 * p.energy * k)) { const it = pick(inv); const have = +(await one(`select coalesce(sum(qty),0) s from inventory_stock where item_id=$1 and location_id=$2`, [it.id, it.loc]).catch(() => ({ s: 5 }))).s; const n = have > 0 || chance(0.1) ? Math.max(1, Math.min(have || 2, int(1, 8))) : 0; if (n) await by(p, 'inventory_consume', randomUUID(), { item_id: it.id, location_id: it.loc, qty: n, use_for: 'subsystem', division_id: divs[divOf(p.sub)], subsystem_id: subs[p.sub], note: chance(0.3) ? pick(['Build day', 'Broke one', 'For the test rig']) : '' }); }
}
async function monthlyCount() { const m = invMgr(); const some = shuffle(inv).slice(0, 15); const c = await by(m, 'inventory_count_start', { name: `${iso(T).slice(0, 7)} spot count`, item_ids: some.map((i) => i.id) }); if (!c) return;
  for (const l of await q(`select id, expected from inventory_count_lines where count_id=$1`, [c])) await by(m, 'inventory_count_record', l.id, Math.max(0, +l.expected + (chance(0.2) ? int(-3, 2) : 0)), ''); if (chance(0.8)) { await by(m, 'inventory_count_submit', c); await by(admin, 'inventory_count_reconcile', randomUUID(), c); } }

// ---- Workbench ----
const VERB = ['Design', 'Build', 'Test', 'Order parts for', 'Write VDR section for', 'Review drawing of', 'Machine', 'Weigh and record', 'Fix', 'Document', 'Assemble', 'Simulate'];
const NOUN = { Chassis: ['front roll hoop', 'battery box mounts', 'rear subframe', 'jack points', 'belly pan brackets'], Suspension: ['front upright', 'rear trailing arm', 'steering rack', 'brake pedal box', 'wheel hubs', 'camber plates'], Aero: ['top shell mould', 'canopy', 'wheel fairings', 'array deck layup', 'nose cone'], Cockpit: ['seat', 'harness mounts', 'driver display bracket', 'ventilation duct'], Battery: ['cell holder', 'module 3 busbars', 'BMS wiring', 'pack enclosure', 'fuse box', 'thermal test rig'], 'Solar Array': ['string 2', 'encapsulation jig', 'MPPT mount', 'cell binning', 'bypass diodes'], Motor: ['stator housing', 'phase cables', 'regen settings', 'dyno mount', 'spare hub'], Telemetry: ['CAN logger', 'pit display', 'antenna mast', 'GPS board', 'strategy import'], Electrical: ['main power diagram', 'low voltage harness', 'horn and lights', 'kill switch', 'fuse table'], Sponsorship: ['sponsor packet', 'Ford visit', 'logo sheet', 'thank-you letters'], Outreach: ['Open house', 'middle school visit', 'team video', 'newsletter'] };
const items = []; const flow = {}; // project -> { types, statuses, transitions }
async function spaceFor(s) { return one(`select id, key, name from pm_projects where subsystem_id=$1 limit 1`, [subs[s]]); }
async function newItem(p, s) { const sp = await spaceFor(s); if (!sp) return; flow[sp.id] ||= { types: await q(`select id, name, level, workflow_id from pm_types where project_id=$1 order by level, sort`, [sp.id]) };
  const type = chance(0.12) ? pick(flow[sp.id].types) : flow[sp.id].types.find((t) => /task/i.test(t.name)) || flow[sp.id].types[0];
  const who = chance(0.75) ? pick(active().filter((x) => x.sub === s)) || p : null; const start = T + int(0, 20) * DAY;
  const it = await by(p, 'pm_create_item', randomUUID(), { project_id: sp.id, type_id: type.id, title: chance(0.03) ? 'todo' : `${pick(VERB)} ${pick(NOUN[s])}${chance(0.03) ? ' before the trip, and check every fastener against the list because last time three of them were missing when we got to the track' : ''}`, description: chance(0.45) ? pick(['Match the drawing in SharePoint.\n\n- Check clearance\n- Take photos\n- Update the mass sheet', 'See the notes from Saturday.', 'Finished means **tested on the car**, not only on the bench.']) : '', owner_id: who?.id, priority: pick(['low', 'medium', 'medium', 'high']), start_date: chance(0.5) ? ymd(start) : undefined, due_date: chance(0.7) ? ymd(start + int(4, 40) * DAY) : undefined });
  if (it?.id) items.push({ id: it.id, sp: sp.id, s, who, p, born: T, wf: type.workflow_id, pace: 0.02 + R() * 0.12, title: it.title });
  return it; }
async function workItems(k) {
  for (const it of items) { if (it.done || !it.who?.active || !chance(it.pace * k * it.who.energy)) continue;
    const cur = await one(`select status_id, category, archived_at from pm_items where id=$1`, [it.id]); if (!cur || cur.archived_at) { it.done = 1; continue; } if (cur.category === 'done') { it.done = 1; continue; }
    if (chance(0.12)) { await by(it.who, 'pm_update_item', it.id, null, { blocked: true, blocked_reason: pick(['Waiting on parts', 'Need the CAD from Chassis', 'Shop is closed']) }); continue; }
    if (chance(0.15)) { await by(it.who, 'pm_update_item', it.id, null, { due_date: ymd(T + int(5, 25) * DAY) }); continue; }
    const tr = await q(`select t.id, s.category, s.sort, s.name from pm_transitions t join pm_statuses s on s.id=t.to_status where t.workflow_id=$1 and (t.from_status is null or t.from_status=$2) and t.to_status<>$2 order by s.sort`, [it.wf, cur.status_id]);
    const cs = (await one(`select sort from pm_statuses where id=$1`, [cur.status_id])).sort; const nx = tr.find((x) => x.sort > cs && x.category !== 'cancelled') || pick(tr); if (!nx) { it.done = 1; continue; }
    await by(it.who, 'pm_transition', it.id, nx.id, {}); }
  for (const p of active()) if (items.length && chance(0.1 * p.energy * k)) { const mine = items.filter((i) => i.s === p.sub).slice(-40); if (!mine.length) continue; const it = pick(mine); const at = chance(0.35) ? pick(active()) : null;
    await by(p, 'pm_comment', it.id, `${at ? `@${at.name} ` : ''}${pick(['Can you check this before Saturday?', 'Done on my side, photos are in the folder.', 'Stuck on the clearance, 3 mm short.', 'Moving this to next week, midterms.', 'Weighs 412 g, 60 under the target.', 'who has the torque wrench', 'Updated the drawing to rev B.'])}`, at ? [at.id] : []); }
  for (const p of active()) if (reqs.length && chance(0.02 * p.energy * k)) { const r = pick(reqs.slice(-30)); await by(p, 'os_add_comment', 'request', r.id, `${chance(0.5) ? `@${r.p.name} ` : ''}${pick(['Any update on this?', 'I can pick this up Friday.', 'Is this the right size? The drawing says M6.', 'It shipped, tracking says Thursday.'])}`); }
}
// ---- events ----
const cats = Object.fromEntries((await q(`select id, name from ev_categories`)).map((c) => [c.name, c.id])); const evs = [];
async function plan(p, title, cat, at, hrs, invite, loc, extra = {}) { const e = await by(p, 'ev_save_event', null, { title, category_id: cats[cat], starts_at: iso(at), ends_at: iso(at + hrs * 36e5), location: loc, invite, ask_rsvp: true, allow_walkins: true, late_after_min: 15, ...extra }); if (e?.id) evs.push({ id: e.id, at, p, end: at + hrs * 36e5 }); return e; }
async function dailyEvents(k) {
  for (const e of evs) { if (e.done) continue;
    if (e.at - T < 5 * DAY && !e.asked) { e.asked = 1; for (const { user_id } of await q(`select user_id from ev_invitees where event_id=$1`, [e.id])) { const p = people.find((x) => x.id === user_id); if (p?.active && chance(p.replies * 0.8)) { const a = R(); await by(p, 'ev_rsvp', e.id, a < 0.7 ? 'yes' : a < 0.85 ? 'maybe' : 'no', a > 0.85 ? pick(['Exam', 'Work', 'Out of town']) : ''); } } }
    if (T >= e.at) { e.done = 1; const save = T; T = e.at; await by(e.p, 'ev_set_checkin', e.id, true); for (const { user_id } of await q(`select user_id from ev_invitees where event_id=$1`, [e.id])) { const p = people.find((x) => x.id === user_id); if (p?.active && chance((0.35 + p.energy * 0.5) * Math.min(1, k + 0.3))) await by(e.p, 'ev_host_check_in', e.id, p.id, chance(0.15), {}); } await by(e.p, 'ev_set_checkin', e.id, false); T = Math.max(save, T); } }
}
// ---- sponsors ----
const COS = ['Sunrise', 'Palm', 'Heron', 'Cypress', 'Osprey', 'Manatee', 'Lakeside', 'Coastal', 'Prairie', 'Magnolia'].flatMap((a) => ['Metals', 'Robotics', 'Energy', 'Bank', 'Plastics', 'Tools'].map((b) => `${a} ${b}`)); const cards = [];
const STG = ['prospect', 'contacted', 'talks', 'committed', 'received', 'thanked'];
async function dailySponsors(k) { const c = coord(); if (!c) return;
  if (cards.length < COS.length && chance(0.25 * k + 0.05)) { const n = COS[cards.length]; const id = await by(c, 'save_sponsor_card', null, { name: `${n} `, stage: 'prospect', kind: pick(['Sponsorship', 'Donation', 'In-kind (parts or services)', 'Discount']), amount: chance(0.7) ? String(pick([250, 500, 1000, 2500, 5000, 10000])) : '', owner_id: pick([c, ...active().filter((p) => p.sub === 'Sponsorship')]).id, contact_name: `${pick(FIRST)} ${pick(LAST)}`, contact_email: `contact${cards.length}@example.com`, follow_up: ymd(T + int(5, 30) * DAY), tags: [], fund_id: funds.Sponsors }); if (id) cards.push({ id, st: 0, rate: 0.02 + R() * 0.07 }); }
  for (const x of cards) if (!x.end && chance(x.rate * k)) { if (chance(0.45)) await by(c, 'log_sponsor_contact', x.id, ymd(T), pick(['Emailed the packet', 'Called, left a voicemail', 'Met on Zoom, they want logo placement details', 'Sent a reminder'])); else if (x.st < 3 && chance(0.18)) { await by(c, 'move_sponsor_card', x.id, 'declined', 1); x.end = 1; } else { x.st++; await by(c, 'move_sponsor_card', x.id, STG[x.st], R() * 100); if (x.st === 5) x.end = 1; } } }
// ---- evals ----
async function evalRound(sem, stage) {
  const tpl = (await one(`select t.id from eval_templates t where track_id='master' order by updated_at desc nulls last limit 1`).catch(() => one(`select id from eval_templates where track_id='master' limit 1`))); const crit = (await one(`select rubric from eval_templates where id=$1`, [tpl.id])).rubric.pages.flatMap((p) => p.criteria || []).filter((c) => !c.writeIn);
  if (stage === 'self') for (const p of active().filter((p) => p.roles.length === 1 && !p.selfd?.[sem])) { if (!chance(0.25 * p.replies)) continue; const qs = (await by(p, 'eval_questions_for', ceFor(p.sub).id)) || []; const list = Array.isArray(qs) ? qs : qs.questions || [];
    const id = await by(p, 'eval_self_save', null, { type_id: 'member', template_id: tpl.id, semester: sem, ce_id: ceFor(p.sub).id, lead_id: lead(p.sub).id, division: divOf(p.sub), subsystem: p.sub, answers: Object.fromEntries(list.map((x, i) => [x.id ?? x.key ?? i, pick(['I built the test rig and wrote it up. I want to learn more CAD.', 'Helped on most build days. I was late on the drawing because of midterms.', 'Wrote the first draft of our VDR section.'])])) }); if (id) { (p.selfd ||= {})[sem] = id; (p.selfce ||= {})[sem] = ceFor(p.sub).id; if (chance(0.88)) { await by(p, 'eval_self_submit', id, true); (p.sent ||= {})[sem] = 1; } } }
  if (stage === 'review') for (const p of active().filter((p) => p.selfd?.[sem] && !p.rev?.[sem])) { if (!chance(0.3)) continue; const ce = people.find((x) => x.id === p.selfce?.[sem]) || ceFor(p.sub); if (!p.sent?.[sem] || !ce.active) continue; const id = await by(ce, 'eval_start_review', p.selfd[sem]); if (!id) continue; (p.rev ||= {})[sem] = id; await by(ce, 'eval_save', id, { ratings: Object.fromEntries(crit.map((c) => [c.id, chance(0.08) ? 'NO' : Math.max(1, Math.min(5, Math.round(2.2 + p.energy * 2 + R() - p.sloppy)))])) }); if (chance(0.85)) { await by(ce, 'eval_set_status', id, 'final'); if (chance(0.7)) await by(ce, 'eval_schedule_meeting', id, iso(T + 3 * DAY), 'Shop office'); if (chance(0.9)) await by(ce, 'eval_set_status', id, 'shared'); } }
}

// ---- the year ----
await openInventory(); console.log('inventory', inv.length);
const END = Date.parse('2026-12-23T18:00:00Z'); 
const busy = (d) => (d >= '2026-03-14' && d <= '2026-03-22') || (d >= '2026-11-24' && d <= '2026-11-29') ? 0.1 : d >= '2026-12-14' ? 0.2 : (d >= '2026-04-27' && d <= '2026-05-04') || d >= '2026-12-07' ? 0.4 : d >= '2026-05-05' && d <= '2026-08-20' ? 0.3 : 1;
const between = (d, a, b) => d >= '2026-' + a && d <= '2026-' + b; const started = Date.now();
const dump = async () => { await db.query(`select set_config('sim.offset','',false)`); writeFileSync(SAVE_TO, Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer())); };
for (let day = Date.parse('2026-01-06T00:00:00Z'); day < END; day += DAY) {
  T = Math.max(T, day + 13 * 36e5); const d = ymd(day), wd = new Date(day).getUTCDay(), k = busy(d) * (wd === 0 ? 0.5 : wd === 6 ? 1.3 : 1);
  hour(14); for (const p of shuffle(active())) if (chance(0.034 * p.energy * k)) await newRequest(p);
  await moveOrders();
  hour(17); for (const p of active()) if (chance((p.roles.includes('subsystem_lead') ? 0.27 : 0.035) * p.energy * k)) await newItem(p, p.sub);
  await workItems(k); await dailyInventory(k); await dailySponsors(k);
  if (wd === 1) for (const s of SUBS) if (chance(0.5 * k)) { const sp = await spaceFor(s); if (sp) await by(lead(s), 'pm_post_space_update', sp.id, pick(['on_track', 'on_track', 'at_risk', 'off_track']), pick(['Good week. Parts came in and the first one is machined.', 'Behind on drawings, two people out sick.', 'Waiting on an order; everything else is moving.'])); }
  if (wd === 2 && k >= 0.4) { const sec = has('secretary')[0] || admin; await plan(sec, 'General body meeting', 'Town hall', day + 7 * DAY + 23.5 * 36e5, 1, { all: true }, 'NEB 100'); }
  if (wd === 3 && k >= 0.4) { const s = pick(SUBS); await plan(lead(s), `${s} workday`, 'Workday', day + 3 * DAY + 15 * 36e5, 6, { subsystems: [subs[s]] }, 'Shop'); }
  if (wd === 5 && chance(0.2 * k)) await plan(has('ce')[0], 'Test day', 'Testing day', day + 8 * DAY + 13 * 36e5, 8, { divisions: [divs.Mechanical, divs.Electrical] }, 'Parking lot behind the stadium');
  hour(22); await dailyEvents(k);
  if (between(d, '04-06', '04-24')) await evalRound('Spring 2026', 'self'); if (between(d, '04-10', '05-01')) await evalRound('Spring 2026', 'review');
  if (between(d, '11-09', '11-23')) await evalRound('Fall 2026', 'self'); if (between(d, '11-14', '12-12')) await evalRound('Fall 2026', 'review');
  if (d.endsWith('-15')) { await monthlyCount(); const t = treasurer(); if (t && chance(0.7)) await by(t, 'save_purchase', null, { description: pick(['CNC machining', 'Trailer rental', 'Hotel deposit', 'Shop towels']), amount: String(int(40, 1900)), category: pick(['Travel', 'Chassis', 'Outreach']), dept_status: 'paid', purchased_on: d }); }
  for (const p of active()) if (chance(0.05 * p.replies * k)) await by(p, 'my_updates_read', null);
  if (d === '2026-05-06') { // graduation and handover
    for (const p of people.filter((p) => p.senior && p.active)) { await by(admin, 'graduate_person', p.id, 'Graduated May 2026'); p.active = false; }
    const swap = async (role, extra = []) => { const old = has(role)[0]; const nw = pick(active().filter((p) => p.roles.length === 1)); await by(admin, 'set_user_roles', nw.id, ['member', role, ...extra]); nw.roles = ['member', role, ...extra]; nw.energy = Math.max(nw.energy, 0.7); await by(admin, 'set_user_roles', old.id, ['member']); old.roles = ['member']; log.push(`${d}: ${role} ${old.name} → ${nw.name}`); };
    await swap('president', ['eboard']); await swap('treasurer', ['eboard']); await swap('coordinator'); await swap('secretary', ['eboard']);
    const l = lead('Chassis'); await by(admin, 'deactivate_person', l.id, 'Transferred to another school'); l.active = false; const n = pick(active().filter((p) => p.sub === 'Chassis' && p.roles.length === 1)); if (n) { await by(admin, 'set_user_roles', n.id, ['member', 'subsystem_lead']); n.roles = ['member', 'subsystem_lead']; } }
  if (d === '2026-08-17') { await by(admin, 'start_new_season', '2026-2027'); await budget(1.15); for (const [n, e] of [['Student Government', 20000], ['College of Engineering', 12000], ['Sponsors', 45000]]) funds[n] = await by(treasurer(), 'save_fund', null, { name: n, kind: 'allocation', expected: String(e), received: String(Math.round(e * 0.4)), expected_on: '2026-10-01' }); }
  if (between(d, '08-24', '09-20') && idx < 64 && chance(0.85)) { const p = await signUp(idx++, pick(SUBS), ['member'], { rookie: true }); p.wait = T + int(0, 5) * DAY; }
  if (d === '2026-12-20' || d === '2026-12-21') await signUp(idx++, 'Aero', ['member'], { wait: Infinity }); // still waiting to be accepted
  for (const p of people) if (p.wait && T > p.wait && !p.active) { p.wait = 0; await admit(p, ceFor(p.sub)); }
  if (d.endsWith('-01') || d.endsWith('-16')) console.log(d, `${Math.round((Date.now() - started) / 1000)}s`, 'requests', reqs.length, 'items', items.length, 'events', evs.length, 'refusals', Object.values(refused).reduce((a, b) => a + b.n, 0));
}
const last = [[has('secretary')[0] || admin, 'Welcome back meeting', 'Town hall', '2027-01-12T23:30:00Z', { all: true }], [has('ce')[0], 'Winter build day', 'Workday', '2027-01-03T15:00:00Z', { all: true }]]; for (const [p, t, c, at, i] of last) await plan(p, t, c, Date.parse(at), 2, i, 'Shop');
// ---- a competition that is on (172): what a few people bought there themselves ----
const trip = await by(treasurer(), 'save_trip', null, JSON.stringify({ name: 'Winter test trip', starts_on: '2026-12-19', ends_on: '2027-01-16', category: 'Travel', free_limit: '400', kinds: ['Car parts', 'Food', 'Gas', 'Camping'].map((name) => ({ name, line: 'Travel' })) }));
const buyers = active().filter((p) => p.roles.length === 1).slice(0, 3);
for (const [who, amount, what, kind, shop, receipt, team_card] of [[0, '38.20', 'Gas for the trailer', 'Gas', 'Gas station', true], [0, '14.50', 'Ice', 'Food', '', false], [1, '86.40', 'Cable lugs and heat shrink', 'Car parts', 'Hardware shop', true],
  [2, '62.00', 'Brake fluid', 'Car parts', 'Parts store', true, true], [1, '312.75', 'Spare wheel', 'Car parts', 'Bike shop', true]]) {
  const r = trip && await by(buyers[who], 'trip_add', crypto.randomUUID(), trip, JSON.stringify({ amount, what, kind, shop, paid_on: ymd(T), team_card: !!team_card }));
  if (r && receipt) await by(buyers[who], 'trip_add_receipt', r.id, `request/${r.id}/receipt.jpg`, 'receipt.jpg', 48000, 'image/jpeg');
}
await dump();
console.log(`Made ${people.length} people, ${reqs.length} requests, ${items.length} pieces of work and ${evs.length} events.`);
if (process.env.SAY_REFUSED) for (const [k, v] of Object.entries(refused).sort((a, b) => b[1].n - a[1].n).slice(0, 40)) console.log(v.n, k, '|', v.first, v.roles?.join('+'));
process.exit(0);
