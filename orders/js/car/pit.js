/**
 * The pit building across the track on Workbench's first page: a garage for each division of the car, and a small bay for each Space
 * that isn't in one. Drawn from simple shapes, so there is nothing to load. The names over the doors are ordinary text laid on the
 * boards by the page (views/projects/car.js): board() says where. The track, sky and weather are world.js; light() takes the same
 * look from sky.js, and the garages have their own lamps when it's dark.
 */

/** What's inside. Only decoration, guessed from what a division and its subsystems are called; anything else gets a workshop. */
const HINTS = [['inspection', /vdr|scrut|inspect|regulation|safety/i], ['printing', /print|build/i], ['bodywork', /aero|body|composite|structure|chassis/i], ['battery', /power|batter|motor|solar/i], ['screens', /electr|telemetry|firmware|software|strategy|data/i], ['workshop', /tool|dynamic|suspension|brake|steer|mechanic/i]];
export const kindOf = (name, inside = []) => HINTS.map(([kind, re]) => [kind, (re.test(name) ? 2.5 : 0) + inside.filter((n) => re.test(n)).length]).reduce((a, b) => (b[1] > a[1] ? b : a), ['workshop', 0])[0];

const C = { wall: '#dfe4e8', inside: '#c9d1d9', floor: '#8d969e', dark: '#24364d', steel: '#9aa6b2', orange: '#f26b1d', blue: '#24559c', white: '#f4f6f7', black: '#23272c', green: '#1f7a4d', gold: '#d9a531', navy: '#14294a', carbon: '#3a4048', glass: '#5f7f9f' };
const BIG = { w: 6.2, h: 2.7, d: 5, top: 2.4 }, SMALL = { w: 3.3, h: 2.4, d: 3.4, top: 1.2 }, GAP = 1.3, FRONT = -7.4;

/** Drawn 4 m wide (a small bay is 3 m), on y = 0, facing +z, its back at z = -4. p: { box, tube, screen }. */
const KINDS = {
  // the height gate a car drives under, its ramps, and the checklist
  inspection(p) {
    for (const x of [-1.25, 0.45]) p.box(0.1, 1.75, 0.1, x, 0, -1, C.orange);
    p.box(1.8, 0.1, 0.1, -0.4, 1.75, -1, C.orange);
    for (const x of [-0.85, 0.05]) { p.box(0.3, 0.16, 2, x, 0, -1.3, C.dark); p.box(0.3, 0.08, 0.5, x, 0, -0.1, C.gold); }
    p.box(0.8, 1.15, 0.05, 1.12, 0.75, -1.1, C.white);
    for (const x of [0.82, 1.42]) p.box(0.05, 0.75, 0.05, x, 0, -1.1, C.steel);
    for (let i = 0; i < 4; i++) { p.box(0.12, 0.12, 0.03, 0.88, 1.65 - i * 0.24, -1.07, C.green); p.box([0.42, 0.34, 0.45, 0.3][i], 0.05, 0.03, 1.24, 1.68 - i * 0.24, -1.07, C.steel); }
  },
  // a printer at work, and its spools
  printing(p) {
    p.box(1.4, 0.75, 0.9, -0.6, 0, -1.6, C.dark);
    for (const x of [-1.2, 0]) p.box(0.07, 1.15, 0.07, x, 0.75, -1.7, C.steel);
    p.box(1.27, 0.08, 0.08, -0.6, 1.9, -1.7, C.steel); p.box(1.2, 0.07, 0.07, -0.6, 1.45, -1.62, C.steel);
    p.box(0.2, 0.24, 0.16, -0.5, 1.3, -1.55, C.orange); p.box(0.9, 0.04, 0.7, -0.6, 0.8, -1.5, C.steel); p.tube(0.2, 0.24, 0.3, -0.55, 0.84, -1.5, C.blue);
    p.box(1.3, 1.5, 0.05, 0.85, 0.6, -2.4, C.blue);
    [C.orange, C.green, C.white, C.gold].forEach((c, i) => p.tube(0.22, 0.22, 0.14, 0.55 + (i % 2) * 0.6, 1.7 - Math.floor(i / 2) * 0.6, -2.28, c, true));
  },
  // half of the body on stands beside its mould
  bodywork(p) {
    for (const x of [-1.5, 0.5]) for (const z of [-1.5, -2.5]) p.box(0.08, 0.75, 0.08, x, 0, z, C.steel);
    [[2.7, 0.14, 1.35, 0.75], [2.5, 0.13, 1.2, 0.89], [2.1, 0.11, 1, 1.02], [1.5, 0.09, 0.75, 1.13]].forEach(([w, h, d, y], i) => p.box(w, h, d, -0.5, y, -2, i ? C.white : C.blue));
    p.tube(0.32, 0.42, 0.16, -0.2, 1.2, -2, C.dark);
    p.box(1, 1.7, 0.12, 1.55, 0.1, -3.2, C.carbon); p.box(0.8, 1.5, 0.06, 1.55, 0.2, -3.12, C.black);
    [C.carbon, C.carbon, C.gold].forEach((c, i) => p.tube(0.12, 0.12, 1.1, 1.2 + i * 0.32, 0, -1.6, c));
    p.box(2.2, 0.08, 0.4, -0.8, 1.9, -3.7, C.steel); [C.orange, C.white, C.blue, C.gold, C.white].forEach((c, i) => p.box(0.28, 0.3, 0.28, -1.6 + i * 0.42, 1.98, -3.7, c));
  },
  // cell modules on an insulated bench, a tester, and a motor on its stand
  battery(p) {
    p.box(2.4, 0.1, 1, -0.7, 0.85, -2.4, C.orange); for (const x of [-1.8, 0.4]) p.box(0.12, 0.85, 0.8, x, 0, -2.4, C.dark);
    for (let i = 0; i < 5; i++) { p.box(0.34, 0.3, 0.6, -1.6 + i * 0.42, 0.95, -2.35, i % 2 ? C.dark : C.blue); for (const k of [-0.09, 0.09]) p.tube(0.045, 0.045, 0.07, -1.6 + i * 0.42 + k, 1.25, -2.2, C.gold); }
    p.box(2.4, 0.9, 0.06, -0.7, 1.5, -3.8, C.dark); p.screen(0.8, 0.5, -1.2, 1.95, -3.7, C.green); p.screen(0.8, 0.5, -0.2, 1.95, -3.7, C.glass);
    p.box(0.8, 0.6, 0.7, 1.35, 0, -1.9, C.dark); p.tube(0.46, 0.46, 0.34, 1.35, 1.05, -1.9, C.steel, true); p.tube(0.36, 0.36, 0.38, 1.35, 1.05, -1.88, C.orange, true); p.tube(0.1, 0.1, 0.5, 1.35, 1.05, -1.85, C.black, true);
    p.box(0.7, 1.7, 0.5, 1.4, 0, -3.6, C.white); p.box(0.5, 0.3, 0.04, 1.4, 1.25, -3.34, C.green);
  },
  // a desk of screens, and a circuit board on a test stand
  screens(p) {
    p.box(2.8, 0.08, 0.8, -0.5, 0.8, -2.4, C.white); for (const x of [-1.8, 0.8]) p.box(0.08, 0.8, 0.7, x, 0, -2.4, C.dark);
    [C.glass, C.green, C.glass].forEach((c, i) => { p.box(0.86, 0.56, 0.05, -1.4 + i * 0.9, 1.05, -2.62, C.black); p.screen(0.78, 0.48, -1.4 + i * 0.9, 1.33, -2.58, c); p.box(0.1, 0.18, 0.1, -1.4 + i * 0.9, 0.88, -2.62, C.black); });
    p.box(3, 0.95, 0.06, -0.5, 1.75, -3.85, C.black); p.screen(2.86, 0.82, -0.5, 2.22, -3.8, C.blue);
    for (const x of [-1.4, 0.2]) { p.box(0.5, 0.08, 0.5, x, 0.45, -1.5, C.dark); p.box(0.5, 0.5, 0.07, x, 0.55, -1.25, C.dark); p.tube(0.04, 0.04, 0.45, x, 0, -1.5, C.steel); }
    p.box(0.7, 0.9, 0.6, 1.5, 0, -1.8, C.dark); p.box(0.8, 0.62, 0.04, 1.5, 1, -1.8, C.green);
    [[1.3, 1.1, C.black], [1.65, 1.15, C.gold], [1.6, 1.42, C.steel], [1.3, 1.42, C.orange]].forEach(([x, y, c]) => p.box(0.16, 0.12, 0.05, x, y, -1.76, c));
    p.box(0.7, 1.9, 0.6, 1.55, 0, -3.6, C.black); for (let i = 0; i < 6; i++) p.box(0.5, 0.05, 0.03, 1.55, 0.4 + i * 0.24, -3.28, i % 2 ? C.green : C.steel);
  },
  // a tool wall, a red chest, a wheel and an axle on stands
  workshop(p) {
    p.box(3.4, 1.15, 0.06, -0.1, 1.2, -3.85, C.blue);
    [0.55, 0.45, 0.6, 0.4, 0.5, 0.6, 0.45].forEach((h, i) => { p.box(0.06, h, 0.05, -1.5 + i * 0.32, 2.1 - h, -3.79, C.white); p.box(0.17, 0.12, 0.06, -1.5 + i * 0.32, 2.1, -3.79, i % 3 ? C.white : C.orange); });
    p.box(3.4, 0.1, 0.8, -0.1, 0.85, -3.4, C.steel); for (const x of [-1.7, 1.5]) p.box(0.1, 0.85, 0.7, x, 0, -3.4, C.dark);
    p.box(0.9, 1.05, 0.6, 1.4, 0, -1.9, C.orange); for (let i = 0; i < 4; i++) p.box(0.7, 0.03, 0.03, 1.4, 0.2 + i * 0.22, -1.59, C.white);
    p.box(2, 0.07, 0.07, -0.7, 0.72, -1.9, C.steel); for (const x of [-1.3, -0.1]) p.tube(0.05, 0.2, 0.7, x, 0, -1.9, C.dark);
    for (const x of [-1.75, 0.35]) { p.tube(0.36, 0.36, 0.14, x, 0.75, -1.9, C.black, true); p.tube(0.24, 0.24, 0.18, x, 0.75, -1.89, C.steel, true); }
  },
};

/** floor: the height of the road. reach: the car's width, height and length. */
export function makePit({ T, renderer, root, camera, floor, reach }) {
  const row = new T.Group(), waste = [], keep = (x) => { waste.push(x); return x; };
  row.position.y = floor;
  root.parent.add(row);
  const shell = keep(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })), lit = keep(shell.clone());
  lit.emissive.set(0xf26b1d); lit.emissiveIntensity = 0.3;
  const inner = keep(new T.MeshBasicMaterial({ vertexColors: true })), screens = keep(new T.MeshBasicMaterial({ vertexColors: true })), lamps = keep(new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
  const paving = keep(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })), nothing = keep(new T.MeshBasicMaterial({ visible: false }));
  const glow = keep((() => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, '#fff'); g.addColorStop(0.35, '#ffffff66'); g.addColorStop(1, '#fff0'); x.fillStyle = g; x.beginPath(); x.moveTo(8, 0); x.lineTo(56, 0); x.lineTo(64, 64); x.lineTo(0, 64); x.fill(); return new T.CanvasTexture(c); })());
  const spill = keep(new T.MeshBasicMaterial({ map: glow, color: 0xffe3b8, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }));
  let bays = [], made = '', listed = [], marked = '', narrow = false, bits = [];

  /** Many simple shapes as one, their colours in the corners. shade(normal, x, y, z): how light a corner is. */
  function gather() {
    const list = [];
    const put = (g, c, x, y, z) => list.push([g.translate(x, y, z).toNonIndexed(), new T.Color(c)]);
    return {
      box: (w, h, d, x, y, z, c) => put(new T.BoxGeometry(w, h, d), c, x, y + h / 2, z),
      /** on: lying, its end to the front. */
      tube: (r1, r2, h, x, y, z, c, on) => { const t = new T.CylinderGeometry(r1, r2, h, 20); if (on) t.rotateX(Math.PI / 2); put(t, c, x, on ? y : y + h / 2, z); },
      face: (w, h, x, y, z, c, flat) => { const t = new T.PlaneGeometry(w, h); if (flat) t.rotateX(-Math.PI / 2); put(t, c, x, y, z); },
      mesh(material, shade) {
        const n = list.reduce((k, [g]) => k + g.attributes.position.count, 0), out = [0, 1, 2].map(() => new Float32Array(n * 3)), g = new T.BufferGeometry();
        let i = 0;
        for (const [s, c] of list) {
          const p = s.attributes.position, q = s.attributes.normal;
          for (let k = 0; k < p.count; k++, i++) {
            const by = shade ? shade(q.getX(k), q.getY(k), q.getZ(k), p.getX(k), p.getY(k), p.getZ(k)) : 1;
            out[0].set([p.getX(k), p.getY(k), p.getZ(k)], i * 3); out[1].set([q.getX(k), q.getY(k), q.getZ(k)], i * 3); out[2].set([c.r * by, c.g * by, c.b * by], i * 3);
          }
          s.dispose();
        }
        ['position', 'normal', 'color'].forEach((name, k) => g.setAttribute(name, new T.BufferAttribute(out[k], 3)));
        bits.push(g);
        return new T.Mesh(g, material);
      },
    };
  }

  function bay({ key, name, kind, small }, x, y = 0) {
    const s = small ? SMALL : BIG, g = new T.Group(), out = gather(), room = gather(), shine = gather(), half = s.w / 2;
    // the shell: two walls, the storey above the door with its board, a roof edge and an orange line
    for (const at of [-half, half]) out.box(0.26, s.h, s.d, at, 0, -s.d / 2, C.wall);
    out.box(s.w + 0.26, s.top, s.d, 0, s.h, -s.d / 2, C.wall);
    out.box(s.w - 0.1, s.top - 0.4, 0.08, 0, s.h + 0.2, 0.02, C.navy);
    out.box(s.w + 0.5, 0.16, s.d + 0.7, 0, s.h + s.top, -s.d / 2 + 0.2, C.steel);
    out.box(s.w + 0.26, 0.1, 0.1, 0, s.h, 0.04, C.orange);
    for (let i = 0; i < 3; i++) out.box(s.w - 0.26, 0.09, 0.12, 0, s.h - 0.1 - i * 0.1, -0.1 - i * 0.04, C.steel);   // the door, rolled up
    // the room, lit from its own lamps: corners and the deep end are darker
    const w = s.w - 0.26;
    room.box(w, s.h, 0.05, 0, 0, -s.d + 0.1, C.inside);
    room.box(w, 0.75, 0.03, 0, 0, -s.d + 0.14, C.blue);
    for (const at of [-1, 1]) room.box(0.03, s.h, s.d - 0.1, at * (w / 2 - 0.02), 0, -s.d / 2, C.inside);
    room.box(w, 0.03, s.d - 0.1, 0, 0.005, -s.d / 2, C.floor);
    room.box(w, 0.03, s.d - 0.1, 0, s.h - 0.32, -s.d / 2, C.white);
    const back = small ? 1.1 : 0.4, wide = small ? 0.95 : 1.36;
    const kit = { box: (a, h, d, px, y, z, c) => room.box(a * wide, h, d, px * wide, y + 0.03, z + back * 0.6, c), tube: (a, b2, h, px, y, z, c, on) => room.tube(a, b2, h, px * wide, y + 0.03, z + back * 0.6, c, on), screen: (a, h, px, y, z, c) => shine.face(a * wide, h, px * wide, y + 0.03, z + back * 0.6, c) };
    (KINDS[kind] || KINDS.workshop)(kit);
    const inside = room.mesh(inner, (nx, ny, nz, px, y, z) => (ny > 0.5 ? 1 : ny < -0.5 ? 0.55 : nz > 0.5 ? 0.86 : 0.7) * (0.62 + 0.38 * Math.min(1, (y + 0.4) / 1.6)) * (0.8 + 0.2 * Math.max(0, 1 + z / s.d)));
    const body = out.mesh(shell), all = new T.Mesh(new T.BoxGeometry(s.w, s.h + s.top, s.d), nothing);
    const tubes = new T.Mesh(new T.PlaneGeometry(w * 0.7, 0.16), lamps), light = new T.Mesh(new T.PlaneGeometry(s.w * 1.25, 4.2), spill);
    bits.push(all.geometry, tubes.geometry, light.geometry);
    all.position.set(0, (s.h + s.top) / 2, -s.d / 2);
    tubes.rotation.x = Math.PI / 2; tubes.position.set(0, s.h - 0.36, -1.2);
    light.rotation.x = -Math.PI / 2; light.position.set(0, 0.03, 2.05); light.renderOrder = 61;
    g.add(body, inside, all, tubes, light);
    if (['battery', 'screens'].includes(kind)) g.add(shine.mesh(screens));
    g.position.set(x, y, FRONT);
    row.add(g);
    bays.push({ key, small, x, y, s, g, body, all, area: { key, name, path: [name], parts: [], of: '', place: true } });
  }

  const ground = () => bays.filter((b) => !b.y), spread = () => (bays.length ? [ground()[0].x - ground()[0].s.w / 2 - 0.3, ground().at(-1).x + ground().at(-1).s.w / 2 + 0.3] : [-4, 4]);
  /** The buildings, left to right: [{ key, name, kind, small }]. */
  function places(list) {
    const now = JSON.stringify([list, narrow]);
    if (now === made) return false;
    made = now; marked = ''; listed = list;
    row.clear(); bays = [];
    bits.splice(0).forEach((g) => g.dispose());
    // on a phone the small bays stand on the roof, as a second floor, so the others stay large enough to read
    const big = list.filter((p) => !p.small), up = narrow && big.length ? list.filter((p) => p.small) : [], down = up.length ? big : list;
    let at = 0;
    const xs = down.map((p, i) => { const s = p.small ? SMALL : BIG; if (i) at += (p.small ? GAP * 0.6 : 0.3); const x = at + s.w / 2; at += s.w; return x; });
    down.forEach((p, i) => bay(p, xs[i] - at / 2));
    up.forEach((p, i) => bay(p, (i - (up.length - 1) / 2) * (SMALL.w + 0.4), BIG.h + BIG.top + 0.16));
    if (!list.length) return true;
    // the pit lane in front of the doors, with its lines, and the dark where the building meets it
    const [a, b] = spread(), lane = gather(), w = b - a + 5;
    lane.face(w, 3, 0, 0.012, FRONT + 1.5, '#8f959b', true);
    lane.face(w, 7, 0, 0.01, FRONT - 3, '#7d848a', true);
    lane.face(w, 0.12, 0, 0.018, FRONT + 2.75, '#f1f3f4', true);
    lane.face(w - 4, 0.5, 0, 0.016, FRONT + 0.25, '#62686e', true);
    for (const p of ground().slice(1)) lane.face(0.1, 2, p.x - p.s.w / 2 - 0.15, 0.018, FRONT + 1.6, '#f1f3f4', true);
    const floors = lane.mesh(paving);
    floors.renderOrder = 11; floors.receiveShadow = true;
    row.add(floors);
    return true;
  }

  /** l: a look from sky.js, or null. The walls and the paving take the world's own light; this sets the rooms, which have their lamps on all day. */
  function light(l) {
    const dark = l ? Math.max(l.dark || 0, 1 - (l.day ?? 1)) : 0, wet = l?.wet || 0;
    inner.color.setRGB(0.62, 0.64, 0.66).lerp(new T.Color(1.15, 1.02, 0.82), dark);
    screens.color.setScalar(0.9 + 1.2 * dark);
    lamps.color.setScalar(0.85 + 0.15 * dark);
    paving.color.setScalar(0.62 * (1 - 0.5 * wet)); paving.roughness = 0.85 - 0.55 * wet;
    shell.color.setScalar(0.8); shell.roughness = 0.85 - 0.3 * wet; lit.color.copy(shell.color); lit.roughness = shell.roughness;
    spill.opacity = 0.42 * dark;
    spill.visible = dark > 0.05;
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
      for (const b of bays) b.body.material = b.key === marked ? lit : shell;
      return true;
    },
    /** What the pointer is on: { area, distance }, or null. */
    pick(ray) { const f = ray.intersectObjects(bays.map((b) => b.all), false)[0]; return f ? { area: bays.find((b) => b.all === f.object).area, distance: f.distance } : null; },
    /** Where a garage's board is on a page this big: { x (its middle), y (its foot), w, h }, or null while it's out of sight. */
    board(key, w, h) {
      const b = bays.find((q) => q.key === key);
      if (!b) return null;
      const at = (x, y) => { v.set(b.x + x, floor + b.y + y, FRONT + 0.07).project(camera); return v.z > 1 ? null : [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]; };
      const half = b.s.w / 2 - 0.05, foot = b.s.h + 0.2, p = [at(-half, foot), at(half, foot), at(0, foot), at(0, b.s.h + b.s.top - 0.2)];
      return p.some((q) => !q) ? null : { x: p[2][0], y: p[2][1], w: Math.abs(p[1][0] - p[0][0]), h: p[2][1] - p[3][1] };
    },
    dispose() { [...bits, ...waste].forEach((x) => x.dispose()); renderer.renderLists.dispose(); },
  };
}
