/**
 * The pit building across the track on Workbench's first page: a garage for each division of the car, and a small bay for each Space
 * that isn't in one. Nothing is loaded: pit-make.js puts the buildings up (beside the page, in
 * pit-worker.js), pit-things.js is what stands in them, pit-light.js where
 * their lamps reach, pit-look.js what it's all made of, pit-signs.js the names painted on the boards. The track, sky and weather are world.js; light() takes the
 * same look from sky.js.
 */
import { PAVE, REACH } from './pit-make.js';
import { boardOf, fitName, paintSign } from './pit-signs.js';
import { PRINTS, pictures, spots, material, ROOMS } from './pit-look.js';

/** What's inside. Only decoration, guessed from what a division and its subsystems are called; anything else gets a workshop. */
const HINTS = [['inspection', /vdr|scrut|inspect|regulation|safety/i], ['printing', /print|build/i], ['bodywork', /aero|body|composite|structure|chassis/i], ['battery', /power|batter|motor|solar/i], ['screens', /electr|telemetry|firmware|software|strategy|data/i], ['workshop', /tool|dynamic|suspension|brake|steer|mechanic/i]];
export const kindOf = (name, inside = []) => HINTS.map(([kind, re]) => [kind, (re.test(name) ? 2.5 : 0) + inside.filter((n) => re.test(n)).length]).reduce((a, b) => (b[1] > a[1] ? b : a), ['workshop', 0])[0];

const BIG = { w: 6.2, h: 2.7, d: 5 }, SMALL = { w: 3.3, h: 2.4, d: 3.4 }, SLIM = { ...SMALL, w: 3.2 }, GAP = 1.3, FRONT = -4.4 - PAVE, SIGN = 0.1;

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
  let standing = false;   // the buildings asked for last are in the picture
  let bays = [], made = '', listed = [], marked = '', shape = 'row', gone = false, bits = [], under = null, over = null;   // under, over: what the polished floors mirror, and the floors

  const ground = () => bays.filter((b) => !b.y), spread = () => (bays.length ? [ground()[0].x - ground()[0].s.w / 2 - 0.3, ground().at(-1).x + ground().at(-1).s.w / 2 + 0.3] : [-4, 4]);
  /** How the garages stand: side by side; in a squarer picture the small ones on the roof; on a phone two and two. Says whether that's new. */
  function layout(w, h) {
    const was = shape;
    shape = w < 600 ? 'slim' : w / h < 1.35 ? 'tower' : w / h < 2.4 ? 'roof' : 'row';
    return was !== shape && !!listed.length && places(listed);
  }
  /**
   * The buildings, left to right: [{ key, name, kind, small }]. They stand a moment later; until then what
   * stood there stays. Says whether they're new.
   */
  function places(list) {
    listed = list;
    const now = JSON.stringify([list.map(({ key, name, kind, small }) => [key, name, kind, small]), shape]);
    if (now === made) return false;
    made = now; standing = false; marked = ''; u.marked.value = -1; bays = [];
    const big = list.filter((p) => !p.small), small = list.filter((p) => p.small), tower = shape === 'slim' || shape === 'tower', roof = shape !== 'row' && big.length ? small : [], down = roof.length ? big : list;
    const floors = tower && big.length > 2 ? Array.from({ length: Math.ceil(down.length / 2) }, (_, i) => down.slice(i * 2, i * 2 + 2)).reverse() : [down];
    // the small ones may not hang over the ends of the roof they're on: they stand wall to wall if that's enough, else in rows too
    const under2 = floors.at(-1).length * (BIG.w + 0.3), tight = roof.length * (SMALL.w + 0.4) > under2 + 0.3, most = Math.max(1, Math.floor((under2 + 0.2) / SLIM.w));
    const roofs = Array.from({ length: Math.ceil(roof.length / most) }, (_, i) => roof.slice(i * most, i * most + most)).reverse();
    const fresh = new T.Group(), stand = [], slim = shape === 'slim', sizeOf = (p) => (p.small ? (tight ? SLIM : SMALL) : BIG);
    let y = 0;
    const put = (these, gap) => {
      if (!these.length) return;
      let at = 0;
      const xs = these.map((p, i) => { const s = sizeOf(p); if (i) at += gap(p); const x = at + s.w / 2; at += s.w; return x; });
      these.slice(0, ROOMS - stand.length).forEach((p, i) => {
        const board = boardOf(p.small, slim, tight), s = { ...sizeOf(p), close: tight && p.small, top: board.top, board, small: !!p.small }, g = new T.Group(), all = new T.Mesh(new T.BoxGeometry(s.w, s.h + s.top, s.d), nothing), x = xs[i] - at / 2;
        all.position.set(0, (s.h + s.top) / 2, -s.d / 2); g.add(all); g.position.set(x, y, FRONT); fresh.add(g);
        bays.push({ key: p.key, p, small: p.small, x, y, s, g, n: stand.length, all, area: { key: p.key, name: p.name, path: [p.name], parts: [], of: '', place: true } });
        stand.push({ kind: p.kind, small: !!p.small, x, y, s, last: !y && i === these.length - 1 });
      });
      y += Math.max(...these.map((p) => (p.small ? SMALL.h : BIG.h) + boardOf(p.small, slim).top)) + 0.16;
    };
    for (const f of floors) put(f, (p) => (p.small ? GAP * 0.6 : 0.3));
    for (const f of roofs) put(f, () => (tight ? 0 : 0.4));
    const mine = { now, bays, new: [], fresh, stand };
    if (!list.length) { swap(mine); return true; }
    for (const b of bays) sign(b, mine.new);
    const [a, b] = spread(), coarse = phone || slim;
    work({ stand, a, b, coarse, prints: PRINTS }).then((d) => { if (!gone && made === now) raise(d, coarse, mine); else mine.new.forEach((x) => x.dispose()); })
      .catch(() => { if (made === now) { made = ''; bays = []; standing = true; } });   // without buildings there's still the car, and the list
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
    standing = true;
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
    const past = new T.Mesh(new T.PlaneGeometry(d.to - d.from, REACH - PAVE), spill), uv = past.geometry.attributes.uv;
    for (let i = 0; i < 4; i++) uv.setXY(i, uv.getX(i) ? d.past[2] : d.past[0], uv.getY(i) ? d.past[3] : d.past[1]);
    past.rotation.x = -Math.PI / 2; past.position.set((d.from + d.to) / 2, 0.02, FRONT + (PAVE + REACH) / 2); past.renderOrder = 61;
    mine.new.push(past.geometry); all2.add(past);
    const stand = () => { if (gone || made !== mine.now) return mine.new.forEach((x) => x.dispose()); swap(mine); };
    renderer.compileAsync(all2, camera, root.parent).then(stand, stand);
  }

  /** A board's name, on a sheet just in front of it. */
  function sign(b, mine) {
    const { w, h } = b.s.board, map = new T.CanvasTexture(paintSign(b.area.name, b.s.board)), m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
    m.material.onBeforeCompile = keen;
    Object.assign(map, { colorSpace: T.SRGBColorSpace, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()) });
    m.position.set(0, middle(b), SIGN); m.renderOrder = 6;
    b.g.add(m); b.map = map;
    mine.push(map, m.geometry, m.material);
  }
  /** The letters keep a sharp edge however close someone zooms. */
  const keen = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.a = clamp((diffuseColor.a - .5) / max(fwidth(diffuseColor.a), .004) + .5, 0., 1.);'); };
  const middle = (b) => b.s.h + 0.14 + (b.s.top - 0.14) / 2;
  // painted again once the site's own letters are there
  document.fonts?.load?.('800 40px Inter').then(() => { if (gone || !bays.length) return; for (const b of bays) { paintSign(b.area.name, b.s.board, b.map.image); b.map.needsUpdate = true; } draw(); }).catch(() => {});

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

  /**
   * Where the camera stands and what it looks at; it sets how wide the camera sees too. The car is the main thing: a set part of the
   * picture's width, low in it, with the garages standing back behind it, all of them in the picture and none of their signs covered.
   */
  function placed() {
    const [a, b] = bays.length ? spread() : [-6, 6], aspect = camera.aspect, tower = shape === 'slim' || shape === 'tower';
    const [car, all] = { slim: [0.72, 0.9], tower: [0.6, 0.66], roof: [0.52, 0.68], row: [0.42, 0.8] }[shape];
    const near = reach.x / car, wide = Math.max((b - a) / all, near * 1.2), front = reach.z / 2;   // metres across the picture, at the car's side and at the doors
    const d = front + (front - FRONT) / (wide / near - 1), high = (tower ? 1.2 : 1) + 0.2 * d, top = bays.length ? Math.max(...bays.map((q) => q.y + q.s.h + q.s.top)) + 0.3 : 5;
    const up = Math.atan((top - high) / (d - FRONT)), down = Math.atan(-high / (d - front)), LOW = 0.78, HIGH = 0.93;
    let half = near / 2 / (d - front) / aspect, tilt = 0;
    for (let i = 0; i < 60; i++, half *= 1.02) {   // half: how far up and down it sees, as a tangent; more, if the building doesn't fit
      let lo = -0.7, hi = 0.7;
      const spare = () => HIGH - Math.tan(up - tilt) / half;
      for (let k = 0; k < 20; k++) { tilt = (lo + hi) / 2; if (Math.tan(down - tilt) / half < -LOW + 0.12 * Math.max(0, spare())) hi = tilt; else lo = tilt; }
      if (spare() >= 0) break;
    }
    camera.fov = (360 / Math.PI) * Math.atan(half);
    camera.updateProjectionMatrix();
    const side = tower ? 0.04 : 0.08, x = (-FRONT / 2) * side;   // a little from the right, with the car and the garages either side of the middle
    return [new T.Vector3(x + side * d, floor + high, d), new T.Vector3(x, floor + high + d * Math.tan(tilt), 0)];
  }

  const v = new T.Vector3();
  return {
    places, light, layout, placed,
    /** Light a garage up. Says whether anything changed. */
    mark(key = '') {
      if (key === marked) return false;
      marked = key;
      u.marked.value = bays.find((b) => b.key === key)?.n ?? -1;
      return true;
    },
    /** What the pointer is on: { area, distance, point }, or null. */
    pick(ray) { const f = ray.intersectObjects(bays.map((b) => b.all), false)[0]; return f ? { area: bays.find((b) => b.all === f.object).area, distance: f.distance, point: f.point } : null; },
    /** Where a garage's board is on a page this big: { x (its middle), top, bottom, w, letters (how high) }, or null behind the camera. */
    board(key, w, h) {
      const b = bays.find((q) => q.key === key);
      if (!b) return null;
      const { board } = b.s, at = (x, y) => { v.set(b.x + x, floor + b.y + middle(b) + y, FRONT + SIGN).project(camera); return v.z > 1 ? null : [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]; };
      const p = [at(-board.w / 2, 0), at(board.w / 2, 0), at(0, board.h / 2), at(0, -board.h / 2)];
      return p.some((q) => !q) ? null : { x: p[2][0], top: p[2][1], bottom: p[3][1], w: p[1][0] - p[0][0], letters: ((p[3][1] - p[2][1]) / board.h) * fitName(b.area.name, board).size };
    },
    get standing() { return standing; },
    /** Where the camera may not be: in or right in front of the garages. */
    front: FRONT,
    dispose() { gone = true; [...bits, ...waste].forEach((x) => x.dispose()); renderer.renderLists.dispose(); },
  };
}
