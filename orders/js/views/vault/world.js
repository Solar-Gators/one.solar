/**
 * What's around the 3D car: a race track, the sky, the light, the lamps, shadows, rain and a wet road. Drawn by formula, so there
 * are no pictures to load. model.js owns the car; vault/sky.js decides the light (a "look").
 * The car's file says which shapes react by their material's name: "Lamp ..." and "Solar cells ...".
 */
const NOISE = `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
  float fbm(vec2 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }`;

const SKY = `
  varying vec3 dir; uniform vec3 top, low, sunDir, tint; uniform float cloud, day, warm, light, time;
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
    float a = atan(d.z, d.x);
    vec3 tree = mix(vec3(.17, .25, .15) * tint, low, .42);
    float far = .020 + .016 * fbm(vec2(a * 7., 1.)) + .008 * noise(vec2(a * 70., 4.)), near = .005 + .030 * fbm(vec2(a * 11., 9.)) * smoothstep(.35, .62, noise(vec2(a * 3.1, 2.))) + .007 * noise(vec2(a * 110., 5.));
    c = mix(c, tree, smoothstep(.003, -.003, up - far));
    c = mix(c, mix(vec3(.12, .20, .10) * tint, low, .16), smoothstep(.002, -.002, up - near));
    gl_FragColor = vec4(mix(c, vec3(.32, .36, .30) * tint, smoothstep(-.03, -.12, up)), 1.);
  }`;

const GROUND = `
  varying vec3 w; uniform vec3 low, tint, eye; uniform float wet, time, day, mirrored, flood; uniform vec2 masts[6]; uniform vec2 res; uniform sampler2D mirror;
  ${NOISE}
  float band(float x, float a, float b) { float e = fwidth(x) + 1e-4; return smoothstep(a - e, a + e, x) * (1. - smoothstep(b - e, b + e, x)); }
  void main() {
    vec2 p = w.xz; float far = length(p - eye.xz), bend = max(abs(p.x) - 7., 0.), z = p.y + .0045 * bend * bend, a = abs(z), fine = smoothstep(26., 4., far);
    vec3 road = vec3(.335, .345, .36) + (fbm(p * .55) - .5) * .09 + (noise(p * 46.) - .5) * .085 * fine;
    road *= 1. - .16 * smoothstep(.5, .1, abs(a - .78)) * (.6 + .4 * noise(vec2(p.x * .7, z * 9.)));                          // where tyres run
    float line = band(a, 4.12, 4.28), start = band(p.x, -4.7, -3.9) * step(a, 4.12);
    vec2 sq = sin(vec2(p.x, z) * 7.854); float check = .5 + .5 * clamp(sq.x * sq.y / (fwidth(p.x) * 6. + fwidth(z) * 6. + 1e-3), -1., 1.);
    road = mix(road, vec3(.88), line * .92);
    road = mix(road, mix(vec3(.07), vec3(.88), check), start * .92);
    float block = p.x / 1.3, soft = clamp(fwidth(block) * 1.5, 0., 1.), odd = mix(step(.5, fract(block * .5)), .5, soft);
    vec3 curb = mix(vec3(.93, .36, .08), vec3(.05, .20, .58), odd) * (.92 + .16 * noise(p * 9.));
    vec3 grass = mix(vec3(.24, .37, .15), vec3(.35, .47, .21), fbm(p * .7)) * (.86 + .28 * noise(p * vec2(17., 23.)) * fine + .07 * step(.5, fract(z * .16)));
    float onRoad = 1. - smoothstep(4.42, 4.44 + fwidth(a), a), onCurb = band(a, 4.43, 5.15);
    vec3 c = mix(mix(grass, curb, onCurb), road, onRoad);
    float lit = 0.;
    for (int i = 0; i < 6; i++) { vec2 q = p - masts[i] * vec2(.92, .2); lit += exp(-dot(q, q) / 95.); }
    vec3 amb = tint + vec3(.62, .64, .66) * min(lit, 1.15) * flood;
    c *= amb;
    float hard = max(onRoad, onCurb * .6), pools = smoothstep(.40, .62, fbm(p * .42 + 3.));
    if (wet > .0) {
      vec3 look = normalize(eye - w); float graze = pow(1. - max(look.y, 0.), 3.);
      c *= 1. - wet * hard * .42;
      float drop = (noise(p * 7. + vec2(time * 3., -time * 2.3)) - .5) + (noise(p * 19. - time * 4.) - .5) * .6;
      c = mix(c, mix(low, vec3(.55, .6, .65) * amb, .3), wet * hard * (.10 + .50 * graze) * (.45 + .55 * pools));
      if (mirrored > .5) {
        vec2 uv = gl_FragCoord.xy / res; vec4 m = vec4(0.);
        for (int i = 0; i < 9; i++) { float k = float(i) - 4.; m += texture2D(mirror, uv + vec2(drop * .010 + sin(k * 2.4) * .0022, k * .0042 * (1.25 - pools) + drop * .012)); }
        m /= 9.; c = mix(c, pow(clamp(m.rgb / max(m.a, .001), 0., 1.), vec3(.4545)), clamp(m.a, 0., 1.) * wet * hard * (.34 + .40 * pools));
      }
    }
    gl_FragColor = vec4(mix(c, mix(vec3(.17, .25, .15) * tint, low, .40), smoothstep(16., 74., far)), 1.);
  }`;

/** Where the floodlights stand, beside the track. */
const MASTS = [[-31, -17], [-14.5, -18], [0.5, -18], [22, -17], [-18, 16], [20, 16]], TALL = 6.6;

/** A Florida cabbage palm, drawn once and used for all of them. */
function palm(T) {
  const c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = 256; c.height = 384;
  x.lineCap = 'round';
  x.strokeStyle = '#8b7a66'; x.lineWidth = 11;
  x.beginPath(); x.moveTo(134, 384); x.quadraticCurveTo(122, 250, 128, 112); x.stroke();
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2, r = 74 + (i * 37) % 30, ex = 128 + Math.cos(a) * r, ey = 104 + Math.sin(a) * r * 0.72 + 14, mx = 128 + Math.cos(a) * r * 0.55, my = 92 + Math.sin(a) * r * 0.5 - 12;
    x.strokeStyle = ['#4f6b37', '#5f7d42', '#6f8d4c'][i % 3];
    for (let k = -4; k <= 4; k++) { x.lineWidth = 3; x.beginPath(); x.moveTo(128, 104); x.quadraticCurveTo(mx, my, ex + k * 5 * Math.sin(a), ey + k * 4 * Math.cos(a) + Math.abs(k) * 3); x.stroke(); }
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
    uniforms: { ...shared, sunDir: { value: new T.Vector3(0, 1, 0) }, cloud: { value: 0 }, warm: { value: 0 }, light: { value: 1 } },
  })));
  sky.renderOrder = -10;
  sky.frustumCulled = false;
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

  // The sun's shadow, and the softer dark under the car that's there in any weather.
  const catcher = new T.Mesh(keep(new T.PlaneGeometry(size * 4, size * 4)), keep(new T.ShadowMaterial({ opacity: 0.4, depthWrite: false })));
  catcher.rotation.x = -Math.PI / 2;
  catcher.position.y = floor + 0.004;
  catcher.receiveShadow = true;
  catcher.renderOrder = -8;
  world.add(catcher);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  sun.shadow.radius = 5;
  Object.assign(sun.shadow.camera, { left: -size * 0.7, right: size * 0.7, top: size * 0.7, bottom: -size * 0.7, near: 0.1, far: size * 6 });
  shapes.forEach((s) => { s.castShadow = !s.material.transparent; });
  const spot = keep((() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), r = x.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, '#fff'); r.addColorStop(0.35, '#ffffff70'); r.addColorStop(1, '#fff0'); x.fillStyle = r; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); })());
  const pool = (color, w, d, x, z, more) => { const m = new T.Mesh(keep(new T.PlaneGeometry(w, d)), keep(new T.MeshBasicMaterial({ map: spot, color, transparent: true, depthWrite: false, ...more }))); m.rotation.x = -Math.PI / 2; m.position.set(x, floor + 0.008, z); m.renderOrder = -7; world.add(m); return m; };
  const under = pool(0x000000, span.x * 1.1, span.z * 1.5, 0, 0, {});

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
  const steel = keep(new T.MeshStandardMaterial({ color: 0x59636d, roughness: 0.6, metalness: 0.4 })), bulbs = keep(new T.MeshBasicMaterial({ color: 0x9aa3ab, toneMapped: false })), glares = [];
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
    scene.environmentIntensity = l ? l.around + 0.3 * l.flood : 1;
    sun.castShadow = !!l && (l.light > 0.04 || l.flood > 0.5);
    sun.color.set(0xffffff);
    sun.position.set(4, 8, 5);
    if (!l) { sun.intensity = 1.4; return draw(); }
    const rad = Math.PI / 180, at = (u) => { const r = l.sun.round * rad; return new T.Vector3(Math.sin(r) * Math.cos(u), Math.sin(u), -Math.cos(r) * Math.cos(u)); };
    sun.intensity = l.sun.up < 0 && l.light < 0.05 ? 0.3 * l.dark : 2 * l.light;
    if (l.light > 0.02) { sun.position.copy(at(Math.max(l.sun.up, 5) * rad).multiplyScalar(size * 2)); sun.color.lerp(new T.Color(0xff9a4d), l.warm); } else sun.color.set(0x9db8ff);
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
    catcher.material.opacity = Math.max(0.5 * l.light, 0.45 * l.flood);
    under.material.opacity = 0.35 + 0.25 * l.day;
    const t = shared.tint.value;
    for (const m of palms) m.color.setRGB(t.x, t.y, t.z, T.SRGBColorSpace);
    for (const m of cells) { m.emissive.set(0x2a7dff); m.emissiveIntensity = 0.38 * l.glow; }
    if (l.lamps) for (const m of lamps) { m.emissive.copy(m.color); m.emissiveIntensity = 2.2; }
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
  function dispose() { clearTimeout(tick); waste.forEach((x) => x.dispose()); }
  return { set, step, dispose };
}
