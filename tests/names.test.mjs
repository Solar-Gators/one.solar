/**
 * Every name a script uses is imported or made there. A script that uses one that isn't (a function renamed in the import, a
 * line of an import left out) still parses, and the page shows an error only when somebody opens that very part of it.
 *
 *   node tests/names.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

/** The code alone: comments, texts and patterns are taken out; what stands in a text's ${…} stays. */
export function codeOnly(src) {
  let out = '', i = 0;
  const depth = [];   // the open `${` of texts: how many { are open inside each
  const text = () => {   // from inside a `text`, up to its end or its next ${
    for (; i < src.length; i++) {
      if (src[i] === '\\') i++;
      else if (src[i] === '`') { i++; out += '""'; return; }
      else if (src[i] === '$' && src[i + 1] === '{') { i += 2; depth.push(0); out += '"" + ('; return; }
    }
  };
  while (i < src.length) {
    const c = src[i], next = src[i + 1];
    if (c === '/' && next === '/') { while (i < src.length && src[i] !== '\n') i++; } else if (c === '/' && next === '*') { i = src.indexOf('*/', i) + 2; out += ' '; if (i < 2) break; } else if (c === '`') { i++; text(); } else if (c === "'" || c === '"') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      i++; out += '""';
    } else if (c === '/' && (/(^|[([{,;=:!&|?+\-*%<>~^])$/.test(out.trimEnd().slice(-1)) || /\b(return|typeof|case|in|of|do|else|await|yield)$/.test(out.trimEnd().slice(-8)))) {
      for (let set = false, k = i + 1; k < src.length; k++) {
        if (src[k] === '\\') k++;
        else if (src[k] === '[') set = true;
        else if (src[k] === ']') set = false;
        else if (src[k] === '/' && !set) { i = k + 1; break; }
      }
      while (/[a-z]/.test(src[i])) i++;
      out += '""';
    } else {
      if (depth.length && c === '{') depth[depth.length - 1]++;
      if (depth.length && c === '}' && depth[depth.length - 1]-- === 0) { depth.pop(); i++; out += ') + '; text(); continue; }
      out += c; i++;
    }
  }
  return out;
}

const NAME = '[A-Za-z_$][\\w$]*';
const namesIn = (part) => part.match(/[A-Za-z_$][\w$]*/g) || [];
/** From the bracket at `at` to the one that closes it. */
const inside = (code, at) => { let n = 0; for (let i = at; i < code.length; i++) { if ('([{'.includes(code[i])) n++; else if (')]}'.includes(code[i]) && !--n) return code.slice(at, i + 1); } return code.slice(at); };

/** Every name the code makes itself: imports, const, let, var, function, class, what they take apart, and what functions are given. */
export function made(code) {
  const out = new Set();
  const add = (part) => namesIn(part).forEach((n) => out.add(n));
  for (const m of code.matchAll(/\bimport\s+([^"()]*?)\s*\bfrom\s*""/g)) add(m[1]);
  for (const m of code.matchAll(new RegExp(`\\b(?:function\\s*\\*?|class)\\s+(${NAME})`, 'g'))) out.add(m[1]);
  // const a = 1, { b, c: d } = x, …: every name before an = or , at the declaration's own level
  for (const m of code.matchAll(/\b(?:const|let|var)\s+(?=[\w$[{])/g)) {
    let i = m.index + m[0].length;
    for (;;) {
      while (/\s/.test(code[i])) i++;
      if ('[{'.includes(code[i])) { const part = inside(code, i); add(part); i += part.length; } else { const n = /^[\w$]+/.exec(code.slice(i, i + 80)); if (!n) break; out.add(n[0]); i += n[0].length; }
      let n = 0;   // over its value, to the next one
      for (; i < code.length; i++) {
        if ('([{'.includes(code[i])) n++;
        else if (')]}'.includes(code[i])) { if (!n--) break; } else if (!n && (code[i] === ',' || code[i] === ';')) break;
      }
      if (code[i] !== ',') break;
      i++;
    }
  }
  for (const m of code.matchAll(new RegExp(`(${NAME})\\s*=>`, 'g'))) out.add(m[1]);
  // what a function is given: (…) => and name(…) {
  for (let i = code.indexOf('('); i >= 0; i = code.indexOf('(', i + 1)) {
    const part = inside(code, i), after = code.slice(i + part.length, i + part.length + 12);
    if (!/^\s*(=>|\{)/.test(after)) continue;
    const before = /(\w*)\s*$/.exec(code.slice(Math.max(0, i - 40), i))[1];
    if (/^(if|for|while|switch|with)$/.test(before)) continue;
    add(part);
    if (/^\s*\{/.test(after) && before) out.add(before);   // a method: name(…) { … }
  }
  return out;
}

const WORDS = new Set('const let var function return if else for while import export await async new of in null true false this typeof throw try catch finally class extends static get set as default break continue switch case instanceof delete void do yield super with arguments'.split(' '));
// What the browser itself has, and Node (which runs this) hasn't. Something new from the browser goes here.
const BROWSER = new Set(`document location localStorage indexedDB sessionStorage window self history caches CSS matchMedia getComputedStyle getSelection requestAnimationFrame cancelAnimationFrame addEventListener removeEventListener dispatchEvent
  innerWidth innerHeight devicePixelRatio scrollX scrollY scrollBy scrollTo createImageBitmap OffscreenCanvas Image Option Worker onmessage postMessage Range Node NodeFilter Element HTMLElement HTMLDialogElement HTMLInputElement HTMLTextAreaElement SVGElement DOMPoint DOMParser
  FileReader XMLSerializer ResizeObserver MutationObserver IntersectionObserver WebGL2RenderingContext KeyboardEvent PointerEvent MouseEvent FocusEvent InputEvent HashChangeEvent PopStateEvent navigator Notification alert confirm prompt open close print`.split(/\s+/));

/** The names the code uses, though it neither imports nor makes them, and the browser has no such thing. */
export function missing(src) {
  const whole = codeOnly(src), own = made(whole), out = new Set();
  const code = whole.replace(/\bexport\s*\{[^}]*\}\s*from\b/g, '').replace(/\b(?:as\s+[\w$]+\s+)?from\s*""/g, '');   // (handing on another file's names is not using them)
  for (const m of code.matchAll(new RegExp(`(?<![\\w$]|(?<!\\.\\.)\\.)(${NAME})(?![\\w$])`, 'g'))) if (!(/^\s*:/.test(code.slice(m.index + m[0].length, m.index + m[0].length + 20)) && /[{,]\s*$/.test(code.slice(Math.max(0, m.index - 200), m.index))) && !own.has(m[1]) && !WORDS.has(m[1]) && !BROWSER.has(m[1]) && !(m[1] in globalThis)) out.add(m[1]);
  return [...out];
}

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`); process.exitCode = 1; }
};

const SITE = /^(shared|orders|hub|inbox|people|sgaa|evals|projects|events|inventory|finances|sponsors|admin|account|help|vault|scope-map|sign-in|connect-ai|gatorwire\/addon)\/|^(index\.html|gatorwire\/onesolar-skin\.js)$/;
const scripts = {};
for (const f of execSync('git ls-files "*.js" "*.mjs" "*.html"', { encoding: 'utf8', cwd: new URL('../', import.meta.url) }).split('\n').filter((x) => SITE.test(x) && !/vendor|\.min\./.test(x))) {
  const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  if (!f.endsWith('.html')) scripts[f] = src;
  else [...src.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)].forEach(([, attrs, body], i) => { if (!/type="(?!module|text\/javascript)/.test(attrs)) scripts[`${f} (script ${i + 1})`] = body; });
}

console.log('Names');

test('no script uses a name that it neither imports nor makes', () => {
  assert.ok(Object.keys(scripts).length > 150, `only ${Object.keys(scripts).length} scripts read`);
  assert.deepEqual(Object.entries(scripts).flatMap(([f, src]) => missing(src).map((n) => `${f}: ${n}`)), [],
    'an import is missing there or has another name (something the browser itself has goes in BROWSER, in this file)');
});

test('it finds a function that is imported under another name, as a person\'s Requests tab once had', () => {
  const people = scripts['orders/js/views/people.js'];
  const before = people.replace(/(import \{[^}]*)\bstateBadge\b/, '$1statusBadge');   // the file as it was: it called stateBadge
  assert.notEqual(before, people);
  assert.deepEqual(missing(before), ['stateBadge']);
});

test('it finds a function or a list left out of an import, in every app', () => {
  // each name of each import, taken out one at a time. A name the file also gives to something of its own goes unnoticed: it doesn't read which is meant where.
  let all = 0;
  const unseen = [];
  for (const f of ['orders/js/views/people.js', 'evals/index.html (script 1)', 'sgaa/app.js', 'hub/home.js', 'gatorwire/addon/team.js', 'shared/command-palette.js']) {
    const src = scripts[f];
    assert.ok(src, `${f} is not read`);
    for (const m of src.matchAll(/^\s*import\s*\{([^}]+)\}\s*from/gm)) for (const part of m[1].split(',').map((x) => x.trim()).filter((x) => /^[\w$]+$/.test(x))) {
      const without = src.replace(m[0], m[0].replace(new RegExp(`(?<![\\w$])${part.replace(/\$/g, '\\$')}(?![\\w$])\\s*,?`), ''));
      all++;
      if (!missing(without).includes(part)) unseen.push(`${f}: ${part}`);
    }
  }
  assert.ok(all > 60 && unseen.length / all < 0.03, `${unseen.length} of ${all} would go unnoticed: ${unseen.join(', ')}`);
});

test('words in texts, comments and patterns are not names; what stands in ${…} is', () => {
  assert.deepEqual(missing('const a = `due date (soon) ${`about (${day(1)})`} it\'s`; // rename (x)\nconst b = "x(y)", c = /q(r)["\']/.test(a); /* z(1) */ b.w(c?.v);'), ['day']);
  assert.deepEqual(missing("import { from as back, x } from './a.js';\nexport { y } from './b.js';\nconst { p: q, ...rest } = x, f = ({ g, h = 1 }, [i]) => g + h + i;\nclass K { m(n) { return n + q + rest; } }\nfor (const [s, t] of back) f(s, t);"), []);
});

console.log(`\n${passed} passed`);
