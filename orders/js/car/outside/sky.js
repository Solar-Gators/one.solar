/**
 * The light around the 3D car: the sun and moon over Gainesville worked out from the clock, and the weather read from the airport's
 * station (National Weather Service: public, no key; no name, account or cookie is sent; like any site it sees the browser's IP address). No page and no 3D library.
 * Tested by tests/vaultCore.test.mjs.
 */
export const SKIES = { now: 'Gainesville now', sunny: 'Sunny', rain: 'Rain', night: 'Night', plain: 'Plain' };
const GNV = { lat: 29.65, lon: -82.32 }, STATION = 'https://api.weather.gov/stations/KGNV/observations/latest';
const RAD = Math.PI / 180, clamp = (x) => Math.min(1, Math.max(0, x)), mix = (a, b, t) => a + (b - a) * t;
const ease = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Where the sun is, in degrees: up from the horizon, and round from north. */
export function sunAt(date, { lat, lon } = GNV) {
  const d = date / 86400000 - 10957.5;   // days since noon on 1 January 2000
  const g = (357.529 + 0.98560028 * d) * RAD, q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD, e = 23.439 * RAD;
  const dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const h = (280.46062 + 360.98564737 * d + lon) * RAD - ra, f = lat * RAD;
  const up = Math.asin(Math.sin(f) * Math.sin(dec) + Math.cos(f) * Math.cos(dec) * Math.cos(h));
  const round = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(f) - Math.sin(f) * Math.cos(h));
  return { up: up / RAD, round: (round / RAD + 360) % 360 };
}

/** Where the moon is, and how much of it is lit (0 new, 1 full). Good to about a degree. */
export function moonAt(date, { lat, lon } = GNV) {
  const d = date / 86400000 - 10957.5, l0 = 218.316 + 13.176396 * d, m = (134.963 + 13.064993 * d) * RAD, f = (93.272 + 13.22935 * d) * RAD;
  const l = (l0 + 6.289 * Math.sin(m)) * RAD, b = 5.128 * Math.sin(f) * RAD, e = 23.439 * RAD;
  const dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
  const h = (280.46062 + 360.98564737 * d + lon) * RAD - ra, y = lat * RAD;
  const g = (357.529 + 0.98560028 * d) * RAD, sun = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g)) * RAD;
  return { up: Math.asin(Math.sin(y) * Math.sin(dec) + Math.cos(y) * Math.cos(dec) * Math.cos(h)) / RAD, round: (Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(y) - Math.sin(y) * Math.cos(h)) / RAD + 360) % 360, lit: (1 - Math.cos(l - sun)) / 2 };
}

/** A station report as { cloud 0 to 1, rain, text }, or null if it says nothing or is over three hours old. With any of these when the
 * report has them: vis (km), hard (the rain, 0 drizzle to 1 pouring), thunder, fog, haze, wet (it rained in the last hours). */
export function weatherOf(report, now = Date.now()) {
  const p = report?.properties;
  if (!p || !(now - Date.parse(p.timestamp) < 3 * 3600000)) return null;
  const say = String(p.textDescription || ''), all = `${say} ${(p.presentWeather || []).map((w) => `${w?.intensity || ''} ${w?.weather || ''}`).join(' ')}`;
  const thunder = /thunder/i.test(all), rain = thunder || /rain|drizzle|shower/i.test(all), fog = /fog|mist/i.test(all), haze = /haz[ey]|smoke/i.test(all);
  const cover = { SKC: 0, CLR: 0, FEW: 0.15, SCT: 0.4, BKN: 0.75, OVC: 1, VV: 1 };
  const cloud = Math.max(rain ? 0.9 : 0, /overcast/i.test(say) ? 1 : 0, ...(p.cloudLayers || []).map((c) => cover[c?.amount] ?? 0));
  const c = p.temperature?.value, vis = p.visibility?.value, fell = Number(p.precipitationLastHour?.value), before = Number(p.precipitationLast3Hours?.value);   // metres, millimetres
  const hard = !rain ? 0 : fell > 0 ? clamp(fell / 25) : /heavy/i.test(all) ? 0.9 : /light/i.test(all) ? 0.25 : /drizzle/i.test(all) ? 0.08 : 0.5;
  return {
    cloud, rain, text: [say, Number.isFinite(c) && `${Math.round(c * 1.8 + 32)}°F`].filter(Boolean).join(', '),
    ...(rain && { hard }), ...(thunder && { thunder }), ...(fog && { fog }), ...(haze && { haze }), ...(Number.isFinite(vis) && vis !== null && { vis: vis / 1000 }), ...(!rain && (fell > 0 || before > 0) && { wet: true }),
  };
}

let last = { at: 0, weather: null };
/** The weather now, asked for at most every ten minutes. Without it the sun alone sets the light. */
export async function weatherNow() {
  if (Date.now() - last.at < 600000) return last.weather;
  last = { at: Date.now(), weather: last.weather };
  try {
    const r = await fetch(STATION, { signal: AbortSignal.timeout(8000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    last.weather = r.ok ? weatherOf(await r.json()) : null;
  } catch { last.weather = null; }
  return last.weather;
}

/**
 * The one table everything is driven from. Between two kinds of weather every number goes over smoothly.
 * heaps: fair-weather clouds with flat grey undersides, 0 to 1 of the sky. deck: a closed grey layer. veil: thin high streaks. haze: light lost to haze
 * straight up. km: how far one sees. low: fog lying on the ground. rain: 0 to 1 (0.1 drizzle, 0.45 moderate, 1 pouring). wet: the film on the road,
 * pools: how full its hollows are. sunShare: how much of the sun gets through. gloom: how dark the closed layer is. bright: for the camera, 1 is usual.
 */
const KIND = {
  clear:    { heaps: 0,    deck: 0,    veil: 0.25, haze: 0.09, km: 32,   low: 0,   rain: 0,    wet: 0,    pools: 0,    sunShare: 1,    gloom: 0,    bright: 1 },
  few:      { heaps: 0.25, deck: 0,    veil: 0.35, haze: 0.13, km: 22,   low: 0,   rain: 0,    wet: 0,    pools: 0,    sunShare: 1,    gloom: 0,    bright: 1 },
  cumulus:  { heaps: 0.52, deck: 0,    veil: 0.3,  haze: 0.17, km: 16,   low: 0,   rain: 0,    wet: 0,    pools: 0,    sunShare: 0.95, gloom: 0.1,  bright: 1 },
  broken:   { heaps: 0.74, deck: 0.35, veil: 0,    haze: 0.17, km: 14,   low: 0,   rain: 0,    wet: 0,    pools: 0,    sunShare: 0.4,  gloom: 0.3,  bright: 0.98 },
  overcast: { heaps: 0,    deck: 1,    veil: 0,    haze: 0.2,  km: 9,    low: 0,   rain: 0,    wet: 0,    pools: 0,    sunShare: 0,    gloom: 0.35, bright: 0.92 },
  haze:     { heaps: 0.12, deck: 0,    veil: 0.5,  haze: 0.42, km: 5,    low: 0,   rain: 0,    wet: 0,    pools: 0,    sunShare: 0.85, gloom: 0,    bright: 1.16 },
  fog:      { heaps: 0,    deck: 0.15, veil: 0,    haze: 0.32, km: 0.7,  low: 1,   rain: 0,    wet: 0.2,  pools: 0,    sunShare: 0.3,  gloom: 0,    bright: 0.96 },
  drizzle:  { heaps: 0,    deck: 1,    veil: 0,    haze: 0.25, km: 1.8,  low: 0.1, rain: 0.1,  wet: 0.55, pools: 0.12, sunShare: 0,    gloom: 0.5,  bright: 0.84 },
  rain:     { heaps: 0,    deck: 1,    veil: 0,    haze: 0.25, km: 2.2,  low: 0,   rain: 0.45, wet: 0.95, pools: 0.5,  sunShare: 0,    gloom: 0.65, bright: 0.76 },
  downpour: { heaps: 0,    deck: 1,    veil: 0,    haze: 0.25, km: 0.75, low: 0,   rain: 1,    wet: 1,    pools: 0.95, sunShare: 0,    gloom: 0.85, bright: 0.62 },
  storm:    { heaps: 0,    deck: 1,    veil: 0,    haze: 0.2,  km: 1.5,  low: 0,   rain: 0.75, wet: 1,    pools: 0.8,  sunShare: 0,    gloom: 1,    bright: 0.40 },
  clearing: { heaps: 0.6,  deck: 0.35, veil: 0.2,  haze: 0.06, km: 40,   low: 0,   rain: 0,    wet: 0.85, pools: 0.6,  sunShare: 0.95, gloom: 0.6,  bright: 0.98 },
};
/** The kinds of weather, for picking one by hand. */
export const WEATHERS = { clear: 'Clear', few: 'A few clouds', cumulus: 'Fair-weather clouds', broken: 'Mostly cloudy', overcast: 'Overcast', haze: 'Hazy', fog: 'Ground fog', drizzle: 'Drizzle', rain: 'Rain', downpour: 'Pouring', storm: 'Thunderstorm', clearing: 'Clearing after rain' };
const between = (a, b, t) => Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k], b[k], t)]));
const along = (steps, x) => { let i = 0; while (i < steps.length - 2 && x > steps[i + 1][0]) i++; const [[a, p], [b, q]] = [steps[i], steps[i + 1]]; return between(KIND[p], KIND[q], clamp((x - a) / (b - a))); };

/** The table's row for a report from the station (weatherOf), or for a name from WEATHERS. */
export function rowOf(w) {
  if (typeof w === 'string') return { ...(KIND[w] || KIND.clear), thunder: w === 'storm' };
  if (!w) return { ...KIND.few, thunder: false };
  const { cloud = 0, hard = 0.5 } = w;
  let r = w.thunder ? KIND.storm : w.rain ? along([[0, 'overcast'], [0.08, 'drizzle'], [0.45, 'rain'], [1, 'downpour']], hard) : along([[0, 'clear'], [0.15, 'few'], [0.45, 'cumulus'], [0.78, 'broken'], [1, 'overcast']], cloud);
  if (!w.rain && w.wet) r = cloud < 0.9 ? KIND.clearing : { ...r, wet: 0.7, pools: 0.4 };
  if (w.fog && !w.rain) r = between(r, KIND.fog, w.vis < 1 ? 1 : 0.55);
  if (w.haze && !w.rain) r = between(r, KIND.haze, 0.8);
  if (w.vis > 0) r = { ...r, km: w.vis >= 16 ? Math.max(r.km, 16) : mix(r.km, w.vis, 0.8) };   // the station stops counting at ten miles
  return { ...r, thunder: !!w.thunder };
}

/**
 * What a sky does to the car. sky: a key of SKIES. weather: from weatherOf, or a name from WEATHERS. Null: the plain light.
 * day, warm, dark, flood, lamps, light and glow are for whoever only needs to know how light it is (pit.js, the lamps, the cells).
 */
export function lookOf(sky, date = new Date(), weather = null) {
  if (sky === 'plain') return null;
  const [sun, w] = sky === 'sunny' ? [{ up: 48, round: 215 }, 'few'] : sky === 'rain' ? [{ up: 32, round: 215 }, 'rain'] : sky === 'night' ? [{ up: -40, round: 0 }, 'clear'] : [sunAt(date), weather];
  const row = rowOf(w), moon = sky === 'now' ? moonAt(date) : { up: 38, round: 250, lit: 0.8 };
  const summer = (1 - Math.cos((date.getMonth() + date.getDate() / 30 - 0.7) * Math.PI / 6)) / 2;   // the air is damper from June to September
  if (!row.rain && row.km > 12) { row.haze += 0.07 * summer; row.km = mix(row.km, Math.min(row.km, 14), summer * 0.7); }
  const cloud = Math.max(row.deck, row.heaps * 0.8), day = ease(-7, 10, sun.up), rain = row.rain > 0.02;
  const warm = ease(-9, 0, sun.up) * (1 - ease(3, 16, sun.up)) * (1 - row.deck);
  return {
    ...row, sun, moon, cloud, summer, day, warm,
    light: ease(-1, 12, sun.up) * row.sunShare,
    lamps: sun.up < 4 || rain || row.low > 0.5, flood: Math.max(1 - ease(-13, -3, sun.up), 0.75 * ease(0.6, 0.9, row.gloom) * (1 - ease(8, 30, sun.up))),   // the track's floodlights
    dark: 1 - day * (rain ? 0.65 : 1),
    glow: clamp(Math.sin(Math.max(0, sun.up) * RAD) / Math.sin(55 * RAD)) * (0.12 + 0.88 * row.sunShare) * (1 - 0.6 * row.deck),   // what the panels get
  };
}
