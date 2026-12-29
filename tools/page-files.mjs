/**
 * Every page's own list of files, written into the published pages (tools/build-site.mjs), never into the repo.
 *
 * A browser finds out what a module needs only once it has read it, so without a list the files come in four or five
 * rounds, one after the other. On a slow line each round costs over half a second. Here the list is worked out from the
 * code's own `import … from` lines:
 *   - every page gets <link rel="modulepreload"> for what its script always loads, the style sheets its own style sheets ask
 *     for (the fonts' list, at Google), and an early connection to the database and to where the fonts are;
 *   - the app pages (orders/js/router.js) also get a few lines of script that name the files of the page in the address,
 *     only where somebody is signed in: "#/requests" → the Requests page's files.
 * It only fetches early. A file that is missing here still loads, a moment later, so nothing depends on the list; `npm run
 * dev` and the browser tests work without it.
 *
 * Left out on purpose: whatever is fetched when it's needed (the 3D car and its library, ExcelJS, dialogs), except the few
 * in SOON, which every visit to those pages needs. GatorWire is one file already, with a policy that refuses added scripts.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const CDN = 'https://cdn.jsdelivr.net';
const lib = (name) => `${CDN}/npm/${name}/+esm`;
/** What jsDelivr's copy of each supabase-js loads in its turn, at the versions that copy names. After changing the version: `node tools/page-files.mjs --libraries`. */
export const LIBRARIES = {
  [lib('@supabase/supabase-js@2.119.0')]: ['@supabase/auth-js@2.119.0', '@supabase/functions-js@2.119.0', '@supabase/postgrest-js@2.119.0', '@supabase/realtime-js@2.119.0',
    '@supabase/storage-js@2.119.0', 'tslib@2.8.1', '@supabase/phoenix@0.4.5', 'iceberg-js@0.8.1'].map(lib),
  [lib('@supabase/supabase-js@2.45.4')]: ['@supabase/auth-js@2.65.0', '@supabase/functions-js@2.4.1', '@supabase/node-fetch@2.6.15', '@supabase/postgrest-js@1.16.1',
    '@supabase/realtime-js@2.10.2', '@supabase/storage-js@2.7.0'].map(lib),
};

/** Fetched by themselves a moment after the page starts, on every visit. [app, address of the page or null for all of them, file] */
export const SOON = [
  [null, null, 'hub/apps.js'],   // the apps in the sidebar (shared/app-switcher.js)
  ['projects', null, 'orders/js/views/projects/command.js'],   // Workbench's button in the top bar (main.js)
  ['projects', /^\/projects\/(?:p\/[^/]+\/)?timeline(?:\/|$)/, 'orders/js/views/projects/timeline.js'],
  ['projects', /^\/projects\/(?:p\/[^/]+\/)?calendar(?:\/|$)/, 'orders/js/views/projects/calendar.js'],
  ['projects', /^\/projects\/p\/[^/]+\/backlog(?:\/|$)/, 'orders/js/views/projects/backlog.js'],
  ['projects', /^\/projects\/p\/[^/]+\/overview(?:\/|$)/, 'orders/js/views/projects/overview.js'],
];
const OTHER_APP = { deleted: 'inbox' };   // a first word of an address that isn't its app's own (appMode.js, appOf)
const ALSO = { 'sgaa/index.html': ['orders/js/supabase.js'] };   // asked for by import(…) before anything else can happen
const NO_LIST = ['gatorwire/index.html'];

/** The files and libraries a module's own import lines name (not import(…): those wait until they're needed). */
export function importsIn(code, dir) {
  const found = [];
  for (const m of code.matchAll(/^[ \t]*(?:import|export)\b[^'"();]*?\bfrom\s*['"]([^'"]+)['"]|^[ \t]*import\s*['"]([^'"]+)['"]/gm)) {
    const ref = m[1] || m[2];
    if (/^https:/.test(ref)) found.push(ref);
    else if (/^\.{1,2}\//.test(ref)) found.push(posix.normalize(posix.join(dir, ref)));
  }
  return found;
}

/** `roots` and everything they load, in the order the rounds would find them. */
export function allFrom(roots, read) {
  const seen = new Set(roots);
  for (const f of seen) {   // (a Set can grow while it's walked)
    const next = /^https:/.test(f) ? LIBRARIES[f] || [] : importsIn(read(f), posix.dirname(f));
    for (const x of next) seen.add(x);
  }
  return [...seen];
}

/** What a page's scripts start with: its <script type="module"> files, what inline ones import, and a library fetched by address. */
function startOf(page, html, read) {
  const dir = posix.dirname(page), out = [];
  for (const [, attrs, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (!/type="module"/.test(attrs)) continue;
    const src = attrs.match(/\ssrc="([^"]+)"/)?.[1];
    if (src) out.push(posix.normalize(posix.join(dir, src)));
    out.push(...importsIn(code, dir));
  }
  out.push(...(ALSO[page] || []));
  // The home screen asks for its library this way because a practice copy needs another one.
  for (const f of out.filter((x) => !/^https:/.test(x))) for (const m of read(f).matchAll(/await import\('(https:[^']+)'\)/g)) out.push(m[1]);
  return out;
}

/** router.js's pages: [{ pattern, file }], in its order (the first that fits wins). */
export function routes(read) {
  const code = read('orders/js/router.js'), files = new Map(), out = [];
  for (const [, names, file] of code.matchAll(/^const \{([^}]+)\} = pageCode\(\(\) => import\('\.\/([^']+)'\)\);/gm)) {
    for (const n of names.split(',')) files.set(n.trim(), `orders/js/${file}`);
  }
  for (const [, pattern, rest] of code.matchAll(/^ {2}\{ pattern: \/(.+?)\/, (.*)$/gm)) {
    const file = files.get(rest.match(/\bview: (\w+)/)?.[1]);
    out.push({ pattern: new RegExp(pattern), file: file || null });   // null: it only sends you on
  }
  if (!files.size || !out.some((r) => r.file)) throw new Error('page-files: no pages found in orders/js/router.js');
  return out;
}

/** Each app's first page: { orders: '/home', … } */
export function homes(read) {
  const list = [...read('orders/js/appMode.js').matchAll(/^ {2}(\w+): \{ name: '[^']*', home: '([^']+)' \}/gm)].map((m) => [m[1], m[2]]);
  if (!list.length) throw new Error('page-files: no apps found in orders/js/appMode.js');
  return Object.fromEntries(list);
}

/** The app a page's address belongs to, by its first word ("/requests/…" → orders). */
function appOfPattern(pattern, first) {
  const word = pattern.source.match(/^\^\\\/([\w-]+)/)?.[1];
  return OTHER_APP[word] || first[word] || 'orders';
}

/** The style sheets at other sites that this page's own style sheets start with (@import): the page waits for them. */
function stylesFrom(page, html, read) {
  const own = [...html.matchAll(/<link rel="stylesheet" href="([^":]+)"/g)].map((m) => posix.normalize(posix.join(posix.dirname(page), m[1])));
  return [...new Set(own.flatMap((f) => [...read(f).matchAll(/^@import url\('(https:[^']+)'\)/gm)].map((m) => m[1])))];
}

/** What one page fetches: { always: [files], byAddress: [{ pattern, files }] (only what isn't in `always`), home } */
export function pageFiles(page, html, read) {
  const start = startOf(page, html, read);
  if (NO_LIST.includes(page) || !start.length) return { always: [], byAddress: [], home: '' };
  const always = allFrom(start, read);
  const app = start.includes('orders/js/main.js') ? html.match(/<body\b[^>]*\sdata-app="(\w+)"/)?.[1] || 'orders' : null;
  const soon = (path) => SOON.filter(([a, at]) => (!a || a === app) && (at === null ? path === null : path !== null && at.source === path)).map(([, , f]) => f);
  const list = (roots) => allFrom(roots, read).filter((f) => !always.includes(f));
  if (!app) return { always, byAddress: [], home: '' };
  const all = homes(read), first = Object.fromEntries(Object.entries(all).map(([a, h]) => [h.slice(1), a]));
  const mine = routes(read).filter((r) => appOfPattern(r.pattern, first) === app);
  const everyVisit = list(soon(null));
  return {
    always, home: all[app],
    byAddress: [{ pattern: null, files: everyVisit },
      ...SOON.filter(([a, at]) => a === app && at).map(([, at, f]) => ({ pattern: at, files: list([f]), more: true })),
      ...mine.map((r) => ({ pattern: r.pattern, files: r.file ? list([r.file]) : [] }))],
  };
}

const NL = '\n';
/** The published page: the same, with its list in the <head>. */
export function withPageFiles(page, html, read) {
  const { always, byAddress, home } = pageFiles(page, html, read);
  if (!always.length) return html;
  const dir = posix.dirname(page);
  const at = (f) => (/^https:/.test(f) ? f : posix.relative(dir === '.' ? '' : dir, f));
  const db = new URL(read('shared/config.js').match(/SUPABASE_URL\s*=\s*'([^']+)'/)[1]);
  const styles = stylesFrom(page, html, read);
  const connect = [db.origin, ...(styles.some((u) => u.startsWith('https://fonts.googleapis.com/')) && !html.includes('href="https://fonts.gstatic.com"') ? ['https://fonts.gstatic.com'] : [])];
  const lines = [...connect.map((o) => `<link rel="preconnect" href="${o}" crossorigin>`), ...styles.map((u) => `<link rel="preload" as="style" href="${u.replaceAll('&', '&amp;')}">`),
    ...always.map((f) => `<link rel="modulepreload" crossorigin href="${at(f)}">`)];
  let script = '';
  if (byAddress.length) {
    const files = [...new Set(byAddress.flatMap((r) => r.files))];
    const rules = byAddress.filter((r) => r.files.length || !r.more).map((r) => `[${r.pattern || 0},${r.more ? 1 : 0},${JSON.stringify(r.files.map((f) => files.indexOf(f)))}]`);
    // They're asked a moment later (setTimeout), after the page's style sheets: those come first, or the first paint waits.
    // The sign-in is where supabase-js keeps it. Nobody signed in: they go to the sign-in page, so those files stay out.
    script = `<script>/* what this address needs, fetched together (tools/page-files.mjs) */
(function(){try{if(!localStorage.getItem(${JSON.stringify(`sb-${db.hostname.split('.')[0]}-auth-token`)}))return}catch(e){return}
var F=${JSON.stringify(files.map(at))},p=(location.hash.slice(1)||${JSON.stringify(home)}).split('?')[0],done=0,L=[];
[${rules.join(',')}].forEach(function(r){if(r[0]&&(!r[0].test(p)||done&&!r[1]))return;if(r[0]&&!r[1])done=1;
r[2].forEach(function(i){L.push(F[i])})});
setTimeout(function(){L.forEach(function(f){var l=document.createElement('link');l.rel='modulepreload';l.crossOrigin='';l.href=f;document.head.appendChild(l)})})})();</script>`;
  }
  // After the policy (it has to come first) and before the first script: a script waits for the style sheets above it.
  const head = html.search(/<(?:script|link)\b/);
  const end = html.indexOf('</head>');
  if (head < 0 || end < 0 || html.indexOf('http-equiv="Content-Security-Policy"') > head) throw new Error(`page-files: ${page} has no place for its list`);
  // The page's own style sheets before all that: the first paint waits for them.
  const own = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u)).map((u) => `<link rel="preload" as="style" href="${u}">${NL}`).join('');
  return html.slice(0, head) + (script && script + NL + own) + html.slice(head, end) + lines.join(NL) + NL + html.slice(end);
}

if (process.argv.includes('--libraries')) {
  // Reads jsDelivr: does LIBRARIES still say what each library loads?
  for (const [top, listed] of Object.entries(LIBRARIES)) {
    const seen = new Set([top]);
    for (const f of seen) for (const m of (await (await fetch(f)).text()).matchAll(/(?:from|import)\s*"(\/npm\/[^"]+)"/g)) seen.add(CDN + m[1]);
    const found = [...seen].slice(1);
    const wrong = [...found.filter((f) => !listed.includes(f)).map((f) => `missing ${f}`), ...listed.filter((f) => !found.includes(f)).map((f) => `not used ${f}`)];
    console.log(top, wrong.length ? wrong.join('; ') : `: ${listed.length} listed, all right`);
    if (wrong.length) process.exitCode = 1;
  }
}

/** Reads a site file by its path, once. */
export function reader(root) {
  const kept = new Map();
  return (f) => {
    if (!kept.has(f)) {
      if (!existsSync(join(root, f))) throw new Error(`page-files: ${f} is imported but isn't on the site`);
      kept.set(f, readFileSync(join(root, f), 'utf8'));
    }
    return kept.get(f);
  };
}
