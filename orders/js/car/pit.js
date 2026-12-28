/**
 * The pit building across the track on Workbench's first page: a garage for each division of the car, and a small bay for each Space
 * that isn't in one. Nothing is loaded: pit-make.js puts the buildings up (beside the page, in
 * pit-worker.js), pit-things.js is what stands in them, pit-light.js where
 * their lamps reach, pit-look.js what it's all made of. The names over the doors are ordinary text laid on the boards by the page (views/projects/car.js): board() says where. The track, sky and weather are world.js; light() takes the
 * same look from sky.js.
 */
import { REACH } from './pit-make.js';
import { PRINTS, pictures, spots, material, ROOMS } from './pit-look.js';

/** What's inside. Only decoration, guessed from what a division and its subsystems are called; anything else gets a workshop. */
const HINTS = [['inspection', /vdr|scrut|inspect|regulation|safety/i], ['printing', /print|build/i], ['bodywork', /aero|body|composite|structure|chassis/i], ['battery', /power|batter|motor|solar/i], ['screens', /electr|telemetry|firmware|software|strategy|data/i], ['workshop', /tool|dynamic|suspension|brake|steer|mechanic/i]];
export const kindOf = (name, inside = []) => HINTS.map(([kind, re]) => [kind, (re.test(name) ? 2.5 : 0) + inside.filter((n) => re.test(n)).length]).reduce((a, b) => (b[1] > a[1] ? b : a), ['workshop', 0])[0];

const BIG = { w: 6.2, h: 2.7, d: 5, top: 3.1 }, SMALL = { w: 3.3, h: 2.4, d: 3.4, top: 1.2 }, GAP = 1.3, FRONT = -7.4;

/** Work the buildings out in a worker; where there can't be one, here. */
const work = (asked) => new Promise((ok, no) => {
  const here = () => import('./pit-make.js').then((m) => ok(m.make(asked))).catch(no);
  try {
    const w = new Worker(new URL('./pit-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { w.terminate(); ok(e.data); };
    w.onerror = () => { w.terminate(); here(); };
    w.postMessage(asked);
  } catch { here(); }
});

/** floor: the height of the road. reach: the car's width, height and length. plain: for a slow computer. draw: asked for once the buildings stand. */
export function makePit({ T, renderer, root, camera, floor, reach, plain = false, draw = () => {} }) {
  const row = new T.Group(), waste = [], keep = (x) => { waste.push(x); return x; };
  row.position.y = floor;
  root.parent.add(row);
  const phone = plain || matchMedia('(pointer: coarse), (max-width: 760px)').matches, num = (value) => ({ value });
  const u = {
    prints: num(keep(pictures(T, Math.min(8, renderer.capabilities.getMaxAnisotropy())))), spotsMap: num(keep(spots(T))), lit: num(null), lampCol: num(new T.Vector3(1, 1, 1)), wetNow: num(0), lowSun: num(0), duskNow: num(0), darkNow: num(0), marked: num(-1), mirrorOn: num(phone ? 0 : 1),
    span: num([-4, 4, 5]), rooms: num(Array.from({ length: ROOMS }, () => new T.Vector4())), deeps: num(Array.from({ length: ROOMS }, () => new T.Vector2(1, 1))),
  };
  const all = keep(material(T, u)), polished = keep(material(T, u, true)), nothing = keep(new T.MeshBasicMaterial({ visible: false }));
  // the light from the doors where it falls on the road, past the concrete
  const spill = keep(new T.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, blending: T.AdditiveBlending, vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec2 at; uniform sampler2D lit; uniform vec3 lampCol; uniform float darkNow; void main() { float k = texture2D(lit, at).r; gl_FragColor = vec4(lampCol * k * k * 3. * .13 * darkNow, 1.);\n#include <colorspace_fragment>\n}' }));
  let bays = [], made = '', listed = [], marked = '', narrow = false, up = false, gone = false, bits = [], under = null, over = null;   // under, over: what the polished floors mirror, and the floors

  const ground = () => bays.filter((b) => !b.y), spread = () => (bays.length ? [ground()[0].x - ground()[0].s.w / 2 - 0.3, ground().at(-1).x + ground().at(-1).s.w / 2 + 0.3] : [-4, 4]);
  /** The buildings, left to right: [{ key, name, kind, small }]. They stand, with their boards, a moment later. */
  function places(list) {
    const now = JSON.stringify([list, narrow]);
    if (now === made) return false;
    made = now; marked = ''; listed = list; u.marked.value = -1;
    row.clear(); bays = []; under = over = null; up = false;
    bits.splice(0).forEach((g) => g.dispose());
    if (!list.length) return true;
    // on a phone the small bays stand on the roof, as a second floor, so the others stay large enough to read
    const big = list.filter((p) => !p.small), over2 = narrow && big.length ? list.filter((p) => p.small) : [], down = over2.length ? big : list;
    let at = 0;
    const xs = down.map((p, i) => { const s = p.small ? SMALL : BIG; if (i) at += (p.small ? GAP * 0.6 : 0.3); const x = at + s.w / 2; at += s.w; return x; });
    const stand = [...down.map((p, i) => [p, xs[i] - at / 2, 0]), ...over2.map((p, i) => [p, (i - (over2.length - 1) / 2) * (SMALL.w + 0.4), BIG.h + BIG.top + 0.16])].slice(0, ROOMS).map(([{ key, name, kind, small }, x, y], n) => {
      const s = { ...(small ? SMALL : BIG), small: !!small }, g = new T.Group(), all = new T.Mesh(new T.BoxGeometry(s.w, s.h + s.top, s.d), nothing);
      all.position.set(0, (s.h + s.top) / 2, -s.d / 2); g.add(all); g.position.set(x, y, FRONT); row.add(g); bits.push(all.geometry);
      bays.push({ key, small, x, y, s, g, n, all, area: { key, name, path: [name], parts: [], of: '', place: true } });
      u.rooms.value[n].set(x, y, s.w - 0.26, s.h); u.deeps.value[n].set(s.d, s.h - 0.28);
      return { kind, small: !!small, x, y, s, last: n === down.length - 1 };
    });
    for (let i = stand.length; i < ROOMS; i++) u.rooms.value[i].set(0, 0, 0, 0);
    const [a, b] = spread(), coarse = narrow || phone;
    u.span.value = [a + 0.2, b - 0.2, Math.max(...ground().map((q) => q.s.h + q.s.top)) + 0.15];
    work({ stand, a, b, coarse, prints: PRINTS }).then((d) => { if (!gone && made === now) raise(d, coarse); }).catch(() => { up = !gone && made === now; draw(); });   // without buildings the names still stand there
    return true;
  }
  function raise(d, coarse) {
    const mine = made, all2 = new T.Object3D();   // not a Group: those are the bays, by which world.js throws their shade
    const lit = new T.DataTexture(d.lit.data, d.lit.W, d.lit.H); Object.assign(lit, { magFilter: T.LinearFilter, minFilter: T.LinearFilter, needsUpdate: true });
    u.lit.value = lit; bits.push(lit);
    const parts = Object.entries({ position: [d.pos, 3], normal: [d.nor, 3, true], tint: [d.tint, 4, true], surf: [d.surf, 4], bake: [d.light, 4, true], pic: [d.uv, 2] }).map(([name, q]) => [name, new T.BufferAttribute(...q)]);
    const piece = (index, material, order) => { const g = new T.BufferGeometry(); for (const q of parts) g.setAttribute(...q); g.setIndex(new T.BufferAttribute(index, 1)); const m = new T.Mesh(g, material); m.position.z = FRONT; m.receiveShadow = true; m.renderOrder = order; m.frustumCulled = false; if (order < 5) m.onBeforeRender = (r, s, cam) => g.setDrawRange(0, cam.position.y < floor ? 0 : Infinity); bits.push(g); all2.add(m); return m; };
    // the floors are polished: what stands on them is drawn once more upside down, and the floor over it lets some of that through
    under = coarse ? null : piece(d.mirrored, all, 3);
    if (under) under.scale.y = -1;
    over = piece(d.floors, all, 4);
    shine();
    piece(d.rest, all, 5);
    const past = new T.Mesh(new T.PlaneGeometry(d.to - d.from, REACH - 3), spill), uv = past.geometry.attributes.uv;
    for (let i = 0; i < 4; i++) uv.setXY(i, uv.getX(i) ? d.past[2] : d.past[0], uv.getY(i) ? d.past[3] : d.past[1]);
    past.rotation.x = -Math.PI / 2; past.position.set((d.from + d.to) / 2, 0.02, FRONT + (3 + REACH) / 2); past.renderOrder = 61;
    bits.push(past.geometry); all2.add(past);
    const stand = () => { if (gone || made !== mine) return; row.add(all2); up = true; draw(); };
    renderer.compileAsync(all2, camera, root.parent).then(stand, stand);
  }

  /** In rain the road is a mirror already, and that's enough work: the floors only shine then. */
  const shine = () => { const on = !!under && u.wetNow.value < 0.3; u.mirrorOn.value = on ? 1 : 0; if (under) under.visible = on; if (over) over.material = on ? polished : all; };

  /** l: a look from sky.js, or null. The walls and the paving take the world's own light; this sets the lamps, which are on all day. */
  function light(l) {
    const ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, up = l?.sun?.up ?? 40, clear = 1 - (l?.deck || 0);
    const dark = l ? Math.max(l.dark || 0, 1 - (l.day ?? 1)) : 0, dull = l ? 1 - (l.light ?? 1) : 0, k = 0.76 + 0.08 * dull + (0.92 - 0.08 * dull) * dark;
    u.darkNow.value = dark; u.wetNow.value = l?.wet || 0; u.duskNow.value = l ? ease(1, -4, up) * clear : 0; u.lowSun.value = l ? Math.max(l.warm || 0, up < 0 ? 0.9 : 0) * clear : 0;
    u.lampCol.value.set(1, 0.955 - 0.055 * dark, 0.89 - 0.16 * dark).multiplyScalar(k);
    shine();
  }

  const layout = (width) => { const was = narrow; narrow = width < 560; if (was !== narrow && made) places(listed); };
  /** Where the camera stands and what it looks at: the car with every garage behind it, or one garage (near) up close. */
  function placed(near) {
    const one = near && bays.find((b) => b.key === near), pts = [];
    const add = (xs, ys, z) => { for (const x of xs) for (const y of ys) pts.push(new T.Vector3(x, floor + y, z)); };
    const look = new T.Vector3(...(one ? [0.1, 0.1, 1] : narrow ? [0.12, 0.2, 1] : [0.13, 0.12, 1])).normalize(), to = new T.Vector3();
    if (one) { const h = one.s.h + one.s.top; add([one.x - one.s.w / 2, one.x + one.s.w / 2], [one.y, one.y + h], FRONT); to.set(one.x, floor + one.y + h / 2, FRONT); } else {
      add([-reach.x / 2, reach.x / 2], [0, reach.y], reach.z / 2);
      if (bays.length) add(spread(), [0, Math.max(...bays.map((b) => b.y + b.s.h + b.s.top + 0.3))], FRONT);
      to.set(0, floor + 2, bays.length ? FRONT * 0.6 : 0);
    }
    const eye = camera.clone(), v = new T.Vector3();
    Object.assign(eye, { near: 0.1, far: 1000 });
    eye.updateProjectionMatrix();
    const ends = (far) => {
      eye.position.copy(to).addScaledVector(look, far);
      eye.lookAt(to);
      eye.updateMatrixWorld();
      const p = pts.map((q) => v.copy(q).project(eye).clone());
      if (p.some((q) => q.z > 1)) return null;
      return [Math.min(...p.map((q) => q.x)), Math.max(...p.map((q) => q.x)), Math.min(...p.map((q) => q.y)), Math.max(...p.map((q) => q.y))];
    };
    let far = 10;
    for (let round = 0; round < 5; round++) {
      let a = 1, b = 120;
      for (let i = 0; i < 18; i++) { far = (a + b) / 2; const e = ends(far); if (e && e[1] - e[0] < 1.96 && e[3] - e[2] < 1.86) b = far; else a = far; }
      far = b;
      const e = ends(far), k = far * Math.tan((camera.fov * Math.PI) / 360);
      to.x += ((e[0] + e[1]) / 2) * k * camera.aspect;
      to.y += ((e[2] + e[3]) / 2) * k;
    }
    // never under the road
    const from = to.clone().addScaledVector(look, far);
    from.y = Math.max(from.y, floor + 0.5);
    return [from, to];
  }

  const v = new T.Vector3();
  return {
    places, light, layout, placed,
    /** Light one up. Says whether anything changed. */
    mark(key) {
      if ((key || '') === marked) return false;
      marked = key || '';
      u.marked.value = bays.find((b) => b.key === marked)?.n ?? -1;
      return true;
    },
    /** What the pointer is on: { area, distance }, or null. */
    pick(ray) { const f = ray.intersectObjects(bays.map((b) => b.all), false)[0]; return f ? { area: bays.find((b) => b.all === f.object).area, distance: f.distance } : null; },
    /** Where a garage's board is on a page this big: { x (its middle), y (its foot), w, h }, or null while it's out of sight. */
    board(key, w, h) {
      const b = bays.find((q) => q.key === key);
      if (!b || !up) return null;
      const at = (x, y) => { v.set(b.x + x, floor + b.y + y, FRONT + 0.07).project(camera); return v.z > 1 ? null : [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]; };
      const half = b.s.w / 2 - 0.05, foot = b.s.h + 0.2, p = [at(-half, foot), at(half, foot), at(0, foot), at(0, b.s.h + b.s.top - 0.2)];
      return p.some((q) => !q) ? null : { x: p[2][0], y: p[2][1], w: Math.abs(p[1][0] - p[0][0]), h: p[2][1] - p[3][1] };
    },
    dispose() { gone = true; [...bits, ...waste].forEach((x) => x.dispose()); renderer.renderLists.dispose(); },
  };
}
