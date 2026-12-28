/**
 * Refreshes tests/browser-times.json (how long each browser test file takes on GitHub) from the logs of the last runs that
 * passed. tests/run-browser.mjs shares the files between the machines by these times. Reads GitHub only.
 *
 *   npm run test:times          the middle value of the last 5 passed runs
 *   npm run test:times -- 10    …of the last 10
 *
 * Needs the GitHub command line tool (gh), signed in. About once a month, or when one machine finishes long after the others.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { browserFiles, shares, TIMES } from '../tests/run-browser.mjs';

const UNIT = { ms: 0.001, s: 1, m: 60 };

/** { file: seconds } from one machine's log. A line is "✓  3 tests/e2e/ai.spec.mjs:75:1 › what it checks (19.6s)". */
export function secondsIn(log) {
  const out = {};
  for (const [, file, n, unit] of log.matchAll(/✓\s+\d+ .*?(\w+)\.spec\.mjs:\d+:\d+ › .* \(([\d.]+)(ms|s|m)\)/g)) out[file] = (out[file] || 0) + n * UNIT[unit];
  return out;
}

/** The middle value of each file over the runs, for the files that still exist. */
export function middle(runs, files) {
  const out = {};
  for (const f of files.map((x) => x.replace('.spec.mjs', '')).sort()) {
    const all = runs.map((r) => r[f]).filter(Boolean).sort((a, b) => a - b);
    if (all.length) out[f] = Math.max(1, Math.round(all[all.length >> 1]));
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const gh = (path) => execFileSync('gh', ['api', '--allow-escape-sequences', `repos/{owner}/{repo}/actions/${path}`],
    { encoding: 'utf8', maxBuffer: 1e8, cwd: fileURLToPath(new URL('../', import.meta.url)) });
  const want = Number(process.argv[2]) || 5;
  const passed = JSON.parse(gh('workflows/ci.yml/runs?status=success&per_page=50')).workflow_runs.slice(0, want);
  const runs = passed.map((run) => {
    const jobs = JSON.parse(gh(`runs/${run.id}/jobs?per_page=50`)).jobs.filter((j) => /Browser tests/.test(j.name));
    console.log(`Run ${run.id} (${run.created_at}): ${jobs.length} machines`);
    return Object.assign({}, ...jobs.map((j) => secondsIn(gh(`jobs/${j.id}/logs`).replace(/\x1b\[[\d;]*m/g, ''))));
  });
  const files = browserFiles();
  // A file too new to be in any log keeps what it had, if anything.
  const times = { ...middle([TIMES], files), ...middle(runs, files) };
  writeFileSync(new URL('../tests/browser-times.json', import.meta.url), `${JSON.stringify(times, Object.keys(times).sort(), 2)}\n`);
  console.log(`Not timed yet: ${files.filter((f) => !times[f.replace('.spec.mjs', '')]).join(', ') || 'none'}`);
  console.log(`Seconds per machine with 6: ${shares(6, files, times).map((s) => s.seconds).join(', ')}`);
}
