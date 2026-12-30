/**
 * The places in the shop, drawn at the top of Inventory's first page: which places there are, what is in each, and a
 * small drawing of what each one is, chosen from its name. No page, no database (tests/inventoryPlaces.test.mjs).
 */

/** A room holds the places; it isn't one somebody would look in. */
const isRoom = (l) => ['shop', 'room'].includes(l.kind) || /\b(shop|room|lab|garage|workshop|building|trailer)$/i.test(String(l.name || '').trim());

/** What it looks like: its name says it, else a plain shelf. "Cabinet A" is one of a row with small parts in it: drawers. */
export function drawingOf(name) {
  const n = String(name || '').toLowerCase();
  if (/\b(cage|locker|crate)s?\b/.test(n)) return 'cage';
  if (/\b(drawers?|bins?|organi[sz]ers?|trays?|toolbox(es)?|tool chest)\b|\bcabinet #?([a-z]|\d+)$/.test(n)) return 'drawers';
  if (/\b(cabinets?|cupboards?|wardrobe|fridge|freezer|closet)\b/.test(n)) return 'cabinet';
  if (/\b((work)?bench(es)?|tables?|desks?|counter)\b|^rest of/.test(n)) return 'bench';
  return 'shelf';
}

/**
 * [{ id, name, drawing, items: Set of item ids }], in the order the team keeps its places. A shelf inside a cabinet counts as that
 * cabinet; something in two places is in both; something used up is where it usually is. What has no place comes last
 * (id "rest"). Fewer than two: [] (there is nothing to choose between).
 */
export function placesOf(items, stock, locations, usualPlace) {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const inPlace = new Map();
  for (const s of stock) if (Number(s.qty) > 0) inPlace.set(s.item_id, (inPlace.get(s.item_id) || new Set()).add(s.location_id));
  const where = items.map((i) => {
    const ids = [...(inPlace.get(i.id) || [])].filter((id) => byId.has(id));
    const usual = ids.length ? null : usualPlace(i);
    return [i.id, byId.has(usual) ? [usual] : ids];
  });
  const rooms = new Set(locations.filter(isRoom).map((l) => l.id));
  const topOf = (id) => {
    const seen = new Set();
    for (let l = byId.get(id); ; l = byId.get(l.parent_id)) {
      seen.add(l.id);
      if (!byId.has(l.parent_id) || rooms.has(l.parent_id) || seen.has(l.parent_id)) return l.id;
    }
  };
  let tops;
  for (;;) {
    tops = new Map();
    for (const [item, ids] of where) for (const id of ids) tops.set(topOf(id), (tops.get(topOf(id)) || new Set()).add(item));
    const [only] = tops.keys();
    // everything is inside one place: show what is in that one instead
    if (tops.size !== 1 || rooms.has(only) || !where.some(([, ids]) => ids.some((id) => id !== only))) break;
    rooms.add(only);
  }
  const places = locations.filter((l) => tops.has(l.id)).map((l) => {
    const name = l.name || l.code || 'A place';
    return { id: l.id, name, drawing: drawingOf(name), items: tops.get(l.id) };
  });
  const rest = where.filter(([, ids]) => !ids.length).map(([id]) => id);
  if (rest.length && places.length) places.push({ id: 'rest', name: 'No place yet', drawing: 'bench', items: new Set(rest) });
  return places.length > 1 ? places : [];
}

const box = (cls, x, y, w, h) => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="2"/>`;
/** Each drawing has one box that turns yellow when something there is low, and one that is dashed red when something is out. */
const DRAWINGS = {
  cabinet: (low, out) => `<path class="w" d="M18 6h84v82H18z"/><path class="l" d="M60 6v82M54 44v8M66 44v8M24 40h30M24 72h30M66 40h30M66 72h30"/>${box('s2', 27, 24, 8, 16)}${box(out || 's', 40, 20, 11, 20)}${box('s', 69, 26, 10, 14)}${box('s2', 83, 20, 8, 20)}${box('s', 28, 58, 11, 14)}${box('s2', 70, 55, 8, 17)}${box(low || 's', 82, 57, 11, 15)}`,
  cage: (low, out) => `<path class="w" d="M12 10h96v78H12z"/><path class="m" d="M12 26h96M12 42h96M12 58h96M12 74h96M28 10v78M44 10v78M60 10v78M76 10v78M92 10v78"/><path class="l" d="M12 50h96"/>${box('s2', 22, 60, 20, 24)}${box('s2', 46, 60, 20, 24)}${box(low || 's', 72, 64, 26, 20)}${box(out || 's', 24, 30, 28, 16)}${box('s', 60, 28, 16, 18)}`,
  drawers: (low, out) => `<path class="w" d="M16 6h88v82H16z"/><path class="l" d="M16 26h88M16 46h88M16 66h88M45 6v82M75 6v82"/>${[0, 1, 2, 3].map((r) => [0, 1, 2].map((c) =>
    box((r === 1 && c === 2 && low) || (r === 2 && c === 0 && out) || ((r + c) % 3 ? 's' : 's2'), 22 + c * 29.5, 12 + r * 20, 17, 8)).join('')).join('')}`,
  shelf: (low, out) => `<path class="l is-thick" d="M14 6v82M106 6v82M14 34h92M14 60h92M14 86h92"/>${box(low || 's', 22, 18, 24, 16)}<path class="s2" d="M56 34a13 13 0 0 1 26 0zM52 32h34v2H52z"/>${box('s', 24, 42, 16, 18)}${box('s2', 44, 46, 22, 14)}${box(out || 's', 74, 40, 20, 20)}${box('s2', 22, 68, 34, 18)}${box('s', 64, 72, 28, 14)}`,
  bench: (low, out) => `<path class="w" d="M8 42h104v8H8z"/><path class="l is-thick" d="M16 50v38M104 50v38"/>${box('s2', 20, 24, 24, 18)}<path class="l" d="M26 24v-5h12v5"/>${box(out || 's', 54, 26, 16, 16)}<path class="s2" d="M80 42V24h5v8h10v10z"/>${box('s', 30, 62, 34, 26)}${box(low || 's2', 70, 70, 22, 18)}`,
};
export const drawingSvg = (drawing, { low = 0, out = 0 } = {}) =>
  `<svg viewBox="0 0 120 92" aria-hidden="true" focusable="false">${DRAWINGS[drawing](low ? 'low' : '', out ? 'out' : '')}<path class="fl" d="M0 90h120"/></svg>`;
