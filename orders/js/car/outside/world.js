/**
 * Gainesville around the 3D car, at any hour and in any weather: sky and clouds, sun, moon and floodlights, haze and ground fog, a wet
 * road that mirrors the car, rain and lightning, and flat land with pines, oaks and palms. model.js owns the car; sky.js says what
 * it's like out (a "look": one row of numbers); air.js works out the colours; shaders.js draws; nature.js has the plants and pictures.
 *
 *   const world = makeWorld({ T, renderer, scene, camera, sun, draw, still, small, car });
 *   world.set(look)            from lookOf, or null: the plain light and nothing around the car. It goes over smoothly.
 *   world.step(dt, moved)      before each picture. True: something still moves, draw the next one too. In dry weather it soon says false.
 *   world.now                  for whoever stands in this world: { dark 0-1, lampsOn, wet, rain, warm, sun, sky, flood (light as [r, g, b]), fog }.
 *   world.wetness              uniforms { wet, rainNow, time } for the car's paint (look.js).
 *   world.dispose()
 * All light is already set for the camera (its exposure is worked in), so 1 is always about white and nothing else has to know the hour.
 * The car's file says which shapes react by their material's name: "Lamp ..." and "Solar cells ...".
 */
import { skyOf, COLS, ROWS } from './air.js';
import { noiseTexture, pictures, plantsOut } from './nature.js';
import * as G from './shaders.js';

/** How light becomes colour on the screen: three.js's AgX, which lets bright colours go gently to white, with the contrast of a camera's picture. */
const TONE = 'vec3 CustomToneMapping(vec3 color) { color = AgXToneMapping(color); color = pow(color, vec3(1.32)) * 1.22; float l = dot(color, vec3(.2126, .7152, .0722)); return clamp(mix(vec3(l), color, 1.2), 0., 1.); }';

const RAD = Math.PI / 180, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, ease = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722, by = (c, k) => c.map((x) => x * k), add = (a, b) => a.map((x, i) => x + b[i]);
/** The usual view, across the track to the pits, looks north-west (305 degrees): the evening sun is behind them on the left and throws the car's shadow along the road; mornings light the near side. */
/** Where the floodlights stand, beside the track. */
const MASTS = [[-29, -13], [29, -13], [-54, -24], [54, -24], [-19, 17], [19, 17]], TALL = 9.6;

/** A look worked out: every light in the scene, as the camera takes it. */
function lightOf(l) {
  const sky = skyOf(Math.max(l.sun.up, -14), l.haze), s = Math.max(0, Math.sin(l.sun.up * RAD)), moonUp = Math.max(0, Math.sin(l.moon.up * RAD)) * l.moon.lit;
  const thin = mix(0.52, 0.085, l.gloom), under = add(by(sky.sun, s), sky.flat).map((x) => x * thin);      // light under a closed layer
  const flat = sky.flat.map((x, i) => mix(x * (1 + 0.35 * l.heaps), under[i], l.deck)), sun = by(sky.sun, l.sunOut);
  const all = lum(flat) + lum(sun) * s, stops = clamp(Math.log2(all / 0.75), -8.5, 0.5);
  // The camera opens up as it gets darker, but not all the way: dusk stays darker than noon, and night is night.
  const key = (stops > -4 ? mix(0.44, 1.22, (stops + 4) / 4.5) : mix(0.10, 0.44, (stops + 8.5) / 4.5)) * l.bright * (1 - 0.18 * l.warm), k = 4.4 * key / (0.75 * 2 ** stops);
  // and, like the eye, takes away about half of any tint the light has as a whole
  const whole = flat.map((x, i) => x + sun[i] * s * 0.6 + 1e-6), wb = whole.map((x) => clamp((lum(whole) / x) ** mix(0.5, 0.42, l.warm), 0.6, 1.7)), tint = (c) => c.map((x, i) => x * k * wb[i]);
  const calm = (c) => c.map((x) => mix(x, lum(c), 0.25 + 0.4 * l.warm));   // the eye sees shade less blue than it is
  const night = 1 - ease(-13, -5, l.sun.up), glow = night * (1 - 0.4 * l.gloom);
  const nightSky = by([0.0042, 0.0062, 0.0125], night * (1 + 1.6 * moonUp)), town = by([0.024, 0.018, 0.012], glow), lift = by(add(nightSky, by(town, 0.35)), Math.PI);
  return {
    k, sky, wb: tint([1, 1, 1]).map((x) => x * (1.25 + 0.9 * l.haze)), sunCol: tint(sun).map((x) => x * (1 + 1.1 * l.warm)), sunHigh: tint(sky.high), sunRaw: tint(sky.sun), skyCol: add(calm(tint(flat)).map((x) => x * (1 - 0.35 * l.warm)), lift), skyFlat: tint(sky.flat), night: nightSky, town,
    moon: by([0.075, 0.085, 0.11], night * moonUp * (1 - l.deck)), flood: by([1.0, 0.97, 0.90], 2.0 * l.flood),
    stars: night * (1 - l.deck) * (1 - 0.35 * l.haze), disc: l.sunOut > 0.02 || l.low ? ease(-0.8, 0.1, l.sun.up) * (1 - l.deck * 0.85) : 0,
  };
}

/** car: { root, shapes, box (before it was centred), size }. small: a phone, which gets the lighter level from the start. */
export function makeWorld({ T, renderer, scene, camera, sun, draw, still, small, car: { root, shapes, box, size } }) {
  T.ShaderChunk.tonemapping_pars_fragment = T.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', TONE);
  const el = renderer.domElement, span = box.getSize(new T.Vector3()), floor = -span.y / 2, waste = [], keep = (x) => { waste.push(x); return x; };
  const world = new T.Group(), v3 = () => ({ value: new T.Vector3() }), num = (value = 0) => ({ value });
  world.visible = false;
  scene.add(world);
  const chance = keep(noiseTexture(T)), sharp = Math.min(small ? 4 : 8, renderer.capabilities.getMaxAnisotropy()), blank = keep(new T.DataTexture(new Uint8Array([90, 90, 90, 0]), 1, 1));
  blank.needsUpdate = true;
  const masts = { value: MASTS.map(([x, z]) => new T.Vector2(x, z)) };
  // One set of numbers for every shader.
  const u = {
    skyA: num(null), skyB: num(null), skyMix: num(0), chance: num(chance), fogFar: num(0.0001), fogLow: num(0), floorY: num(floor), floorAt: num(floor), flash: num(0), sunDir: v3(), sunCol: v3(), skyCol: v3(), flood: v3(), masts,
    wet: num(0), pools: num(0), rainNow: num(0), dry: num(0), time: num(0), wind: num(1), byLamp: num(0), low: num(0), duskNow: num(0), house: { value: new T.Vector4() }, carLit: num(1), stars: num(0), moonLit: num(0), moonDir: v3(), disc: num(0), bolt: num(0), boltAt: num(0), eye: { value: camera.position },
    roadTex: num(blank), grassTex: num(blank), plants: num(blank), woods: num(blank), mirror: num(null), mirrored: num(0), rich: num(small ? 0 : 1), under: num(null), underSize: { value: new T.Vector2(1, 1) },
  };
  const paint = (vertexShader, fragmentShader, more = {}, own = {}) => keep(new T.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...u, ...own }, ...more }));
  const usual = { mapping: renderer.toneMapping, exposure: renderer.toneMappingExposure, near: camera.near, far: camera.far }, indoors = scene.environment;

  // ---- the sky: drawn once into a picture whenever the hour or the weather changes, a slice at a time; two pictures, so one fades into the next
  const W = small ? 2048 : 4096, H = small ? 384 : 768, SLICES = small ? 8 : 16;
  const domes = [0, 1].map(() => keep(new T.WebGLRenderTarget(W, H, { type: T.HalfFloatType, depthBuffer: false, wrapS: T.RepeatWrapping })));
  const airs = [0, 1].map(() => { const t = keep(new T.DataTexture(new Uint16Array(COLS * ROWS * 4), COLS, ROWS, T.RGBAFormat, T.HalfFloatType)); t.magFilter = t.minFilter = T.LinearFilter; return t; });
  const bakeU = { airA: num(airs[0]), airB: num(airs[1]), chance: num(chance), sunDir: v3(), sunHigh: v3(), sunRaw: v3(), skyFlat: v3(), night: v3(), town: v3(), wb: v3(), rich: num(0), dusk: num(0), heaps: num(0), deck: num(0), veil: num(0), gloom: num(0), seed: num(0.13), km: num(20), rain: num(0) };
  const baker = keep(new T.ShaderMaterial({ vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: G.BAKE, uniforms: bakeU, depthTest: false, depthWrite: false, toneMapped: false }));
  // The heaped clouds take a second to make ready the first time: until then a sky without them, so the car is there at once.
  const quick = keep(baker.clone());
  Object.assign(quick, { uniforms: bakeU, defines: { QUICK: 1 } });
  let full = false;
  const flatCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new T.Mesh(keep(new T.PlaneGeometry(2, 2)), baker), bakery = new T.Scene();
  quad.frustumCulled = false;
  bakery.add(quad);
  let front = 0, slice = -1, fresh = true;
  u.skyA.value = u.skyB.value = domes[0].texture;
  function bakeSome(n) {
    const back = domes[1 - front], w = W / SLICES, auto = renderer.autoClear;
    renderer.autoClear = false;
    back.scissorTest = true;
    for (; n > 0 && slice < SLICES; n--, slice++) { back.scissor.set(slice * w, 0, w, H); renderer.setRenderTarget(back); renderer.render(bakery, flatCam); }
    back.scissorTest = false;
    renderer.setRenderTarget(null);
    renderer.autoClear = auto;
  }

  const dome = new T.Mesh(keep(new T.SphereGeometry(1, 32, 24)), paint(G.SKY_VERT, G.SKY, { side: T.BackSide, depthWrite: false }));
  dome.frustumCulled = false;
  dome.renderOrder = 50;   // after everything solid, so only what's seen of it is drawn
  world.add(dome);

  // What the car reflects, made anew whenever the light has changed.
  const pm = keep(new T.PMREMGenerator(renderer)), aroundU = { ground: v3(), woods: v3(), lamp: v3() }, around = new T.Scene();
  around.add(new T.Mesh(keep(new T.SphereGeometry(10, 48, 32)), paint('varying vec3 dir; void main() { dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', G.AROUND, { side: T.BackSide, toneMapped: false }, aroundU)));
  let outdoors = null;
  function reflect() {
    const L = add(u.skyCol.value.toArray(), by(u.sunCol.value.toArray(), Math.max(0, u.sunDir.value.y))), f = u.flood.value.toArray(), wet = 1 - 0.5 * u.wet.value;
    aroundU.ground.value.set(...add(L, by(f, 0.5)).map((x, i) => x / Math.PI * [0.19, 0.185, 0.175][i] * wet));
    aroundU.woods.value.set(...L.map((x, i) => x / Math.PI * [0.045, 0.055, 0.03][i]));
    aroundU.lamp.value.set(...by(f, 7));
    const old = outdoors;
    outdoors = pm.fromScene(around, 0, 0.1, 30, { size: small ? 128 : 256 });
    scene.environment = outdoors.texture;
    old?.dispose();
  }

  // ---- shadows: the sun's (or the nearest floodlight's), and the dark close under the car that's there in any light
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
  Object.assign(sun.shadow, { bias: -0.0008, normalBias: 0.03 });
  Object.assign(sun.shadow.camera, { left: -size * 0.75, right: size * 0.75, top: size * 0.75, bottom: -size * 0.75, near: 0.1, far: size * 6 });
  shapes.forEach((s) => { s.castShadow = s.receiveShadow = !s.material.transparent; });
  const rim = new T.DirectionalLight(0xffffff, 0);   // the floodlights on the other side at night, and lightning
  scene.add(rim);

  /** The car's underside as the road sees it, blurred. Red: is it covered (dry in rain). Alpha: how close (dark). */
  function underside() {
    const w = span.x * 1.25, d = span.z * 1.7, px = small ? 256 : 512, two = [0, 1].map(() => keep(new T.WebGLRenderTarget(px, px >> 1, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter }))), eye = new T.OrthographicCamera(-w / 2, w / 2, d / 2, -d / 2, 0, 1.3);
    eye.position.y = floor; eye.up.set(0, 0, 1); eye.lookAt(0, floor + 1, 0);
    const flat = new T.ShaderMaterial({ side: T.DoubleSide, toneMapped: false, blending: T.NoBlending, vertexShader: 'varying float h; void main() { vec4 q = projectionMatrix * modelViewMatrix * vec4(position, 1.); h = q.z * .5 + .5; gl_Position = q; }', fragmentShader: 'varying float h; void main() { gl_FragColor = vec4(1., pow(clamp(1. - h * 9., 0., 1.), .4), 0., pow(clamp(1. - h * 1.9, 0., 1.), .34)); }' });
    const wipe = new T.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, blending: T.NoBlending, uniforms: { t: num(null), d: { value: new T.Vector2() } }, vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'varying vec2 u; uniform sampler2D t; uniform vec2 d; void main() { vec4 s = vec4(0.); float k = 0.; for (int i = -8; i <= 8; i++) { float g = exp(-float(i * i) / 26.); s += g * texture2D(t, u + d * float(i)); k += g; } gl_FragColor = s / k; }' });
    const shown = shapes.map((s) => [s, s.visible]), alpha = renderer.getClearAlpha(), color = renderer.getClearColor(new T.Color()), env = scene.environment, seen = world.visible;
    scene.overrideMaterial = flat; scene.environment = null; world.visible = false;
    for (const s of shapes) if (s.material.transparent) s.visible = false;
    renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(two[0]); renderer.clear(); renderer.render(scene, eye);
    scene.overrideMaterial = null; scene.environment = env; world.visible = seen; shown.forEach(([s, on]) => { s.visible = on; });
    quad.material = wipe;
    for (let i = 0; i < 4; i++) { const r = [1.4, 0.7][i >> 1]; wipe.uniforms.t.value = two[i % 2].texture; wipe.uniforms.d.value.set(i % 2 ? 0 : r / px, i % 2 ? 2 * r / px : 0); renderer.setRenderTarget(two[1 - i % 2]); renderer.render(bakery, flatCam); }
    quad.material = full ? baker : quick;
    renderer.setRenderTarget(null); renderer.setClearColor(color, alpha);
    flat.dispose(); wipe.dispose(); two[1].dispose();
    u.under.value = two[0].texture; u.underSize.value.set(w, d);
  }
  underside();

  // ---- the ground, and the car upside down in it when it's wet
  const mirror = keep(new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType })), low = new T.PerspectiveCamera(), toMirror = new T.Matrix4();
  u.mirror.value = mirror.texture;
  const groundMat = keep(new T.MeshStandardMaterial({ metalness: 0, roughness: 0.9 }));
  groundMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { toMirror: { value: toMirror } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 gAt; varying vec4 gMirror; uniform mat4 toMirror;').replace('#include <begin_vertex>', '#include <begin_vertex>\ngAt = (modelMatrix * vec4(position, 1.)).xyz; gMirror = toMirror * vec4(gAt, 1.);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${G.GROUND_HEAD}`).replace('#include <map_fragment>', G.GROUND_COLOR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;').replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(gN, 0.)).xyz);')
      .replace('#include <aomap_fragment>', G.GROUND_LIGHT).replace('#include <opaque_fragment>', `${G.GROUND_END}\n#include <opaque_fragment>`);
  };
  const ground = new T.Mesh(keep(new T.CircleGeometry(700, 128)), groundMat);
  ground.rotation.x = -Math.PI / 2; ground.position.y = floor; ground.receiveShadow = true; ground.renderOrder = 10;
  world.add(ground);

  // ---- plants: flat cards that turn to the camera, all in one go
  const card = (list, attrs, n = list.length) => { const g = keep(new T.InstancedBufferGeometry()), p = new T.PlaneGeometry(1, 1); g.index = p.index; g.setAttribute('position', p.attributes.position); g.setAttribute('uv', p.attributes.uv); let at = 0; for (const [name, k] of attrs) { const from = at; g.setAttribute(name, new T.InstancedBufferAttribute(Float32Array.from({ length: n * k }, (_, i) => list[Math.floor(i / k)][from + i % k]), k)); at += k; } g.instanceCount = n; return g; };
  const woods = new T.Mesh(card(plantsOut(small).sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1])), [['spot', 4], ['cell', 4], ['kind', 2]]), paint(G.PLANT_VERT, G.PLANT, { side: T.DoubleSide, alphaToCoverage: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.ZeroFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor }));
  woods.frustumCulled = false; woods.renderOrder = 20; woods.visible = false;
  world.add(woods);
  pictures(T, sharp).then((p) => {
    Object.values(p).forEach(keep);
    if (gone) return Object.values(p).forEach((t) => t.dispose());
    Object.assign(u.roadTex, { value: p.road }); u.grassTex.value = p.grass; u.plants.value = p.plants; u.woods.value = p.woods;
    woods.visible = planted = true;
    draw();
  }).catch(() => {});   // without them: plain ground, no plants

  // ---- the floodlights: a mast, a bank of lamps turned to the track, and their glare
  const spot = keep((() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), r = x.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, '#fff'); r.addColorStop(0.12, '#ffffffa0'); r.addColorStop(0.35, '#ffffff30'); r.addColorStop(1, '#fff0'); x.fillStyle = r; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); })());
  const pole = keep(new T.CylinderGeometry(0.07, 0.15, TALL, 10)), bank = keep(new T.BoxGeometry(2, 0.6, 0.18)), lens = keep(new T.CircleGeometry(0.2, 18));
  const steel = keep(new T.MeshStandardMaterial({ color: 0x8b8e8f, roughness: 0.6, metalness: 0.35 })), bulbs = keep(new T.MeshBasicMaterial({ color: 0x9aa3ab }));
  const glareMat = keep(new T.SpriteMaterial({ map: spot, color: 0xfff4e2, transparent: true, depthWrite: false, blending: T.AdditiveBlending })), glares = [];
  for (const [x, z] of MASTS) {
    const g = new T.Group(), post = new T.Mesh(pole, steel), head = new T.Group(), glare = new T.Sprite(glareMat);
    post.position.y = TALL / 2; head.position.y = TALL;
    head.add(new T.Mesh(bank, steel));
    for (let i = 0; i < 4; i++) { const m = new T.Mesh(lens, bulbs); m.position.set(-0.72 + i * 0.48, 0, 0.1); head.add(m); }
    glare.position.z = 0.4; head.add(glare); glares.push(glare);
    g.add(post, head); g.position.set(x, floor, z); world.add(g); g.updateMatrixWorld(true);
    head.lookAt(x * 0.75, floor, 0);
  }

  const beams2 = [], beamU = { mist: num(0) }, cone = keep(new T.CylinderGeometry(0.5, 5.2, 1, 40, 1, true)), beamMat = paint(G.BEAM_VERT, G.BEAM, { transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.FrontSide, toneMapped: false }, beamU);
  for (const [x, z] of MASTS) {
    const from = new T.Vector3(x, floor + TALL, z), to = new T.Vector3(x * 0.35, floor, z * 0.1), m = new T.Mesh(cone, beamMat);
    m.position.copy(from).lerp(to, 0.5); m.scale.y = from.distanceTo(to); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), from.clone().sub(to).normalize());
    m.renderOrder = 75; m.visible = false; world.add(m); beams2.push(m);
  }

  // ---- the car's own lamps: a glow on each, and their light on the road
  const pool = (color, w, d, x, z) => { const m = new T.Mesh(keep(new T.PlaneGeometry(w, d)), keep(new T.MeshBasicMaterial({ map: spot, color, transparent: true, depthWrite: false, blending: T.AdditiveBlending }))); m.rotation.x = -Math.PI / 2; m.position.set(x, floor + 0.01, z); m.renderOrder = 60; world.add(m); return m; };
  const named = (re) => [...new Set(shapes.map((s) => s.material))].filter((m) => re.test(m.name));
  const lamps = named(/^Lamp (?!amber)/i), cells = named(/^Solar cells/i), was = new Map([...lamps, ...cells].map((m) => [m, [m.emissive.clone(), m.emissiveIntensity]])), halos = [], beams = [];
  for (const s of shapes.filter((x) => lamps.includes(x.material))) {
    const p = s.geometry.attributes.position, v = new T.Vector3(), front2 = /white/i.test(s.material.name);
    for (const side of [-1, 1]) {
      const b = new T.Box3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(s.matrixWorld); if (v.z * side >= 0) b.expandByPoint(v); }
      if (b.isEmpty()) continue;
      const mid = b.getCenter(new T.Vector3()), out = Math.sign(mid.x) || 1, long = b.getSize(new T.Vector3()).z;
      const halo = new T.Sprite(keep(new T.SpriteMaterial({ map: spot, color: s.material.color, transparent: true, depthWrite: false, blending: T.AdditiveBlending })));
      halo.scale.set(Math.max(0.3, long * 1.7), front2 ? 0.34 : 0.22, 1).divide(s.getWorldScale(new T.Vector3()));
      halo.position.copy(s.worldToLocal(mid.clone().setX(mid.x + out * 0.05)));   // it moves with the lamp
      s.add(halo);
      halos.push(halo);
      if (Math.abs(mid.x) > span.x * 0.35) beams.push(front2 ? pool(s.material.color, 5, 1.9, mid.x - 2.3, mid.z) : pool(s.material.color, 1.5, 1.1, mid.x + 0.45, mid.z));
    }
  }

  // ---- rain and its splashes, made when it first rains
  let rain = null, splash = null, spray = null;
  function drops() {
    const list = (n) => Array.from({ length: n }, () => [Math.random(), Math.random(), Math.random(), Math.random()]), see = { transparent: true, depthWrite: false };
    rain = new T.Mesh(card(list(small ? 1800 : 9000), [['drop', 4]]), paint(G.RAIN_VERT, G.RAIN, { ...see, side: T.DoubleSide }, { room: { value: new T.Vector3(13, 7, 13) }, tall: num(1.5) }));
    splash = new T.Mesh(card(list(small ? 160 : 620), [['drop', 4]]), paint(G.SPLASH_VERT, G.SPLASH, { ...see, side: T.DoubleSide }, { reach: { value: new T.Vector2(24, 12) } }));
    rain.renderOrder = 80; splash.renderOrder = 70;
    rain.frustumCulled = splash.frustumCulled = false;
    spray = new T.Mesh(card(list(small ? 14 : 34), [['drop', 4]]), paint(G.SPRAY_VERT, G.SPRAY, { ...see, side: T.DoubleSide }));
    spray.frustumCulled = false; spray.renderOrder = 72;
    world.add(rain, splash, spray);
  }

  // ---- going over from one light to the next
  /** Everything that's a plain number or a colour, for one look: what set() eases between. */
  function numbers(l, x) {
    const dir = (a) => { const r = (a.round - 35) * RAD, e = a.up * RAD; return [Math.cos(r) * Math.cos(e), Math.sin(e), Math.sin(r) * Math.cos(e)]; }, key = lum(x.sunCol) > 0.02;
    const moon = !key && l.flood < 0.3;
    return {
      sunDir: dir(l.sun), sunCol: x.sunCol, skyCol: x.skyCol, flood: x.flood, moonDir: dir(l.moon), duskNow: ease(1, -4, l.sun.up) * (1 - l.deck), low: Math.max(l.warm, l.sun.up < 0 ? 0.9 : 0) * (1 - l.deck), byLamp: key || moon ? 0 : 1, stars: x.stars, moonLit: l.moon.lit, disc: x.disc, fogFar: 3 / (l.km * 1000), fogLow: l.low * 0.0095 + 0.006 * ease(0.4, 1, l.rain), wet: l.wet, pools: l.pools, rainNow: l.rainNow, dry: clamp(1 - l.summer * 1.3) * (1 - l.wet * 0.6), wind: 0.6 + l.gloom,
      // the light that casts the shadow: the sun, else the nearest floodlight, else the moon
      from: key ? dir({ round: l.sun.round, up: Math.max(l.sun.up, 3) }) : moon ? dir({ ...l.moon, up: Math.max(l.moon.up, 15) }) : [0.42, 0.62, 0.66], cast: key ? x.sunCol : moon ? x.moon : by(x.flood, 0.62), soft: mix(1.2, 9, clamp(l.haze * 1.6 + l.low)) + (key ? 2.5 * l.warm : 2),
      rim: by(x.flood, 0.5), lampsOn: l.lamps ? 1 : 0, dark: l.dark, glow: l.glow, gloom: l.gloom, warm: l.warm, bulbs: l.flood > 0.3 ? 6 : 0,
    };
  }
  let now = null, from = null, to = null, cur = null, t = 1, look = null, gone = false, planted = false, flashAt = 3, flashT = 9, slowed = 0, level = small ? 0 : 2, waitSky = false;
  const info = { dark: 0, lampsOn: false, wet: 0, rain: 0, warm: 0, sun: [0, 0, 0], sky: [1, 1, 1], flood: [0, 0, 0], fog: 0 };
  const V = (q, a) => q.value.set(...a);
  /** Buildings that others put in this scene, as one box: left, right, front, height over the road. */
  function houses() {
    const b = new T.Box3();
    for (const o of scene.children) if (o.isGroup && o !== world && o !== root && o.children.length) { o.updateMatrixWorld(true); for (const g of o.children) if (g.isGroup) b.expandByObject(g.children[0]); }
    u.house.value.set(b.min.x, b.max.x, b.max.z, b.isEmpty() ? 0 : b.max.y - floor);
  }
  /** How far the car stands in their shade, 0 to 1. */
  function shaded(d, byLamp) {
    const h = u.house.value, flat = Math.hypot(d[0], d[2]);
    if (!h.w || byLamp || d[1] <= 0 || d[2] > -0.02) return 0;
    const s = h.z / d[2] * flat, x = s * d[0] / flat;
    return ease(0.3, 1.6, h.w - s * d[1] / flat) * ease(h.x - 1.5, h.x + 1.5, x) * (1 - ease(h.y - 1.5, h.y + 1.5, x));
  }
  function apply(c) {
    cur = c;
    for (const k of ['sunDir', 'sunCol', 'skyCol', 'flood', 'moonDir']) V(u[k], c[k]);
    for (const k of ['low', 'duskNow', 'byLamp', 'stars', 'moonLit', 'disc', 'fogFar', 'fogLow', 'wet', 'pools', 'rainNow', 'dry', 'wind']) u[k].value = c[k];
    u.sunDir.value.normalize();
    const big = Math.max(...c.cast, 1e-4);
    sun.color.setRGB(...by(c.cast, 1 / big)); u.carLit.value = 1 - 0.95 * shaded(c.sunDir, c.byLamp); sun.intensity = big * u.carLit.value; sun.position.set(...c.from).normalize().multiplyScalar(size * 2);
    sun.castShadow = true; sun.shadow.radius = c.soft;
    rim.color.setRGB(1, 0.97, 0.9); rim.intensity = c.rim[0]; rim.position.set(-0.55, 0.5, -0.75);
    for (const m of cells) { m.emissive.set(0x2a7dff); m.emissiveIntensity = 0.012 * c.glow; }
    for (const m of lamps) { const [e, k] = was.get(m); m.emissive.copy(c.lampsOn > 0.5 ? m.color : e); m.emissiveIntensity = c.lampsOn > 0.5 ? 3.5 : k; }
    for (const b of halos) { b.visible = c.lampsOn > 0.5; b.material.opacity = 0.25 + 0.7 * c.dark; }
    for (const b of beams) { b.visible = c.lampsOn > 0.5; b.material.opacity = 0.55 * c.dark; }
    bulbs.color.setScalar(c.bulbs > 0.1 ? c.bulbs : 0.35);
    const mist = clamp(c.fogFar * 700 + c.rainNow * 0.6 + c.fogLow * 50);
    glareMat.opacity = clamp(c.flood[0] / 3) * mix(0.5, 0.9, mist);
    for (const b of glares) { b.visible = c.flood[0] > 0.05; b.scale.setScalar(mix(3.4, 8.5, mist)); }
    if (c.rainNow > 0.01 && !rain) drops();
    if (rain) { rain.visible = splash.visible = c.rainNow > 0.01; spray.visible = c.rainNow > 0.35; }
    beamU.mist.value = mist; for (const b of beams2) b.visible = c.flood[0] * mist > 0.15;
    renderer.shadowMap.needsUpdate = true;
    if (scene.fog) { scene.fog.density = c.fogFar * 0.75 + c.fogLow * 0.7; scene.fog.color.setRGB(...c.skyCol.map((x) => x / Math.PI * 0.95)); }
    Object.assign(info, { dark: c.dark, lampsOn: c.lampsOn > 0.5, wet: c.wet, rain: c.rainNow, warm: c.warm, sun: c.sunCol, sky: c.skyCol, flood: c.flood, fog: c.fogFar });
  }
  scene.fog = new T.FogExp2(0xffffff, 0);
  const blend = (a, b, k) => Object.fromEntries(Object.keys(b).map((n) => [n, Array.isArray(b[n]) ? b[n].map((x, i) => mix(a[n][i], x, k)) : mix(a[n], b[n], k)]));

  /** The sky for a look, begun; bakeSome draws it. */
  function order(l, x) {
    airs.forEach((tex, i) => { const f = i ? x.sky.b : x.sky.a, h = tex.image.data; for (let k = 0; k < h.length; k++) h[k] = T.DataUtils.toHalfFloat(k % 4 === 3 ? 1 : f[k]); tex.needsUpdate = true; });
    const r = (l.sun.round - 35) * RAD, e = l.sun.up * RAD;
    bakeU.sunDir.value.set(Math.cos(r) * Math.cos(e), Math.sin(e), Math.sin(r) * Math.cos(e));
    for (const k of ['sunHigh', 'sunRaw', 'skyFlat', 'night', 'town', 'wb']) V(bakeU[k], x[k]);
    bakeU.dusk.value = ease(1, -4, l.sun.up) * (1 - ease(-9, -14, l.sun.up)) * (1 - l.deck);
    bakeU.rich.value = Math.max(l.warm, l.sun.up < 0 && l.sun.up > -14 ? 0.8 : 0) * (1 - l.deck);
    for (const k of ['heaps', 'deck', 'veil', 'gloom', 'km']) bakeU[k].value = l[k];
    bakeU.rain.value = l.rainNow; 
    slice = 0;
  }
  function set(l) {
    if (!l) {
      look = now = null; world.visible = false; rim.intensity = 0; scene.environment = indoors; scene.fog.density = 0; sun.castShadow = false;
      renderer.toneMapping = usual.mapping; Object.assign(camera, { near: usual.near, far: usual.far }); camera.updateProjectionMatrix(); renderer.setClearAlpha(0);
      sun.color.set(0xffffff); sun.position.set(4, 8, 5); sun.intensity = 1.4; u.wet.value = u.rainNow.value = 0;
      for (const [m, [c, k]] of was) { m.emissive.copy(c); m.emissiveIntensity = k; }
      for (const b of [...halos, ...beams]) b.visible = false;
      return draw();
    }
    const l2 = { ...l, sunOut: l.sunShare ?? 1, rainNow: l.rain }, same = JSON.stringify(l2);
    const again = !world.visible;
    world.visible = true;
    renderer.toneMapping = T.CustomToneMapping;
    Object.assign(camera, { near: 0.05, far: 900 }); renderer.setClearAlpha(1); camera.updateProjectionMatrix();
    if (same === look) { if (again) { scene.environment = outdoors.texture; apply(cur); draw(); } return; }
    look = same; now = l2;
    begin(l2, again);
    draw();
  }
  function begin(l2, again) {
    houses();
    const x = lightOf(l2);
    order(l2, x);
    from = cur; to = numbers(l2, x);
    if (fresh || again || still()) {   // at once: the first time, and for whoever wants no movement
      bakeSome(SLICES); swap(); t = 1; u.skyMix.value = 0; u.skyA.value = domes[front].texture; apply(to); reflect(); if (fresh) { fresh = false; getFull(); }
    } else { t = 0; waitSky = true; }
    draw();
  }
  function getFull() {
    const one = new T.Scene();
    one.add(new T.Mesh(quad.geometry, baker));
    renderer.setRenderTarget(domes[0]);
    const done = () => { if (gone || full) return; full = true; if (level > 0) setTimeout(prepare, 600); quad.material = baker; if (now?.heaps > 0.01) { begin(now, false); draw(); } };
    renderer.compileAsync(one, flatCam).then(done, done);
    renderer.setRenderTarget(null);
  }
  /** What rain needs, made ready beside the drawing while it's still dry, so the first drop doesn't stop the page. */
  let ready = false;
  function prepare() {
    if (ready || gone || !now) return;
    ready = 'soon';
    if (!rain) { drops(); rain.visible = splash.visible = spray.visible = false; }
    aimLow(); renderer.setRenderTarget(mirror);
    const a = renderer.compileAsync(scene, low);
    renderer.setRenderTarget(null);
    const done = () => { ready = true; if (cur?.wet > 0.15) draw(); };
    Promise.all([a, renderer.compileAsync(scene, camera)]).then(done, done);
  }
  const swap = () => { front = 1 - front; slice = -1; u.skyA.value = domes[1 - front].texture; u.skyB.value = domes[front].texture; u.skyMix.value = 0; };

  /** The road as a mirror: the world seen from under it. */
  const plane = new T.Vector3(), aim = new T.Vector3();
  function aimLow() {
    const s = renderer.getDrawingBufferSize(new T.Vector2()), k = level > 1 ? 0.5 : 0.34, w = Math.max(4, s.x * k | 0), h = Math.max(4, s.y * k | 0);
    if (mirror.width !== w || mirror.height !== h) mirror.setSize(w, h);
    camera.updateMatrixWorld();
    plane.setFromMatrixPosition(camera.matrixWorld); camera.getWorldDirection(aim);
    low.position.set(plane.x, 2 * floor - plane.y, plane.z); low.up.set(0, 1, 0).applyQuaternion(camera.quaternion); low.up.y *= -1; low.up.negate();
    low.lookAt(plane.x + aim.x, 2 * floor - plane.y - aim.y, plane.z + aim.z);
    low.projectionMatrix.copy(camera.projectionMatrix); low.projectionMatrixInverse.copy(camera.projectionMatrixInverse); low.updateMatrixWorld();
    toMirror.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(low.projectionMatrix).multiply(low.matrixWorldInverse);
  }
  function reflectRoad() {
    aimLow();
    const off = [ground, ...(rain ? [rain, splash, spray] : []), ...beams, ...beams2].map((m) => [m, m.visible]);
    off.forEach(([m]) => { m.visible = false; });
    u.floorY.value = floor - 1000;   // no low fog in it: that is in front of the road already
    u.mirror.value = null;
    renderer.setRenderTarget(mirror); renderer.clear(); renderer.render(scene, low); renderer.setRenderTarget(null);
    u.mirror.value = mirror.texture; u.floorY.value = floor;
    off.forEach(([m, on]) => { m.visible = on; });
  }

  let frames = 0;
  function step(dt, moved) {
    if (!now) return false;
    const calm = still();
    if (moved) renderer.shadowMap.needsUpdate = true;
    if (slice >= 0) { bakeSome(calm ? SLICES : 2); if (slice >= SLICES) { swap(); waitSky = false; } }
    if (t < 1 && !waitSky) {
      t = calm ? 1 : Math.min(1, t + dt / 1.6);
      const k = t * t * (3 - 2 * t);
      u.skyMix.value = k; apply(blend(from, to, k));
      if (++frames % 9 === 0 || t === 1) reflect();
      if (t === 1) { u.skyA.value = domes[front].texture; u.skyMix.value = 0; }
    }
    const pour = cur.rainNow > 0.01 && !calm;
    if (pour) {
      u.time.value = (u.time.value + dt) % 3600;
      slowed = dt > 0.036 ? slowed + 1 : Math.max(0, slowed - 0.5);   // too slow for a steady picture: one level lighter, for good
      if (slowed > 14 && level) { level--; slowed = 0; lighten(); }
    }
    // lightning: two or three flickers in a third of a second, then a wait
    let flash = 0;
    if (now.thunder && pour) {
      flashAt -= dt; flashT += dt;
      if (flashAt < 0) { flashAt = 5 + Math.random() * 9; flashT = 0; const a = camera.getWorldDirection(aim); u.boltAt.value = Math.atan2(a.z, a.x) + (Math.random() - 0.5) * 0.9; }
      if (flashT < 0.5) flash = Math.max(Math.exp(-(((flashT - 0.03) / 0.025) ** 2)), 0.6 * Math.exp(-(((flashT - 0.13) / 0.02) ** 2)), 0.9 * Math.exp(-(((flashT - 0.24) / 0.05) ** 2)));
    }
    if (hold !== null) { flash = hold; if (hold) { const a = camera.getWorldDirection(aim); u.boltAt.value = Math.atan2(a.z, a.x) - 0.2; } }
    if (flash !== u.flash.value) { u.flash.value = flash * 1.5; u.bolt.value = flash; rim.intensity = cur.rim[0] + flash * 1.6; rim.color.setRGB(...(flash > 0.05 ? [0.82, 0.88, 1] : [1, 0.97, 0.9])); }
    const shine = level > 0 && cur.wet > 0.15 && camera.position.y > floor + 0.05;
    if (shine && !ready) prepare();
    const seen = shine && ready === true;
    u.mirrored.value = seen ? (calm ? 1 : Math.min(1, u.mirrored.value + dt * 1.5)) : 0;
    if (seen) reflectRoad();
    return pour || t < 1 || slice >= 0 || (seen && u.mirrored.value < 1);
  }
  let hold = null;
  function lighten() { u.rich.value = level > 1 ? 1 : 0; if (rain) { rain.geometry.instanceCount = level > 1 ? 9000 : level ? 4000 : 1800; splash.geometry.instanceCount = level > 1 ? 620 : 240; } }
  function dispose() { gone = true; outdoors?.dispose(); scene.remove(rim); waste.forEach((x) => x.dispose()); }
  return { set, step, dispose, now: info, wetness: { wet: u.wet, rainNow: u.rainNow, time: u.time }, get planted() { return planted; }, get full() { return full; }, get level() { return level; }, set level(x) { level = x; lighten(); }, /** For pictures of a storm: hold the lightning at this strength, null to let go. */ set lightning(x) { hold = x; draw(); } };
}
