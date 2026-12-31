/**
 * Makes a GatorWire build look and work like the other one.solar apps. Run it after putting a new
 * build in gatorwire/index.html (it's safe to run again):
 *
 *   npm run gatorwire
 *
 * It does five things:
 *   1. The team's wiring is kept in one.solar's database (tools/gatorwire/team.js, team-windows.js, team.css), and the
 *      build's own sharing through GitHub is taken out; tools/gatorwire/team-hooks.mjs joins it to the build.
 *   2. The page loads ../shared/theme.js (the shared Light / Dark setting) and gatorwire/onesolar-skin.css + .js:
 *      the one.solar top bar above GatorWire's toolbar, and the one.solar light colours.
 *   3. It writes gatorwire/onesolar-light.css: a light version of every colour the build wrote straight into its
 *      styles (and first turns the build's own navy into one.solar's dark greys).
 *   4. Drawings are cleaned before they're shown, printed or exported (tools/gatorwire/clean-drawing.js and
 *      gatorwire/purify.min.js, a copy of the dompurify package), and the page gets a Content-Security-Policy
 *      (tools/csp.mjs) that runs only GatorWire's own script.
 *   5. Clicking something shows the whole run it's part of, with its details beside it, and there's a "Parts & wires"
 *      list. That's plain code in tools/gatorwire/ (runs.js, facts.js, panel.js, panel.css), copied to gatorwire/addon/;
 *      tools/gatorwire/hooks.mjs joins it to the build.
 *
 * The build is minified, so the names of its helpers change from build to build; they're found by what
 * the code looks like. If GatorWire's code changes so much that one can't be found, this stops and says which.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { withGatorwireCsp } from './csp.mjs';
import { ADDON_FILES, addHooks } from './gatorwire/hooks.mjs';
import { TEAM_FILES, addTeam } from './gatorwire/team-hooks.mjs';

const here = (p) => new URL(p, import.meta.url);
const FILE = here('../gatorwire/index.html');
let page = readFileSync(FILE, 'utf8');

const fail = (what) => {
  console.error(`GatorWire: couldn't find ${what} in gatorwire/index.html. The build changed; update tools/gatorwire-onesolar.mjs.`);
  process.exit(1);
};
const find = (re, what) => page.match(re) || fail(what);

// ---- 2. Shared Light / Dark, the one.solar top bar --------------------------------------------
if (page.includes('onesolar-skin.css')) {
  console.log('one.solar look: already hooked up.');
} else {
  const headEnd = page.lastIndexOf('</head>');
  page = page.slice(0, headEnd)
    + '<!-- one.solar (tools/gatorwire-onesolar.mjs): shared Light / Dark, light colours, top bar. -->\n'
    + '    <script src="../shared/theme.js"></script>\n'
    + '    <link rel="icon" href="../shared/assets/favicon.png">\n'
    + '    <link rel="stylesheet" href="onesolar-light.css">\n'
    + '    <link rel="stylesheet" href="onesolar-skin.css">\n  '
    + page.slice(headEnd);
  const bodyEnd = page.lastIndexOf('</body>');
  page = page.slice(0, bodyEnd) + '  <script type="module" src="onesolar-skin.js"></script>\n  ' + page.slice(bodyEnd);
  console.log('one.solar look: hooked up.');
}

// ---- 2b. Clean drawings, and the Content-Security-Policy ----------------------------------------
copyFileSync(here('../node_modules/dompurify/dist/purify.min.js'), here('../gatorwire/purify.min.js'));
if (page.includes('function gwCleanDrawing(')) {
  console.log('Drawing cleaner: already there.');
} else {
  // Every drawing goes through one function on its way to the screen, the printer and the exports.
  const [show, name, arg, value] = find(/function (\w+)\((\w+)\)\{return (\2\.replace\(\/color-scheme:[^/]*\/g,`color-scheme: light`\))\}/, 'the function every drawing goes through');
  const cleaner = readFileSync(here('./gatorwire/clean-drawing.js'), 'utf8').replace(/^\/\*[\s\S]*?\*\/\s*/, '').trim();
  page = page.replace(show, () => `${cleaner}function ${name}(${arg}){return gwCleanDrawing(${value})}`);
  // Shape labels are read as text: in a separate document, where nothing in them can run.
  const [label, box, text] = find(/let (\w+)=document\.createElement\(`div`\);\1\.innerHTML=(\w+\.replace\(\/<br\\s\*\\\/\?>\/gi,`\r?\n`\));/, 'the shape label reader');
  page = page.replace(label, () => `let ${box}=new DOMParser().parseFromString(${text},\`text/html\`).body;`);
  const firstScript = page.indexOf('<script type="module">');
  page = page.slice(0, firstScript) + '<script src="purify.min.js"></script>\n    ' + page.slice(firstScript);
  console.log('Drawing cleaner: added.');
}

// ---- 2c. The whole run, the details and "Parts & wires" -----------------------------------------
mkdirSync(here('../gatorwire/addon/'), { recursive: true });
for (const name of [...ADDON_FILES, ...TEAM_FILES]) copyFileSync(here(`./gatorwire/${name}`), here(`../gatorwire/addon/${name}`));
const hooked = addHooks(page, fail);
page = hooked.page;
console.log(hooked.added ? `Runs and details: ${hooked.added} hooks added.` : 'Runs and details: already there.');

// ---- 1. The team's wiring, in one.solar's database ----------------------------------------------
const team = addTeam(page, fail);
page = team.page;
console.log(team.added ? `The team's wiring: ${team.added} changes made.` : 'The team\'s wiring: already there.');

// ---- 3a. Dark: the build's navy becomes one.solar's dark greys, in GatorWire's own styles (the last <style>) -----
const GREYS = {
  '#14171b': ['041327', '05172e', '04101a', '04111a', '07131c', '08131c', '0a1720', '0d1c26'],   // page backgrounds
  '#171a1f': ['061a35', '071d39'],   // boxes to type in, menus
  '#1c2025': ['0a2444', '081f3d', '002657', '0a1b34'],   // panels
  '#262b33': ['132633'],
  '#232830': ['0d2b50', '0a2830'],
  '#59626f': ['31577f', '2c4f7c', '416b97'],   // lines
  '#363c46': ['23486f'],
  '#1d2a3f': ['0b2b5a'], '#35507a': ['2f5fa4'], '#b9d2ff': ['dbe8ff'],   // a notice stays blue
  '#e6e8eb': ['f7f9ff'],   // words
  '#a5adb8': ['b8c9df', 'c7b8bd', 'becbd3', 'a8b8ce'],
  '#8f97a3': ['8da0ac', '7d8f9c', '5d7180', '4a6a90', '6d84a0'],
  '#59616b': ['60717b'],   // on the white drawing
};
const GREY_OF = Object.fromEntries(Object.entries(GREYS).flatMap(([grey, from]) => from.map((h) => [h, grey])));
const styleAt = page.lastIndexOf('<style>');
page = page.slice(0, styleAt) + page.slice(styleAt).replace(/^[\s\S]*?<\/style>/, (own) => own.replace(/#([0-9a-fA-F]{6})\b/g, (m, h) => GREY_OF[h.toLowerCase()] ?? m));

page = withGatorwireCsp(page); // last: it holds a fingerprint of the page's script
writeFileSync(FILE, page);

// ---- 3. Light colours for what the build wrote straight into its styles -----------------------
// GatorWire's own styles (the last <style> in the page). Its dark colours → one.solar's light ones.
const css = page.slice(page.lastIndexOf('<style>') + 7, page.lastIndexOf('</style>'));
const LIGHT = {
  // page backgrounds
  '14171b': '#f5f5f6',
  // panels, inputs, menus
  '171a1f': '#ffffff', '1c2025': '#ffffff', '262b33': '#ffffff', '1b1418': '#ffffff',
  '232830': '#f9f9fa', '1d2a3f': '#eef4ff',
  // lines
  '59626f': '#c4c8ce', '363c46': '#e0e2e5', '35507a': '#cbdcfb',
  // light text on dark → dark text on light
  'e6e8eb': '#1f242b', 'b9d2ff': '#1e3a78', 'a5adb8': '#59616b', '8f97a3': '#59616b',
  // red, amber, green: washes and words
  'ff9d9d': '#b42318', 'ffb7b7': '#7a1a12', 'ffe9e9': '#7a1a12', 'ff7373': '#b42318',
  '351d22': '#fdecea', '2a1619': '#fdecea', '241619': '#fdecea', '321a1d': '#fdecea', '351c20': '#fdecea', '331b1f': '#fdecea', '4a221f': '#fbd9d4', '35202a': '#fdecea',
  '5c3a3f': '#f5c2bd', '6c3438': '#f5c2bd', '6d3238': '#f5c2bd',
  'ffd79a': '#6b4304', 'ffc486': '#6b4304', '26200f': '#fff7e0', '241f11': '#fff7e0', '2a1f13': '#fff7e0', '342718': '#fff7e0', '6b552a': '#f3d98c', '73472d': '#f3d98c',
  '123124': '#e6f6ec', '10291e': '#e6f6ec', '286345': '#b8e2c7', '52c97f': '#17803d',
};
const lighten = (v) => v.replace(/#([0-9a-fA-F]{6})\b(?![0-9a-fA-F])/g, (m, h) => LIGHT[h.toLowerCase()] ?? m);
const scope = (sel) => sel.split(/,(?![^(]*\))/).map((s) => {
  s = s.trim();
  if (s.startsWith(':root')) return s.replace(':root', ':root[data-theme="light"]');
  if (/^(html|body)\b/.test(s)) return `:root[data-theme="light"] ${s.replace(/^html\s*/, '')}`.trim();
  return `:root[data-theme="light"] ${s}`;
}).join(',');

const out = [];
// Walk the stylesheet: plain rules, and rules inside @media / @supports (not @keyframes).
(function walk(text, wrap) {
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const prelude = text.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
    const body = text.slice(open + 1, j - 1);
    if (/^@(media|supports)/.test(prelude)) walk(body, prelude);
    else if (!prelude.startsWith('@') && prelude !== ':root') {
      const decls = body.split(/;(?![^(]*\))/).map((d) => d.trim()).filter((d) => d && lighten(d) !== d).map(lighten);
      if (decls.length) {
        const rule = `${scope(prelude)}{${decls.join(';')}}`;
        out.push(wrap ? `${wrap}{${rule}}` : rule);
      }
    }
    i = j;
  }
})(css, '');

writeFileSync(here('../gatorwire/onesolar-light.css'),
  `/* GENERATED by tools/gatorwire-onesolar.mjs from gatorwire/index.html: don't edit, run "npm run gatorwire".\n`
  + ` * Light-mode versions of the colours GatorWire's build writes straight into its rules. */\n${out.join('\n')}\n`);
console.log(`Light colours: ${out.length} rules in gatorwire/onesolar-light.css.`);
