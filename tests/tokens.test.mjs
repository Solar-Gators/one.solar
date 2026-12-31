/**
 * The style sheets keep to the shared tokens (shared/onesolar.css, docs/look.md):
 *   1. a token name that is used exists somewhere, so nothing falls back to a color of its own;
 *   2. colors and text sizes written out by hand may only become fewer. Fewer now? Lower MOST.
 */
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const under = (dir, end) => readdirSync(new URL(dir, root), { recursive: true }).map((f) => `${dir}${String(f).replaceAll('\\', '/')}`).filter((f) => f.endsWith(end));
const bare = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '');

const sheets = ['shared/onesolar.css', 'hub/hub.css', 'sgaa/sgaa.css', ...under('orders/css/', '.css')].map((f) => [f, bare(read(f))]);
sheets.push(['evals/index.html', bare(read('evals/index.html').match(/<style>[\s\S]*?<\/style>/g).join('\n'))]);
const scripts = [...['shared/', 'orders/js/', 'hub/', 'sgaa/'].flatMap((d) => under(d, '.js')), 'evals/index.html'].map(read).join('\n');

const MOST = { colors: 532, sizes: 1008 };
const problems = [];

const made = new Set([...sheets.map(([, t]) => t).join('\n').matchAll(/(--[\w-]+)\s*:/g), ...scripts.matchAll(/['"`;\s](--[\w-]+)(?=\s*:|['"`])/g)].map((m) => m[1]));
for (const [file, text] of sheets) {
  for (const [, name] of text.matchAll(/var\((--[\w-]+)/g)) if (!made.has(name)) problems.push(`${file} uses ${name}, which doesn't exist.`);
}

// A line that names a token (--x: …) is where a value belongs, so it doesn't count.
const byHand = sheets.map(([, t]) => t.replace(/--[\w-]+\s*:[^;}]*/g, '')).join('\n');
const now = { colors: byHand.match(/#[0-9a-fA-F]{3,8}\b(?=[^{}]*\})|rgba?\(/g).length, sizes: byHand.match(/font-size:\s*[\d.]+(px|r?em)/g).length };
for (const [what, n] of Object.entries(now)) {
  if (n > MOST[what]) problems.push(`${n} ${what === 'colors' ? 'colors' : 'text sizes'} are written out by hand, ${n - MOST[what]} more than before (${MOST[what]}). Use a token from shared/onesolar.css.`);
}

if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('Tokens and hand-written values\n2 passed');
