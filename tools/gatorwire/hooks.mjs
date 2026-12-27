/**
 * Joins the one.solar add-on (runs.js, facts.js, panel.js, panel.css in this folder) to a GatorWire build. Used by
 * tools/gatorwire-onesolar.mjs.
 *
 * Everything new is in those files; each hook below only changes a few characters of the minified build so it calls them.
 * A hook that's already in place is left alone, and one that can't find its spot stops the tool and says which.
 */
export const ADDON_FILES = ['runs.js', 'facts.js', 'panel.js', 'panel.css'];

const T = '`';
const word = '([\\w$]+)';
/** A pattern written as the build's own code: $a, $b… stand for its short, changing names (the same letter = the same name). */
function code(text) {
  const names = [];
  const source = text.replace(/[.*+?^{}()|[\]\\]|\$(?![a-z]\b)/g, '\\$&').replace(/\$([a-z])\b/g, (_, n) => {
    if (names.includes(n)) return `\\${names.indexOf(n) + 1}`;
    names.push(n);
    return word;
  });
  return { re: new RegExp(source, 'g'), names };
}

/** [what it's for, text that shows it's already there, the build's code, what to put instead ($a… as found; $& = all of it)] */
const HOOKS = [
  ['React for the add-on', 'GatorWireAddon.use(',
    '(0,$a.createRoot)(document.getElementById(`root`)).render((0,$b.jsx)($c.StrictMode', 'GatorWireAddon.use($c);$&'],
  ['the window a click opens', 'GatorWireAddon.Shell',
    '(0,$a.jsx)($b,{store:$c,link:', '(0,$a.jsx)(GatorWireAddon.Shell,{Board:$b,loaded:@loaded,store:$c,link:'],
  ['several things in one column of the board', 'Array.isArray(e)?e:e?[e]:[]',
    '>=2?$a.map(e=>e?[e]:[])', '>=2?$a.map(e=>Array.isArray(e)?e:e?[e]:[])'],
  ['the details of a wire on the board', 'GatorWireAddon.Picked',
    '$a&&(0,$b.jsx)($c,{store:$d,segment:$a,onClose:()=>$e(null),onRemove:$f},$a.id)', '$a&&(0,$b.jsx)(GatorWireAddon.Picked,{id:$a.id})'],
  ['the details under a name on the board', 'GatorWireAddon.CardFacts',
    '!$a&&(0,$b.jsx)(`button`,{type:`button`,className:`ce-place`', '(0,$b.jsx)(GatorWireAddon.CardFacts,{store:@cardStore,node:@cardNode}),$&'],
  ['the gauge on a wire on the board', 'GatorWireAddon.wireWords(',
    '.push({id:$a.segment.id,a:$b,b:$c,colour:$d($e,$a.segment)})', '.push({id:$a.segment.id,words:GatorWireAddon.wireWords($e,$a.segment.id),a:$b,b:$c,colour:$d($e,$a.segment)})'],
  ['the words on a wire on the board', 'className:`gw-gauge`', '(0,$a.jsx)(`text`,{className:`ce-line-label`,x:$b.x,y:$b.y-5,textAnchor:`middle`,children:e.id})',
    '(0,$a.jsxs)(`text`,{className:`ce-line-label`,x:$b.x,y:$b.y-5,textAnchor:`middle`,children:[e.id,(0,$a.jsx)(`tspan`,{className:`gw-gauge`,children:e.words})]})'],
  ['the colour a wire is drawn in', 'GatorWireAddon.strokeOf(',
    'return String($a($b($c,`color`,$d.model.partById))??`#5d7180`)', 'return GatorWireAddon.strokeOf($a($b($c,`color`,$d.model.partById)))'],
  ['two people changing one thing', 'GatorWireAddon.combineFacts(',
    'if($a(n,s))return o;let $b=$c[e];', 'if($a(n,s))return o;let gwBoth=GatorWireAddon.combineFacts(n,o,s);if(gwBoth)return a++,gwBoth;let $b=$c[e];'],
  ['keeping the facts of a shape that changes kind', 'GatorWireAddon.keepFacts(',
    '{$a($b,e.existingId,e.was,e.assign,$c(e.cell)),$d++;continue}', '{GatorWireAddon.keepFacts($b,e.existingId,()=>$a($b,e.existingId,e.was,e.assign,$c(e.cell))),$d++;continue}'],
  ['the parts list export', '-parts-list.csv',
    '(0,$a.jsxs)(`button`,{type:`button`,onClick:$b(()=>{$c(`${$d}-pinouts.csv`,$e($f.model),`text/csv`),$g(`Saved every cavity and what lands in it.`)}),children:[`Connector pinouts `,(0,$a.jsx)(`small`,{children:`.csv`})]})',
    '$&,(0,$a.jsxs)(`button`,{type:`button`,onClick:$b(()=>{$c(`${$d}-parts-list.csv`,GatorWireAddon.partsCsv($f.model),`text/csv`),$g(`Saved every item, connector and splice with its part.`)}),children:[`Parts list `,(0,$a.jsx)(`small`,{children:`.csv`})]})'],
  ['the wire list export', 'GatorWireAddon.wireListCsv(', '-wire-list.csv`,$a($b.model)', '-wire-list.csv`,GatorWireAddon.wireListCsv($b.model)'],
  ['the pinouts export', 'GatorWireAddon.pinoutsCsv(', '-pinouts.csv`,$a($b.model)', '-pinouts.csv`,GatorWireAddon.pinoutsCsv($b.model)'],
  ['what the read-only page is given', 'partById:@store.model.partById,diagram:@loaded.diagram', '({dataset:$a.ds,title:$b,svg:$c.svg,', '({dataset:$a.ds,partById:$a.model.partById,diagram:$c.diagram,title:$b,svg:$c.svg,'],
  ['the facts in the read-only page', 'GatorWireAddon.exportWith(', ',cells:$a},$b=JSON.stringify($c)', ',cells:$a},$b=JSON.stringify(GatorWireAddon.exportWith($c,e))'],
  ['the Parts & wires button', 'GatorWireAddon.TableButton', '(0,$a.jsx)($b,{store:$c,svg:', '(0,$a.jsx)(GatorWireAddon.TableButton,{store:$c}),$&'],
  ['the Parts & wires window', 'GatorWireAddon.Extras', '$a&&(0,$b.jsx)($c,{shared:$d,onClose:', '(0,$b.jsx)(GatorWireAddon.Extras,{store:@store,loaded:@loaded}),$&'],
  // "Fit" was worked out once, before the one.solar bar appeared, so the bottom of the drawing was cut off.
  ['keeping the drawing fitted until someone zooms', 'e.gwFit=', ',$a=()=>{let $b=e.clientWidth-$c,$d=e.clientHeight-$c;if($b<=0)return;let $e=$f($d>0?Math.min($b/$g,$d/$h):$b/$g);$i($e),t&&(t=!1,$j($e))}',
    ',$a=()=>{let $b=e.clientWidth-$c,$d=e.clientHeight-$c;if($b<=0)return;let $e=$f($d>0?Math.min($b/$g,$d/$h):$b/$g),gwWas=e.gwFit,gwFirst=t;$i($e),t=!1,e.gwFit=$e,$j(z=>gwFirst||Math.abs(z-gwWas)<.005?$e:z)}'],
  // Words.
  ['the hint over the drawing', 'Point at anything to see what it is', 'Click a wire, component or connector to edit its connections', 'Point at anything to see what it is. Click it for its connections and details.'],
  ['an end that isn\'t connected', 'Not connected yet. Choose what this end goes to.', 'Pick what this end of the run lands on.', 'Not connected yet. Choose what this end goes to.'],
  ['taking a column off the board', 'take this off the board', 'remove this node from the run', 'take this off the board'],
  // The read-only page has its own small script (plain code inside the build).
  ['a click in the read-only page', 'openAt(D.opens[entity])', '    var run = D.runs[entity];', '    if (D.opens && D.opens[entity]) { openAt(D.opens[entity]); return; }\n    var run = D.runs[entity];'],
  ['opening the board in the read-only page', 'function openAt(', '  // ---- what opens the board', `  function openAt(o) {
    open([], o.wires, [o.where].concat(o.say).join(". "));
    columns = o.columns.map(function (c) { return c.slice(); });
    render();
  }
  function factLine(facts) {
    if (!facts || !facts.length) return "";
    return '<small class="facts">' + facts.map(function (f) {
      return esc(f.label) + ": " + (f.link && /^https?:/.test(f.link)
        ? '<a href="' + esc(f.link).replace(/"/g, "&quot;") + '" target="_blank" rel="noopener noreferrer">' + esc(f.text) + "</a>" : esc(f.text));
    }).join(" &middot; ") + "</small>";
  }

  // ---- what opens the board`],
  ['facts on a card in the read-only page', 'factLine(n.facts)', '"<strong>" + esc(n.name) + "</strong></div>" +', '"<strong>" + esc(n.name) + "</strong></div>" + factLine(n.facts) +'],
  ['facts of a wire in the read-only page', 'factLine(w.facts)', '" &rarr; " + esc(at(w.b)) + "</span>" +', '" &rarr; " + esc(at(w.b)) + "</span>" + factLine(w.facts) +'],
  ['an empty side in the read-only page', '<p class="none">not connected yet</p>', '<p class="none">nothing here</p>', '<p class="none">not connected yet</p>'],
  ['how facts look in the read-only page', '.facts { color', '.card.empty { align-content:center; }', '.card.empty { align-content:center; }\n.facts { color:var(--muted); font-size:.74rem; line-height:1.45; }\n.facts a { color:var(--cyan); }'],
];

/** The page with every hook in place. `fail(what)` stops the tool. Returns { page, added }. */
export function addHooks(page, fail, hooks = HOOKS) {
  const one = (pattern, what) => { const { re, names } = code(pattern); const all = [...page.matchAll(re)]; if (all.length !== 1) fail(`${what} (found ${all.length} places, expected 1)`); return Object.fromEntries(names.map((n, i) => [n, all[0][i + 1]])); };
  const main = one('loaded:{...$a,model:$b.model}', 'the open project');
  const card = one('({store:$a,node:$b,armedContact:', 'the cards on the board');
  const known = { '@loaded': main.a, '@store': main.b, '@cardStore': card.a, '@cardNode': card.b };
  const fill = (text) => text.replace(/@(loaded|store|cardStore|cardNode)\b/g, (m) => known[m]);
  let added = 0;
  for (const [what, there, from, to] of hooks) {
    if (page.includes(fill(there))) continue;
    const { re, names } = code(from);
    const spots = [...page.matchAll(re)];
    if (spots.length !== 1) fail(`the place for ${what} (found ${spots.length}, expected 1)`);
    const [spot] = spots;
    const text = fill(to).replace(/\$&|\$([a-z])\b/g, (m, n) => (m === '$&' ? spot[0] : names.includes(n) ? spot[names.indexOf(n) + 1] : m));
    page = page.slice(0, spot.index) + text + page.slice(spot.index + spot[0].length);
    added++;
  }
  if (!page.includes('addon/panel.js')) {
    // Before the build's own script: page scripts of this type run in order, and the build calls the add-on as it starts.
    const script = page.indexOf('<script type="module">');
    page = `${page.slice(0, script)}<script type="module" src="addon/panel.js"></script>\n    ${page.slice(script)}`;
    const head = page.lastIndexOf('</head>');
    page = `${page.slice(0, head)}<link rel="stylesheet" href="addon/panel.css">\n  ${page.slice(head)}`;
    added++;
  }
  return { page, added };
}
