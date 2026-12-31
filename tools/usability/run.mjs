/**
 * The usability test, step by step (how to run it: .claude/skills/usability-test/SKILL.md).
 *
 *   node tools/usability/run.mjs prepare [--goals=a,b | --app=Orders] [--priority=1] [--testers=2] [--layout=laptop | --main (only each goal's first layout)] [--run=<folder>]
 *   node tools/usability/run.mjs serve --run=<folder>       the hands, until it is stopped (Ctrl + C)
 *   node tools/usability/run.mjs check --run=<folder> [--transcripts=<folder>] [--again]    did they reach the goal? (the database, not their words)
 *   node tools/usability/run.mjs measure --run=<folder>     steps against par, clicks that did nothing, errors, the page's own faults
 *   node tools/usability/run.mjs replay <tester> --run=<folder> [--stop=7]    does the same steps again and says what is the same
 *   node tools/usability/run.mjs report --run=<folder>      report.html and report.json, compared with the last accepted run
 *   node tools/usability/run.mjs baseline --run=<folder>    from now on this run is what the next one is compared with
 *   node tools/usability/run.mjs par <goal|--all> [--layout=phone] [--show] [--stop=4]    does the par script of a goal
 *   node tools/usability/run.mjs goals                      lists the goals
 *
 * Runs are private (pictures of the whole site): they go in the computer's temporary folder, or where --run says. Never in the repository.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, loadGoals, parCount, parOf } from './goals.mjs';
import { personaFor } from './people.mjs';
import { cheatsIn, compare, faultsOf, measure, reportHtml, signsOf, summary } from './results.mjs';
import { openWorld, worldInfo } from './world.mjs';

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
  const world = await openWorld(join(folder, 'after.tar.gz'), existsSync(join(folder, 'world.json')) ? join(folder, 'world.json') : undefined);
  try {
    const found = await judge(goal, world.db, worldOf(goal, world.info, end));
    // words that happen to be right in "I couldn't find it" are no answer (for something they may not know, giving up can be right)
    if (goal.asks && goal.group !== 'cannot' && end.how === 'give-up' && found.result === 'done') Object.assign(found, { result: 'wrong', why: 'They gave up without an answer.' });
    return { ...found, how: end.how, said: end.said };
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
      let text = await hands.handle(id, [action, ...args]);
      // the script is quicker than any person: what comes a moment later is waited for
      for (let i = 0; i < 4 && text.startsWith('Nothing on the screen says'); i++) { await hands.handle(id, ['wait', '1']); text = await hands.handle(id, [action, ...args]); }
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
  if (!bad && !show) rmSync(run, { recursive: true, force: true });   // (18 MB for each goal)
  process.exit(bad ? 1 : 0);
}

const BASELINE = new URL('./baseline.json', import.meta.url);
const idsIn = (run) => readdirSync(join(run, 'testers')).filter((d) => existsSync(join(run, 'testers', d, 'prompt.md'))).sort();
const stepsOf = (folder) => (existsSync(join(folder, 'steps.jsonl')) ? readFileSync(join(folder, 'steps.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 1));

/** Who does what: a folder and a prompt for each tester. */
async function prepare() {
  const info = await worldInfo(), list = (name) => (flag(name) ? String(flag(name)).toLowerCase().split(',') : null), named = list('goals'), apps = list('app'), layouts = list('layout');
  const goals = (await loadGoals()).filter((g) => (named ? named.includes(g.id) : (g.priority || 2) <= Number(flag('priority', 1)) && (!apps || apps.includes(g.app.toLowerCase()))));
  if (!goals.length) { console.error('No goal fits. See: node tools/usability/run.mjs goals'); process.exit(1); }
  const run = resolve(flag('run', join(tmpdir(), 'ut', new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')))), each = Number(flag('testers', 1));
  const template = readFileSync(new URL('./prompt.md', import.meta.url), 'utf8'), short = join(tmpdir(), 'ut', 'hands.mjs').replaceAll('\\', '/'), hands = /\s/.test(short) ? `"${short}"` : short;
  // testers type this path at every step, so it is short, and it doesn't show them where the site's files are
  mkdirSync(join(tmpdir(), 'ut'), { recursive: true });
  writeFileSync(short, `const { send } = await import('${new URL('./hands.mjs', import.meta.url).href}');\nawait send(process.argv.slice(2));\n`);
  mkdirSync(join(run, 'testers'), { recursive: true });
  let n = Math.max(0, ...idsIn(run).map((id) => Number(id.replace(/\D/g, ''))));
  const made = [], met = {};   // who had this goal already: the next one is another kind of person
  for (const id of idsIn(run)) { const { goal } = json(join(run, 'testers', id, 'tester.json')); met[goal] = (met[goal] || 0) + 1; }
  for (let k = 0; k < each; k++) for (const g of goals) for (const layout of g.layouts.filter((l, i) => (layouts ? layouts.includes(l) : !flag('main') || i === 0))) {
    const id = `t${String(++n).padStart(2, '0')}`, folder = join(run, 'testers', id), persona = [personaFor(g.as, goals.indexOf(g) + (met[g.id] = (met[g.id] || 0) + 1)), g.persona].filter(Boolean).join(' ');
    mkdirSync(folder, { recursive: true });
    save(join(folder, 'tester.json'), { id, goal: g.id, layout, persona });
    const fill = { name: info.people[g.as]?.name || 'a visitor', persona, goal: g.goal, hands, id, asks: g.asks ? 'This is something you want to **know**. When you stop with `done`, write the answer itself between the quotes, not what you did.\n\n' : '', end: g.asks ? 'the answer, in one sentence' : 'what you did',
      today: new Date(`${info.today}T12:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) };
    writeFileSync(join(folder, 'prompt.md'), template.replace(/\{\{(\w+)\}\}/g, (_, key) => fill[key]));
    made.push(`${id}  ${g.id} (${g.as}, ${layout})\n     ${join(folder, 'prompt.md').replaceAll('\\', '/')}`);
  }
  console.log(`${made.length} testers in ${run.replaceAll('\\', '/')}\n\n${made.join('\n')}\n\nStart the hands:   node tools/usability/run.mjs serve --run="${run.replaceAll('\\', '/')}"\nThen each tester, at most 3 at a time: "Read <the prompt.md> and do what it says."`);
}

async function check() {
  const run = runDir(), goals = await loadGoals(), from = flag('transcripts'), out = [];
  const began = Math.min(Infinity, ...idsIn(run).map((id) => join(run, 'testers', id, 'prompt.md')).filter((f) => existsSync(f)).map((f) => statSync(f).mtimeMs));
  const transcripts = from ? readdirSync(from).filter((f) => f.endsWith('.jsonl') && statSync(join(from, f)).mtimeMs >= began).map((f) => readFileSync(join(from, f), 'utf8')).filter((x) => x.includes('hands.mjs')) : [];   // a long session's folder holds hundreds
  for (const id of idsIn(run)) {
    const folder = join(run, 'testers', id), plan = json(join(folder, 'tester.json')), goal = goals.find((g) => g.id === plan.goal);
    const t = { id, goal: plan.goal, app: goal?.app, as: goal?.as, layout: plan.layout, goalText: goal?.goal };
    if (!goal) Object.assign(t, { result: 'broken', why: 'This goal is not in the list any more.' });
    else if (!existsSync(join(folder, 'after.tar.gz'))) Object.assign(t, { result: 'unfinished', why: existsSync(join(folder, 'steps.jsonl')) ? 'They never stopped, or the hands did first.' : 'They never began.' });
    else {   // read once: the answer doesn't change, and a database takes two seconds to open
      const known = join(folder, 'judged.json'), verdict = existsSync(known) && !flag('again') ? json(known) : await judgeFolder(goal, folder).catch((e) => ({ result: 'broken', why: e.message }));
      if (verdict.result !== 'broken') save(known, verdict);
      Object.assign(t, verdict);
    }
    const own = folder.replaceAll('\\', '/').toLowerCase(), mine = transcripts.filter((x) => x.replaceAll(/\\+/g, '/').toLowerCase().includes(`${own}/prompt.md`) && new RegExp(`hands\\.mjs[^a-z]{1,6}${id}\\b`).test(x) && !/usability[\\/]+run\.mjs/.test(x));
    t.transcript = mine.length > 0;
    t.cheated = mine.flatMap((x) => cheatsIn(x, id, folder));
    out.push(t);
    console.log(`${id}  ${t.result.padEnd(11)}${goal?.id} (${t.layout})${t.why ? `: ${t.why}` : ''}${t.how === 'done' && t.result !== 'done' ? '  They thought it worked.' : ''}${t.cheated.length ? `\n     Doesn't count, they used something else: ${t.cheated.slice(0, 3).join(' / ')}` : from && !t.transcript ? '\n     No transcript found: nobody knows what else they used.' : ''}`);
  }
  save(join(run, 'check.json'), out);
}

async function measureAll() {
  const run = runDir(), goals = await loadGoals();
  if (!existsSync(join(run, 'check.json'))) await check();
  const testers = json(join(run, 'check.json')).map((t) => {
    const goal = goals.find((g) => g.id === t.goal), steps = stepsOf(join(run, 'testers', t.id));
    return { ...t, numbers: measure(steps, goal ? parOf(goal, t.layout) : []), steps };
  });
  const signs = signsOf(testers);
  save(join(run, 'measure.json'), { testers: testers.map(({ steps, ...t }) => t), signs });
  for (const { id, goal, layout, result, numbers: m } of testers) console.log(`${id}  ${goal} (${layout}): ${result}, ${m.actions} actions, par ${m.par}, first useful step ${m.firstUseful ?? 'never'}, ${m.dead} clicks did nothing, ${m.back} back, ${m.missed} missed, ${m.surprised} surprised, ${m.errors} errors, ${m.failed} failed`);
  console.log(`\nSigns (what, which, where, how many testers); all ${signs.length} are in measure.json:`);
  for (const s of signs.slice(0, 30)) console.log(`${s.testers.length} x ${s.kind}: ${s.what}  at ${s.place}  (${s.at.slice(0, 3).map((a) => `${a.tester}/${String(a.step).padStart(3, '0')}`).join(', ')})`);
}

const versionNow = () => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
/** A picture inside the page, and how big it is (JPEG: the frame header says). */
function jpeg(bytes) {
  let i = 2;
  while (i < bytes.length && !(bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xc2)) i += 2 + bytes.readUInt16BE(i + 2);
  return { src: `data:image/jpeg;base64,${bytes.toString('base64')}`, height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
}
async function report() {
  const run = runDir();
  if (!existsSync(join(run, 'measure.json'))) await measureAll();
  const { testers, signs } = json(join(run, 'measure.json')), findings = existsSync(join(run, 'findings.json')) ? json(join(run, 'findings.json')) : [];
  const bad = findings.flatMap((f) => faultsOf(f, testers).map((x) => `${f.id || f.title || '?'}: ${x}`));
  if (bad.length) { console.error(`findings.json isn't right yet:\n  ${bad.join('\n  ')}`); process.exit(1); }
  const now = summary(testers), was = existsSync(BASELINE) ? json(BASELINE) : null, comparison = compare(now, was?.goals);
  const data = { date: new Date().toLocaleDateString('sv'), version: versionNow(), testers, findings, signs, comparison, notes: existsSync(join(run, 'notes.json')) ? json(join(run, 'notes.json')) : {} };
  const picture = (name) => { const file = join(run, 'testers', ...name.split('/')); return existsSync(file) ? jpeg(readFileSync(file)) : null; };
  writeFileSync(join(run, 'report.html'), reportHtml(data, picture));
  save(join(run, 'report.json'), data);
  for (const c of comparison) console.log(`${c.change.padEnd(8)}${c.goal} (${c.layout}): ${c.words}`);
  console.log(`\n${join(run, 'report.html')}`);
}

/** From now on the next run is compared with this one. Only names of goals and numbers go into the repository. */
async function baseline() {
  const { testers } = json(join(runDir(), 'measure.json')), was = existsSync(BASELINE) ? json(BASELINE) : { goals: {} };
  save(fileURLToPath(BASELINE), { date: new Date().toLocaleDateString('sv'), version: versionNow(), goals: Object.fromEntries(Object.entries({ ...was.goals, ...summary(testers) }).sort(([a], [b]) => (a < b ? -1 : 1))) });
  console.log('Saved in tools/usability/baseline.json. Commit it with the next change.');
}

/** The same steps once more on a fresh copy: is it the site, or was it the tester? */
async function replay() {
  const { startHands } = await import('./hands.mjs'), from = join(runDir(), 'testers', plain[0] || ''), stop = Number(flag('stop', 0));
  if (!plain[0] || !existsSync(join(from, 'steps.jsonl'))) { console.error('Which tester? For example: replay t03 --run=<folder>'); process.exit(1); }
  const run = mkdtempSync(join(tmpdir(), 'onesolar-replay-')), folder = join(run, 'testers', plain[0]), steps = stepsOf(from);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'tester.json'), readFileSync(join(from, 'tester.json')));
  const hands = await startHands(run, { port: await freePort(), sitePort: await freePort(), quietly: true });
  for (const s of stop ? steps.slice(0, stop) : steps) {
    await hands.handle(plain[0], [s.action, ...s.args]);
    const again = stepsOf(folder).at(-1), said = (x) => [x.miss, x.dead === 'yes' && 'did nothing', ...x.errors, ...x.failed, ...x.refused].filter(Boolean).join('; ') || 'worked';
    const other = s.target && again.target?.words !== s.target.words;
    console.log(`${String(s.n).padStart(3)}. ${s.action} ${s.args.join(' ')}${s.target ? ` ["${s.target.words}"]` : ''}: ${said(again)}${said(again) === said(s) ? '' : `   (the tester: ${said(s)})`}${other ? `   (something else had this number: "${again.target?.words}")` : ''}`);
  }
  await hands.close();
  console.log(`Pictures: ${folder}`);
  process.exit(0);
}

const COMMANDS = {
  par, prepare, check, measure: measureAll, report, baseline, replay,
  async serve() {
    const { startHands } = await import('./hands.mjs'), hands = await startHands(runDir());
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => hands.close().then(() => process.exit(0)));
  },
  async goals() { for (const g of await loadGoals()) console.log(`${g.id.padEnd(34)}${g.app.padEnd(16)}${g.as.padEnd(12)}${g.layouts.join(', ').padEnd(24)}${g.priority || 2}`); },
};
if (process.argv[1]?.replaceAll('\\', '/').endsWith('usability/run.mjs')) {
  if (!COMMANDS[command]) { console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0].replace(/^\/\*\*\n?|^ \* ?/gm, '')); process.exit(command ? 1 : 0); }
  await COMMANDS[command]();
}
