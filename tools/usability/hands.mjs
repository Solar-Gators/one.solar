/**
 * The hands and eyes of a tester. One server with one browser; every tester has a window and a copy of the made-up team of their own.
 *
 *   node tools/usability/hands.mjs serve --run=<folder>      the server (run.mjs serve starts it)
 *   node tools/usability/hands.mjs <tester> look             what a tester types; the rest of the commands: HELP below
 *
 * The browser draws without the graphics card. Real mouse and touch at places on the screen, never clicks through the page's own
 * code. Only what screen.mjs lets through is said. Each step is written to <folder>/testers/<tester>/steps.jsonl with its picture.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const PORT = Number(process.env.HANDS_PORT) || 5260;
export const FILES = { 'receipt.jpg': 'a photo of a receipt', 'photo.jpg': 'a photo from the shop', 'drawing.pdf': 'a drawing', 'parts.csv': 'a list of parts', 'bracket.stl': 'a 3D drawing of a bracket' };
const HELP = `look                          what is on the screen
click 12                      click what has number 12 (or: click 'the words on it', or: click 300,200 = a spot on the picture)
type 5 'the words'            click into box 5, empty it, and type (all of the text at once; dates like 2026-11-14, times like 18:30)
type 'the words'              type where the cursor is
choose 7 'one of the list'    pick from drop-down 7
key Enter                     press a key: Enter, Escape, Tab, ArrowDown, Backspace …
scroll down                   also up, left, right; scroll down 12 = inside the list where 12 is
hover 12                      rest the mouse on it
drag 12 15                    drag 12 onto 15
back                          the browser's back button
file receipt.jpg              when the computer asks for a file; file cancel = none
answer yes                    when the browser asks yes or no
tab 1                         go to another tab
wait 2                        wait 2 seconds
done 'what you did'           you reached the goal, stop (if you were asked something: the answer)
give-up 'why'                 you can't, stop
Add to every step:  --expect 'what you think will happen'  --last yes (or no, partly: did the step before do what you expected?)`;

const optionsIn = (e) => [...e.options].filter((o) => !o.hidden).map((o) => o.text.trim());
/** In the page: the suggestions of the box with the cursor in it (a datalist), as the browser would show them. */
export function suggestions() {
  const e = document.activeElement, typed = (e?.value || '').trim().toLowerCase();
  if (!e?.list || e.readOnly) return [];
  return [...e.list.options].map((o) => o.value || o.text).filter((x) => x && x.toLowerCase() !== typed && x.toLowerCase().includes(typed));
}
/** A click on a drop-down: its list isn't part of the page and can't be photographed, so what it holds is told. Nothing else on the page notices. */
export async function openList(page, n) {
  const list = await page.evaluateHandle((num) => window[Symbol.for('hands')].els.get(num), n);
  await list.evaluate((e) => e.focus());
  return list.evaluate(optionsIn);
}

// ---- the tester's side: one command, one answer --------------------------------------------------------------------------
export async function send(args) {
  const [tester, ...words] = args;
  if (!tester || !words.length || tester === 'help') { console.log(HELP); return; }
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/${encodeURIComponent(tester)}`, { method: 'POST', body: JSON.stringify(words), signal: AbortSignal.timeout(110_000) });
    console.log(await r.text());
  } catch (e) {
    console.log(e.name === 'TimeoutError' ? 'That took too long. Try: look' : 'The hands are not running. Stop, and say so in your answer.');
    process.exitCode = 1;
  }
}
/** ['click', '12', '--expect', 'a list'] → { action, args, expect, last } */
export function understand(words) {
  const out = { args: [] }, list = words.map(String);
  for (let i = 0; i < list.length; i++) {
    const flag = list[i].match(/^--(expect|last|add)(?:=([\s\S]*))?$/);
    if (!flag) { out.args.push(list[i]); continue; }
    if (flag[1] === 'add') out.add = true;
    else out[flag[1]] = flag[2] ?? list[++i] ?? '';
  }
  out.action = (out.args.shift() || '').toLowerCase().replace(/^giveup$|^give_up$/, 'give-up').replace(/^press$/, 'key').replace(/^(tap|tick)$/, 'click').replace(/^select$/, 'choose');
  return out;
}
/** A date or time as people write it → the keys to press in the browser's own box (American order). null: not understood. */
export function dateKeys(type, text) {
  const s = text.trim(), pad = (x) => String(x).padStart(2, '0');
  const time = () => {
    const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i);
    if (!m || (!m[2] && !m[3])) return null;
    const h = Number(m[1]), late = m[3] ? /pm/i.test(m[3]) : h >= 12;
    return `${pad(h % 12 || 12)}${m[2] || '00'}${late ? 'PM' : 'AM'}`;
  };
  if (type === 'time') return time();
  let d = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/), y, m, day;
  if (d) [, y, m, day] = d;
  else if ((d = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/))) [, m, day, y] = d;
  else {
    const t = Date.parse(`${s.replace(/(\d)(st|nd|rd|th)\b/, '$1').replace(/\s+at\s.*|\s+\d{1,2}:.*/, '')} 12:00`);
    if (Number.isNaN(t)) return null;
    const x = new Date(t);
    [y, m, day] = [x.getFullYear(), x.getMonth() + 1, x.getDate()];
  }
  if (type === 'date') return `${pad(m)}${pad(day)}${y}`;
  const at = time();
  return type === 'datetime-local' && at ? `${pad(m)}${pad(day)}${y}\t${at}` : null;
}
/** The same day or time as the page gets it when a phone's own calendar gives it back: 2026-11-14, 18:30, 2026-11-14T18:30. */
export function dateValue(type, text) {
  const keys = dateKeys(type, text), [day, time] = keys === null ? [] : type === 'time' ? ['', keys] : keys.split('\t');
  if (keys === null) return null;
  const [, h, min, half] = time?.match(/(\d\d)(\d\d)(AM|PM)/) || [], hour = h && String(Number(h) % 12 + (half === 'PM' ? 12 : 0)).padStart(2, '0');
  return [day && `${day.slice(4)}-${day.slice(0, 2)}-${day.slice(2, 4)}`, h && `${hour}:${min}`].filter(Boolean).join('T');
}

// ---- the server ----------------------------------------------------------------------------------------------------------
export async function startHands(run, { port = PORT, sitePort = port + 1, quietly = false, idle = 20 * 60_000 } = {}) {
  const [{ chromium }, { stayHome, quiet }, { clipCheck }, world, { LAYOUTS, loadGoals }, eyes, { pack, unpack }, { readFaults, readLayers, realCuts }] = await Promise.all([
    import('@playwright/test'), import('../../tests/e2e/helpers.mjs'), import('../../tests/e2e/fits.mjs'), import('./world.mjs'), import('./goals.mjs'), import('./screen.mjs'), import('../fake-wire.js'), import('./faults.mjs'),
  ]);
  process.env.TZ = 'America/New_York';
  const files = await world.worldFile({ say: console.log }), info = JSON.parse(readFileSync(files.info, 'utf8')), goals = await loadGoals();
  const origin = `http://localhost:${sitePort}`;
  const site = spawn(process.execPath, [join(ROOT, 'tools/dev-server.mjs'), '--fake', `--port=${sitePort}`, `--team=${files.db}`], { env: { ...process.env, PRACTICE_DB: 'server' }, stdio: ['ignore', 'pipe', 'pipe'] });
  process.on('exit', () => site.kill());
  let siteSaid = '';
  site.stderr.on('data', (d) => { siteSaid += d; });
  await new Promise((ok, no) => { site.stdout.once('data', ok); site.once('exit', () => no(new Error(`The practice site didn't start: ${siteSaid.slice(0, 500)}`))); });
  const browser = await chromium.launch({ args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    // nothing leaves this computer, not even the first request of a new tab, which comes before anybody can stop it
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
  const drawer = await makeFiles(browser, join(run, 'files'));
  const testers = new Map();

  // ---- starting one tester
  async function begin(id) {
    const folder = join(run, 'testers', id), file = join(folder, 'tester.json');
    if (!existsSync(file)) return null;
    const plan = JSON.parse(readFileSync(file, 'utf8'));
    if (existsSync(join(folder, 'end.json'))) return { over: true };
    const goal = goals.find((g) => g.id === plan.goal), layout = LAYOUTS[plan.layout], me = info.people[goal.as];
    const t = { id, plan, goal, folder, layout, me, began: Date.now(), n: 0, notes: [], errors: [], failed: [], refused: [], seen: [], lines: [], screen: null };
    const session = me && JSON.stringify({ user: { id: me.id, email: me.email, email_confirmed_at: '2026-09-01T12:00:00Z', user_metadata: { full_name: me.name } } });
    const context = await browser.newContext({
      viewport: { width: layout.width, height: layout.height }, deviceScaleFactor: layout.touch ? 1 : 1024 / layout.width, hasTouch: !!layout.touch, isMobile: !!layout.touch,
      locale: 'en-US', timezoneId: 'America/New_York', baseURL: origin, permissions: ['clipboard-read', 'clipboard-write'],
      storageState: { cookies: [], origins: session ? [{ origin, localStorage: [{ name: 'sg-orders-fake-session', value: session }] }] : [] },
    });
    t.context = context;
    await stayHome(context, { problems: t.failed });
    // the pretend day; no purple "practice" mark over the page; and a printer would only stop everything
    await context.addInitScript(({ ahead }) => {
      const Real = Date, now = () => Real.now() + ahead;
      const Day = function (...a) { return new.target ? Reflect.construct(Real, a.length ? a : [now()], new.target === Day ? Real : new.target) : new Real(now()).toString(); };
      Object.setPrototypeOf(Day, Real);
      Day.prototype = Real.prototype;
      Day.now = now;
      Real.prototype.constructor = Day;
      window.Date = Day;
      window.print = () => console.info('hands: print');
      // the browser's own bubble at a box that isn't right: a person sees it, a picture of the page doesn't have it
      addEventListener('invalid', (e) => setTimeout(() => { if (!e.defaultPrevented) (window[Symbol.for('hands bubble')] ||= []).push(e.target); }), true);
      // a new tab takes a moment to appear: the hands wait for one that was asked for
      const opened = () => { window[Symbol.for('hands opened')] = true; };
      addEventListener('click', (e) => { const a = e.target.closest?.('a[target]'); if (a && a.href && !/^_(self|top|parent)$/.test(a.target)) setTimeout(() => { if (!e.defaultPrevented) opened(); }); }, true);
      const open = window.open;
      window.open = (...a) => { opened(); return open.apply(window, a); };
      const css = new CSSStyleSheet();
      css.replaceSync('.practice-mark { display: none !important }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, css];
    }, { ahead: info.now - Date.now() });
    const ask = async (sql, params, as) => {
      const r = unpack(await (await context.request.post('/__fake/sql', { data: Buffer.from(pack({ as: as || '', role: as ? 'authenticated' : '', sql, params, now: info.now + Date.now() - t.began })) })).text());
      if (r.error) throw new Error(r.error.message);
      return r.rows;
    };
    await context.request.get('/orders/');   // the copy of the team is this browser's from here on
    const db = world.dbOn(ask, info), w = { me, people: info.people, things: info.things, today: info.today };
    t.start = goal.prepare ? await goal.prepare(db, w) : undefined;
    w.start = t.start;
    const first = goal.start ? await goal.start(db, w) : '/';
    // files that hang on records: a made-up picture at each address
    const kept = await ask(`select path, coalesce(mime, '') as mime from attachments where path is not null`, []);
    if (kept.length) {
      const side = await context.newPage();   // (its own tab: "back" must not lead there)
      await side.goto('/shared/config.js');
      await side.evaluate(([list, photo]) => new Promise((ok, no) => {
        const bytes = Uint8Array.from(atob(photo), (c) => c.charCodeAt(0)), open = indexedDB.open('sg-fake-files', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('files');
        open.onerror = () => no(open.error);
        open.onsuccess = () => { const tx = open.result.transaction('files', 'readwrite'); for (const f of list) tx.objectStore('files').put(new Blob([bytes], { type: 'image/jpeg' }), `attachments/${f.path}`); tx.oncomplete = () => { open.result.close(); ok(); }; };
      }), [kept, readFileSync(drawer['receipt.jpg']).toString('base64')]);
      await side.close();
    }
    const page = await context.newPage();
    const listen = (p) => {
      p.on('pageerror', (e) => t.errors.push(e.message.slice(0, 300)));
      p.on('console', (m) => { if (/^hands: print/.test(m.text())) t.notes.push('The window for printing opens. You close it again.'); else if (m.type() === 'error' && !/favicon\.ico|204|ERR_FAILED|Failed to load resource/.test(m.text())) t.errors.push(m.text().slice(0, 300)); });
      p.on('dialog', (d) => { t.dialog = d; t.wake?.(); });
      p.on('filechooser', (c) => { t.chooser = c; });
      p.on('download', (d) => { t.notes.push(`A file was saved on your computer: ${d.suggestedFilename()}`); });
      p.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === p.mainFrame() && !/^(about|blob|data)/.test(r.url()) && !r.url().startsWith(origin)) t.outside = r.url(); });
      p.on('requestfailed', (r) => { if (r.url().startsWith(origin) && !/ERR_ABORTED/.test(r.failure()?.errorText)) t.failed.push(`${r.url().slice(origin.length)}: ${r.failure()?.errorText}`); });
      p.on('response', async (r) => {
        if (!r.url().startsWith(origin)) return;
        if (r.status() >= 400) t.failed.push(`${r.url().slice(origin.length)}: ${r.status()}`);
        if (r.url().endsWith('/__fake/sql')) { const e = await r.text().then((x) => (x.startsWith('{"error"') ? unpack(x).error?.message : null), () => null); if (e) t.refused.push(e.slice(0, 300)); }
      });
      p.on('framenavigated', (f) => { if (f === p.mainFrame() && f.url().startsWith(origin)) t.seen.push(f.url().slice(origin.length)); });
      p.on('close', () => { if (t.page === p) t.page = context.pages().filter((x) => x !== p).pop(); });
    };
    listen(page);
    t.page = page;
    context.on('page', (p) => { listen(p); t.page = p; t.fresh = true; });
    await page.goto(first);
    await settle(t);
    await look(t);
    return t;
  }

  /** Until the page has what it asked for and stands still (or a question of the browser is open). */
  async function settle(t) {
    if (t.dialog) return;
    const still = (async () => {
      await t.page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
      await quiet(t.page).catch(() => {});
      // the grey shapes of a page that is on its way: anybody waits for those
      const here = () => !document.querySelector('.first-load, .sk-page, [class^="sk-"], .skeleton, body.is-loading') && !/(^|\n)(Loading|Opening|Getting)\b[^\n]{0,40}(…|\.\.\.)/.test(document.body?.innerText || '');
      if (!(await t.page.evaluate(here).catch(() => false))) { await t.page.waitForFunction(here, null, { timeout: 8000 }).catch(() => {}); await quiet(t.page).catch(() => {}); }
      await t.page.evaluate(() => new Promise((ok) => {
        const until = performance.now() + 1500;
        (function again() {
          const moving = document.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
          if (!moving || performance.now() > until) setTimeout(ok, 60); else setTimeout(again, 50);
        })();
      })).catch(() => {});
    })();
    await Promise.race([still, new Promise((ok) => { t.wake = ok; }), new Promise((ok) => { setTimeout(ok, 12_000); })]);
  }
  const shoot = (t) => (t.dialog ? null : t.page.screenshot({ type: 'jpeg', quality: 62, caret: 'initial', timeout: 15_000 }).catch(() => null));
  async function look(t) {
    if (t.dialog) return;
    for (let i = 0; ; i++) {   // (it may be on its way to the next page)
      try { t.screen = await t.page.evaluate(eyes.readScreen, t.known); t.known = t.screen.known; break; } catch (e) { if (i > 5 || t.page.isClosed()) throw e; await t.page.waitForTimeout(300); await settle(t); }
    }
    t.lines = eyes.linesOf(t.screen);
  }

  // ---- the steps. Each answers with words when it couldn't be done.
  const no = (words) => { throw Object.assign(new Error(words), { words }); };
  const target = (t, what, kinds) => {
    const spot = String(what).match(/^(\d+)\s*[,x]\s*(\d+)$/);
    if (spot) { const k = t.layout.touch ? 1 : t.layout.width / 1024; return { point: [Number(spot[1]) * k, Number(spot[2]) * k], words: `the spot ${what}`, spot: true }; }
    return eyes.find(t.screen, what, kinds) || no(/^\[?\d+\]?$/.test(what) ? `Number ${what} is not on the screen now. Look again, or scroll.` : `Nothing on the screen says "${what}".`);
  };
  const press = async (t, [x, y], count = 1) => {
    if (t.layout.touch) { await t.page.touchscreen.tap(x, y); return; }
    await t.page.mouse.move(x, y, { steps: 4 });
    await t.page.waitForTimeout(80);
    t.before = await shoot(t);   // with the mouse on it: what is different after this is the click
    await t.page.mouse.click(x, y, { clickCount: count });
  };
  /** Something in the page about the thing with this number. */
  const about = (t, n, fn, arg) => t.page.evaluateHandle((num) => window[Symbol.for('hands')].els.get(num), n).then((h) => h.evaluate(fn, arg));
  const optionsOf = (t, n) => about(t, n, optionsIn);
  const typing = (t) => t.page.evaluate(() => { const e = document.activeElement; return !!e && (e.isContentEditable || (e.matches('input, textarea') && !e.readOnly && !/^(button|submit|checkbox|radio|file)$/.test(e.type))); });
  const DO = {
    look: async () => {},
    wait: async (t, s = '1') => { await t.page.waitForTimeout(Math.min(10, Number(s) || 1) * 1000); },
    click: async (t, what, twice) => {
      const i = target(t, what ?? no('Click what? Give a number.'));
      t.target = i;
      if (i.select) { const all = await openList(t.page, i.n); t.notes.push(`The list opens: ${all.slice(0, 40).join(' | ')}${all.length > 40 ? ` … and ${all.length - 40} more` : ''}. Take one with: choose ${i.n} 'words'`); return; }
      await press(t, i.point, /^(twice|double|2)$/.test(twice || '') ? 2 : 1);
      if (/box$/.test(i.kind || '') && i.kind !== 'tick box' && await typing(t)) t.notes.push(`The cursor is in box ${i.n} now.`);
    },
    type: async (t, ...words) => {
      const into = words.length > 1 ? words.shift() : null, text = words[0] ?? no('Type what?');
      if (into !== null) {
        const i = target(t, into, (x) => /box$/.test(x.kind || '') && x.kind !== 'tick box');
        t.target = i;
        if (!i.spot && /^(date|time) box$/.test(i.kind)) {
          const type = await about(t, i.n, (e) => e.type), keys = dateKeys(type, text);
          if (!keys) no(`This box doesn't take "${text}". Write a date like 2026-11-14${type === 'date' ? '' : ' or a time like 18:30'}.`);
          if (t.layout.touch) {   // a phone opens a wheel or a calendar of its own, which isn't in the browser here: the day is picked there
            const value = dateValue(type, text);
            await about(t, i.n, (e, v) => { e.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); for (const x of ['input', 'change']) e.dispatchEvent(new Event(x, { bubbles: true })); }, value);
            return;
          }
          await press(t, i.point);
          for (let k = 0; k < 6; k++) await t.page.keyboard.press('ArrowLeft');
          for (const k of keys) await t.page.keyboard.press(k === '\t' ? 'ArrowRight' : k);
          return;
        }
        await press(t, i.point);
        await t.page.waitForTimeout(60);
        if (!(await typing(t))) no('You click there, but there is no cursor to type with.');
        if (!t.add) { await t.page.keyboard.press('Control+a'); await t.page.keyboard.press('Backspace'); }
      } else if (!(await typing(t))) no('There is no cursor anywhere: click into a box first.');
      for (const [k, line] of text.split('\n').entries()) { if (k) await t.page.keyboard.press('Enter'); await t.page.keyboard.type(line, { delay: 4 }); }
    },
    choose: async (t, what, words) => {
      const i = target(t, what ?? no('Choose from what?'), (x) => x.select);
      t.target = i;
      if (!i.select) no('That is not a drop-down list. Click it instead.');
      const all = await optionsOf(t, i.n), want = String(words ?? '').toLowerCase().trim();
      const hit = all.find((o) => o.toLowerCase() === want) ?? all.find((o) => want && o.toLowerCase().startsWith(want)) ?? all.find((o) => want && o.toLowerCase().includes(want));
      if (!hit) no(`The list has: ${all.slice(0, 40).join(' | ')}`);
      const handle = await t.page.evaluateHandle((n) => window[Symbol.for('hands')].els.get(n), i.n);
      if (!(await handle.evaluate((e, o) => ![...e.options].find((x) => x.text.trim() === o).disabled && !e.disabled, hit))) no(`"${hit}" is grey: it can't be chosen.`);
      await handle.selectOption({ index: await handle.evaluate((e, o) => [...e.options].findIndex((x) => x.text.trim() === o), hit) });
    },
    key: async (t, ...keys) => {
      const NAMES = { esc: 'Escape', escape: 'Escape', enter: 'Enter', return: 'Enter', tab: 'Tab', space: 'Space', down: 'ArrowDown', up: 'ArrowUp', left: 'ArrowLeft', right: 'ArrowRight', del: 'Delete', ctrl: 'Control', cmd: 'Control' };
      const key = (keys.join('+') || no('Which key?')).split('+').map((k) => NAMES[k.toLowerCase()] || k).join('+');
      await t.page.keyboard.press(key).catch(() => no(`There is no key called "${key}".`));
    },
    scroll: async (t, way = 'down', inside) => {
      const d = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] }[way] || no('Scroll down, up, left or right.');
      const [x, y] = inside ? target(t, inside).point : [t.layout.width * 0.55, t.layout.height * 0.55], by = t.layout.height * 0.7;
      if (t.layout.touch) {
        const cdp = await t.context.newCDPSession(t.page);
        // a finger that moves over the screen and stops before it lets go
        const from = [x + d[0] * t.layout.width * 0.35, inside ? y : y + d[1] * by * 0.5], finger = (k) => ({ touchPoints: [{ x: from[0] - d[0] * t.layout.width * 0.7 * k, y: Math.max(5, from[1] - d[1] * by * k) }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', ...finger(0) });
        for (let k = 1; k <= 14; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', ...finger(k / 14) }); await t.page.waitForTimeout(12); }
        await t.page.waitForTimeout(120);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
      } else { await t.page.mouse.move(x, y); await t.page.mouse.wheel(d[0] * by, d[1] * by); await t.page.waitForTimeout(200); }
    },
    hover: async (t, what) => {
      if (t.layout.touch) no('On a phone there is no mouse to rest on something.');
      const i = target(t, what ?? no('Hover over what?'));
      t.target = i;
      await t.page.mouse.move(...i.point, { steps: 4 });
      await t.page.waitForTimeout(500);
      const note = await t.page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[title]')?.title, i.point);
      if (note) t.notes.push(`A small note appears: "${note.slice(0, 200)}"`);
    },
    drag: async (t, a, b) => {
      const from = target(t, a ?? no('Drag what?')), to = target(t, b ?? no('Drag it where?'));
      t.target = from;
      if (t.layout.touch) {
        const cdp = await t.context.newCDPSession(t.page), at = ([x, y]) => ({ touchPoints: [{ x, y }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', ...at(from.point) });
        await t.page.waitForTimeout(600);
        for (let k = 1; k <= 12; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', ...at([0, 1].map((j) => from.point[j] + (to.point[j] - from.point[j]) * k / 12)) });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
        return;
      }
      await t.page.mouse.move(...from.point);
      await t.page.mouse.down();
      await t.page.mouse.move(from.point[0] + 8, from.point[1] + 8, { steps: 3 });
      await t.page.mouse.move(...to.point, { steps: 12 });
      await t.page.waitForTimeout(150);
      await t.page.mouse.move(to.point[0] + 1, to.point[1] + 1);
      await t.page.mouse.up();
    },
    back: async (t) => {
      const was = t.page.url();
      await Promise.race([t.page.goBack({ waitUntil: 'commit', timeout: 5000 }).catch(() => {}), new Promise((ok) => { t.wake = ok; })]);
      if (t.dialog || t.page.url() !== was) return;
      if (t.context.pages().length > 1) { await t.page.close(); t.notes.push('This tab had nothing before it, so you close it.'); } else no('There is no page before this one.');
    },
    tab: async (t, n) => { const p = t.context.pages()[Number(n) - 1] || no(`There are ${t.context.pages().length} tabs.`); await p.bringToFront(); t.page = p; },
    file: async (t, name) => {
      if (!t.chooser) no('Nobody asks for a file now. Click the button for files or pictures first.');
      const c = t.chooser, all = Object.keys(FILES), hit = all.find((f) => f === name || f.split('.')[0] === name);
      if (name === 'cancel') { t.chooser = null; return; }
      if (!hit) no(`You have: ${all.join(', ')}.`);
      t.chooser = null;
      await c.setFiles(drawer[hit]);
    },
    answer: async (t, yes = '', words) => {
      const d = t.dialog || no('Nobody asks you anything in a window of the browser. Click the button on the page instead.');
      t.dialog = null;
      if (/^(y|ok)/i.test(yes)) await d.accept(d.type() === 'prompt' ? words || '' : undefined); else await d.dismiss();
      await t.after?.catch(() => {});
    },
  };

  async function step(t, words) {
    const { action, args, expect = '', last = '', add } = understand(words);
    if (action === 'help' || (!DO[action] && !['done', 'give-up'].includes(action))) return HELP;
    if (action === 'done' || action === 'give-up') return end(t, action, args.join(' '), last);
    if (t.dialog && action !== 'answer') return `First answer the browser: "${t.dialog.message() || 'Leave this page? What you typed may be lost.'}" with: answer yes (or: answer no)`;
    if (t.chooser && action !== 'file') t.chooser = null;   // they close the window with the files
    const began = Date.now(), before = { url: t.page.url(), lines: t.lines, pic: t.pic, screen: t.screen };
    Object.assign(t, { notes: [], before: null, target: null, outside: null, fresh: false, add });
    let miss = null;
    try {
      t.after = DO[action](t, ...args);
      t.after.catch(() => {});
      await Promise.race([t.after, new Promise((ok) => { t.wake = ok; }), new Promise((ok, bad) => { setTimeout(() => bad(new Error('too long')), 45_000).unref(); })]);
    } catch (e) {
      miss = e.words || `That didn't work (${e.message.split('\n')[0].slice(0, 120)}).`;
    }
    if (!t.dialog && await t.page.evaluate(() => { const k = Symbol.for('hands opened'), was = window[k]; window[k] = false; return was; }).catch(() => false)) for (let i = 0; i < 40 && !t.fresh; i++) await new Promise((ok) => { setTimeout(ok, 100); });
    await settle(t);
    if (t.fresh && /^(https?|chrome-error):/.test(t.page.url()) && !t.page.url().startsWith(origin)) t.outside = t.page.url();
    if (t.outside) {
      const p = t.page, blank = t.fresh;
      const mail = /^mailto:([^?]*)/i.exec(t.outside);
      t.notes.push(mail ? `Your mail program would open now, with a new mail to ${decodeURIComponent(mail[1]) || 'nobody yet'}. There is none here.` : 'That goes to another website, outside one.solar. It is not available here.');
      if (blank && t.context.pages().length > 1) await p.close();
      else if (!p.url().startsWith(origin)) await p.goBack({ timeout: 5000 }).catch(() => {});
      await settle(t);
      t.fresh = false;
    }
    // what the browser suggests under a box is drawn outside the page, so no picture has it
    const ideas = t.dialog || !/^(click|type|key)$/.test(action) ? null : await t.page.evaluate(suggestions).catch(() => null);
    if (ideas?.length) t.notes.push(`Under the box the browser suggests: ${ideas.slice(0, 12).join(' | ')}${ideas.length > 12 ? ` … and ${ideas.length - 12} more` : ''}`);
    const bubble = t.dialog ? null : await t.page.evaluate(() => {
      const k = Symbol.for('hands bubble'), e = window[k]?.[0];
      window[k] = undefined;
      return e?.isConnected ? `At ${e.labels?.[0]?.innerText ? `"${e.labels[0].innerText.trim().split('\n')[0]}"` : 'a box'} the browser says: "${e.validationMessage}"` : null;
    }).catch(() => null);
    if (bubble) t.notes.push(bubble);
    await look(t);
    const pic = await shoot(t), d = eyes.changes(before.lines, t.lines);
    t.n += 1;
    const num = String(t.n).padStart(3, '0'), file = join(t.folder, `${num}.jpg`);
    if (pic) { writeFileSync(file, pic); t.pic = `${num}.jpg`; }
    const moved = t.page.url() !== before.url, samePicture = !!pic && !!t.before && pic.equals(t.before);
    const asked = t.dialog ? `The browser asks: "${t.dialog.message() || 'Leave this page? What you typed may be lost.'}" Use: answer yes, or: answer no` : t.chooser ? `The computer asks for a file. You have: ${Object.entries(FILES).map(([f, x]) => `${f} (${x})`).join(', ')}. Use: file receipt.jpg` : '';
    const nothing = !miss && d.same && !moved && !asked && !t.notes.length && !t.fresh;
    const dead = nothing && action === 'click' && (samePicture || !!t.layout.touch) ? 'yes' : nothing && action === 'click' ? 'maybe' : undefined;
    // how the page itself is, once for every screen that looks different
    const faults = t.dialog || (d.same && t.n > 1) ? undefined : await t.page.evaluate(readFaults).catch(() => undefined);
    if (faults) faults.cut = realCuts(await t.page.evaluate(clipCheck).catch(() => []), await t.page.evaluate(readLayers).catch(() => ({ open: true, hinted: [] })));
    const i = t.target;
    appendFileSync(join(t.folder, 'steps.jsonl'), `${JSON.stringify({
      n: t.n, action, args, expect, last, miss: miss || undefined, dead, nothing: nothing || undefined, at: Date.now() - t.began, took: Date.now() - began,
      target: i && { kind: i.kind, words: i.words || i.label || i.hint || '', icon: i.icon, named: i.named, box: i.box, size: i.size, under: i.under },
      from: before.url.slice(origin.length), to: t.page.url().slice(origin.length), title: t.screen?.title, before: before.pic, picture: pic ? t.pic : undefined,
      fresh: d.fresh.slice(0, 40), gone: d.gone.slice(0, 40), notes: t.notes, asked: asked || undefined, errors: t.errors.splice(0), failed: t.failed.splice(0), refused: t.refused.splice(0), faults, screen: d.whole || t.n === 1 ? t.lines : undefined,
    })}\n`);
    // ---- the answer: short, every word is read by a small model
    const out = [];
    if (miss) out.push(miss);
    out.push(...t.notes);
    if (t.fresh) out.push('This is in a new tab. (back closes it)');
    if (asked) out.push(asked);
    if (!t.dialog) {
      if (action === 'look' || (d.whole && !miss) || t.n === 1) out.push(`Window: ${t.screen.title}`, ...limit(action === 'look' ? t.lines : eyes.shorter(t.lines, before.lines), 90), ...t.screen.more);
      else if (d.same) { if (!miss && !asked && !t.notes.length) out.push('Nothing on the screen changed.'); } else {
        if (before.screen?.title !== t.screen.title) out.push(`Window: ${t.screen.title}`);
        if (d.fresh.length) out.push('New on the screen:', ...limit(d.fresh, 60));
        if (d.gone.length) out.push(`Gone: ${d.gone.slice(0, 5).map((l) => (l.length > 60 ? `${l.slice(0, 60)}…` : l)).join(' / ')}${d.gone.length > 5 ? ` and ${d.gone.length - 5} more lines` : ''}`);
        if (!miss) out.push(...t.screen.more);
      }
      if (pic) out.push(`Picture: ${file.replaceAll('\\', '/')}`);
    }
    if (t.n >= 40) out.push(`You have done ${t.n} steps. That is enough: finish now with done or give-up.`);
    return out.join('\n');
  }
  const limit = (lines, n) => (lines.length > n ? [...lines.slice(0, n), `(… and ${lines.length - n} more lines, see the picture)`] : lines);

  async function end(t, how, said, last) {
    if (t.dialog) await t.dialog.dismiss().catch(() => {});
    const whole = await t.context.request.post('/__fake/keep').catch(() => null);
    if (whole?.ok()) writeFileSync(join(t.folder, 'after.tar.gz'), await whole.body());
    writeFileSync(join(t.folder, 'world.json'), JSON.stringify(info));
    writeFileSync(join(t.folder, 'end.json'), JSON.stringify({ how, said, last, steps: t.n, seconds: Math.round((Date.now() - t.began) / 1000), seen: t.seen, start: t.start, kept: !!whole?.ok() }, null, 1));
    testers.delete(t.id);
    await t.context.close().catch(() => {});
    return 'Thank you. You are finished: do nothing more with the hands, and give your answer.';
  }

  // ---- one command after another for a tester; several testers side by side
  const queue = new Map();
  let asked = Date.now();
  const handle = (id, words) => {
    asked = Date.now();
    const next = (queue.get(id) || Promise.resolve()).catch(() => {}).then(async () => {
      let t = testers.get(id);
      if (!t) {
        t = await begin(id);
        if (!t) return `There is no tester called ${id}.`;
        if (t.over) return 'You are finished: do nothing more with the hands, and give your answer.';
        testers.set(id, t);
      }
      t.asked = Date.now();
      return step(t, words);
    });
    queue.set(id, next);
    return next;
  };
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const p of req) parts.push(p);
    try {
      const id = decodeURIComponent(req.url.slice(1));
      const text = id === '' ? JSON.stringify({ run, testers: [...testers.keys()] }) : /^[\w-]+$/.test(id) ? await handle(id, JSON.parse(Buffer.concat(parts).toString() || '["look"]')) : 'Who are you?';
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text);
    } catch (e) {
      console.error(req.url, e);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`The hands had a problem (${String(e.message).split('\n')[0].slice(0, 160)}). Try: look`);
    }
  });
  await new Promise((ok, bad) => { server.once('error', bad); server.listen(port, '127.0.0.1', ok); });
  const close = async () => {
    clearInterval(tidy);
    for (const t of [...testers.values()]) await end(t, 'stopped', '', '').catch(() => {});
    server.close();
    await browser.close().catch(() => {});
    site.kill();
  };
  // a tester who has gone away gives their window back; with nobody left for a while, all of it stops
  const tidy = setInterval(() => {
    for (const t of testers.values()) if (Date.now() - (t.asked || t.began) > idle) void handle(t.id, ['give-up', '(went away)']);
    if (!testers.size && Date.now() - asked > idle * 2) void close().then(() => process.exit(0));
  }, 30_000);
  if (!quietly) console.log(`The hands are ready (port ${port}). Testers: ${join(run, 'testers')}`);
  return { handle, close, info, goals, testers };
}

/** The files a tester "has on the computer": made here, so there are none in the repository. */
async function makeFiles(browser, dir) {
  mkdirSync(dir, { recursive: true });
  const at = Object.fromEntries(Object.keys(FILES).map((f) => [f, join(dir, f)]));
  if (Object.values(at).every((f) => existsSync(f))) return at;
  const page = await browser.newPage({ viewport: { width: 420, height: 560 } });
  await page.setContent(`<body style="margin:0;background:#7d6a55;display:grid;place-items:center;height:560px"><pre style="background:#fdfcf7;padding:26px 24px;font:15px/1.5 monospace;transform:rotate(-1.5deg);box-shadow:0 4px 18px #0006">CORNER HARDWARE
Main Street 12

Nov 9, 2026     5:42 PM

ZIP TIES 8IN  x 6  38.40
MARKER BLACK        1.20
TAX                 2.40
------------------------
TOTAL             $42.00

CARD **** 0000
THANK YOU</pre></body>`);
  await page.screenshot({ path: at['receipt.jpg'], type: 'jpeg', quality: 70 });
  await page.setContent('<body style="margin:0;height:560px;background:linear-gradient(#b9c4cf 60%,#6f6a63 60%)"><div style="position:absolute;left:60px;top:230px;width:300px;height:140px;border-radius:16px;background:#2f4a63"></div><div style="position:absolute;left:100px;top:250px;width:220px;height:46px;background:repeating-linear-gradient(90deg,#e0a24a 0 30px,#2f4a63 30px 40px)"></div></body>');
  await page.screenshot({ path: at['photo.jpg'], type: 'jpeg', quality: 70 });
  await page.setContent('<h1>Bus bar, revision A</h1><p>Copper, 3 mm x 20 mm, 142 mm long. Made up.</p>');
  await page.pdf({ path: at['drawing.pdf'] });
  await page.close();
  // a block of 40 x 20 x 5 mm: two triangles for each side
  const [x, y, z] = [40, 20, 5], c = (i) => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0].join(' ');
  writeFileSync(at['bracket.stl'], `solid bracket\n${[[0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]].map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${c(i)}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid bracket\n`);
  writeFileSync(at['parts.csv'], 'Item,Vendor,Quantity,Price\nHex bolt M6 x 20,McMaster-Carr,50,0.18\nLock nut M6,McMaster-Carr,50,0.09\nWasher M6,McMaster-Carr,100,0.03\n');
  return at;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === 'serve') {
    const run = args.find((a) => a.startsWith('--run='))?.slice(6);
    if (!run) { console.error('Which run? --run=<folder>'); process.exit(1); }
    const hands = await startHands(resolve(run));
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => hands.close().then(() => process.exit(0)));
  } else await send(args);
}
