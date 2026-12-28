/**
 * The pit building across the track on Workbench's first page: a garage for each division of the car, and a small bay for each Space
 * that isn't in one. Nothing is loaded: pit-make.js puts the buildings up (beside the page, in
 * pit-worker.js), pit-things.js is what stands in them, pit-light.js where
 * their lamps reach, pit-look.js what it's all made of, pit-signs.js the names painted on the boards. The track, sky and weather are world.js; light() takes the
 * same look from sky.js.
 */
import { REACH } from './pit-make.js';
import { paintSign, planSigns } from './pit-signs.js';
import { PRINTS, pictures, spots, material, ROOMS } from './pit-look.js';

/** What's inside. Only decoration, guessed from what a division and its subsystems are called; anything else gets a workshop. */
const HINTS = [['inspection', /vdr|scrut|inspect|regulation|safety/i], ['printing', /print|build/i], ['bodywork', /aero|body|composite|structure|chassis/i], ['battery', /power|batter|motor|solar/i], ['screens', /electr|telemetry|firmware|software|strategy|data/i], ['workshop', /tool|dynamic|suspension|brake|steer|mechanic/i]];
export const kindOf = (name, inside = []) => HINTS.map(([kind, re]) => [kind, (re.test(name) ? 2.5 : 0) + inside.filter((n) => re.test(n)).length]).reduce((a, b) => (b[1] > a[1] ? b : a), ['workshop', 0])[0];

const BIG = { w: 6.2, h: 2.7, d: 5, top: 1.7 }, SMALL = { w: 3.3, h: 2.4, d: 3.4, top: 1.75 }, GAP = 1.3, FRONT = -7.4, SIGN = 0.1;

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
  let bays = [], made = '', listed = [], marked = '', pointed = '', shape = 'row', wide = 1000, plan = null, gone = false, bits = [], under = null, over = null;   // under, over: what the polished floors mirror, and the floors

  const ground = () => bays.filter((b) => !b.y), spread = () => (bays.length ? [ground()[0].x - ground()[0].s.w / 2 - 0.3, ground().at(-1).x + ground().at(-1).s.w / 2 + 0.3] : [-4, 4]);
  const planned = () => {
    const big = listed.filter((p) => !p.small).length, across = big * 6.5 + (shape === 'row' || !big ? (listed.length - big) * 4.1 : 0) + 0.6;
    return planSigns(listed, { perMetre: shape === 'tower' ? 1 : (wide * 0.84) / across, board: BIG.w - 0.2, least: BIG.top });   // .84: the far end, seen from the side. On a phone the subsystems are buttons
  };
  /** How the garages stand: side by side; in a squarer picture the small ones on the roof; on a phone two and two. Says whether that's new. */
  function layout(w, h) {
    const was = shape;
    wide = w; shape = w < 600 ? 'tower' : w / h < 1.9 ? 'roof' : 'row';
    if (!listed.length) return false;
    const next = planned();
    return (was !== shape || next.top !== plan.top || Math.abs(next.size - plan.size) > 0.005) && places(listed);
  }
  /**
   * The buildings, left to right: [{ key, name, kind, small, names: [{ key, name, quiet }] }]. They stand a moment later; until then what
   * stood there stays. Says whether they're new.
   */
  function places(list) {
    listed = list; plan = planned();
    const now = JSON.stringify([list.map(({ key, name, kind, small }) => [key, name, kind, small]), shape, plan.top]);
    if (now === made) { bays.forEach((b) => { b.known = null; b.p = list.find((p) => p.key === b.key); }); paint(true); return false; }
    made = now; marked = pointed = ''; u.marked.value = -1; bays = [];
    const big = list.filter((p) => !p.small), small = list.filter((p) => p.small), roof = shape !== 'row' && big.length ? small : [], down = roof.length ? big : list;
    const floors = shape === 'tower' && big.length > 2 ? Array.from({ length: Math.ceil(down.length / 2) }, (_, i) => down.slice(i * 2, i * 2 + 2)).reverse() : [down];
    const fresh = new T.Group(), stand = [];
    let y = 0;
    const put = (these, gap) => {
      if (!these.length) return;
      let at = 0;
      const xs = these.map((p, i) => { const s = p.small ? SMALL : BIG; if (i) at += gap(p); const x = at + s.w / 2; at += s.w; return x; });
      these.slice(0, ROOMS - stand.length).forEach((p, i) => {
        const s = { ...(p.small ? SMALL : { ...BIG, top: plan.top }), small: !!p.small }, g = new T.Group(), all = new T.Mesh(new T.BoxGeometry(s.w, s.h + s.top, s.d), nothing), x = xs[i] - at / 2;
        all.position.set(0, (s.h + s.top) / 2, -s.d / 2); g.add(all); g.position.set(x, y, FRONT); fresh.add(g);
        bays.push({ key: p.key, p, small: p.small, x, y, s, g, n: stand.length, all, spots: [], area: { key: p.key, name: p.name, path: [p.name], parts: [], of: '', place: true } });
        stand.push({ kind: p.kind, small: !!p.small, x, y, s, last: !y && i === these.length - 1 });
      });
      y += Math.max(...these.map((p) => (p.small ? SMALL.h + SMALL.top : BIG.h + plan.top))) + 0.16;
    };
    for (const f of floors) put(f, (p) => (p.small ? GAP * 0.6 : 0.3));
    put(roof, () => 0.4);
    const mine = { now, bays, new: [], fresh, stand };
    if (!list.length) { swap(mine); return true; }
    for (const b of bays) sign(b, mine.new);
    paint(true);
    const [a, b] = spread(), coarse = phone || wide < 600;
    work({ stand, a, b, coarse, prints: PRINTS }).then((d) => { if (!gone && made === now) raise(d, coarse, mine); else mine.new.forEach((x) => x.dispose()); })
      .catch(() => { if (made === now) { made = ''; bays = []; } });   // without buildings there's still the car, and the list
    return true;
  }
  /** The new buildings in, the old ones out. */
  function swap(mine) {
    row.clear();
    bits.splice(0).forEach((x) => x.dispose());
    bits = mine.new; under = mine.under || null; over = mine.over || null;
    row.add(...mine.fresh.children, ...(mine.all ? [mine.all] : []));
    for (let i = 0; i < ROOMS; i++) { const q = mine.stand[i]; if (q) { u.rooms.value[i].set(q.x, q.y, q.s.w - 0.26, q.s.h); u.deeps.value[i].set(q.s.d, q.s.h - 0.28); } else u.rooms.value[i].set(0, 0, 0, 0); }
    if (mine.lit) { u.lit.value = mine.lit; u.span.value = mine.span; }
    shine();
    draw();
  }
  function raise(d, coarse, mine) {
    const all2 = new T.Object3D(), [a, b] = spread();   // not a Group: those are the bays, by which world.js throws their shade
    mine.span = [a + 0.2, b - 0.2, Math.max(...ground().map((q) => q.s.h + q.s.top)) + 0.15];
    const lit = new T.DataTexture(d.lit.data, d.lit.W, d.lit.H); Object.assign(lit, { magFilter: T.LinearFilter, minFilter: T.LinearFilter, needsUpdate: true });
    Object.assign(mine, { lit, all: all2 }); mine.new.push(lit, ...bays.map((q) => q.all.geometry));
    const parts = Object.entries({ position: [d.pos, 3], normal: [d.nor, 3, true], tint: [d.tint, 4, true], surf: [d.surf, 4], bake: [d.light, 4, true], pic: [d.uv, 2] }).map(([name, q]) => [name, new T.BufferAttribute(...q)]);
    const piece = (index, material, order) => { const g = new T.BufferGeometry(); for (const q of parts) g.setAttribute(...q); g.setIndex(new T.BufferAttribute(index, 1)); const m = new T.Mesh(g, material); m.position.z = FRONT; m.receiveShadow = true; m.renderOrder = order; m.frustumCulled = false; if (order < 5) m.onBeforeRender = (r, s, cam) => g.setDrawRange(0, cam.position.y < floor ? 0 : Infinity); mine.new.push(g); all2.add(m); return m; };
    // the floors are polished: what stands on them is drawn once more upside down, and the floor over it lets some of that through
    mine.under = coarse ? null : piece(d.mirrored, all, 3);
    if (mine.under) mine.under.scale.y = -1;
    mine.over = piece(d.floors, all, 4);
    piece(d.rest, all, 5);
    const past = new T.Mesh(new T.PlaneGeometry(d.to - d.from, REACH - 3), spill), uv = past.geometry.attributes.uv;
    for (let i = 0; i < 4; i++) uv.setXY(i, uv.getX(i) ? d.past[2] : d.past[0], uv.getY(i) ? d.past[3] : d.past[1]);
    past.rotation.x = -Math.PI / 2; past.position.set((d.from + d.to) / 2, 0.02, FRONT + (3 + REACH) / 2); past.renderOrder = 61;
    mine.new.push(past.geometry); all2.add(past);
    const stand = () => { if (gone || made !== mine.now) return mine.new.forEach((x) => x.dispose()); swap(mine); };
    renderer.compileAsync(all2, camera, root.parent).then(stand, stand);
  }

  /** A board's names, on a sheet just in front of it. */
  function sign(b, mine) {
    const w = b.s.w - 0.2, h = b.s.top - 0.5, map = new T.CanvasTexture(document.createElement('canvas')), m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
    Object.assign(map, { colorSpace: T.SRGBColorSpace, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()) });
    m.position.set(0, b.s.h + 0.25 + h / 2, SIGN); m.renderOrder = 6;
    b.g.add(m); b.map = map; b.w = w; b.h = h;
    mine.push(map, m.geometry, m.material);
  }
  /** Paint the boards whose names changed, or all. */
  function paint(all) {
    for (const b of bays) {
      const on = b.p.names?.some((n) => n.key === pointed) ? pointed : '';
      if (!all && b.on === on) continue;
      b.on = on;
      b.spots = paintSign(b.p, { w: b.w, h: b.h, size: plan.size, on, canvas: b.map.image }).spots;
      b.map.needsUpdate = true;
    }
  }
  // painted again once the site's own letters are there
  document.fonts?.load?.('800 40px Inter').then(() => document.fonts.load('600 40px Inter')).then(() => { if (!gone && bays.length && !layoutAgain()) { paint(true); draw(); } }).catch(() => {});
  const layoutAgain = () => { const next = planned(); return next.top !== plan.top && places(listed); };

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

  /** Where the camera stands and what it looks at: the car with every garage behind it. */
  function placed() {
    const pts = [], add = (xs, ys, z) => { for (const x of xs) for (const y of ys) pts.push(new T.Vector3(x, floor + y, z)); };
    const look = new T.Vector3(...(shape === 'row' ? [0.13, 0.12, 1] : [0.12, 0.2, 1])).normalize(), to = new T.Vector3(0, floor + 2, bays.length ? FRONT * 0.6 : 0);
    add([-reach.x / 2, reach.x / 2], [0, reach.y], reach.z / 2);
    if (bays.length) add(spread(), [0, Math.max(...bays.map((b) => b.y + b.s.h + b.s.top + 0.3))], FRONT);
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
    /** Light a garage up, and one name on its board. Says whether anything changed. */
    mark(key = '', name = '') {
      if (key === marked && name === pointed) return false;
      marked = key; pointed = name;
      u.marked.value = bays.find((b) => b.key === key)?.n ?? -1;
      paint();
      return true;
    },
    /** What the pointer is on: { area, distance }, or null. On a name of a board, area is that subsystem's; bay: the garage's key. */
    pick(ray) {
      const f = ray.intersectObjects(bays.map((b) => b.all), false)[0], b = f && bays.find((x) => x.all === f.object);
      if (!b) return null;
      const { origin: o, direction: d } = ray.ray, t = (FRONT + SIGN - o.z) / d.z, x = o.x + d.x * t - b.x, y = b.s.h + 0.25 + b.h - (o.y + d.y * t - floor - b.y);
      const n = b.spots.find((q) => Math.abs(x - q.x) <= q.w / 2 + 0.06 && Math.abs(y - q.y) <= q.h / 2);
      return { area: n ? ((b.known ||= {})[n.key] ||= { ...b.area, key: n.key, name: n.name, quiet: !!n.quiet, bay: b.key }) : b.area, distance: f.distance };
    },
    /** Whether the subsystems' names are on the boards, not only the divisions'. */
    get named() { return !!plan?.size; },
    /** For the tests: where a garage's board, or one name on it, is on a page this big. */
    spot(key, name, w, h) {
      const b = bays.find((q) => q.key === key), q = name ? b?.spots.find((n) => n.name === name) : { x: 0, y: 0.3, h: plan.size };
      if (!q) return null;
      const at = (dy) => v.set(b.x + q.x, floor + b.y + b.s.h + 0.25 + b.h - q.y + dy, FRONT + SIGN).project(camera), y = ((1 - at(0).y) / 2) * h, x = ((v.x + 1) / 2) * w;
      return { x, y, high: Math.abs(((at(plan.size / 2).y - at(-plan.size / 2).y) / 2) * h) };
    },
    dispose() { gone = true; [...bits, ...waste].forEach((x) => x.dispose()); renderer.renderLists.dispose(); },
  };
}
