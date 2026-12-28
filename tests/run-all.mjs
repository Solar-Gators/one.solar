/**
 * Runs every tests/*.test.mjs, a few at a time. New files are picked up by themselves: there is no list to keep.
 *
 *   npm test                          everything
 *   npm run test:db                   only the files that build the database
 *   node tests/run-all.mjs events     only files with "events" in their name (several words: any of them)
 *
 * Fails if any file fails, if a file finishes without running a test, or if nothing matched.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = new URL('./', import.meta.url);

export const testFiles = () => readdirSync(DIR).filter((f) => f.endsWith('.test.mjs')).sort();
export const pick = (args, files = testFiles()) => {
  const words = args.filter((a) => a !== '--db').map((w) => w.toLowerCase());
  return files.filter((f) => (!args.includes('--db') || /freshDb|pglite/i.test(readFileSync(new URL(f, DIR), 'utf8')))
    && (!words.length || words.some((w) => f.toLowerCase().includes(w))));
};

function run(file) {
  // syntax.test.mjs parses modules with vm.SourceTextModule, which Node keeps behind a flag
  const flags = file === 'syntax.test.mjs' ? ['--no-warnings', '--experimental-vm-modules'] : [];
  return new Promise((done) => {
    const start = Date.now();
    let out = '';
    const child = spawn(process.execPath, [...flags, fileURLToPath(new URL(file, DIR))], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', (err) => (out += err.message));
    child.on('close', (code) => done({ file, code, out, seconds: (Date.now() - start) / 1000 }));
  });
}

/** Did the file say it ran something? ("12 passed", "279 files parse") */
export const ranSomething = (out) => /\b[1-9]\d* (\w+ ){0,3}(passed|parse)\b/.test(out);

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const files = pick(process.argv.slice(2));
  if (!files.length) {
    console.error('No test file matches.');
    process.exit(1);
  }
  // Each database test holds a whole Postgres in memory, so only a few at once.
  const atOnce = Math.max(1, Math.min(4, availableParallelism() - 1));
  // Ready before several files want it at the same time (tests/support/supabase-stub.mjs).
  if (files.some((f) => /freshDb\(\)/.test(readFileSync(new URL(f, DIR), 'utf8')))) await (await import('./support/supabase-stub.mjs')).makeKept();
  const waiting = [...files];
  const failed = [];
  const start = Date.now();
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (waiting.length) {
      const r = await run(waiting.shift());
      const ok = r.code === 0 && ranSomething(r.out);
      if (!ok) failed.push(r);
      console.log(`\n${ok ? '✓' : '✗'} ${r.file} (${r.seconds.toFixed(0)}s)\n${r.out.trimEnd()}`);
      if (r.code === 0 && !ok) console.log('  ✗ it finished without running a single test');
    }
  }));
  console.log(`\n${files.length - failed.length} of ${files.length} test files passed in ${((Date.now() - start) / 1000).toFixed(0)}s.`);
  if (failed.length) {
    console.error(`Failed: ${failed.map((r) => r.file).join(', ')}`);
    process.exit(1);
  }
}
