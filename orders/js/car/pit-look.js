/**
 * How the garages look (pit.js): the pictures on them, the light in them and the one material they are all drawn with. Nothing is
 * loaded: the pictures are drawn on a canvas, and which lamp reaches what is worked out once, when the garages are put up.
 */

// ---- pictures: screens, signs, drawings. Where each is: [left, top, right, bottom] of the canvas.
const SIZE = 1024;
const BOX = {
  track: [0, 0, 320, 186], lines: [320, 0, 640, 186], bars: [640, 0, 960, 186], wide: [0, 186, 520, 332], scope: [520, 186, 720, 292], supply: [720, 186, 870, 282], digits: [870, 186, 960, 226], leds: [870, 226, 1022, 246], charge: [720, 282, 910, 394],
  scales: [520, 292, 720, 422], list: [0, 332, 250, 662], plan: [250, 332, 520, 484], pack: [250, 484, 520, 640], volts: [520, 422, 648, 550], notice: [648, 422, 744, 552], resin: [744, 422, 844, 500], label: [844, 422, 944, 458], gauge: [844, 458, 908, 522], note: [908, 458, 1008, 528], board: [744, 528, 904, 638], ruler: [980, 0, 1008, 186], rule: [520, 552, 744, 562], one: [600, 700, 900, 900],
};
export const PRINTS = Object.fromEntries(Object.entries(BOX).map(([k, b]) => [k, b.map((x, i) => (x + (i < 2 ? 1.5 : -1.5)) / SIZE).map((v, i) => (i % 2 ? 1 - v : v))]));
PRINTS.full = [0, 1, 1, 0];
export const ROOMS = 16;   // at most so many garages

export function pictures(T, sharp) {
  const c = document.createElement('canvas'); c.width = c.height = SIZE;
  const x = c.getContext('2d'), rect = (a, b, w, h, f) => { x.fillStyle = f; x.fillRect(a, b, w, h); }, text = (t, a, b, s, f, w = 600, al = 'left') => { x.font = `${w} ${s}px system-ui, sans-serif`; x.fillStyle = f; x.textAlign = al; x.fillText(t, a, b); };
  const line = (pts, f, w = 2) => { x.strokeStyle = f; x.lineWidth = w; x.lineJoin = 'round'; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke(); };
  const on = (name, fn) => { const [a, b, r, d] = BOX[name]; x.save(); x.beginPath(); x.rect(a, b, r - a, d - b); x.clip(); x.translate(a, b); fn(r - a, d - b); x.restore(); };
  const wave = (w, y, amp, f, k = 0) => Array.from({ length: 60 }, (_, i) => [i / 59 * w, y + amp * (Math.sin(i * f + k) * 0.6 + Math.sin(i * f * 2.7 + k * 3) * 0.3 + Math.sin(i * f * 7.1) * 0.1)]);
  const loop = (sx, sy, dx, dy) => { const p = []; for (let i = 0; i <= 72; i++) { const a = i / 72 * Math.PI * 2; p.push([dx + sx * (Math.cos(a) + 0.24 * Math.cos(2 * a + 0.6)), dy + sy * (Math.sin(a) + 0.3 * Math.sin(3 * a) * 0.5)]); } return p; };
  rect(0, 0, SIZE, SIZE, '#888');
  on('track', (w, h) => { rect(0, 0, w, h, '#0d1a2b'); rect(0, 0, w, 20, '#18324f'); text('LIVE', 10, 15, 12, '#7dffb0', 700); line(loop(88, 52, 128, 104), '#3c5c80', 11); line(loop(88, 52, 128, 104), '#9ec7f0', 2.5); x.fillStyle = '#ff8a3a'; x.beginPath(); x.arc(206, 88, 7, 0, 7); x.fill(); [['61', '#fff'], ['4.8', '#7dffb0'], ['97', '#ffd35c']].forEach(([t, f], i) => { rect(236, 32 + i * 50, 76, 42, '#15263c'); text(t, 306, 64 + i * 50, 28, f, 700, 'right'); }); });
  on('lines', (w, h) => { rect(0, 0, w, h, '#101418'); for (let i = 0; i < 3; i++) { const y = 34 + i * 56; for (let k = 0; k < 9; k++) rect(k * 40, y - 24, 1, 48, '#26303a'); rect(0, y + 24, w, 1, '#33404c'); line(wave(w, y, 17, 0.22 + i * 0.1, i), ['#54d6ff', '#ffae3d', '#77f08a'][i], 2.4); } });
  on('bars', (w, h) => { rect(0, 0, w, h, '#f3f6f8'); rect(0, 0, w, 24, '#1f4c8f'); rect(8, 32, 74, h - 40, '#dde5ec'); for (let i = 0; i < 9; i++) { const b = 34 + 78 * Math.abs(Math.sin(i * 1.3 + 0.6)); rect(98 + i * 23, h - 14 - b, 15, b, i === 6 ? '#f26b1d' : '#2f6fc0'); } for (let i = 0; i < 6; i++) rect(14, 42 + i * 22, 40 + (i * 17) % 24, 6, '#9fb0c0'); });
  on('wide', (w, h) => { rect(0, 0, w, h, '#081420'); line(loop(64, 40, 88, 74), '#6fb4ff', 4); for (let i = 0; i < 2; i++) line(wave(210, 46 + i * 58, 18, 0.2 + i * 0.13, i * 2).map(([a, b]) => [a + 178, b]), ['#ffb34d', '#62e59a'][i], 3); [['58.2', '#fff'], ['+312 W', '#62e59a'], ['LAP 47', '#ffb34d']].forEach(([t, f], i) => text(t, w - 14, 42 + i * 42, 30, f, 700, 'right')); });
  on('scope', (w, h) => { rect(0, 0, w, h, '#d7dadb'); rect(8, 8, 124, 88, '#04140f'); for (let i = 1; i < 8; i++) rect(8 + i * 15.5, 8, 1, 88, '#134034'); for (let i = 1; i < 6; i++) rect(8, 8 + i * 14.6, 124, 1, '#134034'); line(wave(122, 38, 17, 0.42).map(([a, b]) => [a + 9, b]), '#ffe44d', 2.4); line(Array.from({ length: 12 }, (_, i) => [[9 + i * 10.3, i % 2 ? 68 : 86], [9 + (i + 1) * 10.3, i % 2 ? 68 : 86]]).flat(), '#4de3ff', 2.2); for (let i = 0; i < 9; i++) { x.fillStyle = i % 4 ? '#454b50' : '#c23b22'; x.beginPath(); x.arc(150 + (i % 3) * 18, 26 + Math.floor(i / 3) * 27, i % 3 ? 5 : 8, 0, 7); x.fill(); } });
  on('supply', (w, h) => { rect(0, 0, w, h, '#30353a'); rect(8, 8, 90, 36, '#160604'); text('24.00', 92, 36, 28, '#ff5a36', 700, 'right'); rect(8, 50, 90, 32, '#04140a'); text('1.82', 92, 76, 26, '#5dff8d', 700, 'right'); for (let i = 0; i < 2; i++) { x.fillStyle = '#b9bfc4'; x.beginPath(); x.arc(122, 26 + i * 34, 11, 0, 7); x.fill(); } });
  on('digits', (w, h) => { rect(0, 0, w, h, '#04140a'); text('350', w - 6, 33, 34, '#5dff8d', 700, 'right'); });
  on('leds', (w, h) => { rect(0, 0, w, h, '#0b0d0f'); for (let i = 0; i < 15; i++) rect(4 + i * 10, 6, 5, 7, i % 5 === 3 ? '#ffb020' : i % 7 === 6 ? '#22303a' : '#35e07a'); });
  on('charge', (w, h) => { rect(0, 0, w, h, '#06201a'); text('78%', 12, 48, 42, '#7dffb0', 700); rect(12, 62, w - 24, 20, '#12463a'); rect(12, 62, (w - 24) * 0.78, 20, '#35d07a'); text('CHARGING', 12, 102, 14, '#bfeedd', 700); });
  on('scales', (w, h) => { rect(0, 0, w, h, '#0c1622'); [['61.2', 0, 0], ['60.8', 1, 0], ['74.5', 0, 1], ['74.9', 1, 1]].forEach(([t, a, b]) => { rect(8 + a * 94, 8 + b * 44, 88, 38, '#1b3048'); text(t, 90 + a * 94, 36 + b * 44, 26, '#e9f4ff', 700, 'right'); }); text('271.4 kg', w - 10, 120, 24, '#7dffb0', 700, 'right'); });
  on('list', (w, h) => { rect(0, 0, w, h, '#fbfbf7'); rect(0, 0, w, 42, '#1f4c8f'); text('INSPECTION', w / 2, 30, 26, '#fff', 800, 'center'); for (let i = 0; i < 10; i++) { const y = 60 + i * 27; x.strokeStyle = '#59636c'; x.lineWidth = 2; x.strokeRect(16, y, 17, 17); if (i < 7) line([[18, y + 8], [24, y + 15], [36, y - 4]], '#12813f', 4); rect(46, y + 5, 90 + (i * 47) % 92, 7, '#7d8891'); } });
  on('plan', (w, h) => { rect(0, 0, w, h, '#f6f8f8'); x.strokeStyle = '#2c4f7a'; x.lineWidth = 2; x.strokeRect(5, 5, w - 10, h - 10); x.beginPath(); x.ellipse(125, 48, 96, 26, 0, 0, 7); x.stroke(); x.beginPath(); x.ellipse(112, 48, 24, 13, 0, 0, 7); x.stroke(); line([[29, 116], [60, 100], [105, 86], [140, 92], [221, 112], [221, 118], [29, 120], [29, 116]], '#2c4f7a'); for (const a of [66, 176]) { x.beginPath(); x.arc(a, 118, 10, 0, 7); x.stroke(); } line([[29, 134], [221, 134]], '#c8501a', 1.5); rect(232, 116, 30, 28, '#d5dde4'); for (let i = 0; i < 4; i++) rect(236, 14 + i * 14, 24, 4, '#a3b1bd'); });
  on('pack', (w, h) => { rect(0, 0, w, h, '#fafafa'); const p = ['#1f4c8f', '#c8501a', '#222']; for (let i = 0; i < 4; i++) { x.strokeStyle = p[0]; x.lineWidth = 3; x.strokeRect(18 + i * 46, 22, 34, 50); line([[52 + i * 46, 46], [64 + i * 46, 46]], p[1], 3); } line([[18, 92], [80, 92], [96, 110], [150, 104], [190, 120], [250, 114]], p[2], 3); text('4 x 9 = 36', 150, 146, 20, p[0], 600); text('fuse?', 24, 142, 22, p[1], 700); for (let i = 0; i < 3; i++) rect(212, 26 + i * 16, 44 - i * 9, 5, '#777'); });
  on('volts', (w, h) => { rect(0, 0, w, h, '#f3f2ec'); x.fillStyle = '#111'; x.beginPath(); x.moveTo(64, 6); x.lineTo(124, 112); x.lineTo(4, 112); x.fill(); x.fillStyle = '#ffc50a'; x.beginPath(); x.moveTo(64, 24); x.lineTo(110, 104); x.lineTo(18, 104); x.fill(); x.fillStyle = '#111'; x.beginPath(); [[70, 40], [48, 76], [62, 76], [54, 100], [82, 66], [67, 66], [76, 42]].forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.fill(); });
  on('notice', (w, h) => { rect(0, 0, w, h, '#fff'); rect(0, 0, w, 34, '#c01f16'); text('DANGER', w / 2, 25, 21, '#fff', 800, 'center'); text('HIGH', w / 2, 62, 24, '#111', 800, 'center'); text('VOLTAGE', w / 2, 86, 19, '#111', 800, 'center'); rect(14, 98, 68, 5, '#777'); rect(20, 110, 56, 5, '#777'); });
  on('resin', (w, h) => { rect(0, 0, w, h, '#f1efe6'); rect(0, 0, w, 20, '#c8501a'); text('EPOXY', 8, 44, 24, '#222', 800); rect(8, 54, 70, 5, '#777'); rect(8, 64, 50, 5, '#777'); });
  on('label', (w, h) => { rect(0, 0, w, h, '#e9e9e4'); text('METRIC', 8, 26, 22, '#222', 700); });
  on('gauge', (w, h) => { rect(0, 0, w, h, '#1f4c8f'); x.fillStyle = '#f4f4f0'; x.beginPath(); x.arc(32, 32, 29, 0, 7); x.fill(); line([[32, 32], [46, 14]], '#c01f16', 4); });
  on('note', (w, h) => { rect(0, 0, w, h, '#fffbe0'); for (let i = 0; i < 5; i++) rect(8, 10 + i * 12, 40 + (i * 23) % 42, 4, '#555'); });
  on('board', (w, h) => { rect(0, 0, w, h, '#14613c'); x.strokeStyle = '#5fb487'; x.lineWidth = 1.5; for (let i = 0; i < 14; i++) line([[8 + i * 11, 6], [8 + i * 11, 34 + (i * 13) % 40], [18 + i * 10, 50 + (i * 13) % 40], [18 + i * 10, 104]], '#3c946a', 1.5); rect(54, 34, 38, 38, '#15181b'); rect(108, 24, 26, 18, '#15181b'); rect(14, 60, 22, 30, '#c9ced2'); for (let i = 0; i < 6; i++) rect(104 + (i % 3) * 16, 62 + Math.floor(i / 3) * 18, 9, 11, ['#d8b13a', '#c9ced2', '#7a4a2a'][i % 3]); });
  on('ruler', (w, h) => { rect(0, 0, w, h, '#fafafa'); for (let i = 0; i < 38; i++) rect(0, i * 5, i % 5 ? 10 : 18, 2, i % 10 === 0 ? '#c01f16' : '#222'); });
  on('rule', (w, h) => { rect(0, 0, w, h, '#ffd76a'); for (let i = 0; i < 38; i++) rect(i * 6, 0, 2, i % 5 ? 5 : 9, '#222'); });
  on('one', (w, h) => rect(0, 0, w, h, '#fff'));
  const t = new T.CanvasTexture(c);
  Object.assign(t, { colorSpace: T.SRGBColorSpace, anisotropy: sharp });
  return t;
}

/** Unevenness: four pictures of soft spots at different sizes, that repeat without a seam. */
export function spots(T) {
  const n = 128, out = new Uint8Array(n * n * 4); let s = 9;
  const dice = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let c = 0; c < 4; c++) {
    const sum = new Float32Array(n * n);
    for (let o = 0, cells = [4, 8, 16, 64][c], w = 1; o < 3 && cells <= n; o++, cells *= 2, w /= 2) {
      const g = Float32Array.from({ length: cells * cells }, dice), k = cells / n;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = x * k, b = y * k, i = a | 0, j = b | 0, f = a - i, h = b - j, u = f * f * (3 - 2 * f), v = h * h * (3 - 2 * h), i2 = (i + 1) % cells, j2 = (j + 1) % cells; sum[y * n + x] += w * ((g[j * cells + i] * (1 - u) + g[j * cells + i2] * u) * (1 - v) + (g[j2 * cells + i] * (1 - u) + g[j2 * cells + i2] * u) * v); }
    }
    let lo = 9, hi = 0; for (const x of sum) { if (x < lo) lo = x; if (x > hi) hi = x; }
    for (let i = 0; i < sum.length; i++) out[i * 4 + c] = (sum[i] - lo) / (hi - lo) * 255;
  }
  const t = new T.DataTexture(out, n, n);
  Object.assign(t, { wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, magFilter: T.LinearFilter, minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true, needsUpdate: true });
  return t;
}

// ---- the material: three.js's own, told what each thing is made of
const HEAD = `
  uniform sampler2D prints, spotsMap, lit; uniform vec3 lampCol; uniform float wetNow, lowSun, duskNow, darkNow, marked, span[3]; uniform vec4 rooms[16]; uniform vec2 deeps[16];
  varying vec3 vP; varying vec3 vN; varying vec4 vTint; varying vec4 vLit; varying vec2 vPic; flat varying vec4 vKind; flat varying vec4 vRoom; flat varying vec2 vDeep;
  flat varying float vUnder; uniform float mirrorOn; float gThrough = 0.; float gRough, gMetal, gFilm; vec3 gBump, gEmit; vec4 gLight; vec3 gP;
  float sp(vec2 p, int c) { vec4 t = texture2D(spotsMap, p); return c == 0 ? t.r : c == 1 ? t.g : c == 2 ? t.b : t.a; }
  /** A groove every whole number, w wide each side, soft when it's far off: 1 in it. */
  float groove(float x, float w) { float f = abs(fract(x + .5) - .5), e = max(fwidth(x), 1e-4); return (1. - smoothstep(w, w + e * 1.2, f)) * clamp(w * 2.4 / e, 0., 1.); }
  float seen(float x) { return 1. - smoothstep(.22, .55, fwidth(x)); }
  float inside(vec2 q, vec2 half2, float e) { return smoothstep(half2.x + e, half2.x - e, abs(q.x)) * smoothstep(half2.y + e, half2.y - e, q.y); }
  /** What a shiny thing in a garage sees: its walls, its lamps, or out of the door (a). p, r: in the garage's own place. */
  vec4 roomAt(vec3 p, vec3 r, float rough2) {
    vec3 half3 = vec3(vRoom.z * .5, vRoom.w, vDeep.x); vec3 a = vec3(r.x > 0. ? half3.x - p.x : -half3.x - p.x, r.y > 0. ? half3.y - p.y : -p.y, r.z > 0. ? -p.z : -half3.z - p.z) / (r + sign(r) * 1e-4 + 1e-5);
    float t = min(a.x, min(a.y, a.z)); vec3 h = p + r * t; float e = .06 + rough2 * t * .55;
    vec3 wall = mix(vec3(.13, .20, .33), vec3(.68, .68, .64), smoothstep(.95 - e, .95 + e, h.y)) * (.62 + .3 * smoothstep(0., 2., h.y)); wall *= .72 + .28 * smoothstep(.0, .5, min(half3.x - abs(h.x), h.z + half3.z) + .2);
    vec3 c = r.y > 0. && t == a.y ? vec3(.36) : r.y < 0. && t == a.y ? vec3(.24) : wall; c *= lampCol * .62;
    float tube = 0.; if (r.y > .02) { vec3 q = p + r * ((half3.y - .3 - p.y) / r.y); float w = .05 + e * .5; for (int i = 0; i < 2; i++) { float z = vDeep.x > 4. ? (i > 0 ? -3.35 : -1.25) : -1.7; tube += smoothstep(w, w * .25, abs(q.z - z)) * smoothstep(half3.x * .8 + w, half3.x * .8 - w, abs(q.x)) * .05 / w; } }
    float outside = r.z > 0. ? smoothstep(0., .2 + e, h.z + .1 + e) * inside(h.xy, vec2(half3.x - .1, vDeep.y), e) * step(a.z, t + .001) : 0.;
    return vec4(mix(c, vec3(0.), outside) + lampCol * tube * 5., outside);
  }
  /** The lit doorways as wet concrete shows them. */
  vec3 doorsIn(vec3 p, vec3 r) {
    vec3 c = vec3(0.); if (r.z > -.02) return c; float t = -p.z / r.z; vec2 h = p.xy + r.xy * t; float e = .12 + t * .10;
    for (int i = 0; i < 16; i++) { vec4 m = rooms[i]; if (m.w < .1) break; vec2 q = h - m.xy; float y = max(q.y, 0.); c += lampCol * (vec3(.46, .45, .42) * smoothstep(m.z * .5 - .1 + e, m.z * .5 - .1 - e, abs(q.x)) * smoothstep(deeps[i].y + e * 2.5, deeps[i].y - e * 2.5, y) * step(m.y, .1)); }
    return c;
  }`;

/** What it's made of: colour, roughness, metal, grooves. q: along the surface, in metres. */
const COLOR = `
  gP = vP - vec3(vRoom.xy, 0.); vec3 an = abs(vN); vec2 q = an.y > .7 ? vP.xz : an.x > .7 ? vec2(vP.z, vP.y) : vP.xy; int kind = int(vKind.z + .5); bool room = vKind.w > .5;
  vec3 col = vTint.rgb * vTint.rgb; gRough = vKind.x; gMetal = vKind.y; gBump = vec3(0.); gEmit = vec3(0.); gFilm = 0.; vec3 tu = an.x > .7 ? vec3(0., 0., 1.) : vec3(1., 0., 0.), tv = an.y > .7 ? vec3(0., 0., 1.) : vec3(0., 1., 0.);
  gLight = vTint.a < .5 ? texture2D(lit, vPic) : vLit; gLight.rg *= gLight.rg; gLight.r *= 3.;
  float big = sp(q * .11, 0), mid = sp(q * .37 + .3, 1), tiny = sp(q * 1.3, 2);
  if (kind == 1) {   // painted block: a band low down, a line, dirt over the floor
    float low = gP.y; vec3 band = vec3(.075, .125, .225); col = mix(col, band, smoothstep(.952, .948, low)); col = mix(col, vec3(.72, .17, .02), smoothstep(.945, .95, low) * smoothstep(1.0, .995, low));
    float row = q.y / .2, far = groove(row, .028), up = groove(q.x / .4 + .5 * step(1., mod(row, 2.)), .014); float g = max(far, up); col *= 1. - .15 * g; float s = seen(row); gBump = tv * (fract(row + .5) - .5) * far * .8 * s; col *= mix(1., .95 + .08 * fract(sin(dot(floor(vec2(q.x / .4 + .5 * step(1., mod(row, 2.)), row)), vec2(12.9, 78.2))) * 43.7), s) * (.90 + .08 * tiny + .10 * big); col *= mix(vec3(.60, .56, .50), vec3(1.), smoothstep(-.10, .42, low + mid * .3)); gRough = mix(.42, .72, tiny); if (low < .95) gRough -= .1;
  } else if (kind == 2) {   // epoxy: flakes, joints, tyre marks, where people walk
    float fl = sp(q * 5.3, 3); col *= .93 + .14 * big; col = mix(col, vec3(.62), .30 * smoothstep(.72, .8, fl) * seen(q.x * 22.)); col = mix(col, vec3(.10), .30 * smoothstep(.76, .84, sp(q * 5.9 + .5, 3)) * seen(q.x * 22.));
    float joint = max(groove(gP.x / 2.95 , .0022), groove((gP.z + 2.5) / 2.5, .0025)); col *= 1. - .6 * joint;
    float x = gP.x + .10 + .012 * vRoom.x * gP.z + .16 * gP.z * gP.z * .3 * sin(vRoom.x), tyre = smoothstep(.055, .03, abs(abs(x) - .62)) * smoothstep(.42, .75, sp(vec2(q.x * .8, q.y * .16), 1)) * (.6 + .4 * sp(q * 3., 2)); col *= 1. - .30 * tyre;
    float worn = smoothstep(.52, .8, mid * .6 + big * .4), drip = smoothstep(.70, .95, sp(q * .031 + .13, 3)) * smoothstep(.55, .75, sp(q * .23 + .4, 1)); col = mix(col, col * 1.25, worn * .5); col *= 1. - .30 * drip; col *= .74 + .4 * sp(q * .043 + .7, 1); col *= mix(vec3(.86, .82, .76), vec3(1.), smoothstep(.0, .5, min(vRoom.z * .5 - abs(gP.x), gP.z + vDeep.x) + mid * .3 - .1));
    gRough = .10 + .16 * mid + .20 * worn + .25 * tyre + .05 * tiny; gRough = mix(gRough, .12, drip); gBump = vec3(sp(q * .9, 2) - .5, 0., sp(q * .9 + .4, 2) - .5) * .018;
  } else if (kind == 3) { float f = q.x / .19, c2 = fract(f); float k2 = seen(f); gBump = tu * (smoothstep(.0, .16, c2) * smoothstep(.34, .18, c2) - smoothstep(.5, .66, c2) * smoothstep(.84, .68, c2)) * .75 * k2; col *= .86 + .14 * big; col *= 1. - .22 * smoothstep(.16, .5, c2) * smoothstep(.84, .5, c2) * k2; gRough += .12 * mid;
  } else if (kind == 4) { float f = q.y / .085, c2 = fract(f); gBump = tv * (c2 - .5) * -1.1 * seen(f); col *= 1. - .55 * groove(f, .07); col *= .88 + .16 * big; gRough += .15 * tiny;
  } else if (kind == 5) { float b = sp(vec2(q.x * .35, q.y * 9.), 3); col *= .86 + .2 * b * seen(q.y * 90.) + .08 * mid; gRough += .16 * (mid - .35); gBump = tv * (b - .5) * .05;
  } else if (kind == 6) { vec2 w = q * 46.; float s = seen(max(w.x, w.y)); float tw = step(.5, fract((floor(w.x) + floor(w.y)) * .25)); vec2 f = fract(w) - .5; col *= mix(1., mix(.72, 1.7, tw), s); gBump = (tw > .5 ? tu * f.x : tv * f.y) * .5 * s; gRough += .06 * mid;
  } else if (kind == 7) { float g = sp(vec2(q.x * .22, (an.y > .7 ? q.y : q.y) * 2.6), 2), r2 = sp(vec2(q.x * .10, q.y * 1.1), 1); col *= .70 + .42 * g; col = mix(col, col * vec3(.72, .60, .48), .5 * r2); col *= 1. - .35 * smoothstep(.72, .85, mid); gRough += .12 * tiny;
  } else if (kind == 8) { col *= .8 + .5 * tiny; col += .012 * smoothstep(.5, .9, mid); gRough -= .1 * mid;
  } else if (kind == 9) { float a = sp(q * .9, 1), b = sp(q * .9 + vec2(.012, 0.), 1), c2 = sp(q * .9 + vec2(0., .012), 1); gBump = (tu * (b - a) + tv * (c2 - a)) * 3.2; col *= .82 + .3 * a;
  } else if (kind == 10) { col = texture2D(prints, vPic).rgb * .86;
  } else if (kind == 11) { vec3 s = texture2D(prints, vPic).rgb; gEmit = s * (.55 + .75 * darkNow) * .9; col = vec3(.02);
  } else if (kind == 12) { gEmit = lampCol * 3.4; col = vec3(.8);
  } else if (kind == 13) {   // the concrete in front: slabs, a drain, painted lines, oil
    vec2 c2 = vec2(vP.x, vP.z); float cl = seen(q.x * 14.); col *= .80 + .24 * big + .16 * (mid - .5) + .16 * (tiny - .5) + .12 * (sp(q * 6., 3) - .5) * cl;
    float j = max(groove((c2.x - vRoom.x + .5 * vRoom.z) / (vRoom.z * .5), .0032), groove((c2.y - 1.55) / 2.6, .003)); col *= 1. - .62 * j; col *= 1. - .10 * smoothstep(.07, .0, abs(fract((c2.y - 1.55) / 2.6 + .5) - .5));
    float x = gP.x + .3 * sin(c2.y * .5 + vRoom.x), tyre = smoothstep(.12, .05, abs(abs(x) - .62)) * smoothstep(.2, .7, sp(vec2(q.x * .7, q.y * .15), 1)); col *= 1. - .30 * tyre;
    float oil = smoothstep(.76, .86, sp(q * .21 + .42, 1)); col *= 1. - .42 * oil; col = mix(col, col * vec3(.74, .72, .70), smoothstep(.55, .85, sp(vec2(q.x * .3, q.y * .06) + .2, 1)) * .6);
    float drain = smoothstep(.115, .105, abs(c2.y - .42)); float bars = smoothstep(.2, .3, abs(fract(q.x * 22.) - .5)); vec3 grate = vec3(.17, .175, .18) * mix(.62, mix(.22, 1.25, bars), seen(q.x * 22.)); col = mix(col, grate, drain); col *= 1. - .35 * smoothstep(.16, .12, abs(c2.y - .42)) * (1. - drain);
    float chip = smoothstep(.30, .62, sp(q * .8 + .1, 2) * .75 + mid * .4); float yellow = smoothstep(.055, .045, abs(c2.y - .86)), blue = smoothstep(.17, .16, abs(c2.y - 2.62)); col = mix(col, vec3(.62, .36, .02), yellow * chip * .9); col = mix(col, vec3(.035, .10, .29) * (.85 + .3 * tiny), blue * mix(.5, .93, chip));
    float bay = smoothstep(.05, .04, abs(abs(gP.x) - vRoom.z * .5 - .13)) * smoothstep(.86, .9, c2.y) * smoothstep(2.4, 2.36, c2.y); col = mix(col, vec3(.55, .55, .52), bay * chip * .85);
    gRough = .84 - .22 * oil - .1 * (yellow + blue); gFilm = wetNow * smoothstep(-.1, .45, wetNow * 1.3 - .75 * (1. - big) + .2 * mid) * (1. - .7 * smoothstep(.7, .0, c2.y)); col *= mix(1., .36, gFilm); gRough = mix(gRough, .2, gFilm); gBump = vec3(sp(q * 2.1, 3) - .5, 0., sp(q * 2.1 + .5, 3) - .5) * mix(.16, .035, gFilm) * cl;
  } else if (kind == 14) { gEmit = col * (.10 + .9 * darkNow); 
  } else if (kind == 15) {   // the board: a painted sheet, washed from the lamps over it when it's dark
    vec2 s = vPic; col *= .92 + .16 * big; gEmit = vec3(.022, .062, .17) * lampCol * darkNow * (.34 + 1.0 * exp(-(1. - s.y) * 3.) * (.72 - .28 * cos(s.x * vRoom.z * 4.14))); col *= 1. - .25 * smoothstep(.75, 1., sp(vec2(q.x * .8, q.y * .05), 1)) * smoothstep(.4, 1., s.y);
  } else if (kind == 16) { vec2 f = fract(q / .05) - .5; float s = seen(q.x / .05); col *= mix(.93, 1. - .8 * smoothstep(.17, .11, length(f)), s); col *= .9 + .12 * mid;
  } else if (kind == 17) {   // painted block outside: rain has run down it, and splashed up
    float row = q.y / .2, g = max(groove(row, .03), groove(q.x / .4 + .5 * step(1., mod(row, 2.)), .015)); col *= 1. - .17 * g;
    float run = sp(vec2(q.x * .9, q.y * .035), 1); col *= mix(vec3(1.), vec3(.70, .67, .61), smoothstep(.55, .9, run) * smoothstep(1.2, 5., vP.y) * .7); col *= mix(vec3(.66, .62, .55), vec3(1.), smoothstep(.0, .5, vP.y + mid * .25)); col *= .92 + .14 * big; col *= mix(1., .72, wetNow);
  } else if (kind == 18) { vec2 c2 = vPic * vec2(12., 8.), f = abs(fract((c2 - vec2(0.)) * 1.) - .5); vec2 uv2 = vec2((vPic.x - .5874) / .29, (vPic.y - .1226) / .194) * vec2(9., 6.); f = abs(fract(uv2) - .5); float gap = max(smoothstep(.475, .485, max(f.x, f.y)), smoothstep(.90, .915, f.x + f.y)); col = mix(col * (.8 + .5 * sp(floor(uv2) * .37, 3)), vec3(.62), gap); float fing = smoothstep(.3, .5, abs(fract(uv2.y * 3.) - .5)); col = mix(col, vec3(.16, .18, .25), .35 * fing * (1. - gap)); gRough = mix(.12, .5, gap);
  } else { col *= .93 + .12 * mid; gRough = clamp(gRough + .16 * (mid - .4), .06, 1.); }
  if (!room && kind != 13) gRough = mix(gRough, gRough * .6, wetNow * step(.3, vN.y + .5));
  float litUp = room ? 0. : step(abs(marked - vDeep.y), -1.);
  bool mine = abs(vLit.a * 255. - marked) < .5;
  if (mine && !room) { if (kind == 14) gEmit = vec3(1.9, .50, .05); else if (kind == 15) { col = vec3(.46, .075, .004); gEmit = vec3(.42, .062, .002) * (.55 + .5 * darkNow); } else if (kind == 13) gEmit = col * vec3(1.5, .40, .05) * exp(-vP.z * 1.1) * (.30 + .5 * darkNow) * smoothstep(vRoom.z * .5 + .3, vRoom.z * .5 - .5, abs(gP.x)); else if (kind == 17) gEmit = col * vec3(1., .26, .03) * (.25 + .15 * darkNow); }
  diffuseColor.rgb = col;`;

/** The sun, only where it comes in at the door or past the roof. */
const SUN = `
  vec3 toSun = inverseTransformDirection(directionalLight.direction, viewMatrix); float sunOn = 1.;
  if (UNROLLED_LOOP_INDEX == 0) {
    if (room) { vec3 h = gP + toSun * (-gP.z / max(toSun.z, 1e-3)); float t = -gP.z / max(toSun.z, 1e-3), e = .015 + .02 * t; sunOn = toSun.z > .01 ? inside(h.xy, vec2(vRoom.z * .5 - .1, vDeep.y), e) * smoothstep(.35, .85, gLight.b) : 0.; }
    else if (vP.z > .05 || kind == 13) { if (toSun.z < -.01) { float t = vP.z / -toSun.z, e = .04 + t * .015; vec2 h = vP.xy + toSun.xy * t; sunOn = 1. - smoothstep(span[2] + e, span[2] - e, h.y) * smoothstep(span[0] - e, span[0] + e, h.x) * smoothstep(span[1] + e, span[1] - e, h.x); } }
    else if (vP.y > .1 && vN.z > .5 && toSun.z > .01) { float roof = span[2] - .16, hang = (.52 - vP.z) * toSun.y / toSun.z; sunOn = smoothstep(roof - hang + .02, roof - hang - .02, vP.y); }
  } else sunOn = room ? 0. : kind == 13 ? .45 : 1.;
  directLight.color *= sunOn;`;

/** After three.js's own light: how open each place is to the sky, the lamps, and what shiny things show of the garage. */
const LIGHT = `
  vec3 eye2 = normalize(vWorld - cameraPosition), nW = normalize(inverseTransformDirection(normal, viewMatrix)), rW = reflect(eye2, nW); float nv = max(dot(-eye2, nW), 0.), fres = pow(1. - nv, 5.) * (1. - gRough) ;
  vec3 base = diffuseColor.rgb * (1. - gMetal); vec3 f0 = mix(vec3(.04), diffuseColor.rgb, gMetal), F = f0 + (max(vec3(1. - gRough), f0) - f0) * pow(1. - nv, 5.);
  if (room) {
    if (kind != 11) reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(1.2));
    { vec3 d = reflectedLight.indirectDiffuse; reflectedLight.indirectDiffuse = mix(vec3(dot(d, vec3(.3, .6, .1))), d, .35) * vec3(1.05, 1., .93) * gLight.g * 1.75; }   // daylight, most of it off the concrete outside
    vec4 seenIn = gRough > .6 && kind != 2 ? vec4(lampCol * .3, 0.) : roomAt(gP, rW, gRough); float dim = mix(.45, 1., gLight.b) * smoothstep(.0, .55, gLight.r + gLight.g + .12);
    reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * seenIn.a * dim + seenIn.rgb * F * dim * mix(1., .55, gRough);
    reflectedLight.indirectDiffuse += base * lampCol * gLight.r * mix(vec3(1.), vec3(1.03, .99, .92), smoothstep(1.2, 0., gP.y));
    if (kind == 2) { float k = (.035 + .75 * pow(1. - nv, 4.)) * (1. - gRough * 1.5); diffuseColor.a = 1.; reflectedLight.indirectSpecular *= mirrorOn > .5 ? .35 : 1.; gThrough = clamp(k, 0., .6); }
  } else {
    float open = gLight.b; vec3 id = reflectedLight.indirectDiffuse; id = mix(vec3(dot(id, vec3(.3, .6, .1))), id, 1. - .45 * lowSun); id *= (1. - .30 * lowSun) * (1. - (kind == 13 ? .70 : .12) * duskNow) * open;
    float bounce = 0.; if (kind != 13 && vN.z > -.5 && vP.z < .8) { vec2 e = max(vec2(abs(gP.x) - vRoom.z * .5, gP.y - vDeep.y), 0.); bounce = .34 * exp(-length(e) * 1.5) * (1. - .55 * smoothstep(.4, 2.6, gP.y)); float up = gP.y - vRoom.w; bounce += .20 * smoothstep(0., 1.6, up) * step(0., vN.z) * smoothstep(-.4, .05, vP.z); bounce *= darkNow; }
    reflectedLight.indirectDiffuse = id + base * lampCol * (gLight.r + bounce); reflectedLight.indirectSpecular = mix(vec3(dot(reflectedLight.indirectSpecular, vec3(.3, .6, .1))), reflectedLight.indirectSpecular, .6) * open * (kind == 13 ? mix(.16, .42, gFilm) : kind == 15 ? .15 : .6); if (kind == 15) reflectedLight.directSpecular *= .15;
    if (kind == 13 && gFilm > .02) { float k = (.02 + .98 * pow(1. - nv, 5.)) * gFilm; if (rW.z < 0.) { float t = -vP.z / rW.z; reflectedLight.indirectSpecular *= 1. - .75 * smoothstep(span[2] + .8, span[2] - .8, vP.y + rW.y * t); } reflectedLight.indirectSpecular += doorsIn(vP, rW) * k * 1.3; }
  }`;

/** through: a polished floor, which lets what's drawn upside down under it show, as much as it shines. */
export function material(T, uniforms, through) {
  const mat = new T.MeshStandardMaterial({ roughness: 1, metalness: 0, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: through ? T.SrcAlphaFactor : T.ZeroFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 tint, surf, bake; attribute vec2 pic; uniform vec4 rooms[16]; uniform vec2 deeps[16];
      varying vec3 vP, vWorld; flat varying float vUnder; varying vec3 vN; varying vec4 vTint; varying vec4 vLit; varying vec2 vPic; flat varying vec4 vKind; flat varying vec4 vRoom; flat varying vec2 vDeep;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n int z0 = int(surf.w + .5), z1 = z0 & 31; vP = position; vN = normal; vTint = tint; vLit = vec4(bake.rgb, float(z1) / 255.); vPic = pic; vKind = vec4(surf.x / 255., surf.y / 255., surf.z, z0 >= 32 ? 1. : 0.); vRoom = rooms[z1]; vDeep = deeps[z1]; vWorld = (modelMatrix * vec4(position, 1.)).xyz; vUnder = modelMatrix[1][1] < 0. ? 1. : 0.;').replace('#include <fog_vertex>', '#include <fog_vertex>\n if (vUnder > .5 && cameraPosition.y < modelMatrix[3].y) gl_Position = vec4(2., 2., 2., 1.);');
    const lights = T.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );\n{ ${SUN} }`), maps = T.ShaderChunk.lights_fragment_maps.replace('getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )', '( gRough > .55 ? iblIrradiance * RECIPROCAL_PI : getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) )').replace('getIBLIrradiance( geometryNormal )', 'getIBLIrradiance( room ? normalize( ( viewMatrix * vec4( 0., .45, .9, 0. ) ).xyz ) : geometryNormal )');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWorld; ${HEAD}`).replace('#include <map_fragment>', COLOR.replace(/^\s*float litUp.*\n/m, ''))
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gRough, .05, 1.);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix * vec4(gBump, 0.)).xyz);').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = gEmit;')
      .replace('#include <lights_fragment_begin>', lights).replace('#include <lights_fragment_maps>', maps).replace('#include <aomap_fragment>', LIGHT).replace('#include <opaque_fragment>', 'if (vUnder > .5) outgoingLight *= kind == 12 ? 1. : exp(-gP.y * .55);\n#include <opaque_fragment>').replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.a = gThrough;');
  };
  return mat;
}
