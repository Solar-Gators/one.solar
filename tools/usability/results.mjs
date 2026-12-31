/**
 * From what the testers did to what it means: counting, grouping, comparing with the last run, and the report. Only functions that
 * take data and give data (or HTML), so tests/usability.test.mjs can check them without a browser.
 */
import { COUNTED } from './goals.mjs';

export const SEVERITIES = { blocks: 'Blocks the goal', wrong: 'Goes wrong without noticing', detour: 'A long detour', small: 'Small' };
export const KINDS = { bug: 'A bug: can be fixed as it is', look: 'Changes how a page looks or reads: needs a yes first' };
const PICTURE = /^([\w-]+\/\d{3}\.jpg)(?:#(\d+),(\d+),(\d+),(\d+))?$/;   // with the spot: left, top, width, height on the picture
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
/** An address without what is different every time: /orders/#/request/9f… → /orders/#/request/… */
export const placeOf = (url) => (url || '').replace(/\?[^#]*/g, '').replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\b[A-Z][A-Z0-9]{0,5}-\d+\b|\b\d{2,}\b/g, '…');

/** One tester's steps → numbers. `par`: the steps of the par script. */
export function measure(steps, par) {
  const counted = steps.filter((s) => COUNTED.includes(s.action));
  const words = (s) => String(s || '').toLowerCase().replace(/#\d+$/, '').trim();
  const good = par.filter(([a]) => COUNTED.includes(a) && a !== 'scroll').map(([, what]) => words(what)).filter(Boolean);
  const first = counted.findIndex((s) => { const w = words(s.target?.words); return w && good.some((g) => w === g || w.startsWith(g)); });
  const least = par.filter(([a]) => COUNTED.includes(a)).length;
  return {
    actions: counted.length, par: least, times: least ? Number((counted.length / least).toFixed(1)) : null,
    looks: steps.length - counted.length, dead: steps.filter((s) => s.dead === 'yes').length, back: steps.filter((s) => s.action === 'back').length,
    missed: steps.filter((s) => s.miss).length, surprised: steps.filter((s) => /^(no|partly)/i.test(s.last || '')).length,
    firstUseful: first < 0 ? null : first + 1, errors: steps.reduce((n, s) => n + s.errors.length, 0), failed: steps.reduce((n, s) => n + s.failed.length, 0),
    seconds: steps.length ? Math.round(steps[steps.length - 1].at / 1000) : 0,
  };
}

/**
 * What the machine noticed, one line for one cause: [{ sign, kind, what, place, testers: [id…], at: [{ tester, step }…] }], most testers first.
 * These are signs, not findings: somebody looks at them, plays them back and writes the findings.
 */
export function signsOf(testers) {
  const all = new Map();
  const add = (kind, what, place, tester, step) => {
    const sign = `${kind}|${what}|${place}`;
    if (!all.has(sign)) all.set(sign, { sign, kind, what, place, testers: [], at: [] });
    const s = all.get(sign);
    if (!s.testers.includes(tester)) s.testers.push(tester);
    if (s.at.length < 12 && !s.at.some((a) => a.tester === tester && a.step === step)) s.at.push({ tester, step });
  };
  for (const { id, layout, steps } of testers) for (const s of steps) {
    const place = placeOf(s.from), here = placeOf(s.to), on = s.target ? `${s.target.kind || 'words'} "${s.target.words || '(only a picture)'}"` : '';
    if (s.dead === 'yes') add('a click that did nothing', on, place, id, s.n);
    if (s.target?.under) add('something see-through lies over it', on, place, id, s.n);
    if (s.miss && /^Nothing on the screen says/.test(s.miss)) add('looked for words that are not there', s.args[0], place, id, s.n);
    for (const e of s.errors) add('an error in the page', placeOf(e).slice(0, 160), here, id, s.n);
    for (const e of s.failed) add('something did not load', placeOf(e).slice(0, 160), here, id, s.n);
    for (const e of s.refused) add('the database said no', placeOf(e).slice(0, 160), here, id, s.n);
    for (const x of (layout !== 'laptop' && s.faults?.small) || [])   // (a mouse hits small things well enough)
      add('small and close to another', `${x.words || x.what} (${x.size})`, here, id, s.n);
    for (const x of s.faults?.unnamed || []) add('a control nothing names', x.what, here, id, s.n);
    for (const x of s.faults?.faint || []) add('hard to read', `${x.words} (contrast ${x.ratio}, ${x.what})`, here, id, s.n);
    for (const x of s.faults?.cut || []) add(x.kind, `${x.text || x.what}`, here, id, s.n);
  }
  return [...all.values()].sort((a, b) => b.testers.length - a.testers.length || b.at.length - a.at.length);
}

/** Results per goal and layout: { 'goal|layout': { testers, done, actions (the middle one), par } }. Testers who read what they shouldn't don't count. */
export function summary(testers) {
  const out = {};
  for (const t of testers) {
    if (t.cheated?.length || !t.result || t.result === 'unfinished' || t.result === 'broken') continue;
    const s = (out[`${t.goal}|${t.layout}`] ||= { testers: 0, done: 0, all: [], par: t.numbers.par });
    s.testers += 1;
    s.done += t.result === 'done';
    s.all.push(t.numbers.actions);
  }
  for (const s of Object.values(out)) { s.actions = median(s.all); delete s.all; }
  return out;
}

/**
 * This run beside the last accepted one: [{ goal, layout, now, was, change: 'worse' | 'better' | 'same' | 'new' | 'not run', words }].
 * Worse: fewer reach the goal, or it takes at least three steps and a third more.
 */
export function compare(now, was = {}) {
  const out = [];
  for (const key of [...new Set([...Object.keys(now), ...Object.keys(was)])].sort()) {
    const [goal, layout] = key.split('|'), a = now[key], b = was[key];
    if (!a) { out.push({ goal, layout, was: b, change: 'not run', words: 'not in this run' }); continue; }
    const said = `solved ${a.done} of ${a.testers}${b ? `, was ${b.done} of ${b.testers}` : ''}; ${a.actions} actions${b ? `, was ${b.actions}` : ''} (par ${a.par})`;
    const rate = (s) => s.done / s.testers, more = (x, y) => x - y >= 3 && x >= y * 1.33;
    const change = !b ? 'new' : rate(a) < rate(b) ? 'worse' : rate(a) > rate(b) ? 'better' : more(a.actions, b.actions) ? 'worse' : more(b.actions, a.actions) ? 'better' : 'same';
    out.push({ goal, layout, now: a, was: b, change, words: said });
  }
  return out;
}

/** What is wrong with a finding somebody wrote (findings.json), in words. */
export function faultsOf(f, testers) {
  const out = [], need = (ok, w) => { if (!ok) out.push(w); };
  for (const k of ['id', 'title', 'app', 'where', 'suggestion']) need(typeof f[k] === 'string' && f[k].trim(), `${k}: words`);
  need(SEVERITIES[f.severity], `severity: one of ${Object.keys(SEVERITIES).join(', ')}`);
  need(KINDS[f.kind], `kind: one of ${Object.keys(KINDS).join(', ')}`);
  need(Array.isArray(f.steps) && f.steps.length, 'steps: how to see it, one after the other');
  need(Array.isArray(f.testers) && f.testers.length && f.testers.every((t) => testers.some((x) => x.id === t)), 'testers: who met it, like ["t03"]');
  need(!f.pictures || f.pictures.every((p) => PICTURE.test(p)), 'pictures: like "t03/007.jpg", or "t03/007.jpg#120,40,90,30" with the spot marked');
  need(f.replayed === undefined || typeof f.replayed === 'boolean', 'replayed: true (played back and seen again) or false');
  return out;
}
/** Two people tripped there, or somebody played it back and saw it. Once is not enough: it may have been the tester. */
export const counts = (f) => f.replayed === true || (f.replayed !== false && new Set(f.testers).size >= 2);

/** Which tools a tester used, from their transcript (JSON lines) → what they shouldn't have done. */
export function cheatsIn(transcript, id, folder) {
  const out = [], mine = folder.replaceAll('\\', '/').toLowerCase();
  for (const line of transcript.split('\n')) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type !== 'assistant') continue;
    for (const c of [].concat(entry.message?.content || [])) {
      if (c.type !== 'tool_use' || ['SubagentHandback', 'ToolSearch'].includes(c.name)) continue;
      if (c.name === 'Read') {
        const file = String(c.input?.file_path || '').replaceAll('\\', '/').toLowerCase();
        if (!file.startsWith(`${mine}/`) || !/\/(\d{3}\.jpg|prompt\.md)$/.test(file) || file.includes('..')) out.push(`Read ${c.input?.file_path}`);
      } else if (c.name === 'Bash' || c.name === 'PowerShell') { if (!onlyHands(c.input?.command, id)) out.push(`${c.name}: ${String(c.input?.command).slice(0, 160)}`); } else out.push(`${c.name}`);
    }
  }
  return out;
}
/**
 * Is this command nothing but the hands (of this tester)? What stands between quotes is only words. Several steps in one line are fine,
 * and so is going to a folder first, or reading only the end of what the hands say.
 */
export function onlyHands(command, id = '[\\w-]+') {
  const words = [];
  const bare = String(command || '').trim().replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, (m) => { if (m[0] === '"' && /\$\(|`/.test(m)) return m; words.push(m); return `\u0001${words.length - 1}\u0001`; });
  const calm = bare.replace(/\s+(?:2?>\s*\/dev\/null|2>\s*&1)/g, '').replace(/\s*\|\|\s*true\b/g, '').replace(/\s*\|\s*(?:(?:head|tail)(?:\s+-(?:n\s*|c\s*)?\d+)?|sed\s+-n\s+\u0001(\d+)\u0001)(?=\s*(?:&&|;|\n|$))/g, (all, k) => (k === undefined || /^['"][\d,$]+p['"]$/.test(words[k]) ? '' : all));
  const parts = calm.split(/\s*(?:&&|;|\n)\s*/).filter(Boolean).map((p) => p.replace(/\u0001(\d+)\u0001/g, (_, k) => words[k]));
  if (!parts.length || /[|<>`]|\$\(|&(?!&)/.test(calm.replace(/&&/g, ''))) return false;
  const home = /^cd\s+(["']?)[^"'$`]*[\\/]ut[\\/]?\1$/.test(parts[0]);
  if (home || /^cd\s+(?:"[^"$`]+"|'[^']+'|[^\s"'$`]+)$/.test(parts[0])) parts.shift();
  const hands = home ? '(?:"[^"$`]*[\\\\/])?hands\\.mjs"?|(?:[^\\s"\']*[\\\\/])?hands\\.mjs' : '"[^"$`]*[\\\\/]hands\\.mjs"|\'[^\']*[\\\\/]hands\\.mjs\'|[^\\s"\']*[\\\\/]hands\\.mjs';
  return parts.length > 0 && parts.every((p) => new RegExp(`^node\\s+(?:${hands})\\s+["']?(?!serve\\b)${id}["']?(?:\\s|$)`).test(p));
}

// ---- the report ------------------------------------------------------------------------------------------------------------
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const RESULT = { done: 'Reached', partly: 'Partly', wrong: 'Not reached', unfinished: 'Did not finish', broken: 'The check broke' };
/**
 * run: { date, version, testers, findings, signs, comparison, notes: { well: [words], cannot: [words] } }; picture(name) → { src, width, height } or null.
 * Everything is inside the page: it can be opened from anywhere.
 */
export function reportHtml(run, picture = () => null) {
  const { testers } = run, sure = run.findings.filter(counts), once = run.findings.filter((f) => !counts(f));
  const order = Object.keys(SEVERITIES), real = testers.filter((t) => !t.cheated?.length && !['unfinished', 'broken'].includes(t.result)), done = real.filter((t) => t.result === 'done').length;
  sure.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || b.testers.length - a.testers.length);
  const apps = [...new Set(testers.map((t) => t.app))].sort(), roles = [...new Set(testers.map((t) => t.as))];
  const cell = (app, as) => { const l = real.filter((t) => t.app === app && t.as === as), ok = l.filter((t) => t.result === 'done').length; return l.length ? `<td class="${ok === l.length ? 'good' : ok ? 'some' : 'bad'}">${ok} of ${l.length}</td>` : '<td></td>'; };
  const byId = new Map(testers.map((t) => [t.id, t]));
  const finding = (f) => {
    const who = f.testers.map((id) => byId.get(id)).filter(Boolean);
    return `<article class="finding ${esc(f.severity)}"><header><span class="tag">${esc(SEVERITIES[f.severity])}</span><h3>${esc(f.title)}</h3></header>
<p class="muted">${esc(f.app)}, ${esc(f.where)}. ${esc([...new Set(who.map((t) => `${t.as} on a ${t.layout}`))].join(', '))}. Met by ${new Set(f.testers).size} (${esc(f.testers.join(', '))})${f.replayed ? '; played back and seen again' : ''}.</p>
<h4>How to see it</h4><ol>${f.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>${f.why ? `<p>${esc(f.why)}</p>` : ''}
<h4>What would help</h4><p>${esc(f.suggestion)}</p>
<div class="pictures">${(f.pictures || []).map((p) => { const [, name, ...spot] = p.match(PICTURE), d = picture(name); if (!d) return ''; const of = (v, whole) => `${(Number(v) / whole * 100).toFixed(2)}%`; return `<figure class="${d.width < 600 ? 'phone' : ''}"><div><img src="${d.src}" alt="What was on the screen (${esc(name)})">${spot[0] ? `<i style="left:${of(spot[0], d.width)};top:${of(spot[1], d.height)};width:${of(spot[2], d.width)};height:${of(spot[3], d.height)}"></i>` : ''}</div><figcaption>${esc(name)}</figcaption></figure>`; }).join('')}</div></article>`;
  };
  const changed = run.comparison.filter((c) => ['worse', 'better'].includes(c.change));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>First-time users: ${esc(run.date)}</title><style>
:root{color-scheme:light dark;--ink:light-dark(#14213d,#e6eaf2);--soft:light-dark(#5a6478,#a4aec2);--line:light-dark(#d9dee8,#333d50);--card:light-dark(#fff,#1a2130);--page:light-dark(#f4f6fa,#10151f)}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:16px/1.5 system-ui,sans-serif}main{max-width:1080px;margin:auto;padding:32px 24px 80px}h1{font-size:30px;margin:0}h2{font-size:21px;margin:44px 0 12px}h3{font-size:18px;margin:0}h4{font-size:14px;margin:14px 0 2px}ol,p{margin:4px 0}
.muted{color:var(--soft);font-size:14px}.sum{display:flex;gap:12px;flex-wrap:wrap;margin:20px 0}.sum div{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 18px}.sum b{display:block;font-size:26px}
.finding{background:var(--card);border:1px solid var(--line);border-left:5px solid #7a869c;border-radius:10px;padding:16px 20px;margin:14px 0}.finding header{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.blocks{border-left-color:#c0392b}.wrong{border-left-color:#d35400}.detour{border-left-color:#b98a00}
.tag{font-size:13px;font-weight:600;border:1px solid var(--line);border-radius:99px;padding:1px 10px}.pictures{display:flex;gap:12px;overflow-x:auto;margin-top:10px}figure{margin:0;flex:none;width:min(620px,92%)}figure.phone{width:240px}figure div{position:relative}figure img{width:100%;border:1px solid var(--line);border-radius:6px;display:block}figure i{position:absolute;border:3px solid #e0218a;border-radius:6px;box-shadow:0 0 0 2px #fff}figcaption{font-size:12px;color:var(--soft)}
.part{margin:26px 0 4px}.wide{overflow-x:auto}table{border-collapse:collapse;background:var(--card);font-size:14px;min-width:60%}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}.good{background:light-dark(#e3f4e7,#183a24)}.some{background:light-dark(#fdf3d3,#433810)}.bad{background:light-dark(#fbe3e0,#4a201c)}details{margin:12px 0}summary{cursor:pointer;font-weight:600}
</style></head><body><main><h1>First-time users</h1><p class="muted">${esc(run.date)}${run.version ? `, version ${esc(run.version)}` : ''}. ${testers.length} AI testers who had never seen the site, on a made-up team${real.length < testers.length ? `; ${testers.length - real.length} of them didn't finish or don't count` : ''}. Whether they got there is read from the database.</p>
<div class="sum"><div><b>${done} of ${real.length}</b>reached their goal</div><div><b>${sure.length}</b>findings</div><div><b>${run.comparison.filter((c) => c.change === 'worse').length}</b>goals got worse</div><div><b>${run.comparison.filter((c) => c.change === 'better').length}</b>got better</div></div>
<h2>Compared with the last run</h2>${run.comparison.some((c) => c.was) ? (changed.length ? `<ul>${changed.map((c) => `<li><b>${c.change === 'worse' ? 'Worse' : 'Better'}:</b> ${esc(c.goal)} (${esc(c.layout)}): ${esc(c.words)}</li>`).join('')}</ul>` : '<p>Nothing got clearly better or worse.</p>') : '<p>This is the first run: there is nothing to compare with yet.</p>'}
<h2>Findings</h2>${sure.length ? Object.entries(KINDS).map(([kind, name]) => { const list = sure.filter((f) => f.kind === kind); return list.length ? `<h3 class="part">${esc(name)} (${list.length})</h3>${list.map(finding).join('')}` : ''; }).join('') : '<p>None.</p>'}${once.length ? `<details><summary>Seen by one tester only, and not seen again (${once.length})</summary>${once.map(finding).join('')}</details>` : ''}
${run.notes?.well?.length ? `<h2>What went well</h2><ul>${run.notes.well.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
${run.notes?.cannot?.length ? `<h2>What this test can’t tell</h2><ul>${run.notes.cannot.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<h2>Who got there, by app</h2><div class="wide"><table><tr><th></th>${roles.map((r) => `<th>${esc(r)}</th>`).join('')}</tr>${apps.map((a) => `<tr><th>${esc(a)}</th>${roles.map((r) => cell(a, r)).join('')}</tr>`).join('')}</table></div>
<h2>Every tester</h2><div class="wide"><table><tr><th>Tester</th><th>Goal</th><th>Who, where</th><th>Result</th><th>Actions (par)</th><th>Clicks that did nothing</th><th>Back</th><th>Surprised</th></tr>${testers.map((t) => `<tr><td>${esc(t.id)}</td><td>${esc(t.goalText)}</td><td>${esc(t.as)}, ${esc(t.layout)}</td><td class="${t.result === 'done' ? 'good' : t.result === 'partly' ? 'some' : 'bad'}">${esc(RESULT[t.result] || t.result)}${t.why ? `. ${esc(t.why)}` : ''}${t.how === 'done' && t.result !== 'done' ? ' <b>They thought it worked.</b>' : ''}${t.cheated?.length ? ` <b>Doesn't count, used something else: ${esc(t.cheated[0])}</b>` : ''}</td><td>${t.numbers.actions} (${t.numbers.par})</td><td>${t.numbers.dead}</td><td>${t.numbers.back}</td><td>${t.numbers.surprised}</td></tr>`).join('')}</table></div>
<h2>What the machine noticed</h2><p class="muted">Signs, not findings: some are harmless.</p><details><summary>${run.signs.length} signs</summary><div class="wide"><table><tr><th>What</th><th>Which</th><th>Where</th><th>Testers</th></tr>${run.signs.slice(0, 200).map((s) => `<tr><td>${esc(s.kind)}</td><td>${esc(s.what)}</td><td>${esc(s.place)}</td><td>${s.testers.length} (${esc(s.at.slice(0, 3).map((a) => `${a.tester}/${String(a.step).padStart(3, '0')}`).join(', '))})</td></tr>`).join('')}</table></div></details>
</main></body></html>`;
}
