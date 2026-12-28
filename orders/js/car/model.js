/**
 * The car in 3D: turn it, open it up, click an assembly. Two pages use it: PLM Vault (views/vault/vault.js), and the first page of
 * Workbench (views/projects/car.js), where it only leads to Spaces. Loaded only when one of them shows it. What counts as one
 * assembly is areas.js. It draws only when something moves.
 */
import { findAreas, labelOf } from './areas.js';

const CDN = 'https://cdn.jsdelivr.net/npm/three@0.180.0';
let lib = null;
const library = () => (lib ||= Promise.all([import(`${CDN}/+esm`), import(`${CDN}/examples/jsm/loaders/GLTFLoader.js/+esm`), import(`${CDN}/examples/jsm/controls/OrbitControls.js/+esm`), import(`${CDN}/examples/jsm/environments/RoomEnvironment.js/+esm`)])
  .then(([T, a, b, c]) => ({ T, GLTFLoader: a.GLTFLoader, OrbitControls: b.OrbitControls, RoomEnvironment: c.RoomEnvironment }))
  .catch((err) => { lib = null; throw err; }));

/** Fetch what openModel needs for a page before it's asked for: it's all in the browser then. */
export function ahead() { Promise.all([library(), import('./outside/world.js'), import('./look.js'), import('./pit.js')]).catch(() => {}); }

/** Whether the browser draws 3D with the processor, for want of a graphics chip it may use. */
function noChip() {
  const gl = document.createElement('canvas').getContext('webgl2'), info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|basic render|software/i.test(name);
}

/**
 * onPick(area or null, its part's name, event), onHover({ area, part, cover } or null, event).
 * plain: { cls, label, fold, moved } for a car inside an ordinary page. The wheel and an upward swipe still scroll that page, the
 * camera only moves when someone drags, pinches or zooms (zoom below), and fold(found) decides what is picked as one (areas.js bySubsystem). The car has real-looking materials (look.js)
 * and garages across the track (pit.js); moved() is called after each picture.
 * An area with quiet can be named, not picked.
 * Returns { el, areas, motions, select, show, hide, showAll, move, home, dispose }.
 */
export async function openModel(blob, { onPick, onHover, plain: page = null }) {
  // In a page it's put together in short pieces: what someone types or clicks meanwhile goes first.
  const breath = () => page && new Promise((ok) => { setTimeout(ok, 0); });
  await breath();
  const slow = page && noChip();
  await breath();
  const [{ T, GLTFLoader, OrbitControls, RoomEnvironment }, bytes, { makeWorld }, look, pits] = await Promise.all([library(), blob.arrayBuffer(), import(page ? (slow ? './flat.js' : './outside/world.js') : './world.js'), page && !slow && import('./look.js'), page && import('./pit.js')]);
  const gltf = await new GLTFLoader().parseAsync(bytes, '').catch((e) => { throw Object.assign(new Error('The model can\'t be read.', { cause: e }), { unreadable: true }); });
  await breath();
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, page ? 1.5 : 2));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  const el = renderer.domElement;
  el.className = page?.cls || 'vault-canvas';
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', page?.label || 'The car in 3D. Its assemblies are also in the list beside it.');

  await breath();
  const scene = new T.Scene(), pm = new T.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  const sun = new T.DirectionalLight(0xffffff, 1.4);
  sun.position.set(4, 8, 5);
  await breath();
  const root = new T.Group();
  root.add(gltf.scene);
  scene.add(root, sun);
  const box = new T.Box3().setFromObject(gltf.scene), size = box.getSize(new T.Vector3()).length() || 1;
  gltf.scene.position.sub(box.getCenter(new T.Vector3()));
  const camera = new T.PerspectiveCamera(42, 1, size / 200, size * 20);
  const controls = new OrbitControls(camera, el);
  controls.enableDamping = true;
  controls.maxDistance = size * 4;
  controls.minDistance = size / 20;
  if (page) {
    Object.assign(controls, { enableZoom: false, enablePan: false, enableDamping: !matchMedia('(prefers-reduced-motion: reduce)').matches, minAzimuthAngle: -1.1, maxAzimuthAngle: 1.1, minPolarAngle: 0.95, maxPolarAngle: 1.66, minDistance: 0.2 });
    controls.maxDistance = size * 12;   // back to where every garage is in the picture
    el.style.touchAction = 'pan-y';   // a swipe up or down is the page's; sideways turns the car, two fingers zoom
  }

  // The part each shape is of: the nearest one the file gives an ID or an area, else the shape itself (several materials: one part).
  const top = gltf.scene.children.length === 1 ? gltf.scene.children[0] : gltf.scene;
  const shapes = [], partOf = new Map();
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    let p = gltf.parser.associations.get(o)?.nodes === undefined ? o.parent : o;
    for (let x = p; x && x !== gltf.scene; x = x.parent) if (x.userData.componentId || x.userData.area) { p = x; break; }
    shapes.push(o);
    partOf.set(o, p);
  });
  const parts = [...new Set(partOf.values())];
  const finish = look && look.dress({ T, shapes, partName: (s) => labelOf(partOf.get(s)) });
  const areasOf = (split) => { const found = findAreas(parts, top, split); return page ? page.fold(found) : found; };
  let { list, of } = areasOf();
  const shapesOf = (a) => { const mine = new Set(a?.parts); return shapes.filter((s) => mine.has(partOf.get(s))); };

  // A housing is the assembly its parts are in, with other subsystems' parts inside. Alone, or seen from those, it's glass around them.
  const caseOf = new Map(parts.filter((p) => p.userData.housing && labelOf(p.parent) === p.userData.area?.[2]).map((p) => [p, p.parent]));
  const under = (n, up) => { for (let x = n; x; x = x.parent) if (x === up) return true; return false; };
  let solo = null;   // one part of what's alone, by itself
  let cases = new Set(), faint = new Set(), thin = new Set();   // thin: what covers the others of its division. faint: the rest of the car, around parts that are spread over it
  let chosen = null, listed = null, alone = null, asked2 = new Set(), over = null, through = false, touched = false, gone = false, asked = false, wide = 1;
  const hiddenOnes = new Set();
  gltf.scene.updateMatrixWorld(true);   // the boxes are measured where the centred car stands
  const restBox = new Map(shapes.map((s) => [s, new T.Box3().setFromObject(s)]));
  const plain = new Map(shapes.map((s) => [s, s.material]));
  const tinted = new Map();
  /** on: picked. over: under the mouse (pick: the same, in a page). ghost: the rest of the car. case, clear: a box as glass. top…: the same, but not hazed over by the glass. */
  const tint = (m, k) => {
    const key = `${m.uuid}${k}`;
    if (tinted.has(key)) return tinted.get(key);
    const c = m.clone();
    if (/on$/i.test(k)) { c.emissive?.set(k === 'on' ? 0xf26b1d : 0xe04a00); c.emissiveIntensity = k === 'on' ? 0.55 : 0.4; if (k === 'topOn') c.color?.lerp(new T.Color(0xe04a00), 0.85); }
    if (/over$/i.test(k)) { c.emissive?.set(0x78a9ff); c.emissiveIntensity = k === 'over' ? 0.22 : 0.35; if (k === 'topOver') c.color?.lerp(new T.Color(0x2f6fe0), 0.7); }
    if (/on$|over$|pick/i.test(k) && 'clearcoat' in c) c.clearcoat *= 0.3;
    if (k === 'pick') { c.color?.lerp(new T.Color(0xf26b1d), 0.75); c.emissive?.set(0xf26b1d); c.emissiveIntensity = 0.25; }
    if (k === 'thin') Object.assign(c, { transparent: true, opacity: 0.22, depthWrite: false });
    if (k.startsWith('top')) Object.assign(c, { transparent: true, depthWrite: true });
    if (k === 'ghost' || k === 'clear') { c.color?.set(k === 'ghost' ? 0x9aa7b5 : 0x5f7fa3); if ('map' in c) c.map = null; }
    if (['ghost', 'case', 'clear'].includes(k)) { c.emissiveIntensity = 0; Object.assign(c, { transparent: true, opacity: { ghost: 0.05, case: 0.2, clear: 0.14 }[k], depthWrite: false }); }
    if (finish) finish.copy(m, c, ['ghost', 'case', 'clear'].includes(k));
    tinted.set(key, c);
    return c;
  };
  /** In a page the car is small: what's lit through the rest gets a bright edge a few dots wide, or a wire or a circuit board is only a speck. */
  const rim = page && new T.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, side: T.DoubleSide, toneMapped: false, uniforms: { px: { value: new T.Vector2() } },
    vertexShader: 'uniform vec2 px; void main() { vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); vec2 d = normalMatrix[0].xy * normal.x + normalMatrix[1].xy * normal.y + normalMatrix[2].xy * normal.z; float l = length(d); if (l > 1e-4) p.xy += d / l * px * p.w; gl_Position = p; }',
    fragmentShader: 'void main() { gl_FragColor = vec4(1., .72, .22, 1.); }',
  });
  const rims = [];
  function edge(of2) {
    rims.splice(0).forEach((m) => m.removeFromParent());
    if (!rim) return;
    rim.uniforms.px.value.set(6 / (el.clientWidth || 800), 6 / (el.clientHeight || 400));   // 3 dots each way
    for (const s of of2) { const m = new T.Mesh(s.geometry, rim); m.renderOrder = 4; m.raycast = () => {}; s.add(m); rims.push(m); }
  }
  function paint() {
    const main = listed === alone ? chosen : listed || chosen, glass = (listed !== alone && listed) || (through && chosen), hazy = glass || faint.size > 0;
    const on = new Set(shapesOf(main || (cases.size && faint.size && alone))), near = new Set(over?.quiet ? [] : shapesOf(over)), its = new Set(faint.size ? shapesAlone() : []);
    for (const s of shapes) {
      const k = cases.has(s) && !(main && on.has(s)) ? (faint.size ? 'clear' : 'case')
        : near.has(s) && !thin.has(s) && !(main && on.has(s)) ? (hazy ? 'topOver' : page ? 'pick' : 'over') : on.has(s) ? (hazy ? 'topOn' : 'on')
          : glass || faint.has(s) ? 'ghost' : thin.has(s) ? 'thin' : its.has(s) ? 'top' : '';
      s.material = k ? tint(plain.get(s), k) : plain.get(s);
      s.renderOrder = k.startsWith('top') ? 5 : 0;
    }
    edge(glass ? [...on] : []);
    draw();
  }

  const clock = new T.Clock(), mixer = new T.AnimationMixer(gltf.scene);
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const known = new Map((gltf.animations || []).map((clip) => [clip.name, { name: clip.name, action: mixer.clipAction(clip), turns: clip.tracks.some((k) => k.name.endsWith('.quaternion')), nodes: new Set(clip.tracks.map((k) => gltf.scene.getObjectByName(k.name.slice(0, k.name.lastIndexOf('.')))).filter(Boolean)) }]));
  // One that moves what several others move (the exploded view) opens on its own, and never by pointing at something.
  const meets = (a, b) => a !== b && [...a.nodes].some((n) => b.nodes.has(n));
  for (const x of known.values()) x.whole = [...known.values()].filter((y) => meets(x, y)).length > 2;
  const wideOf = (nodes) => { const s = new T.Box3(); for (const n of nodes) s.expandByObject(n); const v = s.getSize(new T.Vector3()); return v.x * v.z; };
  // A skin (the solar panels on the top body) slides, and covers most of the thing that swings open under it: pointing at it opens what's under it.
  for (const x of known.values()) {
    const on = x.whole ? null : [...known.values()].find((y) => y !== x && !y.whole && [...x.nodes].every((n) => [...y.nodes].some((u) => n !== u && under(n, u))));
    x.skin = !!on?.turns && !x.turns && wideOf(x.nodes) > wideOf(on.nodes) / 2;
  }
  const skins = [...known.values()].filter((x) => x.skin).flatMap((x) => [...x.nodes]);
  /** The motions that move a shape, the outer one first. */
  const waysOf = new Map(shapes.map((s) => {
    const ways = [];
    for (let n = s; n; n = n.parent) {
      const at = [...known.values()].filter((x) => !x.whole && !x.skin && x.nodes.has(n)).sort((x, y) => x.nodes.size - y.nodes.size)[0];
      if (at && !ways.includes(at.name)) ways.unshift(at.name);
    }
    return [s, ways];
  }));
  /** What a cover hides: the battery, for the panel that comes off with it. */
  const hides = (name, s) => {
    const x = known.get(name);
    if (!x || x.nodes.size !== 2) return null;
    const other = [...x.nodes].find((n) => !under(s, n)), its = shapes.find((q) => other && under(q, other));
    const area = its && of(partOf.get(its));
    return area && area !== of(partOf.get(s)) ? area : null;
  };
  const open = new Set();   // kept open from the menu
  let stack = [];           // open while pointed at: each is inside the one before
  function settle() {
    for (const x of known.values()) {
      const on = open.has(x.name) || stack.includes(x.name);
      if (on === !!x.on) continue;
      x.on = on;
      const { action } = x;
      if (on && !action.isScheduled()) { action.reset(); action.setLoop(T.LoopOnce, 1); action.clampWhenFinished = true; }
      Object.assign(action, { enabled: true, paused: false, timeScale: (still() ? 1e6 : 2) * (on ? 1 : -1) });
      action.play();
    }
    clock.getDelta();
    draw();
  }
  mixer.addEventListener('finished', ({ action }) => { if (action.timeScale < 0 || action.time === 0) action.stop(); });
  /** Keep a motion open, or close it. */
  function move(name, on) {
    const x = known.get(name);
    if (!x) return;
    clearTimeout(rest);
    stack = [];
    waiting = '';
    on ? open.add(name) : open.delete(name);
    if (on) for (const y of known.values()) if ((x.whole || y.whole) && meets(x, y)) open.delete(y.name);
    settle();
  }
  let own = new Set();      // with one subsystem alone: the motions that move only its parts
  const shapesAlone = () => (solo ? shapes.filter((s) => partOf.get(s) === solo) : shapesOf(alone));
  function only(area) {
    alone = area;
    const mine = new Set(shapesAlone()), its = new Set(solo ? [solo] : area?.parts);
    cases = new Set();
    if (area) for (const [p, up] of caseOf) {
      const box2 = its.has(p);
      if (box2 && area.whole) continue;   // its division has the box itself
      // a box is shown with what's in it, and what's in it with the box
      if (!box2 && ![...its].some((q) => under(q, up))) continue;
      for (const s of shapes) if (partOf.get(s) === p) cases.add(s); else if (box2 && under(s, up)) mine.add(s);
    }
    const cased = area?.of && list.find((a) => a.key === area.of)?.parts.some((q) => [...caseOf.values()].some((up) => under(q, up)));
    const spread = () => { const b = new T.Box3(); mine.forEach((s) => b.union(restBox.get(s))); return b.getSize(new T.Vector3()).length() > size * 0.35; };
    faint = new Set(!solo && !area?.housing && (area?.of ? cased && spread() : cases.size || area?.whole) ? shapes.filter((s) => !mine.has(s) && !cases.has(s)) : []);
    thin = new Set();
    if (area?.whole) {
      const vol = (b) => b.getSize(new T.Vector3()).toArray().reduce((x, y) => x * y, 1), all = vol(box);
      for (const a of list) {
        const its2 = a.of || !its.has(a.parts[0]) ? [] : shapesOf(a), b = new T.Box3();
        its2.forEach((s) => b.union(restBox.get(s)));
        if (its2.length && (vol(b) > all * 0.6 || its2.some((s) => skins.some((n) => under(s, n))))) its2.forEach((s) => thin.add(s));
      }
    }
    own = new Set([...known.values()].filter((x) => !x.whole && [...x.nodes].every((n) => shapes.every((s) => !under(s, n) || mine.has(s)))).map((x) => x.name));
    for (const s of shapes) s.visible = (!area || mine.has(s) || cases.has(s) || faint.has(s)) && !hiddenOnes.has(s);
    light();
  }
  let rest = 0, waiting = '', anchor = null;
  /** Rest the mouse on something and it opens; what's inside opens next. It closes a moment after the mouse has left it. */
  function point(next, e = null, spot = null) {
    const key = next.join('\n'), deeper = next.length > stack.length;
    if (key === stack.join('\n')) { clearTimeout(rest); waiting = key; return; }
    // Don't open one thing after another under a mouse that hasn't moved on.
    if (deeper && anchor && Math.hypot(e.clientX - anchor[0], e.clientY - anchor[1]) < 14) return;
    if (key === waiting) return;
    waiting = key;
    clearTimeout(rest);
    rest = setTimeout(() => {
      const more = next.length > stack.length;
      stack = next;
      anchor = e ? [e.clientX, e.clientY] : null;
      settle();
      if (more && spot) closer(spot); else if (!next.length) back();
    }, deeper ? 240 : next.length ? 400 : 650);
  }
  let glide = null, before = null;
  /** Step towards what opened. The spot under the mouse stays under the mouse. */
  function closer(spot) {
    if (still() || page) return;   // in a page the picture stays where it is
    before ||= [camera.position.clone(), controls.target.clone()];
    if (camera.position.distanceTo(spot) < size * 0.45) return;
    glide = { t: 0, from: [camera.position.clone(), controls.target.clone()], to: [camera.position, controls.target].map((v) => v.clone().sub(spot).multiplyScalar(0.86).add(spot)) };
    draw();
  }
  function back() {
    if (before) glide = { t: 0, from: [camera.position.clone(), controls.target.clone()], to: before };
    before = null;
    draw();
  }

  let sky = null, paused = false, ready = !page;
  /** In a page the clouds and the rain stop a while after someone last did something: nothing is drawn while nobody looks. */
  let awake = performance.now(), crawls = false;   // crawls: too slow a computer for anything that moves by itself
  const rested = () => still() || crawls || (page && performance.now() - awake > 8000), wake = () => { const was = rested(); awake = performance.now(); if (was) draw(); };
  if (slow) { crawls = true; renderer.setPixelRatio(0.75); }
  await breath();
  const world = makeWorld({ T, renderer, scene, camera, sun, draw, still: rested, small: matchMedia('(pointer: coarse), (max-width: 760px)').matches, car: { root, shapes, box, size } });
  await breath();
  const pit = page && pits.makePit({ T, renderer, root, camera, floor: -box.getSize(new T.Vector3()).y / 2, reach: box.getSize(new T.Vector3()), plain: slow, draw });
  if (finish && world.wetness) finish.rain(world.wetness);
  /** A subsystem alone has the plain light and nothing around it. */
  const light = () => { world.set(alone ? null : sky); if (pit) pit.light(sky); };

  /** In a page the graphics programs are made ready beside it (ready): drawing at once would stop typing and clicking for seconds, the first time. */
  function prepare() {
    if (ready === 'soon') return;
    ready = 'soon';
    const go = () => { ready = true; draw(); };
    renderer.compileAsync(scene, camera).then(go, go);
  }
  // ---- zoom, in a page: towards a spot, never into the car, the garages or the ground ----
  let aim = null, aimed = false, homeAt = null;   // aim: where the camera is going. aimed: someone chose the spot. homeAt: the whole picture
  const ground = -box.getSize(new T.Vector3()).y / 2, body = new T.Box3().setFromCenterAndSize(new T.Vector3(), box.getSize(new T.Vector3())).expandByScalar(0.7), good = new T.Vector3();
  const tight = (p) => p.y < ground + 0.35 || p.z < pit.front + 1.6 || body.containsPoint(p);
  const whole = () => !aim && !glide && (!homeAt || [camera.position, controls.target].every((p, i) => p.distanceTo(homeAt[i]) < 0.02 * homeAt[0].distanceTo(homeAt[1])));
  /** What's at a spot of the picture, to zoom to. */
  function spotAt(x, y) {
    const r = el.getBoundingClientRect();
    ray.setFromCamera(at.set(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera);
    const road = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -ground), new T.Vector3());
    const all = [ray.intersectObjects(shapes, false)[0]?.point, pit.pick(ray)?.point, road].filter(Boolean).sort((a, b) => a.distanceTo(camera.position) - b.distanceTo(camera.position))[0], far = controls.target.distanceTo(camera.position);
    return all && all.distanceTo(camera.position) < far * 2 ? all : ray.ray.at(far, new T.Vector3());
  }
  /** by: 1.3 is nearer, 1 / 1.3 further. x, y: where on the screen, else the car (or what was zoomed to). now: no gliding, for fingers. */
  function zoom(by, x, y, now = false) {
    if (!page || !homeAt || ready !== true) return;
    const [p, to] = aim || [camera.position.clone(), controls.target.clone()], far = p.distanceTo(to), most = homeAt[0].distanceTo(homeAt[1]);
    let next;
    if (by < 1) {   // back out, and towards the middle of the whole picture
      const d = Math.max(far, Math.min(far / by, most)), k = most - far < 0.01 ? 1 : (d - far) / (most - far), to2 = to.clone().lerp(homeAt[1], k);
      next = [p.clone().sub(to).setLength(d).add(to2), to2];
      if (k === 1) aimed = false;
    } else {
      const spot = x === undefined ? (aimed ? to.clone() : new T.Vector3()) : spotAt(x, y), go = (s) => p.clone().sub(spot).multiplyScalar(s).add(spot);
      const free = (s) => { for (let i = 1; i < 7; i++) if (tight(go(1 + ((s - 1) * i) / 6))) return false; return true; };
      let s = Math.min(1, Math.max(1 / by, 1.8 / p.distanceTo(spot)));
      if (!free(s)) { let a = s, b = 1; for (let i = 0; i < 12; i++) { const c = (a + b) / 2; if (free(c)) b = c; else a = c; } s = b; }
      if (s > 0.999) return;
      if (x !== undefined) aimed = true;
      next = [go(s), to.sub(spot).multiplyScalar(s).add(spot)];
    }
    before = glide = null; touched = true;
    if (now || still()) { camera.position.copy(next[0]); controls.target.copy(next[1]); aim = null; } else aim = next;
    draw();
  }

  let lazy = false, last = 0;   // lazy: only the rain moves, which needs no more than 30 pictures a second
  function frame(at) {
    asked = false;
    if (gone || paused) return;
    if (lazy && at - last < 31) return draw();
    last = at;
    if (ready !== true) return sky ? prepare() : undefined;
    if (!el.isConnected && wide) { if (++wide > 120) return dispose(); return draw(); }   // the page is being swapped; gone for good after two seconds
    wide = 1;
    const dt = Math.min(clock.getDelta(), 0.1), busy = [...known.values()].some((x) => x.action.isRunning());
    if (busy) mixer.update(dt);
    if (glide) {
      glide.t = Math.min(1, glide.t + dt * 2.2);
      const k = glide.t * glide.t * (3 - 2 * glide.t);
      camera.position.lerpVectors(glide.from[0], glide.to[0], k);
      controls.target.lerpVectors(glide.from[1], glide.to[1], k);
      if (glide.t === 1) glide = null;
    }
    if (aim) {
      const k = 1 - Math.exp(-dt * 12);
      camera.position.lerp(aim[0], k); controls.target.lerp(aim[1], k);
      if (camera.position.distanceTo(aim[0]) < 0.004) { camera.position.copy(aim[0]); controls.target.copy(aim[1]); aim = null; }
    }
    const moving = controls.update() || glide || aim;
    if (page && !glide && !aim) { if (!tight(camera.position)) good.copy(camera.position); else if (!tight(good)) { camera.position.copy(good); camera.lookAt(controls.target); } }   // turning stops at a wall
    const pour = world.step(dt, busy);
    renderer.render(scene, camera);
    if (page) { page.moved?.(); ease(dt); }
    lazy = !!page && !busy && !moving && pour === 'rain';
    if (busy || moving || pour) draw();
  }
  /** A slow computer gets fewer dots, a step at a time. Only pictures drawn one after another count. */
  let late = 0, steps = 0, count = 0;
  function ease(dt) {
    const row = renderer.info.render.frame === count + 1;
    count = renderer.info.render.frame;
    late = row && dt > 0.045 ? late + 1 : Math.max(0, late - 0.5);
    if (late < 8 || crawls) return;
    late = 0;
    if (steps > 2) return void (crawls = true);
    renderer.setPixelRatio(Math.min(devicePixelRatio, [1.25, 1, 0.75][steps++]));
    renderer.setSize(el.parentElement.clientWidth, el.parentElement.clientHeight, false);
  }
  function draw() { if (!asked && !gone) { asked = true; requestAnimationFrame(frame); } }
  const sizer = new ResizeObserver(() => {
    const w = el.parentElement?.clientWidth, h = el.parentElement?.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    const all = whole();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (pit) pit.layout(w, h);
    if (!touched || all) home(!!glide); else if (page) homeAt = placed();
    draw();
  });
  /** The whole car, or all of the subsystem that's alone. */
  function placed() {
    if (page) return pit.placed();
    const b = new T.Box3();
    if (alone) for (const s of shapesAlone()) b.union(restBox.get(s));
    const mid = alone ? b.getCenter(new T.Vector3()) : new T.Vector3(), wide2 = alone ? Math.max(b.getSize(new T.Vector3()).length(), size * (faint.size ? 0.42 : 0.08)) : size;
    const far = (wide2 / 2) / Math.sin((camera.fov * Math.PI) / 360) * (camera.aspect < 1 ? 1 / camera.aspect : 1) * (alone ? 1.08 : 0.92);
    return [new T.Vector3(1, alone ? 0.62 : 0.35, 1.15).normalize().multiplyScalar(far).add(mid), mid];
  }
  function home(slowly = false) {
    const to = placed();
    before = glide = aim = null; aimed = false; homeAt = to.map((q) => q.clone());
    if (slowly && !still()) glide = { t: 0, from: [camera.position.clone(), controls.target.clone()], to };
    else { camera.position.copy(to[0]); controls.target.copy(to[1]); }
    touched = false;
    draw();
  }

  const ray = new T.Raycaster(), at = new T.Vector2();
  const cast = () => ray.intersectObjects(shapes.filter((s) => s.visible && !cases.has(s) && !faint.has(s) && !thin.has(s) && of(partOf.get(s))), false)[0] || null;
  /** The shape there if only these were open, of the ones open now. */
  const castIn = (names) => {
    const was = [...known.values()].filter((x) => stack.includes(x.name)).map((x) => [x.action, x.action.time, names.includes(x.name) ? x.action.getClip().duration : 0]);
    const pose = (i) => { for (const w of was) w[0].time = w[i]; mixer.update(0); gltf.scene.updateMatrixWorld(true); };
    pose(2);
    const s = cast()?.object;
    pose(1);
    return s;
  };
  const waysAt = (s) => ((s && waysOf.get(s)) || []).filter((name) => !alone || own.has(name));
  /** What's there: its area, its own name, what covers it, and what should be open with the mouse there. */
  const hit = (e) => {
    const r = el.getBoundingClientRect();
    at.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(at, camera);
    const found = cast(), s = found?.object, whole = [...open].some((o) => known.get(o).whole);
    let keep = whole ? 0 : stack.length, shut = s;
    // One stays open while the mouse is on what it moved, or where it was before it moved.
    while (keep) {
      const name = stack[keep - 1];
      if (waysAt(s).includes(name)) break;
      shut = castIn(stack.slice(0, keep - 1));
      if (waysAt(shut).includes(name)) break;
      keep--;
    }
    const on = stack.slice(0, keep), next = waysAt(keep === stack.length ? s : shut).at(-1);
    const opens = whole ? [] : next && !on.includes(next) && !open.has(next) ? [...on, next] : on;
    const cover = next && !known.get(next).on ? hides(next, s || shut) : null, last = on.at(-1);
    // Where a cover came off still means what it covered, whatever shows through the opening.
    const gone2 = last && shut && !waysAt(s).includes(last) ? hides(last, shut) : null;
    const place = page && pit.pick(ray);
    if (place && !((found || ray.intersectObjects(shapes, false)[0])?.distance < place.distance)) return { area: place.area, part: '', cover: false, opens: on };
    const area = cover || gone2 || (s ? of(partOf.get(s)) : null);
    return { area, part: s && !cover && !gone2 ? labelOf(partOf.get(s)) : '', cover: !!cover, opens, spot: found?.point };
  };
  let overPart = '', down = null, checked = 0, peeks = true, later = 0, unseen = false;   // unseen: the mouse has moved since it was last looked at
  el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  el.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) { if (page && e.button) return void (down = null); const h = e.pointerType === 'mouse' && !unseen && over ? { area: over, part: overPart } : hit(e); onPick(h.area, h.part, e); } down = null; });
  el.addEventListener('pointercancel', () => { down = null; });
  if (page) {
    // two fingers zoom to the spot between them; that's never a tap, nor the page scrolling
    let span = 0;
    const pinch = (e) => {
      if (e.touches.length !== 2) { if (span) controls.enabled = true; span = 0; return; }
      if (e.cancelable) e.preventDefault();
      const [a, b] = e.touches, d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      controls.enabled = false; down = null;
      if (span && d) zoom(d / span, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, true);
      span = d;
    };
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) el.addEventListener(type, pinch, { passive: false });
    // Safari's own events for a pinch on a trackpad; the others send the wheel with Ctrl
    let scale = 1;
    el.addEventListener('gesturestart', (e) => { e.preventDefault(); scale = 1; });
    el.addEventListener('gesturechange', (e) => { e.preventDefault(); if (span) return; zoom(e.scale / scale, e.clientX, e.clientY, true); scale = e.scale; });
  }
  if (page) for (const type of ['pointerdown', 'pointermove']) el.addEventListener(type, wake);
  const see = (e) => {
    clearTimeout(later);
    if (gone || ready !== true) return;
    checked = performance.now();
    unseen = false;
    const at2 = hit(e);
    overPart = at2.part;
    if (peeks && !still()) point(at2.opens, e, at2.spot);
    if (at2.area !== over) { over = at2.area; el.style.cursor = over && !over.quiet ? 'pointer' : ''; paint(); }
    onHover(at2, e);
  };
  el.addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'touch') return;
    unseen = true;
    clearTimeout(later);
    const wait = 60 - (performance.now() - checked);
    if (wait > 0) later = setTimeout(see, wait, e); else see(e);
  });
  el.addEventListener('pointerleave', () => { clearTimeout(later); over = null; point([]); paint(); onHover(null); });
  controls.addEventListener('change', draw);
  controls.addEventListener('start', () => { touched = true; glide = before = aim = null; });
  sizer.observe(el);
  function dispose() {
    if (gone) return;
    gone = true;
    clearTimeout(rest); clearTimeout(later);
    sizer.disconnect(); controls.dispose(); pm.dispose();
    shapes.forEach((s) => s.geometry.dispose());
    [...tinted.values(), ...plain.values()].forEach((m) => m.dispose());
    world.dispose();
    if (pit) { pit.dispose(); rim.dispose(); }
    renderer.dispose(); renderer.forceContextLoss();
  }
  function present(area, part = '') {
    const one = (area && part && parts.find((p) => labelOf(p) === part)) || null, moved = one !== solo;
    solo = one;
    if (moved || area?.key !== alone?.key) { stack = []; waiting = ''; anchor = null; clearTimeout(rest); open.clear(); settle(); only(area); touched = false; home(true); } else only(area);
    chosen = over = listed = null;
    paint();
    return area;
  }
  return {
    el, get areas() { return list; },
    /** split: the keys of the subsystems picked by project. */
    group(split) { asked2 = split; ({ list, of } = areasOf(split)); chosen = list.find((a) => a.key === chosen?.key) || null; over = listed = null; paint(); },
    motions: [...known.keys()], move, isOpen: (name) => open.has(name),
    /** Whether resting the mouse on something opens it: the person's own choice. */
    set peeks(on) { peeks = on; if (!on) point([]); },
    /** A look from sky.js, or null for the plain light. */
    set sky(look) { sky = look; light(); },
    home: () => home(true), dispose, get gone() { return gone; },
    /** Stop drawing while the car is out of sight. */
    set paused(on) { paused = on; if (!on) draw(); },
    /** Show one subsystem or project by itself, its projects ready to pick. Without a key: the whole car. part: only that one of it. */
    isolate(key, root2 = '', part = '') {
      const sub = root2 || key;
      ({ list, of } = areasOf(new Set([...asked2, ...(sub ? [sub] : [])])));
      return present(list.find((a) => a.key === key) || null, part);
    },
    /** A whole division: these subsystems, each still picked on its own. */
    division(name, heads) {
      ({ list, of } = areasOf(asked2));
      const mine = list.filter((a) => heads.includes(a.path[0]) && a.path.length > 1);
      return present({ key: `d:${name}`, name, path: [name], parts: [...new Set(mine.flatMap((a) => a.parts))], of: '', whole: true });
    },
    /** What's in a box: [{ part, area }]. */
    inside(key) { const a = list.find((x) => x.key === key), ups = [...caseOf].filter(([p]) => a?.parts.includes(p)).map(([, up]) => up); return parts.filter((p) => of(p) && !a?.parts.includes(p) && ups.some((up) => under(p, up))).map((p) => ({ part: labelOf(p), area: of(p) })); },
    /** see: the rest turns to glass, for a part that's inside. */
    select(key, see = false) { through = see; chosen = list.find((a) => a.key === key) || null; paint(); },
    /** Show one from the list, through the rest, while its name is pointed at. */
    show(key) { const a = list.find((x) => x.key === key) || null; if (a !== listed) { listed = a; paint(); } },
    /** The same for several at once: a whole division. */
    showSome(keys) { const all = list.filter((a) => keys.includes(a.key)); listed = all.length ? { key: keys.join(), keys: all.map((a) => a.key), parts: all.flatMap((a) => a.parts) } : null; paint(); },
    /** In a page: the buildings across the track (pit.js), and which one of them is lit up. */
    places(list2) { const w = el.clientWidth, h = el.clientHeight; if (w && h) pit.layout(w, h); if (pit.places(list2) || !touched) home(); },
    markPlace(key) { if (pit.mark(key)) draw(); },
    board: (key) => pit.board(key, el.clientWidth, el.clientHeight),
    zoom, get whole() { return whole(); }, get lit() { return listed ? listed.keys || [listed.key] : []; }, get eye() { return [camera.position, controls.target].map((p) => p.toArray()); },
    /** Whether pointing at something opens it now. */
    get lifts() { return peeks && !still(); }, get lifted() { return [...stack]; },
    /** Look at what's under the mouse, for one that was there before the car. */
    see, wake,
    /** Whether the garages are there too. */
    get standing() { return !pit || pit.standing; },
    /** The whole picture as it is now, for showing first the next time; null while it's anything else. */
    async picture() {
      if (gone || paused || ready !== true || !whole() || listed || over || stack.length || open.size) return null;
      renderer.render(scene, camera);
      const k = Math.min(1, 1600 / el.width), c = document.createElement('canvas');
      c.width = Math.round(el.width * k); c.height = Math.round(el.height * k);
      c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
      return new Promise((ok) => { c.toBlob(ok, 'image/webp', 0.8); });
    },
    hide(key) { shapesOf(list.find((a) => a.key === key)).forEach((s) => hiddenOnes.add(s)); only(alone); draw(); },
    showAll() { hiddenOnes.clear(); only(alone); draw(); },
    watch() { const w = el.parentElement; if (w) { sizer.disconnect(); sizer.observe(w); } draw(); },
  };
}
