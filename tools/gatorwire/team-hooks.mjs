/**
 * Joins the team's wiring (team.js, team-windows.js, team.css in this folder) to a GatorWire build, and takes the build's
 * own GitHub sharing out. Used by tools/gatorwire-onesolar.mjs; the way hooks are written is explained in hooks.mjs.
 */
import { addHooks } from './hooks.mjs';

export const TEAM_FILES = ['team.js', 'team-windows.js', 'team.css'];

const HOOKS = [
  ['the project it opens with', 'GatorWireTeam.boot(', 'let e=$a()??$b();t(await $c(e))', 'let e=await GatorWireTeam.boot(()=>$a()??$b());t(await $c(e))'],
  ['the copy kept in this browser', 'GatorWireTeam.keep(', 'return localStorage.setItem($a,t),{savedAt:', 'return GatorWireTeam.keep($a,t),{savedAt:'],
  ['who may change something', 'GatorWireTeam.guard(', 'let n=$a(e,{localOnly:!0})', 'let n=GatorWireTeam.guard($a(e,{localOnly:!0}))'],
  ['editing the drawing', '/*gwt-edit*/',
    '=()=>{if(!$a){$b(`The drawing is still loading — try again in a moment.`);return}$c({xml:$d,hint:`Edit the drawing, then save`})}',
    '=()=>{/*gwt-edit*/if(GatorWireTeam.blocked())return;if(!$a){$b(`The drawing is still loading — try again in a moment.`);return}$c({xml:$d,hint:`Edit the drawing, then save`})}'],
  ['identifying shapes again', '/*gwt-shapes*/', '=()=>{if(!$a){$b(`The drawing is still loading — try again in a moment.`);return}$c(!0),$d($e)}', '=()=>{/*gwt-shapes*/if(GatorWireTeam.blocked())return;if(!$a){$b(`The drawing is still loading — try again in a moment.`);return}$c(!0),$d($e)}'],
  ['uploading a drawing', '/*gwt-upload*/', '=async e=>{try{let t=await e.text();if(!t.includes(`<mxfile`))', '=async e=>{/*gwt-upload*/if(GatorWireTeam.blocked())return;try{let t=await e.text();if(!t.includes(`<mxfile`))'],
  ['the Upload drawing button', 'GatorWireTeam.blocked()||', 'onClick:()=>$a.current?.click(),children:[(0,$b.jsx)(`b`,{children:`↑`})', 'onClick:()=>GatorWireTeam.blocked()||$a.current?.click(),children:[(0,$b.jsx)(`b`,{children:`↑`})'],
  ['placing something on the drawing', '/*gwt-place*/', '=t=>{let r=$a(n.ds,t);if(r){if(!$b){', '=t=>{/*gwt-place*/if(GatorWireTeam.blocked())return;let r=$a(n.ds,t);if(r){if(!$b){'],
  ['the hint over the board', 'Click a wire to see where it goes.`', 'children:`Use ＋ between columns to put a connector or splice in the run`', 'children:GatorWireTeam.may()?`Use ＋ between columns to put a connector or splice in the run`:`Click a wire to see where it goes.`'],
  ['an end with nothing on it, without access', 'Not connected yet.`', 'children:`Not connected yet. Choose what this end goes to.`', 'children:GatorWireTeam.may()?`Not connected yet. Choose what this end goes to.`:`Not connected yet.`'],
  ['opening a file', 'GatorWireTeam.openFile(', 'let t=$a(await e.text());if($b.config){', 'let t=$a(await e.text());if(await GatorWireTeam.openFile(t))return;if($b.config){'],
  ['starting empty', 'GatorWireTeam.clearing(', '=()=>{let e=`Start an empty project?', '=()=>{if(GatorWireTeam.clearing())return;let e=`Start an empty project?'],
  ['the car picker', 'GatorWireTeam.CarPicker', '(0,$a.jsx)(`small`,{children:`Car 5: Blaze`})]}),', '(0,$a.jsx)(`small`,{children:`Car 5: Blaze`})]}),(0,$a.jsx)(GatorWireTeam.CarPicker,{}),'],
];

export function addTeam(page, fail) {
  const one = (re, what) => { const all = [...page.matchAll(re)]; if (all.length !== 1) fail(`${what} (found ${all.length} places, expected 1)`); return all[0]; };
  let removed = 0;
  if (page.includes('api.github.com`')) {
    // The build's own pieces that stay in use, by the names it gave them.
    const own = {
      merge: one(/function ([\w$]+)\(e,t,n,r=\{\}\)\{let i=\[\],a=0;function o\(/g, 'the merge')[1],
      same: one(/function ([\w$]+)\(e,t\)\{return e\.drawio===t\.drawio&&/g, 'the comparison of two projects')[1],
      parse: one(/function ([\w$]+)\(e\)\{let t;try\{t=JSON\.parse\(e\)\}catch\{throw Error\(`That file is not JSON\.`\)\}/g, 'the project reader')[1],
      serialise: one(/function ([\w$]+)\(e\)\{return JSON\.stringify\(\{format:/g, 'the project writer')[1],
      empty: one(/function ([\w$]+)\(\)\{return\{dataset:\{project:\{schema_version:/g, 'the empty project')[1],
    };
    const cut = (from, to, put, what) => {
      const a = page.indexOf(from);
      const b = page.indexOf(to, a);
      if (a < 0 || b < 0 || page.indexOf(from, a + 1) >= 0) fail(what);
      page = page.slice(0, a) + put + page.slice(b);
      removed++;
    };
    // Reading and writing GitHub, up to the merge.
    const github = one(/var [\w$]+=`https:\/\/api\.github\.com`/g, 'the GitHub code')[0];
    const lists = one(/(var )?([\w$]+)=\[`enclosures`,`components`,`connectors`,`junctions`,`matings`,`segments`,`netdefs`,`harnesses`,`links`,`parts`\],[\w$]+=\{enclosures:`Zone`/g, 'the merge\'s list of records');
    cut(github, lists[0], lists[1] ? '' : 'var ', 'the end of the GitHub code');
    // Its settings in this browser, up to the project file's own names.
    const settings = one(/var [\w$]+=`gatorwire:shared`,/g, 'the GitHub settings')[0];
    cut(settings, one(/var [\w$]+=`gatorwire-workspace`/g, 'the project file\'s name')[0], '', 'the end of the GitHub settings');
    // The shared project, its button and its window: ours instead. The windows for clashes after them stay.
    const hook = one(/var [\w$]+=3e4,[\w$]+=9e4,[\w$]+=1e4,[\w$]+=`This browser ran out of room[^`]*`;function ([\w$]+)\(e\)/g, 'the shared project');
    const status = one(/function ([\w$]+)\(\{shared:e,dirty:t,onOpen:n\}\)/g, 'the Share button')[1];
    const dialog = one(/function ([\w$]+)\(\{shared:e,onClose:t\}\)/g, 'the Share window')[1];
    const jsx = one(/\(0,([\w$]+)\.jsx\)\(`span`,\{children:`Wire`\}\)/g, 'React\'s jsx')[1];
    const after = page.slice(page.indexOf(`function ${dialog}({shared:e,onClose:t})`)).match(/\}function [\w$]+\(e\)\{if\(e===void 0\)return`deleted`;/) || fail('the end of the Share window');
    cut(hook[0], after[0].slice(1), `function ${hook[1]}(e){return GatorWireTeam.useProject(e)}function ${status}(){return(0,${jsx}.jsx)(GatorWireTeam.Status,{})}function ${dialog}(){return null}`, 'the end of the Share window');
    // The styles of the file list one.solar had added to that window.
    page = page.replace(/\.gw-files\{gap:[^\n]*\r?\n/, '');
    // Hand React and those pieces over, just before the page is drawn.
    const root = one(/\(0,[\w$]+\.createRoot\)\(document\.getElementById\(`root`\)\)\.render\(\(0,[\w$]+\.jsx\)\(([\w$]+)\.StrictMode/g, 'where the page is drawn');
    page = page.replace(root[0], () => `GatorWireTeam.use(${root[1]},{${Object.entries(own).map(([k, v]) => `${k}:${v}`).join(',')}});${root[0]}`);
  }
  const hooked = addHooks(page, fail, HOOKS);
  page = hooked.page;
  if (!page.includes('addon/team.js')) {
    const script = page.indexOf('<script type="module">');
    page = `${page.slice(0, script)}<script type="module" src="addon/team.js"></script>\n    ${page.slice(script)}`;
    const head = page.lastIndexOf('</head>');
    page = `${page.slice(0, head)}<link rel="stylesheet" href="addon/team.css">\n  ${page.slice(head)}`;
    hooked.added++;
  }
  return { page, added: hooked.added + removed };
}
