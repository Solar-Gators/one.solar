/**
 * Logos and icons of companies, wherever their name stands (vendors, sponsors, funding sources). Kept in the database (os_logos),
 * changed by who looks after each kind (os_logo_may): the pencil on a page, or for Admins Admin → Logos and icons.
 *
 *   startLogos({ uid, list, pictures })   orders/js/logoPages.js, once somebody is signed in. Without it (Home) every tile is letters
 *   vendorTile(name)             look.js: draws the logo if there is one, letters if not
 *   await logosReady()           before asking namesFor('vendor') what to offer while someone types
 *   refreshLogos()               after a change
 *
 * It must not slow a page: nothing is asked until a page draws its first tile. Then the short list comes once a visit, and each picture
 * once, all missing ones in one question; both are remembered by this browser until the person signs out (forget.js). Meanwhile the
 * tile has its letters, in the same size, so nothing jumps.
 */
import { icon } from './icons.js';
import { useLogos, vendorLetters } from './look.js';

/** The icons to pick from when a company has no logo. */
export const LOGO_ICONS = [['piggy', 'Piggy bank'], ['sun', 'Sun'], ['gift', 'Gift'], ['heart', 'Heart'], ['people', 'People'], ['flag', 'Flag'], ['cart', 'Cart'], ['truck', 'Truck'], ['wrench', 'Wrench'],
  ['chip', 'Chip'], ['bolt', 'Bolt'], ['battery', 'Battery'], ['wing', 'Wing'], ['wheel', 'Wheel'], ['motor', 'Motor'], ['place', 'Place'], ['orders', 'Box']];

const ALIASES = { mcmaster: 'mcmastercarr', digikeyelectronics: 'digikey', mouserelectronics: 'mouser', summitracingequipment: 'summitracing', thehomedepot: 'homedepot' };
/** One company, however it's written: the same as os_logo_key in the database (tests/logos.test.mjs compares them). */
export function logoKey(name) {
  const all = String(name ?? '').replace(/^ +| +$/g, '').toLowerCase();
  const key = all.replace(/^(https?:\/\/)?(www\.)?/, '').replace(/^([a-z0-9-]+)\.(com|net|org|co|us|io|shop|store)(\/.*)?$/, '$1')
    .replace(/[ ,]+(inc|llc|ltd|corp|co)\.?$/, '').replace(/[^a-z0-9]/g, '');
  return ALIASES[key] || key || all;
}
/** The company a link belongs to: "https://www.volthut.com/x" → "volthut"; null if it isn't a web address. */
export function shopKey(link) {
  const host = String(link || '').trim().match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[:/?#]|$)/i)?.[1]?.toLowerCase();
  return host ? logoKey(host.split('.').slice(-2).join('.')) : null;
}

const LIST = 'onesolar:logos';
const PICTURE = 'onesolar:logo:';
const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* full, or blocked: it's asked for again next time */ } };
const kept = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const drop = (key) => { try { localStorage.removeItem(key); } catch { /* blocked */ } };

let ask = null;            // { list(), pictures(ids) }: ask the database
let who = '';
let list = null;           // { logos, names, may }
let byKey = new Map();     // folded spelling → its logo
let loading = null;
const pictures = new Map();   // logo's id → { v, src }
let wanted = new Set();
let asking = null;

function take(now) {
  list = now;
  byKey = new Map(now.logos.flatMap((l) => (l.keys || []).map((k) => [k, l])));
}

/** uid: whose list. list() and pictures(ids) ask the database, and throw if it can't be asked. */
export function startLogos({ uid, list: getList, pictures: getPictures }) {
  if (who === uid) return;
  who = uid;
  ask = { list: getList, pictures: getPictures };
  loading = list = null;
  byKey = new Map();
  pictures.clear();
  useLogos(tileOf);
}

function load() {
  if (loading) return loading;
  let old = null;
  try { old = JSON.parse(kept(LIST)); } catch { /* not ours */ }
  if (old?.who === who && old.list?.logos) take(old.list);
  return (loading = refreshLogos().catch(() => {}));   // no list: letters
}
/** Asks for the list again, and draws every tile on the page that changed. */
export async function refreshLogos() {
  const mine = who;
  const now = await ask.list();
  if (mine !== who) return;
  const was = list;
  take(now);
  loading ||= Promise.resolve();
  keep(LIST, JSON.stringify({ who, list: now }));
  for (const l of was?.logos || []) if (!now.logos.some((x) => x.id === l.id && x.look === 'picture')) drop(PICTURE + l.id);
  paint();
}

/** The logo's picture, if this browser has it; else it's asked for. */
function pictureOf(l) {
  const have = pictures.get(l.id);
  if (have?.v === l.v) return have.src;
  const [v, src] = (kept(PICTURE + l.id) || '').split('|');
  if (v === l.v && src?.startsWith('data:image/')) {
    pictures.set(l.id, { v, src });
    return src;
  }
  wanted.add(l.id);
  asking ??= Promise.resolve().then(async () => {   // everything this page needs, in one question
    const ids = [...wanted];
    wanted = new Set();
    asking = null;
    const got = await ask.pictures(ids).catch(() => ({}));   // letters stay
    for (const [id, [version, data]] of Object.entries(got || {})) {
      pictures.set(id, { v: version, src: data });
      keep(PICTURE + id, `${version}|${data}`);
    }
    if (Object.keys(got || {}).length) paint();
  });
  return '';
}

/** What stands in a company's tile instead of its letters, for look.js: { inner, cls, style }, or null. px: how big an icon is in it. */
function tileOf(name, px) {
  load();
  return drawn(byKey.get(logoKey(name)), px);
}
function drawn(l, px) {
  if (l?.look === 'letters') return letteredTile(l);
  if (l?.look === 'icon') return { inner: icon(l.icon, px), cls: 'tone-blue' };
  const src = l?.look === 'picture' && pictureOf(l);
  return src ? { inner: `<img src="${src}" alt="" draggable="false">`, cls: `is-logo${l.dark ? ' is-on-dark' : ''}` } : null;
}
/** Letters somebody chose, on a color somebody chose ("MAE", white on UF blue), or null when neither was. */
export function letteredTile({ name, letters, color }) {
  if (!letters && !color) return null;
  const inner = (letters || vendorLetters(name)).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt((color || '#ffffff').slice(i, i + 2), 16));
  const light = r * 0.299 + g * 0.587 + b * 0.114 > 160;   // dark letters on a light color
  return { inner, cls: `${color ? `is-lettered${light ? ' is-ink' : ''}` : 'is-vendor'}${inner.length > 2 ? ' is-long' : ''}`, style: /^#[0-9a-f]{6}$/i.test(color) ? `--tile:${color}` : '' };
}
/** Tiles that are on the page already: the logo in place of the letters, same size. */
function paint() {
  document.dispatchEvent(new CustomEvent('os-logos'));
}

/** The list is here (or can't be had: then there is nothing to offer). The one this browser kept is enough; a newer one follows. */
export function logosReady() {
  const asked = ask ? load() : null;
  return list ? Promise.resolve() : asked || Promise.resolve();
}
/** The logo a name has: { id, name, look, … }, or undefined. */
export const logoOf = (name) => byKey.get(logoKey(name));
/** The shop a pasted link belongs to, if it's on the list or among the vendors people buy from: its name, else ''. */
export function shopOf(link) {
  const key = shopKey(link);
  return key ? byKey.get(key)?.name || namesFor('vendor').find(([n]) => logoKey(n) === key)?.[0] || '' : '';
}
/** What to offer while someone types, most used first: [[name, on this season's board], …]. kinds: vendor, bought, sponsor, fund. */
export function namesFor(...kinds) {
  const seen = new Set();
  return kinds.flatMap((k) => list?.names?.[k] || []).map((x) => (Array.isArray(x) ? x : [x, false]))
    .filter(([n]) => !seen.has(logoKey(n)) && seen.add(logoKey(n)));
}
/** Every spelling a name is found by. */
export const spellings = (name) => logoOf(name)?.keys || [logoKey(name)];
/** May this person change the picture of a name that stands here as a vendor, sponsor or fund? (Where it stands elsewhere too, either group may.) */
export const canEditLogo = (name, kind) => !!list?.may?.includes(kind) || !!logoOf(name)?.edit;
