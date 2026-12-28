/**
 * Is this version really on the live site? Asks for up to 10 minutes, because GitHub Pages can be a few minutes slow, then
 * opens the main pages. deploy.yml runs it after publishing; run it yourself after a merge. It only reads public pages.
 *
 *   npm run live                   the newest commit on main (as this computer knows it: git fetch first)
 *   npm run live -- <commit>       that one
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PAGES = ['', 'sign-in/', 'orders/', 'projects/', 'evals/'];

/**
 * What is wrong, or '' when `sha` is live. `get(path)` → { ok, text }. `now` and `wait` are the clock (tests bring their own).
 * The commit in version.json comes first; then the page code must carry the same one, and the main pages must open.
 */
export async function problemWith(sha, get, { minutes = 10, now = Date.now, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  const until = now() + minutes * 60_000;
  for (;;) {
    let wrong = '';
    const version = await get('version.json');
    let live = '';
    try { live = JSON.parse(version.text).sha || ''; } catch { /* not there, or not ours */ }
    if (live !== sha) wrong = `the live site is ${live ? `still ${live.slice(0, 8)}` : 'not answering'}, not ${sha.slice(0, 8)}`;
    else if (!(await get('shared/version.js')).text.includes(sha)) wrong = 'the page code is still the old one';
    else for (const p of PAGES) if (!wrong && !(await get(p)).ok) wrong = `/${p} doesn't open`;
    if (!wrong || now() >= until) return wrong;
    await wait(15_000);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const site = `https://${readFileSync(new URL('../CNAME', import.meta.url), 'utf8').trim()}/`;
  const sha = process.argv[2] || execFileSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8' }).trim();
  const get = async (path) => {
    try {
      const res = await fetch(`${site}${path}?check=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      return { ok: res.ok, text: await res.text() };
    } catch {
      return { ok: false, text: '' };
    }
  };
  const wrong = await problemWith(sha, get);
  if (wrong) {
    console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}After 10 minutes ${wrong}.`);
    process.exit(1);
  }
  console.log(`${sha.slice(0, 8)} is live on ${site}, and the main pages open.`);
}
