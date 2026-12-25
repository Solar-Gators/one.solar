/**
 * The car in 3D (PLM Vault): turn it, open it up, click an assembly. Loaded only when someone opens the Model view. The page
 * around it is vault.js; what counts as one assembly is ../../vault/areas.js. It draws only when something moves.
 */
import { findAreas, labelOf } from '../../vault/areas.js';

const CDN = 'https://cdn.jsdelivr.net/npm/three@0.180.0';
let lib = null;
const library = () => (lib ||= Promise.all([import(`${CDN}/+esm`), import(`${CDN}/examples/jsm/loaders/GLTFLoader.js/+esm`), import(`${CDN}/examples/jsm/controls/OrbitControls.js/+esm`), import(`${CDN}/examples/jsm/environments/RoomEnvironment.js/+esm`)])
  .then(([T, a, b, c]) => ({ T, GLTFLoader: a.GLTFLoader, OrbitControls: b.OrbitControls, RoomEnvironment: c.RoomEnvironment }))
  .catch((err) => { lib = null; throw err; }));

/** onPick(area or null, with a mouse), onHover({ area, part, cover } or null, event). Returns { el, areas, motions, select, show, hide, showAll, move, home, dispose }. */
export async function openModel(blob, { onPick, onHover }) {
  const [{ T, GLTFLoader, OrbitControls, RoomEnvironment }, bytes] = await Promise.all([library(), blob.arrayBuffer()]);
  const gltf = await new GLTFLoader().parseAsync(bytes, '');
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  const el = renderer.domElement;
  el.className = 'vault-canvas';
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'The car in 3D. Its assemblies are also in the list beside it.');

  const scene = new T.Scene(), pm = new T.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  const sun = new T.DirectionalLight(0xffffff, 1.4);
  sun.position.set(4, 8, 5);
  const root = new T.Group();
  root.add(gltf.scene);
  scene.add(root, sun);
  const box = new T.Box3().setFromObject(gltf.scene), size = box.getSize(new T.Vector3()).length() || 1;
  gltf.scene.position.sub(box.getCenter(new T.Vector3()));
  const camera = new T.PerspectiveCamera(35, 1, size / 200, size * 20);
  const controls = new OrbitControls(camera, el);
  controls.enableDamping = true;
  controls.maxDistance = size * 4;
  controls.minDistance = size / 20;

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
  let { list, of } = findAreas(parts, top);
  const shapesOf = (a) => { const mine = new Set(a?.parts); return shapes.filter((s) => mine.has(partOf.get(s))); };

  let chosen = null, listed = null, alone = null, asked2 = new Set(), over = null, through = false, touched = false, gone = false, asked = false, wide = 1;
  const hiddenOnes = new Set();
  gltf.scene.updateMatrixWorld(true);   // the boxes are measured where the centred car stands
  const restBox = new Map(shapes.map((s) => [s, new T.Box3().setFromObject(s)]));
  const plain = new Map(shapes.map((s) => [s, s.material]));
  const tinted = new Map();
  const tint = (m, k, color) => { const key = `${m.uuid}${k}`; if (!tinted.has(key)) { const c = m.clone(); c.emissive?.set(color); c.emissiveIntensity = k === 'on' ? 0.55 : 0.22; if (k === 'ghost') Object.assign(c, { transparent: true, opacity: 0.07, depthWrite: false, emissiveIntensity: 0 }); tinted.set(key, c); } return tinted.get(key); };
  function paint() {
    const main = listed === alone ? chosen : listed || chosen, glass = (listed !== alone && listed) || (through && chosen);
    const on = new Set(shapesOf(main)), near = new Set(shapesOf(over));
    for (const s of shapes) s.material = on.has(s) ? tint(plain.get(s), 'on', 0xf26b1d) : near.has(s) ? tint(plain.get(s), 'over', 0x78a9ff) : glass ? tint(plain.get(s), 'ghost', 0) : plain.get(s);
    draw();
  }

  const clock = new T.Clock(), mixer = new T.AnimationMixer(gltf.scene);
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const known = new Map((gltf.animations || []).map((clip) => [clip.name, { name: clip.name, action: mixer.clipAction(clip), turns: clip.tracks.some((k) => k.name.endsWith('.quaternion')), nodes: new Set(clip.tracks.map((k) => gltf.scene.getObjectByName(k.name.slice(0, k.name.lastIndexOf('.')))).filter(Boolean)) }]));
  // One that moves what several others move (the exploded view) opens on its own, and never by pointing at something.
  const meets = (a, b) => a !== b && [...a.nodes].some((n) => b.nodes.has(n));
  for (const x of known.values()) x.whole = [...known.values()].filter((y) => meets(x, y)).length > 2;
  const inside = (n, up) => { for (let x = n; x; x = x.parent) if (x === up) return true; return false; };
  const wideOf = (nodes) => { const s = new T.Box3(); for (const n of nodes) s.expandByObject(n); const v = s.getSize(new T.Vector3()); return v.x * v.z; };
  // A skin (the solar panels on the top body) slides, and covers most of the thing that swings open under it: pointing at it opens what's under it.
  for (const x of known.values()) {
    const on = x.whole ? null : [...known.values()].find((y) => y !== x && !y.whole && [...x.nodes].every((n) => [...y.nodes].some((u) => n !== u && inside(n, u))));
    x.skin = !!on?.turns && !x.turns && wideOf(x.nodes) > wideOf(on.nodes) / 2;
  }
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
    const other = [...x.nodes].find((n) => !inside(s, n)), its = shapes.find((q) => other && inside(q, other));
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
  function only(area) {
    alone = area;
    const mine = new Set(shapesOf(area));
    own = new Set([...known.values()].filter((x) => !x.whole && [...x.nodes].every((n) => shapes.every((s) => !inside(s, n) || mine.has(s)))).map((x) => x.name));
    for (const s of shapes) s.visible = (!area || mine.has(s)) && !hiddenOnes.has(s);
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
    if (still()) return;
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

  // The sky: painted behind the car, with its light, the car's lamps, the panels' glow and rain. A subsystem alone has the plain light.
  // The file says which shapes react by their material's name: "Lamp ..." and "Solar cells ...".
  let sky = null, skyNow = null, wet = null, falling = 0;
  const floor = -box.getSize(new T.Vector3()).y / 2, effects = new T.Group(), lampBits = [], groundBits = [];
  const soft = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), r = x.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, '#fff'); r.addColorStop(0.35, '#ffffff70'); r.addColorStop(1, '#fff0'); x.fillStyle = r; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); })();
  const pool = (color, w, d, x, z, more) => { const m = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ map: soft, color, transparent: true, depthWrite: false, ...more })); m.rotation.x = -Math.PI / 2; m.position.set(x, floor - 0.002, z); m.renderOrder = -1; effects.add(m); return m; };
  const span = box.getSize(new T.Vector3()), shade = pool(0x000000, span.x * 1.25, span.z * 1.7, 0, 0, {});
  const named = (re) => [...new Set(shapes.map((s) => s.material))].filter((m) => re.test(m.name));
  const lampMats = named(/^Lamp /), cellMats = named(/^Solar cells/), own0 = new Map([...lampMats, ...cellMats].map((m) => [m, [m.emissive.clone(), m.emissiveIntensity]]));
  for (const s of shapes.filter((x) => lampMats.includes(x.material))) {   // a glow on each lamp, and its light on the ground
    const p = s.geometry.attributes.position, v = new T.Vector3();
    for (const side of [-1, 1]) {
      const b = new T.Box3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(s.matrixWorld); if (v.z * side >= 0) b.expandByPoint(v); }
      if (b.isEmpty()) continue;
      const mid = b.getCenter(new T.Vector3()), out = Math.sign(mid.x) || 1, long = b.getSize(new T.Vector3()).z, front = /white/i.test(s.material.name);
      if (/amber/i.test(s.material.name)) continue;
      const halo = new T.Sprite(new T.SpriteMaterial({ map: soft, color: s.material.color, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
      halo.scale.set(Math.max(0.3, long * 1.7), front ? 0.34 : 0.22, 1);
      halo.position.copy(s.worldToLocal(mid.clone().setX(mid.x + out * 0.05)));   // it moves with the lamp
      const k = s.getWorldScale(new T.Vector3());
      halo.scale.divide(k);
      s.add(halo); lampBits.push(halo);
      if (Math.abs(mid.x) > span.x * 0.35) groundBits.push(pool(s.material.color, front ? 3 : 1.3, front ? 1.5 : 1, mid.x + out * (front ? 1.35 : 0.5), mid.z, { blending: T.AdditiveBlending, opacity: front ? 0.55 : 0.3 }));
    }
  }
  scene.add(effects);
  function rainfall() {   // two boxes of drops, one above the other, that fall and start again
    const n = 900, w = size * 1.5, h = size * 0.9, a = [];
    for (let i = 0; i < n; i++) { const x = (Math.random() - 0.5) * w, y = floor + Math.random() * h, z = (Math.random() - 0.5) * w; for (const up of [0, h]) a.push(x, y + up, z, x + 0.012, y + up + 0.13, z); }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(a, 3));
    const m = new T.LineSegments(g, new T.LineBasicMaterial({ color: 0xdcecf7, transparent: true, opacity: 0.42, depthWrite: false }));
    m.userData.h = h;
    m.frustumCulled = false;
    return m;
  }
  function light() {
    const l = (skyNow = alone ? null : sky);
    scene.environmentIntensity = l ? l.around : 1;
    sun.intensity = l ? Math.max(1.9 * l.light, l.sun.up < 0 ? 0.3 * l.dark : 0) : 1.4;
    sun.color.set(!l || l.light > 0.02 ? 0xffffff : 0x9db8ff);
    if (l?.light > 0.02) sun.color.lerp(new T.Color(0xff9a4d), l.warm);
    if (l && l.sun.up > -3) { const u = Math.max(l.sun.up, 4) * Math.PI / 180, r = l.sun.round * Math.PI / 180; sun.position.set(Math.sin(r) * Math.cos(u), Math.sin(u), Math.cos(r) * Math.cos(u)).multiplyScalar(10); } else sun.position.set(4, 8, 5);
    for (const [m, [c, k]] of own0) { m.emissive.copy(c); m.emissiveIntensity = k; }
    if (l) for (const m of cellMats) { m.emissive.set(0x2a7dff); m.emissiveIntensity = 0.38 * l.glow; }
    if (l?.lamps) for (const m of lampMats) if (!/amber/i.test(m.name)) { m.emissive.copy(m.color); m.emissiveIntensity = 2.2; }
    for (const b of lampBits) { b.visible = !!l?.lamps; b.material.opacity = l ? 0.35 + 0.6 * l.dark : 0; }
    effects.visible = !!l;
    shade.material.opacity = l ? 0.3 + 0.3 * l.light : 0;
    for (const b of groundBits) { b.visible = !!l?.lamps; b.scale.setScalar(0.6 + 0.4 * (l?.dark || 0)); b.material.opacity = 0.5 * (l?.dark || 0); }
    if (l?.rain && !wet) { wet = rainfall(); effects.add(wet); }
    if (wet) wet.visible = !!l?.rain;
    paper = '';
    draw();
  }
  let paper = '';
  /** The painted sky; the horizon follows the camera a little, so some sky always shows. */
  function backdrop() {
    let to = 'none';
    if (skyNow) {
      const up = Math.asin(Math.min(1, Math.max(-1, (camera.position.y - controls.target.y) / (camera.position.distanceTo(controls.target) || 1))));
      const h = Math.round(Math.min(78, Math.max(14, 50 - up * 52))), [a, b, c, d] = skyNow.colors;
      to = `linear-gradient(${a}, ${b} ${h}%, ${c} ${h + 1}%, ${d})`;
    }
    if (to !== paper) { paper = to; el.style.background = to; }
  }

  function frame() {
    asked = false;
    if (gone) return;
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
    const moving = controls.update() || glide;
    backdrop();
    const pour = wet?.visible && !still();
    if (pour) { falling = (falling + dt * 5.5) % wet.userData.h; wet.position.y = -falling; }
    renderer.render(scene, camera);
    if (busy || moving || pour) draw();
  }
  function draw() { if (!asked && !gone) { asked = true; requestAnimationFrame(frame); } }
  const sizer = new ResizeObserver(() => {
    const w = el.parentElement?.clientWidth, h = el.parentElement?.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!touched) home(!!glide);
    draw();
  });
  /** The whole car, or all of the subsystem that's alone. */
  function placed() {
    const b = new T.Box3();
    if (alone) for (const s of shapesOf(alone)) b.union(restBox.get(s));
    const mid = alone ? b.getCenter(new T.Vector3()) : new T.Vector3(), wide2 = alone ? Math.max(b.getSize(new T.Vector3()).length(), size * 0.08) : size;
    const far = (wide2 / 2) / Math.sin((camera.fov * Math.PI) / 360) * (camera.aspect < 1 ? 1 / camera.aspect : 1) * (alone ? 1.08 : 0.92);
    return [new T.Vector3(1, 0.62, 1.15).normalize().multiplyScalar(far).add(mid), mid];
  }
  function home(slowly = false) {
    const to = placed();
    before = glide = null;
    if (slowly && !still()) glide = { t: 0, from: [camera.position.clone(), controls.target.clone()], to };
    else { camera.position.copy(to[0]); controls.target.copy(to[1]); }
    touched = false;
    draw();
  }

  const ray = new T.Raycaster(), at = new T.Vector2();
  const cast = () => ray.intersectObjects(shapes.filter((s) => s.visible), false)[0] || null;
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
    const area = cover || gone2 || (s ? of(partOf.get(s)) : null);
    return { area, part: s && !cover && !gone2 ? labelOf(partOf.get(s)) : '', cover: !!cover, opens, spot: found?.point };
  };
  let down = null, checked = 0, peeks = true;
  el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  el.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) onPick(e.pointerType === 'mouse' ? over : hit(e).area); down = null; });
  el.addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'touch' || performance.now() - checked < 60) return;
    checked = performance.now();
    const at2 = hit(e);
    if (peeks && !still()) point(at2.opens, e, at2.spot);
    if (at2.area !== over) { over = at2.area; el.style.cursor = over ? 'pointer' : ''; paint(); }
    onHover(at2, e);
  });
  el.addEventListener('pointerleave', () => { over = null; point([]); paint(); onHover(null); });
  controls.addEventListener('change', draw);
  controls.addEventListener('start', () => { touched = true; glide = before = null; });
  sizer.observe(el);
  function dispose() {
    if (gone) return;
    gone = true;
    clearTimeout(rest);
    sizer.disconnect(); controls.dispose(); pm.dispose();
    shapes.forEach((s) => s.geometry.dispose());
    [...tinted.values(), ...plain.values()].forEach((m) => m.dispose());
    effects.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    lampBits.forEach((b) => b.material.dispose());
    soft.dispose();
    renderer.dispose(); renderer.forceContextLoss();
  }
  return {
    el, get areas() { return list; },
    /** split: the keys of the subsystems picked by project. */
    group(split) { asked2 = split; ({ list, of } = findAreas(parts, top, split)); chosen = list.find((a) => a.key === chosen?.key) || null; over = listed = null; paint(); },
    motions: [...known.keys()], move, isOpen: (name) => open.has(name),
    /** Whether resting the mouse on something opens it: the person's own choice. */
    set peeks(on) { peeks = on; if (!on) point([]); },
    /** A look from vault/sky.js, or null for the plain light. */
    set sky(look) { sky = look; light(); },
    home: () => home(true), dispose, get gone() { return gone; },
    /** Show one subsystem or project by itself, its projects ready to pick. Without a key: the whole car. */
    isolate(key, root2 = '') {
      const sub = root2 || key;
      ({ list, of } = findAreas(parts, top, new Set([...asked2, ...(sub ? [sub] : [])])));
      const area = list.find((a) => a.key === key) || null;
      if (area?.key !== alone?.key) { stack = []; waiting = ''; anchor = null; clearTimeout(rest); open.clear(); settle(); only(area); touched = false; home(true); } else only(area);
      chosen = over = listed = null;
      paint();
      return area;
    },
    /** see: the rest turns to glass, for a part that's inside. */
    select(key, see = false) { through = see; chosen = list.find((a) => a.key === key) || null; paint(); },
    /** Show one from the list, through the rest, while its name is pointed at. */
    show(key) { const a = list.find((x) => x.key === key) || null; if (a !== listed) { listed = a; paint(); } },
    hide(key) { shapesOf(list.find((a) => a.key === key)).forEach((s) => hiddenOnes.add(s)); only(alone); draw(); },
    showAll() { hiddenOnes.clear(); only(alone); draw(); },
    watch() { const w = el.parentElement; if (w) { sizer.disconnect(); sizer.observe(w); } draw(); },
  };
}
