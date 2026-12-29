/**
 * "Count a shelf": what there is to count in each place, and what is done. Pure functions, tested in Node
 * (tests/shelfCount.test.mjs). A line is either something from last time's list that isn't in inventory yet, or an item that is
 * usually kept there.
 */
const DAY = 864e5;
/** Counted this lately is done; after that the place can be counted again. */
export const COUNTED_DAYS = 30;
/** One of these costs this much, or it is a class A item: last time's number stays hidden, so nobody just agrees with it. */
export const COSTLY = 100;

const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const isCostly = (item) => item.count_class === 'A' || Number(item.unit_cost) >= COSTLY;

/** "Bondi filler (with hardener) (7 lb)" → ["Bondi filler (with hardener)", "7 lb"] */
export function nameAndSize(name) {
  const m = /^(.+?)\s*\(([^()]*\d[^()]*)\)$/.exec(String(name || ''));
  return m ? [m[1], m[2]] : [String(name || ''), ''];
}

/**
 * [{ name, id, lines: [{ key, name, size, notes, category, unit, preset, item, last, hidden, lots, done, qty }] }], places of last time's
 * list first. id: null while that place hasn't been made. last: the number to agree with, or a few words ("almost none").
 * counted: { [item@place, or an item added lately]: when } · now: a time in milliseconds · blind: hide every number.
 */
export function countLists({ presets, items, stock, locations, categories = [], counted = {}, now, blind = false }) {
  const live = items.filter((i) => i.status !== 'archived');
  const byName = new Map(live.map((i) => [plain(i.name), i]));
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const recent = (t) => t && now - Date.parse(t) < COUNTED_DAYS * DAY;
  const places = [];
  const place = (name, id) => {
    let p = places.find((x) => (id && x.id === id) || plain(x.name) === plain(name));
    if (!p) places.push(p = { name, id, lines: [] });
    p.id ||= id;
    return p;
  };
  const at = new Map();   // place id → item id → how many are there
  for (const s of stock) {
    if (s.status !== 'available' || !(Number(s.qty) > 0)) continue;
    if (!at.has(s.location_id)) at.set(s.location_id, new Map());
    at.get(s.location_id).set(s.item_id, (at.get(s.location_id).get(s.item_id) || 0) + Number(s.qty));
  }
  for (const p of presets) {
    const known = locations.find((l) => !l.archived_at && plain(l.name) === plain(p.place));
    const list = place(p.place, known?.id || null);
    if (byName.has(plain(p.name))) continue;   // it's in inventory: below, wherever it's kept now
    const [name, size] = nameAndSize(p.name);
    list.lines.push({ key: `p:${p.name}`, name, size, notes: p.notes, category: p.category, unit: p.unit, preset: p, item: null, last: p.last, hidden: blind, lots: false, done: false, qty: null });
  }
  for (const l of locations) {
    if (l.archived_at) continue;
    for (const i of live) {
      const qty = at.get(l.id)?.get(i.id) || 0;
      if (i.default_location_id !== l.id && !qty) continue;
      const [name, size] = nameAndSize(i.name);
      place(l.name || l.code, l.id).lines.push({ key: `${i.id}@${l.id}`, name, size, notes: '', category: catName.get(i.category_id) || '', unit: i.unit, preset: null, item: i, last: qty, hidden: blind || isCostly(i),
        lots: Boolean(i.track_lots), done: Boolean(recent(counted[i.id]) || recent(counted[`${i.id}@${l.id}`])), qty });
    }
  }
  const order = [...new Set(presets.map((p) => p.category))];
  const rank = (c) => (order.includes(c) ? order.indexOf(c) : c ? order.length : order.length + 1);
  // something from last time's list keeps its spot once it's counted
  const spots = new Map(presets.map((p, n) => [plain(p.name), n]));
  const spot = (l) => spots.get(plain((l.preset || l.item).name)) ?? presets.length;
  for (const p of places) p.lines.sort((a, b) => rank(a.category) - rank(b.category) || a.category.localeCompare(b.category) || spot(a) - spot(b));
  return places.filter((p) => p.lines.length);
}

/** The number − or + gives: from what is typed, else from last time's when it's shown, else from none. */
export function stepped(typed, last, by) {
  const from = typed !== '' && Number.isFinite(Number(typed)) ? Number(typed) : typeof last === 'number' ? last : 0;
  const whole = by < 0 ? Math.ceil(from) - 1 : Math.floor(from) + 1;   // 8.5: − is 8, + is 9
  return Math.max(0, whole);
}
