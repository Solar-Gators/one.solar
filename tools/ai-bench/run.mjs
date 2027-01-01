/**
 * Does somebody's AI still find what it needs, get the right answer, and in few and short calls?   node tools/ai-bench/run.mjs
 *
 * Costs nothing: no AI is asked. It searches "abilities" with the phrases of phrases.mjs and walks real requests the shortest way (tasks.mjs), as a member, a
 * lead, the Treasurer, "Read only" and an Admin, through the real server code and the real database functions, on made-up data.
 *
 *   --all      each phrase as a member and as an Admin (twice as long), for numbers to compare; not held against the baseline
 *   --missed   names the phrases whose right one isn't among the first five; the held-back ones never
 *   --update   what comes out is the new baseline.json. Say in the pull request why a number got worse
 *
 * It fails when a request isn't answered right any more or takes a call more, when more than two phrases fewer have the right one among the
 * first five (of the held-back ones: more than one), or when the tool list or an answer got more than a tenth longer. Time is only shown.
 * tests/aiBench.test.mjs runs it when the AI part changed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { INSTRUCTIONS } from '../../supabase/functions/_shared/ai-mcp.js';
import { PHRASES, held } from './phrases.mjs';
import { TASKS } from './tasks.mjs';
import { rows, world } from './world.mjs';

const FILE = new URL('baseline.json', import.meta.url);

/** The names in the order "abilities" gives them. */
const order = (d) => [...rows(d?.abilities).map((x) => x.name), ...(d?.others ?? []).map((x) => x.split(' ')[0])];

/** Who asks which phrase: the Admin four, then the member four, so each has a quarter that is held back. */
const asks = (k, i) => (k === 'admin') === (Math.floor(i / 4) % 2 === 0);

export async function measure({ all = false } = {}) {
  const started = Date.now();
  const w = await world();
  const known = new Set((await w.q(`select name from ai_abilities union select x ->> 'name' from jsonb_array_elements(ai_catalog()) x`)).map((x) => x.name));
  for (const [q, want] of PHRASES) for (const n of want.split(' ')) if (!known.has(n)) throw new Error(`phrases.mjs: "${q}" wants "${n}", which isn't there any more`);
  const out = { tools: {}, phrases: {}, requests: {} };
  const missed = [];
  const ready = Date.now();

  for (const k of ['member', 'admin']) {
    const { result } = await w.send(k, 'tools/list');
    out.tools[k] = JSON.stringify(result.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))).length;
    const s = { of: 0, first: 0, five: 0, heldFive: 0, none: 0, characters: 0 };
    for (const [i, [q, want]] of PHRASES.entries()) {
      if (!all && !asks(k, i)) continue;
      s.of++;
      const r = await w.call(k, 'abilities', { q });
      const at = order(r.data).findIndex((n) => want.split(' ').includes(n)) + 1;
      if (at === 1) s.first++;
      if (at && at <= 5) s[held(i) ? 'heldFive' : 'five']++;
      if (!at) s.none++;
      s.characters += r.text.length;
      if ((!at || at > 5) && !held(i)) missed.push(`${k}: ${q} (${at || 'not at all'})`);
    }
    s.characters = Math.round(s.characters / s.of);
    out.phrases[k] = s;
  }
  out.tools.instructions = INSTRUCTIONS.length;

  const wrong = [];
  for (const [name, k, fn] of TASKS) {
    const t = { calls: 0, characters: 0 };
    const one = async (tool, args = {}, whole = false) => {
      const r = await w.call(k, tool, args);
      t.calls++;
      t.characters += r.text.length;
      if (whole) return r;
      if (r.bad) throw new Error(`${tool} was refused: ${r.text.slice(0, 200)}`);
      return r.data;
    };
    let ok;
    try { ok = await fn({ one, w, look: (n, fields = {}) => one('look_up', { name: n, fields }), does: (n, fields = {}) => one('do', { name: n, fields }) }); } catch (e) { ok = e.message; }
    if (ok !== true) wrong.push(`${name}: ${ok || 'the wrong answer'}`);
    out.requests[name] = t;
  }
  await w.db.close();
  return { out, missed, wrong, seconds: { team: (ready - started) / 1000, asking: (Date.now() - ready) / 1000 } };
}

/** What got worse than the baseline, in words. */
export function worse(now, was) {
  const bad = [];
  const longer = (what, a, b) => { if (a > b * 1.1) bad.push(`${what}: ${a} characters, was ${b}`); };
  for (const [k, s] of Object.entries(was.phrases)) {
    if (now.phrases[k].five < s.five - 2) bad.push(`"abilities" as ${k}: ${now.phrases[k].five} phrases have the right one in the first five, was ${s.five}`);
    if (now.phrases[k].heldFive < s.heldFive - 1) bad.push(`"abilities" as ${k}, held-back phrases: ${now.phrases[k].heldFive} in the first five, was ${s.heldFive}`);
    longer(`an answer of "abilities" as ${k}`, now.phrases[k].characters, s.characters);
  }
  for (const [k, n] of Object.entries(was.tools)) longer(`the tool list (${k})`, now.tools[k], n);
  for (const [name, t] of Object.entries(was.requests)) {
    if (!now.requests[name]) { bad.push(`${name}: not asked any more`); continue; }
    if (now.requests[name].calls > t.calls) bad.push(`${name}: ${now.requests[name].calls} calls, was ${t.calls}`);
    longer(name, now.requests[name].characters, t.characters);
  }
  for (const name of Object.keys(now.requests)) if (!was.requests[name]) bad.push(`${name}: new, so save it with --update`);
  return bad;
}
export const baseline = () => JSON.parse(readFileSync(FILE, 'utf8'));

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const all = process.argv.includes('--all');
  const { out, missed, wrong, seconds } = await measure({ all });
  for (const [k, s] of Object.entries(out.phrases)) console.log(`${k}: the right one first for ${s.first} of ${s.of} phrases, in the first five for ${s.five + s.heldFive} (${s.heldFive} of them held back), not at all for ${s.none}; ${Math.round(s.characters / 4)} tokens an answer`);
  console.log(`tool list: member ${Math.round(out.tools.member / 4)} tokens, Admin ${Math.round(out.tools.admin / 4)}`);
  console.table(Object.fromEntries(Object.entries(out.requests).map(([n, t]) => [n, { calls: t.calls, tokens: Math.round(t.characters / 4) }])));
  if (process.argv.includes('--missed')) console.log(`Not in the first five:\n  ${missed.join('\n  ')}`);
  console.log(`${seconds.team.toFixed(0)} s to make the team, ${seconds.asking.toFixed(0)} s to ask`);
  if (process.argv.includes('--update') && !all && !wrong.length) writeFileSync(FILE, `${JSON.stringify(out, null, 1)}\n`);
  const bad = [...wrong.map((x) => `WRONG  ${x}`), ...(all || process.argv.includes('--update') ? [] : worse(out, baseline()))];
  if (bad.length) console.error(`\nWorse than before:\n  ${bad.join('\n  ')}`);
  else console.log('Nothing got worse.');
  process.exit(bad.length ? 1 : 0);
}
