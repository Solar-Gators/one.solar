/**
 * Inventory made simple: the rules behind the main page's − / + buttons, "It arrived" and the first count. Pure
 * functions (tested in Node: tests/inventorySimple.test.mjs); the database still decides what's allowed.
 */
import { lotProblem, firstExpiringFirst } from './core.js';
import { stem, wordsOf } from '../../../shared/find-words.js';

/** "Running low" also means it will run out within this many days at the rate it's being used. */
export const SOON_DAYS = 21;
const DAY = 86400000;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

const CHEMICAL_WORDS = /\b(acetone|isopropyl|isopropanol|ipa|alcohol|ethanol|methanol|solvent|thinner|degreaser|cleaner|epoxy|resin|hardener|adhesive|glue|super ?glue|cyanoacrylate|loctite|thread ?locker|silicone|sealant|rtv|paint|primer|lacquer|varnish|flux|lubricant|wd-?40|grease|oil|acid|coolant|etchant|mold release|release agent|gelcoat|catalyst|chemical|solder paste|thermal paste|epoxies|filler|fairing|spackle|peroxide|mekp|spirits|brake fluid|polish|parting|partall|pva|gel ?coat|coating|finishing coat|rubber|q-?cell|styroshield|wd ?40)e?s?\b/i;
/** Does a name sound like a chemical? Only fills in a checkbox; a person confirms it. */
export const soundsLikeChemical = (name) => CHEMICAL_WORDS.test(String(name || ''));

/** Shown under "Chemicals": marked hazardous, or in a category (or with a name) that says so. */
export const isChemical = (item, categoryName = '') =>
  !!item.hazardous || CHEMICAL_WORDS.test(categoryName) || /chemical/i.test(categoryName) || (!categoryName && soundsLikeChemical(item.name));

const PICTURES = [[/screw|bolt|nut|washer|fastener|rivet|standoff|thread/, 'screw'], [/batter|cell/, 'battery'], [/wire|cable|connector|crimp|fuse|electric|terminal/, 'bolt'], [/board|chip|sensor|resistor|capacitor|electronic/, 'chip'],
  [/motor/, 'motor'], [/solar|panel/, 'sun'], [/bearing|wheel|tire/, 'wheel'], [/glove|goggle|mask|respirator|safety/, 'shield'], [/tool|drill|blade|bit\b|wrench|sand/, 'wrench'], [/carbon|fiber|fibre|cloth|foam|core|sheet|tube|metal/, 'frame']];
/** The icon for something without a photo: by its category, else by its name; a box when neither says. */
export function pictureOf(item, categoryName = '') {
  if (isChemical(item, categoryName)) return 'flask';
  const by = (text) => PICTURES.find(([words]) => words.test(String(text || '').toLowerCase()))?.[1];
  return by(categoryName) || by(item.name) || 'inventory';
}

/** How to count something new, guessed from its name (a unit code). */
export function guessUnit(name) {
  const n = String(name || '');
  if (/\b(spray|aerosol|can)\b/i.test(n)) return 'can';
  if (/\b(tube|syringe)\b/i.test(n)) return 'tube';
  if (/\b(bottle|acetone|alcohol|isopropyl|isopropanol|ipa|solvent)\b/i.test(n)) return 'bottle';
  return 'ea';
}

/** "3 bottles", "1 can", "12" (plain things don't need "ea"), "2.5 m". */
export function plainQty(n, unit) {
  const v = Number(n) || 0;
  const num = v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (!unit || unit === 'ea') return num;
  const plural = { bottle: 'bottles', can: 'cans', tube: 'tubes', bag: 'bags', box: 'boxes', roll: 'rolls', spool: 'spools', sheet: 'sheets' };
  return `${num} ${v === 1 ? unit : plural[unit] || unit}`;
}

/** Stock someone can take right now, in the order to take it: soonest expiry first, then the usual place. */
export function takeFrom(item, stock, lotById, today) {
  const usable = stock
    .filter((s) => s.item_id === item.id && s.status === 'available' && Number(s.qty) > 0 && !lotProblem(lotById.get(s.lot_id), today))
    .sort((a, b) => (b.location_id === item.default_location_id) - (a.location_id === item.default_location_id));
  return firstExpiringFirst(usable.map((s) => ({ ...(lotById.get(s.lot_id) || {}), ...s })));
}

/**
 * How much one tap of − takes: a started container first (8.5 → 8 → 7: finishing the open one), otherwise one whole.
 * Things measured by length or weight just go down by one.
 */
export function oneLess(item) {
  const have = Number(item.available) || 0;
  const part = Math.round((have - Math.floor(have)) * 1e4) / 1e4;
  return part > 0 && !['m', 'cm', 'mm', 'in', 'ft', 'yd', 'g', 'kg', 'oz', 'lb', 'ml', 'l', 'floz', 'gal', 'sqm', 'sqft'].includes(item.unit) ? part : 1;
}

/** Where one more goes: its usual place, else where most of it is (or was, if it ran out), else null (ask). */
export function putInto(item, stock) {
  if (item.default_location_id) return item.default_location_id;
  const here = stock.filter((s) => s.item_id === item.id && s.status === 'available').sort((a, b) => Number(b.qty) - Number(a.qty));
  return here[0]?.location_id || null;
}

/**
 * When an item runs out at the rate it's been used: { perWeek, days } or null when there isn't enough history to say
 * (fewer than 3 uses, or under two weeks of them). `uses`: that item's movements { kind, qty, occurred_on }.
 */
export function forecast(item, uses, today) {
  const used = uses.filter((m) => ['consume', 'return', 'direct_use'].includes(m.kind));
  const days = new Set(used.filter((m) => m.kind !== 'return' && !m.reversal).map((m) => m.occurred_on));
  if (!days.size) return null;
  const times = used.filter((m) => m.kind !== 'return').reduce((n, m) => n + (m.reversal ? -1 : 1), 0);
  const total = -used.reduce((n, m) => n + Number(m.qty), 0);
  const span = daysBetween([...days].sort()[0], today);
  if (times < 3 || total <= 0 || span < 14) return null;
  const perDay = total / span;
  return { perWeek: perDay * 7, days: Math.floor((Number(item.available) || 0) / perDay) };
}

/** "about 5 days", "about 3 weeks", "about 2 months" */
export function roughly(days) {
  if (days < 1) return 'less than a day';
  if (days < 14) return `about ${days} day${days === 1 ? '' : 's'}`;
  if (days < 60) return `about ${Math.round(days / 7)} weeks`;
  return `about ${Math.round(days / 30)} months`;
}

/**
 * Good / Low / Out, in plain words. Low: at the "reorder at" level, or running out within SOON_DAYS. With no level set,
 * the last one just says so (many chemicals are only ever kept one at a time). coming: enough is already ordered, so nobody needs to order it again.
 */
export function level(item, runs = null) {
  const have = Number(item.available) || 0;
  const point = item.reorder_point === null || item.reorder_point === undefined || item.reorder_point === '' ? null : Number(item.reorder_point);
  const ordered = Number(item.on_order) || 0;
  const coming = ordered > 0 && (point === null || have + ordered > point);
  if (have <= 0) return { key: 'out', label: 'Out', coming };
  if (point !== null && have <= point) return { key: 'low', label: 'Low', coming };
  if (runs && runs.days <= SOON_DAYS) return { key: 'low', label: 'Low soon', coming };
  if (point === null && have <= 1) return { key: 'ok', label: 'Last one', coming };
  return { key: 'ok', label: 'Good', coming };
}

const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The catalog item an ordered line is: its link, the same part number, or exactly the same name. Else null (a new item). */
export function matchLine(line, items) {
  if (line.link?.item_id) return line.link.item_id;
  if (line.suggest?.length === 1) return line.suggest[0].item_id;
  const same = items.filter((i) => i.status !== 'archived' && plain(i.name) === plain(line.item_name) && plain(i.name));
  return same.length === 1 ? same[0].id : null;
}

/**
 * The search box, for what isn't on a shelf yet: lines on order (inventory_order_lines) and what came but wasn't put away
 * (arrivedNotStored). Every word has to fit, in any order and in any form ("spacers" finds "spacer"): in the line's name or part
 * number, or, when no line of that order fits, together with the title of its request. Then `title` says so. What fits itself is first.
 */
export function orderedThatFit(q, { lines = [], loose = [] }, max = 5) {
  const typed = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!typed.length) return [];
  const fits = (...of) => {
    const text = of.join(' ').toLowerCase(), stems = new Set(wordsOf(text).map(stem));
    return typed.every((w) => text.includes(w) || (wordsOf(w).length > 0 && wordsOf(w).every((x) => stems.has(stem(x)))));
  };
  const came = loose.flatMap((r) => r.lines.map((name) => ({ name, title: r.title, number: r.request_number, vendor: r.vendor, here: true })));
  const has = new Set(came.map((x) => `${x.number} ${x.name}`));
  const all = [...came, ...lines.filter((l) => l.status === 'Ordered' && !has.has(`${l.request_number} ${l.item_name}`))
    .map((l) => ({ name: l.item_name, part: l.part_number || '', title: l.title, number: l.request_number, vendor: l.vendor, here: !!l.arrived_on, on: l.ordered_on }))];
  const own = all.filter((x) => fits(x.name, x.part || '')), found = new Set(own.map((x) => x.number));
  const byTitle = all.filter((x) => !found.has(x.number) && fits(x.title || '', x.name, x.part || ''));
  return [...own.map(({ title, part, ...x }) => x), ...byTitle.map(({ part, ...x }) => x)].slice(0, max);
}

/**
 * How many of an item one ordered unit holds (a pack of 100 screws → 100): what the line is already linked with, else the
 * pack size saved with that supplier part number, else 1.
 */
export function unitsPer(line, itemId) {
  const n = Number(line.link?.item_id === itemId ? line.link.units_per : line.suggest?.find((s) => s.item_id === itemId)?.pack_qty);
  return n > 0 ? n : 1;
}

/** The lot for something with an expiry date: named by the day it came in (nobody has to find a lot number). */
export const datedLot = (today, expires) => ({ lot_code: `In ${today}${expires ? `, exp ${expires}` : ''}`, expires_on: expires || '' });

/** What a batch to check is about first: [its date, 'expires' or 'test']. */
export const batchDate = (l) => (l.expires_on && (!l.retest_on || l.expires_on <= l.retest_on) ? [l.expires_on, 'expires'] : [l.retest_on, 'test']);
/** …and that in words: "marked damaged", "due for a test since Feb 1", "expire Feb 10". */
export function batchWords(l, today, say) {
  if ((l.condition || 'good') !== 'good') return `marked ${l.condition}`;
  const [date, what] = batchDate(l), over = date < today;
  return what === 'expires' ? `${over ? 'expired' : 'expire'} ${say(date)}` : `${over ? 'due for a test since' : 'to test again by'} ${say(date)}`;
}
/** The batches to check that an item's row doesn't say already. said(itemId): the expiry date in its row. */
export const batchesToSay = (lots, said) => lots.filter((l) => {
  const [date, what] = batchDate(l);
  return (l.condition || 'good') !== 'good' || what !== 'expires' || said(l.item_id) !== date;
});

/** "More details" in the short form: the long one's address, with what was typed already. */
const TYPED = ['name', 'mpn', 'qty', 'unit', 'place', 'place_name', 'category', 'category_name', 'low', 'expires', 'notes', 'chem'];
export function typedAddress(v) {
  const q = new URLSearchParams(TYPED.map((k) => [k, v[k] === true ? '1' : String(v[k] || '').trim()]).filter(([, x]) => x));
  return `#/inventory/items/new/details${q.size ? `?${q}` : ''}`;
}
/** …and back: what is in such an address. */
export const typedBefore = (query) => Object.fromEntries(TYPED.filter((k) => query?.get(k)).map((k) => [k, query.get(k)]));

/** A location's short code from what someone typed: "Flammables cabinet" → "FLAMMABLES-CABINET". */
export const placeCode = (name) => plain(name).toUpperCase().replace(/ /g, '-').slice(0, 24).replace(/-+$/, '');
