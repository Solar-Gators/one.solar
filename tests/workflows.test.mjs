/**
 * The GitHub Actions workflows keep their safety properties:
 *   - every pull request runs npm test and all of the browser smoke tests (split across machines), and the
 *     "Tests" check pull requests wait for fails unless every part passed;
 *   - the deploy publishes only after the tests pass, or passed already on exactly the same files (tools/already-tested.mjs), and only once
 *     the repository variable PAGES_FROM_ACTIONS is "true";
 *   - nothing is allowed to keep going after a failure (no continue-on-error; the one always() is the "Tests"
 *     check, which is there to fail when a part failed).
 *
 * One test replays GitHub's documented rule ("a default status check of success() is applied unless
 * you include one of these functions"; a job runs only when the jobs it needs succeeded) over these files.
 * It is a model of GitHub, not GitHub: docs/RELEASING.md has the one-time live check.
 *
 *   node tests/workflows.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pick, ranSomething } from './run-all.mjs';
import { shares, TIMES } from './run-browser.mjs';
import { alreadyTested, noteName } from '../tools/already-tested.mjs';
import { problemWith } from '../tools/check-live.mjs';
import { secondsIn, middle } from '../tools/test-times.mjs';

const require = createRequire(import.meta.url);
// The YAML parser that ships inside @playwright/test (pinned in package.json), so no extra dependency.
const { yaml } = require('playwright-core/lib/utilsBundle');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message.split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}

const load = (file) => yaml.parse(readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8'));
const ci = load('ci.yml');
const deploy = load('deploy.yml');
const needsOf = (job) => [].concat(job.needs || []);
const runs = (job) => (job.steps || []).map((s) => s.run || s.uses || '').join('\n');

console.log('GitHub Actions workflows');

test('CI runs on pull requests (once each, not on branch pushes too), and can be called by the deploy', () => {
  assert.ok('pull_request' in ci.on);
  assert.ok(!('push' in ci.on), 'a push to a branch with a pull request would run every test twice');
  assert.equal(ci.on.workflow_call.inputs.simulate_test_failure.type, 'boolean');
  assert.equal(ci.on.workflow_call.inputs.simulate_test_failure.default, false);
});

test('CI installs exactly from the lockfile and runs every test suite', () => {
  assert.ok(runs(ci.jobs.unit).includes('npm test'), 'missing "npm test"');
  assert.ok(runs(ci.jobs.smoke).includes('node tests/run-browser.mjs'), 'missing "node tests/run-browser.mjs"');
  assert.equal(ci.jobs.unit.steps.find((s) => s.uses?.startsWith('actions/checkout'))?.with?.['fetch-depth'], 2, 'migrationHistory.test.mjs needs the commit before');
  for (const id of ['unit', 'smoke']) {
    assert.ok(runs(ci.jobs[id]).includes('npm ci'), `${id}: missing "npm ci"`);
    assert.equal(ci.jobs[id].steps.find((s) => s.uses?.startsWith('actions/setup-node'))?.with['node-version-file'], '.nvmrc');
  }
});

test('the browser tests are split into shards that together run all of them', () => {
  const { matrix } = ci.jobs.smoke.strategy;
  const n = matrix.shard.length;
  assert.deepEqual(matrix.shard, Array.from({ length: n }, (_, i) => i + 1));
  assert.ok(!matrix.include && !matrix.exclude);
  assert.ok(runs(ci.jobs.smoke).includes('node tests/run-browser.mjs ${{ matrix.shard }}/' + n), 'each machine runs its own share, of exactly this many');
  const all = shares(n);
  const onDisk = readdirSync(new URL('./e2e/', import.meta.url), { recursive: true }).filter((f) => /\.(spec|test)\.m?js$/.test(f)).sort();
  assert.deepEqual(all.flatMap((s) => s.files).sort(), onDisk, 'every browser test file runs, on exactly one machine');
  assert.ok(all.every((s) => s.files.length), 'no machine is idle');
  assert.deepEqual(Object.keys(TIMES).filter((k) => !onDisk.includes(`${k}.spec.mjs`)), [], 'browser-times.json lists a file that is gone: npm run test:times');
  assert.equal(ci.jobs.smoke.strategy['fail-fast'], false, 'every machine finishes, so one run shows every failure');
});

test('every night all layout checks run in full, on their own: read only, and no release waits for them', () => {
  const night = load('nightly.yml');
  assert.ok(night.on.schedule.length);
  assert.ok(!('pull_request' in night.on) && !('push' in night.on));
  assert.deepEqual(night.permissions, { contents: 'read' });
  const pages = readdirSync(new URL('./e2e/', import.meta.url)).filter((f) => /^fits\w+\.spec\.mjs$/.test(f)).map((f) => f.replace('.spec.mjs', '')).sort();
  assert.deepEqual([...night.jobs.fits.strategy.matrix.pages].sort(), pages, 'every fits file');
  assert.ok(night.jobs.fits.steps.some((s) => s.env?.FITS === 'full'));
});

/*
 * Every release waits for these, so they have a limit. Over it? Don't raise it first: check rules in Node tests (seconds), join a
 * browser test to one that already sets up the same thing, or make the slowest ones quicker (docs/RELEASING.md).
 */
test('the browser tests stay under their limit: 230 minutes together, on GitHub\'s machines', () => {
  const minutes = shares(1)[0].seconds / 60;
  assert.ok(minutes <= 230, `the browser tests take ${Math.round(minutes)} minutes together`);
});

test('the times come from the logs: tests of one file added up, the middle of the runs, only files that exist', () => {
  const log = '2026-12-28T11:08:09Z   ✓    1 tests/e2e/ai.spec.mjs:75:1 › a (b) c (19.6s)\n…Z   ✓   2 tests/e2e/ai.spec.mjs:9:1 › d (1.5m)\n…Z   ✘   3 tests/e2e/ai.spec.mjs:10:1 › e (9.0s)\n';
  assert.deepEqual(secondsIn(log), { ai: 109.6 });
  assert.deepEqual(middle([{ ai: 10, gone: 5 }, { ai: 30 }, { ai: 20.4 }], ['ai.spec.mjs', 'new.spec.mjs']), { ai: 20 });
});

test('"npm test" runs every test file: none has to be added to a list', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts.test, 'node tests/run-all.mjs');
  const onDisk = readdirSync(new URL('./', import.meta.url), { recursive: true }).map(String).filter((f) => f.endsWith('.test.mjs')).sort();
  assert.deepEqual(pick([]), onDisk);
  assert.ok(onDisk.includes('inbox.test.mjs') && onDisk.length > 50);
  assert.ok(!ranSomething('0 passed') && !ranSomething('') && ranSomething('8 passed') && ranSomething('279 files parse'));
});

test('the "Tests" check fails unless every part passed, and is never skipped', () => {
  const gate = ci.jobs.test;
  assert.equal(gate.name, 'Tests');
  const parts = Object.keys(ci.jobs).filter((id) => id !== 'test' && id !== 'remember').sort();   // remember comes after it, and tests nothing
  assert.deepEqual(needsOf(gate).sort(), parts, 'it waits for every other job');
  // A required check that is skipped (as a job is when something it needs failed) counts as passed on GitHub.
  assert.equal(String(gate.if).replace(/\s+/g, ''), '${{always()}}');
  const script = runs(gate);
  for (const id of parts) assert.ok(script.includes('[ "${{ needs.' + id + '.result }}" != "success" ]'), `doesn't check ${id}`);
  assert.match(script, /then\s+echo[^\n]*\n\s*exit 1\s*\n\s*fi/);
  for (const id of parts) assert.doesNotMatch(String(ci.jobs[id].if || ''), /always\(\)|cancelled\(\)/, `ci.yml ${id} could run after a failure`);
});

test('the simulated failure is the first step and really fails', () => {
  const first = ci.jobs.unit.steps[0];
  assert.match(first.if, /inputs\.simulate_test_failure/);
  assert.match(first.run, /exit 1/);
});

test('nothing continues after a failure (no continue-on-error, no always()/failure() gates on publishing)', () => {
  for (const [file, wf] of [['ci.yml', ci], ['deploy.yml', deploy]]) {
    for (const [id, job] of Object.entries(wf.jobs)) {
      assert.ok(!job['continue-on-error'], `${file} job ${id} has continue-on-error`);
      for (const step of job.steps || []) assert.ok(!step['continue-on-error'], `${file} ${id} step "${step.name || step.uses}" has continue-on-error`);
    }
  }
  for (const id of ['build', 'deploy']) {
    assert.doesNotMatch(String(deploy.jobs[id].if || ''), /always\(\)|failure\(\)|(?<!!)cancelled\(\)/, `deploy.yml ${id} could run after a failure`);
  }
});

test('the deploy is test → build → deploy, from main only, one at a time', () => {
  assert.deepEqual(deploy.on.push.branches, ['main']);
  assert.equal(deploy.jobs.test.uses, './.github/workflows/ci.yml');
  assert.deepEqual(needsOf(deploy.jobs.build), ['already', 'test']);
  assert.deepEqual(needsOf(deploy.jobs.deploy), ['build']);
  assert.equal(deploy.concurrency['cancel-in-progress'], false);
  assert.deepEqual(deploy.permissions, { contents: 'read' });
  assert.deepEqual(deploy.jobs.deploy.permissions, { pages: 'write', 'id-token': 'write' });
});

test('the deploy publishes only the built site folder, stamped with the commit', () => {
  const text = runs(deploy.jobs.build);
  assert.match(text, /node tools\/build-site\.mjs --out=_site --version=\$\{\{ github\.sha \}\}/);
  assert.equal(deploy.jobs.build.steps.find((s) => s.uses?.startsWith('actions/upload-pages-artifact')).with.path, '_site');
  assert.ok(runs(deploy.jobs.deploy).includes('actions/deploy-pages'));
});

test('publishing waits for the switch (PAGES_FROM_ACTIONS), so merging this changes nothing by itself', () => {
  assert.match(deploy.jobs.deploy.if, /vars\.PAGES_FROM_ACTIONS == 'true'/);
});

/**
 * Which deploy jobs would run, by GitHub's rules: a job runs when its `if` is true, and without a status function in it only
 * when everything it needs succeeded. Only the expressions this file uses are understood; anything else fails the test, so the
 * model can't silently drift. `already`: what became of "Tested already?", and its answer. `tests`: how the tests would end.
 */
function simulate({ event = 'push', already = 'success', tested = '', tests = 'success', vars = { PAGES_FROM_ACTIONS: 'true' } }) {
  const result = {};
  const run = (id, ends) => {
    const job = deploy.jobs[id];
    const e = String(job.if).replace(/^\$\{\{\s*|\s*\}\}$/g, '')
      .replace(/!cancelled\(\)/g, 'true')
      .replace(/needs\.(\w+)\.result == '(\w+)'/g, (_, n, v) => (assert.ok(needsOf(job).includes(n), `${id} asks about ${n} without needing it`), String(result[n] === v)))
      .replace(/needs\.already\.outputs\.tested (==|!=) 'true'/g, (_, op) => (assert.ok(needsOf(job).includes('already')), String((tested === 'true') === (op === '=='))))
      .replace(/github\.event_name == 'push'/g, String(event === 'push'))
      .replace(/vars\.(\w+) == '([^']*)'/g, (_, k, v) => String(vars[k] === v));
    assert.match(e, /^[\s()&|truefals]+$/, `the simulator doesn't understand: ${job.if}`);
    if (needsOf(job).length) assert.match(String(job.if), /!cancelled\(\)/, `${id}: without a status function GitHub skips it after any skipped job`);
    result[id] = Function(`return (${e});`)() ? ends : 'skipped';
  };
  run('already', already);
  if (result.already === 'skipped') tested = '';
  run('test', tests);
  run('build', 'success');
  run('deploy', 'success');
  return result;
}

test("by GitHub's rules: nothing is published unless the tests passed, now or already on the same files", () => {
  const ends = ['success', 'failure', 'cancelled', 'skipped'];
  for (const event of ['push', 'workflow_dispatch']) for (const already of ['success', 'failure']) for (const tested of ['true', 'false', '']) for (const tests of ends) {
    const r = simulate({ event, already, tested, tests });
    const reused = event === 'push' && tested === 'true';
    assert.equal(r.test === 'skipped' && tests !== 'skipped', reused && tests !== 'skipped', `${event} ${tested}: every test runs unless the answer was yes`);
    const published = reused || tests === 'success' ? 'success' : 'skipped';
    assert.deepEqual([r.build, r.deploy], [published, published], JSON.stringify({ event, already, tested, tests, r }));
  }
  assert.equal(simulate({ vars: {} }).deploy, 'skipped', 'publishing waits for the switch');
});

const REPO = 'team/site';
const MERGE = { tree: 'tree1', parents: ['main1', 'head1'] };
const RUN = { id: 7, event: 'pull_request', path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'success', head_sha: 'head1', repository: { full_name: REPO }, head_repository: { full_name: REPO } };
const NOTE = { name: 'tested-tree1-main1', expired: false };
const ask = async ({ merge = MERGE, runs = [RUN], notes = [NOTE], later } = {}) => {
  let asked = 0;
  const get = async (path) => (/artifacts/.test(path) ? { artifacts: notes } : { workflow_runs: asked++ && later ? later : runs });
  return (await alreadyTested(merge, REPO, get, async () => {})).tested;
};
const answers = {
  same: await ask(),
  waits: await ask({ runs: [{ ...RUN, status: 'in_progress', conclusion: null }], later: [RUN] }),
  never: await ask({ runs: [{ ...RUN, status: 'in_progress', conclusion: null }] }),
};
const no = {
  'no run': { runs: [] }, 'no note': { notes: [] }, 'other files': { notes: [{ ...NOTE, name: 'tested-tree2-main1' }] },
  'main moved on': { merge: { ...MERGE, parents: ['main2', 'head1'] } }, 'an old note': { notes: [{ ...NOTE, expired: true }] },
  'not a merge': { merge: { ...MERGE, parents: ['main1'] } }, 'three parents': { merge: { ...MERGE, parents: ['main1', 'head1', 'x'] } },
  'a failed run': { runs: [{ ...RUN, conclusion: 'failure' }] }, 'a cancelled run': { runs: [{ ...RUN, conclusion: 'cancelled' }] },
  'another commit': { runs: [{ ...RUN, head_sha: 'head2' }] }, 'another workflow': { runs: [{ ...RUN, path: '.github/workflows/other.yml' }] },
  'a fork': { runs: [{ ...RUN, head_repository: { full_name: 'someone/site' } }] }, 'a deleted fork': { runs: [{ ...RUN, head_repository: null }] },
  'a push': { runs: [{ ...RUN, event: 'push' }] },
};
for (const [k, v] of Object.entries(no)) answers[k] = await ask(v);
test('"tested already" is a yes only for the same files, on the same main, in a passed run of our own', () => {
  const yes = Object.keys(answers).filter((k) => answers[k]);
  assert.deepEqual(yes, ['same', 'waits']);
  assert.equal(noteName({ tree: 'tree1', base: 'main1' }), NOTE.name);
});

/** A site that becomes `sha` after a while; the clock jumps with every wait. */
const site = (over) => {
  let t = 0;
  const files = () => ({ 'version.json': JSON.stringify({ sha: t >= (over.after || 0) ? 'newcommit1' : 'oldcommit1' }), 'shared/version.js': `VERSION = "${over.code || 'newcommit1'}"`, ...over.files });
  const get = async (p) => ({ ok: p !== over.broken, text: files()[p] ?? '<html>' });
  return problemWith('newcommit1', get, { now: () => t, wait: async (ms) => { t += ms; } });
};
const looks = [await site({}), await site({ after: 5 * 60_000 }), await site({ after: 60 * 60_000 }), await site({ code: 'oldcommit1' }), await site({ broken: 'orders/' }), await site({ files: { 'version.json': 'Not found' } })];
test('after publishing, the live site is asked for up to 10 minutes, and a release that stops says so', () => {
  assert.deepEqual(looks.slice(0, 2), ['', '']);
  assert.match(looks[2], /still oldcommi, not newcommi/);
  assert.match(looks[3], /old one/);
  assert.match(looks[4], /orders\/ doesn't open/);
  assert.match(looks[5], /not answering/);
  assert.deepEqual(needsOf(deploy.jobs.live), ['deploy']);
  assert.equal(deploy.jobs.live.if, "${{ !cancelled() && needs.deploy.result == 'success' }}");
  assert.match(runs(deploy.jobs.live), /node tools\/check-live\.mjs \$\{\{ github\.sha \}\}/);
  assert.deepEqual(needsOf(deploy.jobs.stuck), ['test', 'build', 'deploy', 'live']);
  assert.equal(deploy.jobs.stuck.if, '${{ failure() }}');
});

test('the note is left by pull requests only, after "Tests" passed, on the merge being tested', () => {
  const { remember } = ci.jobs;
  assert.deepEqual(needsOf(remember), ['test']);
  assert.equal(remember.if, "${{ success() && github.event_name == 'pull_request' }}");
  assert.equal(remember.steps[0].with['fetch-depth'], 2);
  assert.equal(remember.steps.at(-1).with['retention-days'], 3);
  assert.deepEqual(ci.permissions, { contents: 'read' });
});

console.log(`\n${passed} passed`);
