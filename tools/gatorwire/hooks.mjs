/**
 * Joins the one.solar add-on (ADDON_FILES below, in this folder) to a GatorWire build. Used by
 * tools/gatorwire-onesolar.mjs.
 *
 * Everything new is in those files; each hook below only changes a few characters of the minified build so it calls them.
 * A hook that's already in place is left alone, and one that can't find its spot stops the tool and says which.
 */
import { LANE_CODE } from './lanes.js';

// It goes inside a text in the build, where these would end it or change it.
if (/[`\\]|\$\{/.test(LANE_CODE)) throw new Error('lanes.js: no backticks, backslashes or ${ inside its functions, comments included');

export const ADDON_FILES = ['ui.js', 'legend.js', 'how.js', 'wire-click.js', 'runs.js', 'facts.js', 'lanes.js', 'board.js', 'drawing.js', 'toolbar.js', 'panel.js', 'panel.css'];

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
  ['zooming to what the search box found', '.gwZoom=', '($a.preventDefault(),$b($c*($a.deltaY<0?1.12:1/1.12),$a.clientX,$a.clientY))};return $d.addEventListener(',
    '($a.preventDefault(),$b($c*($a.deltaY<0?1.12:1/1.12),$a.clientX,$a.clientY))};return $d.gwZoom=$b,$d.addEventListener('],
  ['the shorter toolbar', 'GatorWireAddon.Toolbar', '(0,$a.jsxs)(`div`,{className:`topbar-actions`,children:', '(0,$a.jsxs)(GatorWireAddon.Toolbar,{store:@store,loaded:@loaded,children:'],
  ['the ••• menu', 'GatorWireAddon.InMore', 'onClick:()=>$a(e=>!e),"aria-label":`Project actions`,children:`•••`}),$b&&(0,$c.jsxs)(`div`,{className:`menu-popover`,children:[',
    'onClick:()=>$a(e=>!e),"aria-label":`Project actions`,"aria-expanded":$b,children:`•••`}),$b&&(0,$c.jsxs)(`div`,{className:`menu-popover gw-more-menu`,children:[(0,$c.jsx)(GatorWireAddon.InMore,{close:()=>$a(!1)}),'],
  ['a car without a drawing', 'GatorWireAddon.Empty', 'children:(0,$a.jsx)(`div`,{className:`diagram-paper`,ref:$b,style:{width:`${Math.round($c*$d)}px`}})})',
    'children:(0,$a.jsxs)($a.Fragment,{children:[(0,$a.jsx)(GatorWireAddon.Empty,{}),(0,$a.jsx)(`div`,{className:`diagram-paper`,ref:$b,style:{width:`${Math.round($c*$d)}px`}})]})})'],
  ['what an empty project says', 'Empty project. Upload a drawing to begin.', 'Empty project. Open a Draw.io file to bring in a drawing.', 'Empty project. Upload a drawing to begin.'],
  ['the window that reads a drawing', '`UPLOAD A DRAWING`', '`RE-IDENTIFY SHAPES`:`OPEN A DRAW.IO FILE`', '`RE-IDENTIFY SHAPES`:`UPLOAD A DRAWING`'],
  ['one cavity, two cavities', 'Rename or remove ${GatorWireAddon.many(', '`Rename or remove ${$a.contactNoun}s`', '`Rename or remove ${GatorWireAddon.many($a.contactNoun)}`'],
  ['no cavities yet', '),` yet.`]', 'children:[`No `,$a.contactNoun,`s yet.`]', 'children:[`No `,GatorWireAddon.many($a.contactNoun),` yet.`]'],
  ['"Color", as in the rest of one.solar', '{label:`Color`,', '{label:`Colour`,', '{label:`Color`,'],
  // Where the wires go on the board (lanes.js, board.js).
  ['the gap being drawn', 'GatorWireAddon.cable=', 'let $a=$b.getBoundingClientRect();$c({width:$a.width,height:$a.height});', 'GatorWireAddon.cable=$b;$&'],
  ['the way each wire goes', 'way:GatorWireAddon.way(', '$a.push({id:$b.segment.id,words:GatorWireAddon.wireWords($c,$b.segment.id),a:$d,b:$e,', '$a.push({id:$b.segment.id,way:GatorWireAddon.way(GatorWireAddon.cable,$b.segment.id,$a),words:GatorWireAddon.wireWords($c,$b.segment.id),a:$d,b:$e,'],
  ['drawing it that way', '.way?e.way.d:', 'let n=$a===e.id,$b=$c.size>0&&!$c.has(e.id)&&!n,$d=$e?$e.has(e.id)?` hot`:` cold`:``,$f=$g.length>1?t/($g.length-1):.5,$h=$i(e.a,e.b),$j=$k($h),$l=$m($h,.3+.4*$f);',
    'let n=$a===e.id,$b=$c.size>0&&!$c.has(e.id)&&!n,$d=$e?$e.has(e.id)?` hot`:` cold`:``,$f=$g.length>1?t/($g.length-1):.5,$h=$i(e.a,e.b),$j=e.way?e.way.d:$k($h),$l=e.way??$m($h,.3+.4*$f);'],
  ['the break in a wire another one crosses', 'className:`gw-halo`', '(0,$a.jsx)(`path`,{className:`ce-line-wire`,d:$b,stroke:e.colour})', '(0,$a.jsx)(`path`,{className:`gw-halo`,"data-wire":e.id,d:e.way?.over||`M 0 0`}),$&'],
  // Lines and boxes of the drawing (wire-click.js).
  ['a click or double click on a line', 'GatorWireAddon.lineClick(', 'onLinkClick:$a,onHardwareClick:$b,onUnadoptedLine:()=>', 'onLinkClick:GatorWireAddon.lineClick($a),onHardwareClick:$b,onUnadoptedLine:()=>'],
  ['a click or double click on a box', 'GatorWireAddon.boxClick(', 'onHardwareClick:$b,onUnadoptedLine:()=>', 'onHardwareClick:GatorWireAddon.boxClick($b),onUnadoptedLine:()=>'],
  // Words.
  ['two people changing the legend', 'GatorWireAddon.clashWords(', 'let{mine:t,theirs:n}=e;if(t===void 0)return`You deleted it; a teammate changed it.`;', 'let gwSaid=GatorWireAddon.clashWords(e);if(gwSaid)return gwSaid;$&'],
  ['"How this works"', 'GatorWireAddon.How', '(0,$a.jsx)(`span`,{className:`mode-hint`,children:`Click a wire, component or connector to edit its connections`})', '(0,$a.jsx)(GatorWireAddon.How,{})'],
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
  ['the board layout in the read-only page', 'function arrangeLanes(', '  function draw() {', `  ${LANE_CODE.replace(/\n/g, '\n  ')}
  function laid() {
    var wires = Object.keys(D.wires).map(function (k) { return D.wires[k]; }).filter(function (w) { return w.a && w.b; })
      .map(function (w) { return { id: w.id, a: [w.a.node, w.a.contact], b: [w.b.node, w.b.contact] }; });
    var plan = layBoard(boardEl, [].slice.call(boardEl.querySelectorAll(".col")), ".card", wires);
    var home = boardEl.getBoundingClientRect(), dx = boardEl.scrollLeft - home.left, dy = boardEl.scrollTop - home.top;
    plan.spots = labelSpots(plan.routes, plan.gaps, [].slice.call(boardEl.querySelectorAll(".card")).map(function (el) {
      var r = el.getBoundingClientRect();
      return { left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy };
    }), 36, 13);
    return plan;
  }
  function draw() {
    var plan = laid();`],
  ['the way each wire goes in the read-only page', 'var way = plan.routes[L.id];', '        var on = picked === L.id;', `        var way = plan.routes[L.id];
        var halo = "M 0 0";
        if (way) {
          var ox = box2.left - boardEl.getBoundingClientRect().left + boardEl.scrollLeft, oy = box2.top - boardEl.getBoundingClientRect().top + boardEl.scrollTop;
          d = routePath(way, plan.gaps, ox, oy); lx = plan.spots[L.id].x - ox; ly = plan.spots[L.id].y - oy + 8;
          var under = Object.keys(plan.routes).filter(function (k) { return plan.routes[k].first < g || lines.slice(0, r).some(function (l) { return l.id === k; }); });
          halo = crossingPath(way, under.map(function (k) { return plan.routes[k]; }), plan.gaps, ox, oy) || halo;
        }
        var on = picked === L.id;`],
  ['the break in a crossed wire in the read-only page', 'class="halo"', `          '<path class="wire" d="' + d +`, `          '<path class="halo" d="' + halo + '"></path>' +
          '<path class="wire" d="' + d +`],
  ['how that looks in the read-only page', '.halo {', '.wire-hit {', '.card { flex:none; }\n.halo { fill:none; stroke:var(--bg); stroke-width:9; }\n.line text { paint-order:stroke; stroke:var(--bg); stroke-width:5px; }\n.wire-hit {'],
  ['an empty side in the read-only page', '<p class="none">not connected yet</p>', '<p class="none">nothing here</p>', '<p class="none">not connected yet</p>'],
  ['"How this works" in the read-only page', 'GatorWireAddon.legendHtml(', '<span>Click a wire, component or connector to see what it joins</span>',
    '<details class="how"><summary>How this works</summary><div>${GatorWireAddon.legendHtml(e)}<p>One line can be several wires. Click anything to see where its wires go, end to end.</p></div></details>'],
  ['how that looks', '.how svg', '.bar span { margin-left:auto;', `.how { position:relative; margin-left:auto; font-size:.8rem; }
.how summary { padding:6px 4px; color:var(--cyan); cursor:pointer; }
.how > div { position:absolute; z-index:30; right:0; top:calc(100% + 8px); width:300px; max-width:calc(100vw - 24px); max-height:calc(100vh - 130px); overflow:auto; padding:12px 16px; border:1px solid var(--line); border-radius:8px; background:#071d39; box-shadow:0 14px 34px rgba(0,0,0,.45); }
.how p { display:flex; align-items:center; gap:10px; margin:0; padding:5px 0; line-height:1.45; }
.how svg { flex:none; width:44px; height:28px; }
.bar .how span { margin:0; min-width:0; overflow-wrap:anywhere; }
.bar span { margin-left:auto;`],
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
