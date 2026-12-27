/**
 * The race track, sky, light and rain around the car on Workbench's first page, with real reflections and shadows for the materials in
 * look.js. Drawn by formula, so there are no pictures to load. It has the same outside as world.js, which PLM Vault uses, so either
 * can stand in for the other: makeWorld({ T, renderer, scene, camera, sun, draw, still, small, car }) gives { set(look), step(dt, moved),
 * dispose() }, and a look comes from sky.js.
 */
const NOISE = `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
  float fbm(vec2 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }`;

const SKY = `
  varying vec3 dir; uniform vec3 top, low, sunDir, tint; uniform float cloud, day, warm, light, time, dip;
  ${NOISE}
  void main() {
    vec3 d = normalize(dir); float up = d.y;
    vec3 c = mix(low, top, pow(smoothstep(0., .55, up), .75));
    float s = max(dot(d, sunDir), 0.), clear = 1. - cloud;
    vec3 sunny = mix(vec3(1., .97, .88), vec3(1., .62, .3), warm);
    c += sunny * clear * smoothstep(-.12, .0, sunDir.y) * (pow(s, 7.) * (.10 + .3 * warm) + pow(s, 90.) * .35);
    c = mix(c, sunny * 1.05, clear * smoothstep(.9992, .9996, s) * step(-.02, sunDir.y));
    float dark = 1. - day;
    if (up > 0. && dark > .3) {
      vec2 g = vec2(atan(d.z, d.x) * 60., up * 95.), id = floor(g), f = fract(g) - .5;
      float r = hash(id); c += vec3(.85, .9, 1.) * smoothstep(.16, .0, length(f - (vec2(hash(id + 3.), hash(id + 7.)) - .5) * .6)) * step(.93, r) * dark * clear * (.4 + r * .6) * smoothstep(.02, .2, up);
      float m = dot(d, normalize(vec3(-.62, .30, -.72))); c = mix(c, vec3(.93, .94, .9) * (.86 + .14 * noise(d.xy * 70.)), smoothstep(.9990, .9992, m) * dark * clear); c += vec3(.35, .42, .6) * pow(max(m, 0.), 160.) * .4 * dark * clear;
    }
    if (up > 0.) {
      vec2 q = d.xz / (up + .16) * 1.25 + vec2(time * .006, 0.);
      float f = fbm(q + fbm(q * 1.7) * .6), k = smoothstep(mix(.56, .16, cloud), mix(.80, .46, cloud), f) * smoothstep(.0, .10, up);
      vec3 lit = mix(vec3(.10, .13, .20), mix(vec3(1.), vec3(1., .74, .56), warm), day), under = mix(vec3(.05, .07, .12), mix(vec3(.74, .79, .85), vec3(.46, .36, .44), warm), day);
      c = mix(c, mix(lit, mix(under, vec3(.50, .55, .60) * (.25 + .75 * day), cloud * .8), smoothstep(.4, .85, f)), k * mix(.8, .95, cloud));
    }
    // Two rows of trees: the far one in haze, the near one lit from above with gaps between its crowns.
    float a = atan(d.z, d.x); up += dip;   // the trees stand where the ground ends
    float far = .017 + .012 * fbm(vec2(a * 9., 1.)) + .010 * fbm(vec2(a * 64., 4.)), near = .004 + .034 * fbm(vec2(a * 13., 9.)) * smoothstep(.30, .62, noise(vec2(a * 3.1, 2.))) + .013 * fbm(vec2(a * 90., 5.));
    float leaf = fbm(vec2(a * 210., up * 260.)), crown = fbm(vec2(a * 46., up * 60. + 3.));
    vec3 leaves = mix(vec3(.10, .15, .075), vec3(.35, .41, .22), smoothstep(.25, .8, leaf * .55 + crown * .6)) * tint;
    c = mix(c, mix(leaves * .9, low, .50), smoothstep(.0012, -.0012, up - far));
    c = mix(c, mix(leaves * mix(.45, 1.1, smoothstep(-.4, 1., up / near)), low, .13), smoothstep(.0010, -.0010, up - near));
    c = mix(c, mix(vec3(.36, .39, .28) * tint, low, .20), smoothstep(.0008, -.0008, up));
    #ifdef BRIGHT
      c = pow(max(c, 0.), vec3(2.2)); c = mix(vec3(dot(c, vec3(.3, .5, .2))), c, .62) * mix(1.2, 1.5, smoothstep(.02, .5, up));   // haze and cloud whiten real skylight
      c += sunny * clear * smoothstep(-.12, .0, sunDir.y) * pow(s, 260.) * 6.;
    #endif
    gl_FragColor = vec4(c, 1.);
  }`;

const GROUND = `
  varying vec3 w; uniform vec3 low, tint, eye; uniform float wet, time, day, mirrored, flood; uniform vec2 masts[6]; uniform vec2 res; uniform sampler2D mirror;
  ${NOISE}
  float band(float x, float a, float b) { float e = fwidth(x) + 1e-4; return smoothstep(a - e, a + e, x) * (1. - smoothstep(b - e, b + e, x)); }
  void main() {
    vec2 p = w.xz; float far = length(p - eye.xz), bend = max(abs(p.x) - 7., 0.), z = p.y + .0045 * bend * bend, a = abs(z), fine = smoothstep(26., 4., far);
    vec3 look = normalize(eye - w); float px = max(fwidth(p.x), fwidth(p.y));
    // Asphalt: stones of about 9 mm in dark binder, paler where it's worn, darker where it was patched or tyres run.
    float wear = fbm(p * .33 + 7.), stone = noise(p * 115.) * .6 + noise(p * 230. + 9.) * .4, seen = 1. - smoothstep(.002, .012, px), mid = noise(p * 31.) - .5;
    vec3 road = mix(vec3(.300, .305, .315), vec3(.425, .425, .42), wear);
    road *= 1. + mid * .13 * (1. - smoothstep(.01, .05, px)) + (smoothstep(.42, .8, stone) - .38) * .62 * seen;
    road *= 1. - .26 * smoothstep(.42, .06, abs(a - .78)) * (.35 + .65 * fbm(vec2(p.x * .35, z * 7.)));                          // where tyres run
    float joint = abs(z + .035 * (fbm(vec2(p.x * 1.7, 2.)) - .5));
    road *= 1. - .28 * smoothstep(.006 + px, .002, joint);
    float line = band(a, 4.12, 4.28), start = band(p.x, -4.7, -3.9) * step(a, 4.12), chip = smoothstep(.28, .50, fbm(p * 5.) + .25 * stone);
    vec2 sq = vec2(p.x + 4.7, z) * 7.854, sh = clamp(sin(sq) / (fwidth(sq) + 1e-4), -1., 1.); float check = .5 + .5 * sh.x * sh.y;
    road = mix(road, vec3(.80, .80, .78) * (.88 + .12 * stone), line * mix(.55, .95, chip));
    road = mix(road, mix(vec3(.10), vec3(.80, .80, .78), check) * (.88 + .12 * stone), start * mix(.6, .95, chip));
    float block = p.x / 1.3, soft = clamp(fwidth(block) * 1.5, 0., 1.), odd = mix(step(.5, fract(block * .5)), .5, soft);
    vec3 curb = mix(vec3(.80, .30, .07), vec3(.05, .16, .45), odd) * (.80 + .16 * fbm(p * 3.) + .12 * noise(p * 60.) * seen) * mix(.82, 1.12, smoothstep(4.43, 5.0, a));
    float calm = smoothstep(60., 6., far), blade = noise(p * vec2(38., 61.)) * .5 + noise(p * vec2(97., 71.)) * .5, tuft = fbm(p * 2.3), near = 1. - smoothstep(.01, .05, px);
    vec3 grass = mix(vec3(.25, .31, .13), vec3(.47, .49, .25), mix(.5, smoothstep(.2, .8, fbm(p * .42) * .55 + tuft * .45), .3 + .5 * calm)) * (.95 + .05 * sin(z * 1.7)) * (.93 + .14 * tuft * calm) * mix(1., .55 + .9 * blade, near);
    grass = mix(vec3(.36, .33, .25), grass, smoothstep(5.1, 5.7 + tuft, a));                                                     // bare edge by the curb
    float onRoad = 1. - smoothstep(4.42, 4.44 + fwidth(a), a), onCurb = band(a, 4.43, 5.15);
    vec3 c = mix(mix(grass, curb, onCurb), road, onRoad);
    float lit = 0.;
    for (int i = 0; i < 6; i++) { vec2 q = p - masts[i] * vec2(.92, .2); lit += exp(-dot(q, q) / 95.); }
    vec3 amb = tint + vec3(.62, .64, .66) * min(lit, 1.15) * flood;
    c *= amb;
    float hard = max(onRoad, onCurb * .6), pools = smoothstep(.40, .62, fbm(p * .42 + 3.));
    // Even dry, a road shines a little towards the light and at a slant.
    c = mix(c, low * tint, hard * (1. - wet) * .34 * pow(1. - max(look.y, 0.), 4.) * smoothstep(1., 6., far));
    if (wet > .0) {
      float graze = pow(1. - max(look.y, 0.), 3.);
      c *= 1. - wet * hard * .42;
      float drop = (noise(p * 7. + vec2(time * 3., -time * 2.3)) - .5) + (noise(p * 19. - time * 4.) - .5) * .6;
      c = mix(c, mix(low, vec3(.55, .6, .65) * amb, .3), wet * hard * (.10 + .50 * graze) * (.45 + .55 * pools));
      if (mirrored > .5) {
        vec2 uv = gl_FragCoord.xy / res; vec4 m = vec4(0.);
        for (int i = 0; i < 9; i++) { float k = float(i) - 4.; m += texture2D(mirror, uv + vec2(drop * .010 + sin(k * 2.4) * .0022, k * .0042 * (1.25 - pools) + drop * .012)); }
        m /= 9.; c = mix(c, pow(clamp(m.rgb / max(m.a, .001), 0., 1.), vec3(.4545)), clamp(m.a, 0., 1.) * wet * hard * (.34 + .40 * pools));
      }
    }
    gl_FragColor = vec4(mix(c, mix(mix(vec3(.36, .39, .28), vec3(.40, .40, .40), onRoad) * tint, low, .20), smoothstep(18., 84., far)), 1.);
    #ifdef BRIGHT
      gl_FragColor.rgb = pow(max(gl_FragColor.rgb, 0.), vec3(2.2)) * 1.25;
    #endif
  }`;

/** Where the floodlights stand, beside the track. */
const MASTS = [[-31, -17], [-14.5, -18], [0.5, -18], [22, -17], [-18, 16], [20, 16]], TALL = 6.6;

/** A Florida cabbage palm, drawn once and used for all of them. */
function palm(T) {
  const c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = 512; c.height = 768;
  x.scale(2, 2);
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  x.lineCap = 'round';
  for (let y = 384; y > 104; y -= 2.5) { const mid = 130 - Math.sin((384 - y) / 130) * 4, w = 4.6 + y / 170, g = x.createLinearGradient(mid - w, 0, mid + w, 0); g.addColorStop(0, '#4c443a'); g.addColorStop(0.65, '#857a6a'); g.addColorStop(1, '#a09380'); x.fillStyle = g; x.fillRect(mid - w + rnd(), y, w * 2 - rnd() * 1.5, 3); if (rnd() < 0.3) { x.fillStyle = '#0003'; x.fillRect(mid - w, y, w * 2, 1); } }
  // Drooping fronds of thin leaflets: dark ones behind, sunlit ones in front and on top.
  for (let i = 0; i < 44; i++) {
    const front = i / 44, a = rnd() * Math.PI * 2, r = 52 + rnd() * 50, ex = 128 + Math.cos(a) * r, ey = 100 + Math.sin(a) * r * 0.62 + 20, mx = 128 + Math.cos(a) * r * 0.55, my = 88 + Math.sin(a) * r * 0.5 - 14;
    const lit = (0.5 + 0.45 * front) * (1.08 - 0.3 * Math.max(0, Math.sin(a)));
    for (let k = -8; k <= 8; k++) {
      const v = lit * (0.85 + rnd() * 0.3); x.strokeStyle = `rgb(${96 * v | 0},${116 * v | 0},${66 * v | 0})`; x.lineWidth = 1.1;
      x.beginPath(); x.moveTo(128, 104); x.quadraticCurveTo(mx + k * Math.sin(a), my + Math.abs(k) * 0.5, ex + k * 3.4 * Math.sin(a) + rnd() * 3, ey + k * 2.6 * Math.cos(a) + Math.abs(k) * 2.2 + rnd() * 5); x.stroke();
    }
  }
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

/** car: { root, shapes, box (before it was centred), size }. small: a phone, which gets no reflections and a still sky. */
export function makeWorld({ T, renderer, scene, camera, sun, draw, still, small, car: { root, shapes, box, size } }) {
  const el = renderer.domElement, span = box.getSize(new T.Vector3()), floor = -span.y / 2;
  const world = new T.Group(), waste = [], keep = (x) => { waste.push(x); return x; };
  const shared = { top: { value: new T.Vector3() }, low: { value: new T.Vector3() }, tint: { value: new T.Vector3(1, 1, 1) }, day: { value: 1 }, time: { value: 0 } };
  world.visible = false;
  scene.add(world);

  const sky = new T.Mesh(keep(new T.SphereGeometry(size * 14, 48, 32)), keep(new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, depthTest: false, toneMapped: false, fragmentShader: SKY,
    vertexShader: 'varying vec3 dir; void main() { dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    uniforms: { ...shared, sunDir: { value: new T.Vector3(0, 1, 0) }, cloud: { value: 0 }, warm: { value: 0 }, light: { value: 1 }, dip: { value: 0 } },
  })));
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  // What the car reflects: this same sky and track, bright, turned into one light map whenever the light changes.
  const pm = keep(new T.PMREMGenerator(renderer)), around = new T.Scene(), indoors = scene.environment;
  let outdoors = null;
  const mirror = small ? null : keep(new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 0 }));
  const ground = new T.Mesh(keep(new T.CircleGeometry(size * 13.5, 96)), keep(new T.ShaderMaterial({
    toneMapped: false, fragmentShader: GROUND,
    vertexShader: 'varying vec3 w; void main() { vec4 q = modelMatrix * vec4(position, 1.); w = q.xyz; gl_Position = projectionMatrix * viewMatrix * q; }',
    uniforms: { ...shared, eye: { value: camera.position }, wet: { value: 0 }, res: { value: new T.Vector2(1, 1) }, flood: { value: 0 }, masts: { value: MASTS.map(([x, z]) => new T.Vector2(x, z)) }, mirror: { value: mirror?.texture || null }, mirrored: { value: 0 } },
  })));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = floor;
  ground.renderOrder = -9;
  world.add(sky, ground);
  for (const m of [sky, ground]) {
    const { vertexShader, fragmentShader, uniforms, side, depthWrite, depthTest } = m.material;
    const bright = keep(new T.ShaderMaterial({ vertexShader, fragmentShader, uniforms, side, depthWrite, depthTest, toneMapped: false, defines: { BRIGHT: 1 } }));
    const twin = new T.Mesh(m.geometry, bright);
    twin.rotation.copy(m.rotation); twin.position.copy(m.position); twin.frustumCulled = false; twin.renderOrder = m.renderOrder;
    around.add(twin);
  }

  // The sun's shadow, and the softer dark under the car that's there in any weather.
  const catcher = new T.Mesh(keep(new T.PlaneGeometry(size * 4, size * 4)), keep(new T.ShadowMaterial({ opacity: 0.4, depthWrite: false })));
  catcher.rotation.x = -Math.PI / 2;
  catcher.position.y = floor + 0.004;
  catcher.receiveShadow = true;
  catcher.renderOrder = -8;
  world.add(catcher);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  sun.shadow.radius = 2.2;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -size * 0.7, right: size * 0.7, top: size * 0.7, bottom: -size * 0.7, near: 0.1, far: size * 6 });
  shapes.forEach((s) => { s.castShadow = s.receiveShadow = !s.material.transparent; });
  const spot = keep((() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), r = x.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, '#fff'); r.addColorStop(0.35, '#ffffff70'); r.addColorStop(1, '#fff0'); x.fillStyle = r; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); })());
  const pool = (color, w, d, x, z, more) => { const m = new T.Mesh(keep(new T.PlaneGeometry(w, d)), keep(new T.MeshBasicMaterial({ map: spot, color, transparent: true, depthWrite: false, ...more }))); m.rotation.x = -Math.PI / 2; m.position.set(x, floor + 0.008, z); m.renderOrder = -7; world.add(m); return m; };
  const under = contact();

  /** The dark where the car nearly touches the road: its underside seen from the road, near things darker, blurred. */
  function contact() {
    const W = span.x * 1.25, D = span.z * 1.7, up = 0.5, px = small ? 256 : 512, targets = [0, 1].map(() => keep(new T.WebGLRenderTarget(px, px >> 1))), eye = new T.OrthographicCamera(-W / 2, W / 2, D / 2, -D / 2, 0, up);
    eye.position.y = floor; eye.up.set(0, 0, 1); eye.lookAt(0, floor + 1, 0);
    const flat = new T.ShaderMaterial({ side: T.DoubleSide, vertexShader: 'varying float h; void main() { vec4 q = projectionMatrix * modelViewMatrix * vec4(position, 1.); h = q.z * .5 + .5; gl_Position = q; }', fragmentShader: 'varying float h; void main() { gl_FragColor = vec4(vec3(1.), pow(1. - clamp(h, 0., 1.), 1.7)); }' });
    const wipe = new T.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, d: { value: new T.Vector2() } }, vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'varying vec2 u; uniform sampler2D t; uniform vec2 d; void main() { float s = 0., k = 0.; for (int i = -8; i <= 8; i++) { float g = exp(-float(i * i) / 26.); s += g * texture2D(t, u + d * float(i)).a; k += g; } gl_FragColor = vec4(vec3(1.), s / k); }' });
    const quad = new T.Mesh(new T.PlaneGeometry(2, 2), wipe), stage = new T.Scene(), seen = shapes.map((s) => [s, s.visible]), old = renderer.getClearAlpha();
    stage.add(quad); quad.frustumCulled = false;
    const env = scene.environment; scene.overrideMaterial = flat; scene.environment = null; world.visible = false;
    for (const s of shapes) if (s.material.transparent) s.visible = false;
    renderer.setClearAlpha(0); renderer.setRenderTarget(targets[0]); renderer.clear(); renderer.render(scene, eye);
    scene.overrideMaterial = null; scene.environment = env; seen.forEach(([s, v]) => { s.visible = v; });
    for (let i = 0; i < 4; i++) { const r = [1.4, 0.7][i >> 1]; wipe.uniforms.t.value = targets[i % 2].texture; wipe.uniforms.d.value.set(i % 2 ? 0 : r / px, i % 2 ? 2 * r / px : 0); renderer.setRenderTarget(targets[1 - i % 2]); renderer.clear(); renderer.render(stage, eye); }
    renderer.setRenderTarget(null); renderer.setClearAlpha(old);
    flat.dispose(); wipe.dispose(); quad.geometry.dispose(); targets[1].dispose();
    const m = pool(0x000000, W, D, 0, 0, { map: targets[0].texture, toneMapped: false });
    m.scale.y = -1; m.material.side = T.DoubleSide;
    return m;
  }

  const leaves = keep(palm(T)), palms = [];
  for (const [x, z, h] of [[-44, -27, 8.5], [-31, -30, 7], [-19, -26, 9], [-8, -31, 7.5], [3, -27, 8], [15, -30, 9.5], [27, -26, 7.5], [41, -29, 8.5], [-38, 29, 8], [-22, 27, 9], [-6, 30, 7.5], [9, 28, 8.5], [24, 30, 9], [40, 27, 7.5]]) {
    const m = keep(new T.SpriteMaterial({ map: leaves, transparent: true, depthWrite: false, toneMapped: false })), s = new T.Sprite(m);
    s.center.set(0.5, 0);
    s.position.set(x, floor - 0.1, z);
    s.scale.set(h * 0.5, h * 0.75, 1);
    s.renderOrder = -6;
    palms.push(m);
    world.add(s);
  }

  // Floodlights: a mast, a bank of four lamps turned to the track, and their glare at night.
  const pole = keep(new T.CylinderGeometry(0.07, 0.13, TALL, 8)), bank = keep(new T.BoxGeometry(1.7, 0.5, 0.16)), lens = keep(new T.CircleGeometry(0.17, 16));
  const steel = keep(new T.MeshStandardMaterial({ color: 0x9a9c9b, roughness: 0.75, metalness: 0.1 })), bulbs = keep(new T.MeshBasicMaterial({ color: 0x9aa3ab, toneMapped: false })), glares = [];
  const glareMat = keep(new T.SpriteMaterial({ map: spot, color: 0xeaf2ff, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }));
  for (const [x, z] of MASTS) {
    const g = new T.Group(), post = new T.Mesh(pole, steel), head = new T.Group();
    post.position.y = TALL / 2;
    head.position.y = TALL;
    head.add(new T.Mesh(bank, steel));
    for (let i = 0; i < 4; i++) { const m = new T.Mesh(lens, bulbs); m.position.set(-0.6 + i * 0.4, 0, 0.09); head.add(m); }
    const glare = new T.Sprite(glareMat);
    glare.scale.set(4.6, 3, 1);
    glare.position.z = 0.3;
    head.add(glare);
    glares.push(glare);
    g.add(post, head);
    g.position.set(x, floor, z);
    world.add(g);
    g.updateMatrixWorld(true);
    head.lookAt(x * 0.75, floor, 0);
  }

  // Lamps: a glow on each, and its light on the road.
  const named = (re) => [...new Set(shapes.map((s) => s.material))].filter((m) => re.test(m.name));
  const lamps = named(/^Lamp (?!amber)/i), cells = named(/^Solar cells/i), was = new Map([...lamps, ...cells].map((m) => [m, [m.emissive.clone(), m.emissiveIntensity]]));
  const halos = [], beams = [];
  for (const s of shapes.filter((x) => lamps.includes(x.material))) {
    const p = s.geometry.attributes.position, v = new T.Vector3(), front = /white/i.test(s.material.name);
    for (const side of [-1, 1]) {
      const b = new T.Box3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(s.matrixWorld); if (v.z * side >= 0) b.expandByPoint(v); }
      if (b.isEmpty()) continue;
      const mid = b.getCenter(new T.Vector3()), out = Math.sign(mid.x) || 1, long = b.getSize(new T.Vector3()).z;
      const halo = new T.Sprite(keep(new T.SpriteMaterial({ map: spot, color: s.material.color, transparent: true, depthWrite: false, blending: T.AdditiveBlending })));
      halo.scale.set(Math.max(0.3, long * 1.7), front ? 0.34 : 0.22, 1).divide(s.getWorldScale(new T.Vector3()));
      halo.position.copy(s.worldToLocal(mid.clone().setX(mid.x + out * 0.05)));   // it moves with the lamp
      s.add(halo);
      halos.push(halo);
      if (Math.abs(mid.x) > span.x * 0.35) beams.push(front ? pool(s.material.color, 5, 1.9, mid.x - 2.3, mid.z, { blending: T.AdditiveBlending }) : pool(s.material.color, 1.5, 1.1, mid.x + 0.45, mid.z, { blending: T.AdditiveBlending }));
    }
  }

  let rain = null, falling = 0, now = null, tick = 0, slow = 0;
  function drops() {   // two boxes of drops, one above the other, that fall and start again
    const n = 1100, w = size * 1.7, h = size * 0.9, a = [];
    for (let i = 0; i < n; i++) { const x = (Math.random() - 0.5) * w, y = floor + Math.random() * h, z = (Math.random() - 0.5) * w; for (const up of [0, h]) a.push(x, y + up, z, x + 0.012, y + up + 0.13, z); }
    const g = keep(new T.BufferGeometry());
    g.setAttribute('position', new T.Float32BufferAttribute(a, 3));
    const m = new T.LineSegments(g, keep(new T.LineBasicMaterial({ color: 0xdcecf7, transparent: true, opacity: 0.4, depthWrite: false })));
    m.userData.h = h;
    m.frustumCulled = false;
    return m;
  }

  /** look: from lookOf, or null for the plain light and nothing around the car. */
  function set(l) {
    now = l;
    world.visible = !!l;
    renderer.shadowMap.needsUpdate = true;
    for (const [m, [c, k]] of was) { m.emissive.copy(c); m.emissiveIntensity = k; }
    for (const b of [...halos, ...beams]) b.visible = !!l?.lamps;
    scene.environmentIntensity = l ? 0.95 - 0.42 * l.cloud + 0.5 * l.flood : 1;
    sun.castShadow = !!l && (l.light > 0.04 || l.flood > 0.5);
    sun.color.set(0xffffff);
    sun.position.set(4, 8, 5);
    if (!l) { scene.environment = indoors; sun.intensity = 1.4; return draw(); }
    const rad = Math.PI / 180, at = (u) => { const r = l.sun.round * rad; return new T.Vector3(Math.sin(r) * Math.cos(u), Math.sin(u), -Math.cos(r) * Math.cos(u)); };
    sun.intensity = l.sun.up < 0 && l.light < 0.05 ? 0.3 * l.dark : 2.9 * l.light;
    if (l.light > 0.02) { sun.position.copy(at(Math.max(l.sun.up, 5) * rad).multiplyScalar(size * 2)); sun.color.set(0xfff3e2).lerp(new T.Color(0xff9a4d), l.warm); } else sun.color.set(0x9db8ff);
    if (l.flood > 0.5 && l.light < 0.05) { sun.intensity = 1.5 * l.flood; sun.color.set(0xf1f5ff); sun.position.set(13, TALL + 4, 13); }   // the nearest floodlight lights the car
    ground.material.uniforms.flood.value = l.flood;
    bulbs.color.set(l.flood > 0.3 ? 0xffffff : 0x9aa3ab);
    glareMat.opacity = 0.75 * l.flood;
    for (const b of glares) b.visible = l.flood > 0.05;
    const u = sky.material.uniforms, rgb = (c) => [c[0] / 255, c[1] / 255, c[2] / 255];
    shared.top.value.set(...rgb(l.top)); shared.low.value.set(...rgb(l.low));
    shared.tint.value.set(0.13, 0.16, 0.25).lerp(new T.Vector3(1, 1, 1), l.day).multiplyScalar(1 - 0.22 * l.cloud).multiply(new T.Vector3(1, 1, 1).lerp(new T.Vector3(1.05, 0.78, 0.66), l.warm));
    shared.day.value = l.day;
    u.sunDir.value.copy(at(l.sun.up * rad)); u.cloud.value = l.cloud; u.warm.value = l.warm; u.light.value = l.light;
    ground.material.uniforms.wet.value = l.rain ? 1 : 0;
    catcher.visible = sun.castShadow;
    catcher.material.opacity = Math.max(0.62 * l.light, 0.5 * l.flood);
    under.material.opacity = 0.85;
    const t = shared.tint.value;
    for (const m of palms) m.color.setRGB(t.x, t.y, t.z, T.SRGBColorSpace);
    for (const m of cells) { m.emissive.set(0x2a7dff); m.emissiveIntensity = 0.012 * l.glow; }
    if (l.lamps) for (const m of lamps) { m.emissive.copy(m.color); m.emissiveIntensity = 2.2; }
    outdoors?.dispose();
    around.children[0].position.set(0, 0, 0);
    outdoors = pm.fromScene(around, 0.03, 0.1, size * 30, { size: small ? 128 : 256 });
    scene.environment = outdoors.texture;
    for (const b of halos) b.material.opacity = 0.35 + 0.6 * l.dark;
    for (const b of beams) b.material.opacity = 0.6 * l.dark;
    if (l.rain && !rain) { rain = drops(); world.add(rain); }
    if (rain) rain.visible = l.rain;
    draw();
  }

  /** Before each picture. moved: a part of the car moved. Says whether the next picture should follow at once. */
  function step(dt, moved) {
    if (!now) return false;
    if (moved) renderer.shadowMap.needsUpdate = true;
    sky.position.copy(camera.position);
    sky.material.uniforms.dip.value = Math.max(0, camera.position.y - floor) / (size * 13.5);
    if (now.rain && slow < 15) slow = dt > 0.08 ? slow + 1 : 0;   // a slow computer: no reflections or drifting clouds from here on
    const plain = small || slow >= 15, live = !still() && !plain;
    if (live) shared.time.value += dt;
    const pour = now.rain && !still();
    if (pour) { falling = (falling + dt * 5.5) % rain.userData.h; rain.position.y = -falling; }
    const g = ground.material.uniforms, on = !!mirror && !plain && now.rain && camera.position.y > floor;
    g.mirrored.value = on ? 1 : 0;
    if (on) {   // the car upside down under the road, for the wet road to show
      const s = renderer.getDrawingBufferSize(new T.Vector2()), w = Math.max(4, s.x >> 1), h = Math.max(4, s.y >> 1), y = root.position.y;
      if (mirror.width !== w || mirror.height !== h) mirror.setSize(w, h);
      g.res.value.copy(s);
      world.visible = false;
      root.scale.y = -1; root.position.y = 2 * floor - y;
      renderer.setRenderTarget(mirror);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      root.scale.y = 1; root.position.y = y;
      root.updateMatrixWorld(true);
      world.visible = true;
    }
    clearTimeout(tick);
    if (!pour && live) tick = setTimeout(() => { if (el.isConnected && !document.hidden) draw(); }, 130);   // clouds drift slowly
    return pour;
  }
  function dispose() { clearTimeout(tick); outdoors?.dispose(); waste.forEach((x) => x.dispose()); }
  return { set, step, dispose };
}
