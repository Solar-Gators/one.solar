/**
 * Shares the browser tests (tests/e2e/*.spec.mjs) between machines by how long they take, so none is left with most
 * of the work. GitHub runs `node tests/run-browser.mjs 1/10` … `10/10` at the same time.
 *
 * browser-times.json is what each file took on GitHub, in seconds. It only decides who runs what: a file that isn't in it
 * still runs. `npm run test:times` refreshes it (tools/test-times.mjs).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TIMES = JSON.parse(readFileSync(new URL('./browser-times.json', import.meta.url), 'utf8'));

export const browserFiles = () => readdirSync(new URL('./e2e/', import.meta.url)).filter((f) => f.endsWith('.spec.mjs')).sort();

/** Longest first, each to the machine with the least so far. Same answer everywhere: it depends only on the files. */
export function shares(n, files = browserFiles(), times = TIMES) {
  const secondsOf = (file) => times[file.replace('.spec.mjs', '')] ?? 60;
  const out = Array.from({ length: n }, () => ({ files: [], seconds: 0 }));
  for (const f of [...files].sort((a, b) => secondsOf(b) - secondsOf(a) || (a < b ? -1 : 1))) {
    const least = out.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    least.files.push(f);
    least.seconds += secondsOf(f);
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [i, n] = (process.argv[2] || '').split('/').map(Number);
  if (!(Number.isInteger(i) && Number.isInteger(n) && i >= 1 && i <= n)) {
    console.error('Say which share to run, e.g. node tests/run-browser.mjs 1/8');
    process.exit(1);
  }
  const mine = shares(n)[i - 1];
  if (!mine.files.length) {
    console.error(`Nothing for share ${i} of ${n}: use fewer machines.`);
    process.exit(1);
  }
  console.log(`Share ${i} of ${n} (${mine.seconds}s of tests, two at a time): ${mine.files.join(', ')}`);
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const r = spawnSync(process.execPath, [cli, 'test', ...mine.files.map((f) => `tests/e2e/${f}`), ...process.argv.slice(3)],
    { stdio: 'inherit', cwd: fileURLToPath(new URL('../', import.meta.url)) });
  process.exit(r.status ?? 1);
}
