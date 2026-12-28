/**
 * Tell people when the page they have open is out of date, or the database is mid-update.
 *
 *   import { startVersionCheck } from '../shared/version-check.js';
 *   startVersionCheck(supabaseClient);
 *
 * On load and whenever the window comes back into focus (at most once a minute):
 *   - version.json (written by the deploy) names a different commit than this page → "one.solar was updated. Reload."
 *   - the database is newer than this page expects, but the new pages aren't there yet → "an update is on its way": the
 *     database goes first and the pages follow, so reloading wouldn't help yet. It looks again every 2 minutes;
 *   - the database is older than this page expects → "one.solar is being updated; some things may not work
 *     for a few minutes" (a deploy went out before its migration was run).
 * In the repo (VERSION 'dev': local and fake mode) version.json isn't checked.
 */
import { VERSION, SCHEMA_VERSION } from './version.js';

const MIN_GAP_MS = 60_000;
const COMING_MS = 120_000;
const SAYS = {
  reload: `<strong>one.solar was updated.</strong> Reload to get the new version (save what you're typing first).`,
  coming: `<strong>An update of one.solar is on its way.</strong> You can keep working. This will say so when it's here.`,
  updating: '<strong>one.solar is being updated.</strong> Some things may not save for a few minutes.',
};
let client = null;
let lastCheck = 0;
let again = 0;
let shown = '';

/** What the check found: '' (all fine), 'reload', 'coming' or 'updating'. Exported for tests. */
export function verdict({ liveSha, schemaVersion }, { version = VERSION, expected = SCHEMA_VERSION } = {}) {
  if (version !== 'dev' && liveSha && liveSha !== version) return 'reload';
  const db = Number(schemaVersion);
  if (!Number.isFinite(db) || db <= 0) return '';
  if (db > expected) return 'coming';
  if (db < expected) return 'updating';
  return '';
}

async function liveSha() {
  if (VERSION === 'dev') return '';
  try {
    const res = await fetch(new URL('../version.json', import.meta.url), { cache: 'no-store' });
    return (live = res.ok ? (await res.json()).sha || '' : '');
  } catch {
    return ''; // offline: say nothing
  }
}

async function schemaVersion() {
  try {
    const { data } = await client.from('app_settings').select('value').eq('key', 'general').maybeSingle();
    return data?.value?.schemaVersion ?? null;
  } catch {
    return null;
  }
}

function show(kind) {
  if (kind === shown) return;
  shown = kind;
  document.getElementById('os-version-banner')?.remove();
  if (!kind) return;
  const bar = document.createElement('div');
  bar.id = 'os-version-banner';
  bar.className = `os-version-banner ${kind === 'reload' ? 'reload' : 'updating'}`;   // orange asks for something, blue only tells
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>${SAYS[kind]}</span>${kind === 'reload' ? '<button type="button" class="btn btn-sm btn-primary" data-version-reload>Reload</button>' : ''}`;
  bar.insertAdjacentHTML('beforeend', '<button type="button" class="os-version-close" aria-label="Hide this message" data-version-close>×</button>');
  bar.addEventListener('click', (e) => {
    if (e.target.closest('[data-version-reload]')) reloadFresh();
    if (e.target.closest('[data-version-close]')) bar.remove(); // until the next check finds something new
  });
  document.body.prepend(bar);
}

async function check() {
  if (Date.now() - lastCheck < MIN_GAP_MS) return;
  lastCheck = Date.now();
  const [sha, schema] = await Promise.all([liveSha(), schemaVersion()]);
  const found = verdict({ liveSha: sha, schemaVersion: schema });
  show(found);
  clearTimeout(again);
  if (found === 'coming') again = setTimeout(check, COMING_MS);
}

const REFRESHED = 'onesolar:refreshed';   // the build this tab already reloaded for, so it never reloads in a loop
let live = '';

/** The commit that is live now if it's newer than this tab's, or '' (also offline, and in the repo's 'dev' build). */
export async function newerVersion() {
  const sha = await liveSha();
  let done = '';
  try { done = sessionStorage.getItem(REFRESHED); } catch { /* storage blocked */ return ''; }
  return sha && sha !== VERSION && sha !== done ? sha : '';
}

/**
 * Reload into the new version. Browsers keep the site's files for 10 minutes and a plain reload uses those, so an old
 * file could end up beside a new one: fetch this page's files again first (at most 8 seconds).
 */
export async function reloadFresh() {
  try { sessionStorage.setItem(REFRESHED, live); } catch { /* storage blocked */ }
  const files = new Set(performance.getEntriesByType('resource').map((r) => r.name)
    .filter((u) => u.startsWith(`${location.origin}/`) && /\.(m?js|css)$/.test(new URL(u).pathname)));
  await Promise.race([Promise.allSettled([...files].map((u) => fetch(u, { cache: 'reload' }))), new Promise((r) => setTimeout(r, 8000))]);
  location.reload();
}

export function startVersionCheck(supabaseClient) {
  if (client) return; // once per page
  client = supabaseClient;
  check();
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
}
