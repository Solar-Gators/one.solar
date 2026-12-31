/**
 * The usability test, step by step (how to run it: .claude/skills/usability-test/SKILL.md).
 *
 *   node tools/usability/run.mjs prepare [--goals=a,b | --app=Orders] [--priority=1] [--testers=2] [--layout=laptop] [--run=<folder>]
 *   node tools/usability/run.mjs serve --run=<folder>       the hands, until it is stopped (Ctrl + C)
 *   node tools/usability/run.mjs check --run=<folder>       did they reach the goal? (the database, not their words)
 *   node tools/usability/run.mjs measure --run=<folder>     steps against par, clicks that did nothing, errors, the page's own faults
 *   node tools/usability/run.mjs report --run=<folder>      report.html and report.json, compared with the last accepted run
 *   node tools/usability/run.mjs baseline --run=<folder>    from now on this run is what the next one is compared with
 *   node tools/usability/run.mjs par <goal|--all> [--layout=phone] [--show] [--stop=4]    does the par script of a goal
 *   node tools/usability/run.mjs goals                      lists the goals
 *
 * Runs are private (pictures of the whole site): they go in the computer's temporary folder, or where --run says. Never in the repository.
 */
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { judge, loadGoals, parCount, parOf } from './goals.mjs';
import { openWorld } from './world.mjs';

const [command, ...rest] = process.argv.slice(2);
const flag = (name, otherwise) => { const a = rest.find((x) => x === `--${name}` || x.startsWith(`--${name}=`)); return a === undefined ? otherwise : a.includes('=') ? a.slice(name.length + 3) : true; };
const plain = rest.filter((a) => !a.startsWith('--'));
const runDir = () => resolve(flag('run') || (console.error('Which run? --run=<folder>'), process.exit(1)));
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** What a check is told about the tester. */
export const worldOf = (goal, info, end = {}) => ({ me: info.people[goal.as], people: info.people, things: info.things, today: info.today, start: end.start, said: end.said || '', seen: end.seen || [] });

/** Runs the checks on the database a tester left behind. */
export async function judgeFolder(goal, folder) {
  const end = json(join(folder, 'end.json'));
  const world = await openWorld(join(folder, 'after.tar.gz'));
  try {
    return { ...(await judge(goal, world.db, worldOf(goal, world.info, end))), how: end.how, said: end.said };
  } finally {
    await world.close();
  }
}

const freePort = () => new Promise((ok) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); });
async function par() {
  const { startHands } = await import('./hands.mjs');
  const goals = await loadGoals(), wanted = flag('all') ? goals : plain.map((id) => goals.find((g) => g.id === id) || (console.error(`No goal is called ${id}.`), process.exit(1)));
  if (!wanted.length) { console.error('Which goal? Or --all'); process.exit(1); }
  const run = mkdtempSync(join(tmpdir(), 'onesolar-par-')), only = flag('layout'), show = flag('show'), stop = Number(flag('stop', 0));
  const hands = await startHands(run, { port: await freePort(), sitePort: await freePort(), quietly: true });
  let bad = 0;
  for (const goal of wanted) for (const layout of goal.layouts.filter((l) => !only || l === only)) {
    const id = `${goal.id}-${layout}`, folder = join(run, 'testers', id), began = Date.now();
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'tester.json'), JSON.stringify({ id, goal: goal.id, layout }));
    let steps = parOf(goal, layout), said = '', trouble = null;
    if (stop) steps = steps.slice(0, stop);
    if (show) console.log(await hands.handle(id, ['look']));
    for (const [k, [action, ...args]] of steps.entries()) {
      if (action === 'say') { said = args[0]; continue; }
      const text = await hands.handle(id, [action, ...args]);
      if (show) console.log(`\n--- ${k + 1}. ${action} ${args.join(' | ')}\n${text}`);
      if (/^(Nothing on the screen says|Number \d|You click there|There is no|This box|That is not|The list has|Nobody|You have:|That didn't work|There are \d|The hands had)/.test(text)) { trouble = `step ${k + 1} (${action} ${args.join(' | ')}): ${text.split('\n')[0]}`; break; }
    }
    if (trouble && !show) trouble += `\n    On the screen:\n      ${(await hands.handle(id, ['look'])).split('\n').join('\n      ')}`;
    const stopped = trouble || stop;
    await hands.handle(id, ['done', said]);
    const end = json(join(folder, 'end.json'));
    const after = await judgeFolder(goal, folder).catch((e) => ({ result: 'broken', why: e.message }));
    // the same check on a copy where nobody did anything must not say "done"
    let before = { result: '' };
    if (!stopped) {
      const world = await openWorld();
      if (goal.prepare) end.start = await goal.prepare(world.db, worldOf(goal, world.info));
      before = await judge(goal, world.db, worldOf(goal, world.info, { ...end, said: '', seen: [] })).catch((e) => ({ result: 'broken', why: e.message }));
      await world.close();
    }
    const ok = !stopped && after.result === 'done' && !['done', 'broken'].includes(before.result);
    if (!ok) bad += 1;
    console.log(`${ok ? '✓' : '✗'} ${goal.id} (${layout}): ${after.result}${after.why ? `, ${after.why}` : ''}, ${parCount(goal, layout)} steps, ${Math.round((Date.now() - began) / 1000)} s${trouble ? `\n    ${trouble}` : ''}${before.result === 'done' ? '\n    The check says "done" although nobody did anything.' : before.result === 'broken' ? `\n    The check broke on the untouched copy: ${before.why}` : ''}${ok ? '' : `\n    Pictures: ${folder}`}`);
  }
  await hands.close();
  process.exit(bad ? 1 : 0);
}

const COMMANDS = {
  par,
  async goals() { for (const g of await loadGoals()) console.log(`${g.id.padEnd(34)}${g.app.padEnd(16)}${g.as.padEnd(12)}${g.layouts.join(', ').padEnd(24)}${g.priority || 2}`); },
};
if (process.argv[1]?.replaceAll('\\', '/').endsWith('usability/run.mjs')) {
  if (!COMMANDS[command]) { console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0].replace(/^\/\*\*\n?|^ \* ?/gm, '')); process.exit(command ? 1 : 0); }
  await COMMANDS[command]();
}
