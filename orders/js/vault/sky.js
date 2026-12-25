/**
 * The light around the 3D car: the sun over Gainesville worked out from the clock, and the weather read from the airport's
 * station (National Weather Service: public, no key; nothing about the person is sent). No page and no 3D library.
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

/** A station report as { cloud 0 to 1, rain, text }, or null if it says nothing or is over three hours old. */
export function weatherOf(report, now = Date.now()) {
  const p = report?.properties;
  if (!p || !(now - Date.parse(p.timestamp) < 3 * 3600000)) return null;
  const say = String(p.textDescription || ''), kinds = (p.presentWeather || []).map((w) => String(w?.weather || '')).join(' ');
  const rain = /rain|drizzle|thunder|shower/i.test(`${say} ${kinds}`);
  const cover = { SKC: 0, CLR: 0, FEW: 0.15, SCT: 0.4, BKN: 0.75, OVC: 1, VV: 1 };
  const cloud = Math.max(rain ? 0.9 : 0, /fog|overcast/i.test(say) ? 1 : 0, ...(p.cloudLayers || []).map((c) => cover[c?.amount] ?? 0));
  const c = p.temperature?.value;
  return { cloud, rain, text: [say, Number.isFinite(c) && `${Math.round(c * 1.8 + 32)}°F`].filter(Boolean).join(', ') };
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

const hex = (c) => [16, 8, 0].map((s) => (c >> s) & 255);
const blend = (a, b, t) => a.map((x, i) => Math.round(mix(x, b[i], t)));
const DAY = [0x5fa8e6, 0xe3f1fb, 0xb9c3c8, 0x8c989f].map(hex), DUSK = [0x37477d, 0xf2a96b, 0x6f6a72, 0x46444e].map(hex);
const NIGHT = [0x070f20, 0x24375a, 0x232d3b, 0x0f1722].map(hex), GREY = [0x8495a3, 0xc9d1d5, 0x79858d, 0x4f5b64].map(hex);

/** What a sky does to the car. sky: a key of SKIES. Null: the plain light. */
export function lookOf(sky, date = new Date(), weather = null) {
  if (sky === 'plain') return null;
  const [sun, w] = sky === 'sunny' ? [{ up: 55, round: 215 }, null] : sky === 'rain' ? [{ up: 32, round: 215 }, { cloud: 1, rain: true }] : sky === 'night' ? [{ up: -40, round: 0 }, null] : [sunAt(date), weather];
  const cloud = w?.cloud || 0, rain = !!w?.rain, day = ease(-7, 10, sun.up), warm = ease(-9, 0, sun.up) * (1 - ease(3, 16, sun.up)) * (1 - cloud);
  const colors = NIGHT.map((n, i) => blend(blend(blend(n, DAY[i], day), GREY[i], day * ease(0.3, 1, cloud) * 0.9), DUSK[i], warm * 0.85));
  return {
    colors: colors.map((c) => `rgb(${c.join(',')})`), sun, rain,   // top of the sky, horizon, far ground, near ground
    light: ease(-3, 15, sun.up) * (1 - cloud), around: mix(0.42, 1, day) * (1 - 0.25 * cloud), warm,
    lamps: sun.up < 4 || rain, dark: 1 - day * (rain ? 0.65 : 1),
    glow: clamp(Math.sin(Math.max(0, sun.up) * RAD) / Math.sin(55 * RAD)) * (1 - 0.85 * cloud),   // what the panels get
  };
}
