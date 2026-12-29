/**
 * A practice copy of one.solar to try by hand, with a made-up team of 60 and a year of their work.
 *
 *   npm run clearer:practice        → http://localhost:5236/
 *
 * The switch at the top says who you are: Member, Lead, Chief Engineer, Treasurer, Admin or Guest. What you change stays until this is
 * stopped; every start is the same team again. The real database can't be reached: its address is taken out of everything
 * sent, and the browser is told to refuse other sites. The team is made once (a few minutes, tools/clearer-practice-team.mjs)
 * and kept in the computer's temporary folder.
 *
 * Unlike `npm run dev:fake` the database is here, not in the browser, so pages open quickly and two windows see each other.
 */
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { supabaseUrl } from './csp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7)) || 5236;
const LIVE_HOST = new URL(supabaseUrl()).host;
const CSP = "connect-src 'self' https://api.weather.gov";
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wasm': 'application/wasm' };

// The team, made again whenever the database's files change
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');
const mark = createHash('sha256');
for (const f of [...readdirSync(MIGRATIONS).sort().map((n) => join(MIGRATIONS, n)), join(ROOT, 'tools', 'clearer-practice-team.mjs')]) mark.update(readFileSync(f));
const TEAM = join(tmpdir(), `onesolar-practice-${mark.digest('hex').slice(0, 12)}.tar.gz`);
if (!existsSync(TEAM)) {
  console.log('Making the practice team. This happens once and takes a few minutes…');
  execFileSync(process.execPath, [join(ROOT, 'tools', 'clearer-practice-team.mjs'), TEAM], { stdio: 'inherit' });
}
const db = new PGlite({ parsers: { 1082: (v) => v }, loadDataDir: new Blob([await readFile(TEAM)]) });

/** Who the switch offers: somebody with just that role, who has done the most. */
const WHO = [['Member', 'member'], ['Lead', 'subsystem_lead'], ['Chief Engineer', 'ce'], ['Treasurer', 'treasurer'], ['Admin', 'admin'], ['Guest', 'guest']];
const LOOK_AS = [];
for (const [label, role] of WHO) {
  const { rows: [p] } = await db.query(`select p.id, p.email, p.full_name from profiles p where exists (select 1 from profile_roles r where r.user_id = p.id and r.role = $1)
    and ($1 = 'guest' or not exists (select 1 from profile_roles r where r.user_id = p.id and r.role in ('guest', 'alumni')))
    order by (select count(*) from profile_roles r where r.user_id = p.id), (select count(*) from requests q where q.created_by = p.id) desc, p.email limit 1`, [role]);
  if (p) LOOK_AS.push({ label, name: p.full_name, session: JSON.stringify({ user: { id: p.id, email: p.email } }) });
}
const KEY = 'sg-orders-fake-session';
// Two small scripts on every page. FIRST, before anything else: nobody signed in yet (or left from an earlier team) → the Admin.
// SWITCH: who to look as. Their own files, because GatorWire allows no scripts inside its page.
const FIRST = `{ const mark = '${TEAM.slice(-19, -7)}';
  if (localStorage.getItem('practice-team') !== mark) { localStorage.clear(); localStorage.setItem('practice-team', mark); localStorage.setItem('${KEY}', ${JSON.stringify(LOOK_AS.find((w) => w.label === 'Admin').session)}); } }`;
const SWITCH = `const all = ${JSON.stringify(LOOK_AS)};
const css = new CSSStyleSheet();
css.replaceSync(\`.practice-who{position:fixed;z-index:3000;top:0;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:6px;padding:3px 8px 4px 12px;border-radius:0 0 10px 10px;background:#6b21a8;color:#fff;font:600 12px/1.4 system-ui,sans-serif;white-space:nowrap}
.practice-who select{width:auto;min-height:0;height:24px;margin:0;padding:0 22px 0 6px;border:0;border-radius:6px;background-color:#fff;color:#3b0f63;font:600 12px system-ui,sans-serif}
@media (max-width:760px){.practice-who span{display:none}.practice-who{padding:3px 6px 4px}}@media print{.practice-who{display:none}}\`);
document.adoptedStyleSheets.push(css);
const box = document.createElement('label');
box.className = 'practice-who';
box.innerHTML = '<span>Practice copy. Look as</span><select aria-label="Practice: look as"></select>';
const pick = box.querySelector('select');
const id = JSON.parse(localStorage.getItem('${KEY}') || 'null')?.user?.id;
const now = all.findIndex((w) => JSON.parse(w.session).user.id === id);
if (now < 0) pick.add(new Option('Someone else', '', true, true));
all.forEach((w, i) => pick.add(new Option(w.label, i, false, i === now)));
pick.title = all[now]?.name || '';
pick.addEventListener('change', () => { localStorage.setItem('${KEY}', all[pick.value].session); sessionStorage.clear(); location.reload(); });
document.body.append(box);`;

// One request at a time holds the database (it switches to that person's access). A browser that closes mid-way loses its turn.
let holder = null; const waiting = [];
async function release() { clearTimeout(holder?.timer); holder = null; try { await db.exec('rollback'); } catch {} await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); next(); }
function next() {
  if (holder || !waiting.length) return;
  const w = waiting.shift(); holder = { id: randomUUID() }; holder.timer = setTimeout(release, 8000);
  (async () => {
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [w.uid || '']);
    if (w.role) await db.exec(`set role ${w.role === 'authenticated' ? 'authenticated' : 'anon'}`);
    w.ok(holder.id);
  })();
}
const files = new Map();
const CLIENT = `
const post = async (path, body) => { const r = await fetch('/__practice/' + path, { method: 'POST', body: JSON.stringify(body) }); const j = await r.json(); if (j.error) throw Object.assign(new Error(j.error.message), j.error); return j; };
const held = async (role, uid, fn) => { const { id } = await post('lock', { role, uid }); try { return await fn({ query: (sql, params) => post('query', { id, sql, params }), exec: (sql) => post('query', { id, sql }) }); } finally { await post('unlock', { id }).catch(() => {}); } };
`;
async function patched(path, text) {
  if (path === '/tools/fake-supabase.js') {
    const cut = (from, to, by) => { const a = text.indexOf(from), b = text.indexOf(to, a); if (a < 0 || b < 0) throw Error('fake-supabase.js changed: ' + from); text = text.slice(0, a) + by + text.slice(b); };
    cut("import { PGlite }", 'export const isConfigured', CLIENT);
    cut('async function openDb', '// ---- running queries as a user', '');
    cut('function asCurrentUser(fn) {', 'const toError', `function asCurrentUser(fn) { const run = queue.then(() => held(session ? 'authenticated' : 'anon', session?.user?.id || '', fn)); queue = run.catch(() => {}); return run; }\n`);
    cut('function superuser(sql, params) {', 'const authApi', `function superuser(sql, params) { const run = queue.then(() => held('', '', async (db) => (await db.query(sql, params)).rows)); queue = run.catch(() => {}); return run; }\n`);
    text = text.replace('fakeFiles.set(path, URL.createObjectURL(file));', "await fetch('/__practice/file?p=' + encodeURIComponent(path), { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file }); fakeFiles.set(path, 1);")
      .replace("publicUrl: fakeFiles.get(path) || ''", "publicUrl: location.origin + '/__practice/file?p=' + encodeURIComponent(path)")
      .replace("signedUrl: fakeFiles.get(path) || null, error: fakeFiles.has(path) ? null : 'Not found (fake mode forgets files after a reload)'", "signedUrl: location.origin + '/__practice/file?p=' + encodeURIComponent(path), error: null");
  }
  if (path === '/hub/home.js') text = text.replace(/const sb = FAKE[\s\S]*?\n    \}\);/, "const sb = (await import('/tools/fake-supabase.js')).supabase;");
  if (path === '/evals/index.html') text = text.replace(/const FAKE = \[[^\n]*\n/, 'const FAKE = true;\n');
  if (path === '/sw.js') text = "self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(self.registration.unregister()));";
  text = text.replaceAll(LIVE_HOST, 'practice.invalid');
  if (path.endsWith('.html')) {
    text = text.replace(/<head[^>]*>/i, (m) => `${m}<script src="/__practice/first.js"></script>`);
    const end = text.lastIndexOf('</body>');
    if (end > 0) text = text.slice(0, end) + '<script type="module" src="/__practice/who.js"></script>' + text.slice(end);
  }
  return text;
}
const body = async (req) => { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c); };
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); let path = decodeURIComponent(url.pathname);
  const json = (x) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(x));
  try {
    if (path === '/__practice/first.js' || path === '/__practice/who.js') return res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' }).end(path.includes('first') ? FIRST : SWITCH);
    if (path === '/__practice/lock') { const b = JSON.parse(await body(req)); const id = await new Promise((ok) => { waiting.push({ ...b, ok }); next(); }); return json({ id }); }
    if (path === '/__practice/unlock') { const b = JSON.parse(await body(req)); if (holder?.id === b.id) await release(); return json({}); }
    if (path === '/__practice/query') {
      const b = JSON.parse(await body(req)); if (holder?.id !== b.id) return json({ error: { message: 'Lost its turn' } });
      try { const r = b.params === undefined ? (await db.exec(b.sql)).at(-1) : await db.query(b.sql, b.params); return json({ rows: r?.rows || [] }); } catch (e) { return json({ error: { message: e.message, detail: e.detail, code: e.code } }); }
    }
    if (path === '/__practice/file') { const p = url.searchParams.get('p'); if (req.method === 'POST') { files.set(p, { type: req.headers['content-type'], body: await body(req) }); return json({}); } const f = files.get(p); return f ? res.writeHead(200, { 'Content-Type': f.type }).end(f.body) : res.writeHead(404).end(); }
    if (!path.endsWith('/') && !extname(path)) return res.writeHead(301, { Location: path + '/' + url.search }).end();
    if (path.endsWith('/')) path += 'index.html';
    if (path === '/orders/js/supabase.js') path = '/tools/fake-supabase.js';
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT.replace(/[\\/]$/, '') + sep) || /[\\/]\./.test(file.slice(ROOT.length - 1))) return res.writeHead(403).end();
    let data = await readFile(file);
    if (/\.(js|mjs|html|json)$/.test(path)) data = await patched(path, data.toString('utf8'));
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP }).end(data);
  } catch (e) {
    if (!/ENOENT/.test(e.message)) console.error(path, e.message);
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Practice copy, nothing in it is real: http://localhost:${PORT}/\nLook as: ${LOOK_AS.map((w) => `${w.label} (${w.name})`).join(', ')}. Ctrl + C stops it.`));
