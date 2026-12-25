/**
 * The car in 3D (PLM Vault): turn it, open it up, click an assembly. Loaded only when someone opens the Model view. The page
 * around it is vault.js; what counts as one assembly is ../../vault/areas.js. It draws only when something moves.
 */
import { findAreas } from '../../vault/areas.js';

const CDN = 'https://cdn.jsdelivr.net/npm/three@0.180.0';
let lib = null;
const library = () => (lib ||= Promise.all([import(`${CDN}/+esm`), import(`${CDN}/examples/jsm/loaders/GLTFLoader.js/+esm`), import(`${CDN}/examples/jsm/controls/OrbitControls.js/+esm`), import(`${CDN}/examples/jsm/environments/RoomEnvironment.js/+esm`)])
  .then(([T, a, b, c]) => ({ T, GLTFLoader: a.GLTFLoader, OrbitControls: b.OrbitControls, RoomEnvironment: c.RoomEnvironment }))
  .catch((err) => { lib = null; throw err; }));

/** onPick(area or null, twice), onHover(area or null). Returns { el, areas, motions, select, hide, showAll, move, home, dispose }. */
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
  const { list, of } = findAreas([...new Set(partOf.values())], top);
  const shapesOf = new Map(list.map((a) => [a, shapes.filter((s) => of(partOf.get(s)) === a)]));

  let chosen = null, over = null, through = false, touched = false, gone = false, asked = false, wide = 1;
  const plain = new Map(shapes.map((s) => [s, s.material]));
  const tinted = new Map();
  const tint = (m, k, color) => { const key = `${m.uuid}${k}`; if (!tinted.has(key)) { const c = m.clone(); c.emissive?.set(color); c.emissiveIntensity = k === 'on' ? 0.55 : 0.22; if (k === 'ghost') Object.assign(c, { transparent: true, opacity: 0.07, depthWrite: false, emissiveIntensity: 0 }); tinted.set(key, c); } return tinted.get(key); };
  function paint() {
    for (const [a, list2] of shapesOf) for (const s of list2) s.material = a === chosen ? tint(plain.get(s), 'on', 0xf26b1d) : a === over ? tint(plain.get(s), 'over', 0x78a9ff) : through && chosen ? tint(plain.get(s), 'ghost', 0) : plain.get(s);
    draw();
  }

  const clock = new T.Clock(), mixer = new T.AnimationMixer(gltf.scene);
  const motions = new Map((gltf.animations || []).map((c) => [c.name, mixer.clipAction(c)]));
  let running = null, before = null;
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** One motion at a time: the last one goes back first. '' closes everything. */
  function move(name) {
    const next = motions.get(name) || null;
    if (next === running) return;
    before?.stop();
    before = running;
    if (before) Object.assign(before, { paused: false, timeScale: still() ? -1e6 : -2.5 });
    running = next;
    if (next) { next.reset(); next.setLoop(T.LoopOnce, 1); next.clampWhenFinished = true; next.timeScale = still() ? 1e6 : 1; next.play(); }
    clock.getDelta();
    draw();
  }
  mixer.addEventListener('finished', ({ action }) => { if (action === before) { action.stop(); before = null; } });

  function frame() {
    asked = false;
    if (gone) return;
    if (!el.isConnected && wide) { if (++wide > 120) return dispose(); return draw(); }   // the page is being swapped; gone for good after two seconds
    wide = 1;
    const dt = Math.min(clock.getDelta(), 0.1), busy = [running, before].some((a) => a && a.isRunning());
    if (busy) mixer.update(dt);
    const moving = controls.update();
    renderer.render(scene, camera);
    if (busy || moving) draw();
  }
  function draw() { if (!asked && !gone) { asked = true; requestAnimationFrame(frame); } }
  const sizer = new ResizeObserver(() => {
    const w = el.parentElement?.clientWidth, h = el.parentElement?.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!touched) home();
    draw();
  });
  function home() {
    const far = (size / 2) / Math.sin((camera.fov * Math.PI) / 360) * (camera.aspect < 1 ? 1 / camera.aspect : 1) * 0.92;
    camera.position.set(1, 0.62, 1.15).normalize().multiplyScalar(far);
    controls.target.set(0, 0, 0);
    touched = false;
    draw();
  }

  const ray = new T.Raycaster(), at = new T.Vector2();
  const hit = (e) => {
    const r = el.getBoundingClientRect();
    at.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(at, camera);
    const found = ray.intersectObjects(shapes.filter((s) => s.visible), false)[0];
    return found ? of(partOf.get(found.object)) : null;
  };
  let down = null, checked = 0;
  el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  el.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) onPick(hit(e), false); down = null; });
  el.addEventListener('dblclick', (e) => onPick(hit(e), true));
  el.addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'touch' || performance.now() - checked < 60) return;
    checked = performance.now();
    const a = hit(e);
    if (a !== over) { over = a; el.style.cursor = a ? 'pointer' : ''; paint(); }
    onHover(a, e);
  });
  el.addEventListener('pointerleave', () => { over = null; paint(); onHover(null); });
  controls.addEventListener('change', draw);
  controls.addEventListener('start', () => { touched = true; });
  sizer.observe(el);
  function dispose() {
    if (gone) return;
    gone = true;
    sizer.disconnect(); controls.dispose(); pm.dispose();
    shapes.forEach((s) => s.geometry.dispose());
    [...tinted.values(), ...plain.values()].forEach((m) => m.dispose());
    renderer.dispose(); renderer.forceContextLoss();
  }
  return {
    el, areas: list, motions: [...motions.keys()], move, home, dispose, get gone() { return gone; },
    /** see: the rest turns to glass, for a part that's inside. */
    select(key, see = false) { through = see; chosen = list.find((a) => a.key === key) || null; paint(); },
    hide(key) { shapesOf.get(list.find((a) => a.key === key))?.forEach((s) => { s.visible = false; }); draw(); },
    showAll() { shapes.forEach((s) => { s.visible = true; }); draw(); },
    watch() { const w = el.parentElement; if (w) { sizer.disconnect(); sizer.observe(w); } draw(); },
  };
}
