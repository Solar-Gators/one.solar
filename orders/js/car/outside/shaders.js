/** The drawing code of world.js: sky, clouds, haze, ground, plants and rain. Distances in metres, light already set for the camera. */
export const COMMON = `
  uniform sampler2D skyA, skyB, chance; uniform float skyMix, fogFar, fogLow, floorY, flash; uniform vec3 sunDir, sunCol, skyCol;
  const float ONE_PI = 3.14159265;
  vec2 skyUv(vec3 d) { return vec2(atan(d.z, d.x) / (2. * ONE_PI) + .5, sqrt(asin(clamp(d.y, 0., 1.)) / (.5 * ONE_PI)) * .996 + .002); }
  vec4 skyAt(vec3 d) { vec2 u = skyUv(d); return mix(texture2D(skyA, u), texture2D(skyB, u), skyMix); }
  /** Haze is the colour of the sky at the horizon behind it. */
  vec3 hazeOf(vec3 d) { vec2 h = normalize(d.xz + 1e-5); vec2 s = vec2(-h.y, h.x) * .12; vec3 far = (skyAt(normalize(vec3(h.x, .004, h.y))).rgb * 2. + skyAt(normalize(vec3(h.x + s.x, .005, h.y + s.y))).rgb + skyAt(normalize(vec3(h.x - s.x, .005, h.y - s.y))).rgb) * .25; return mix(far, (mix(vec3(dot(skyCol, vec3(.3, .6, .1))), skyCol, .35) + sunCol * (.12 + .5 * pow(max(dot(normalize(d), sunDir), 0.), 6.))) / ONE_PI, min(fogLow * 80., .8)) * (1. + flash * .5); }
  /** How much of a thing t metres away the haze hides, and the fog lying low between. */
  float hides(float eyeY, float dy, float t) { float k = dy / 7.; k = abs(k) < 1e-4 ? 1e-4 : k; return 1. - exp(-fogFar * t - fogLow * exp(-max(eyeY - floorY, 0.) / 7.) * (1. - exp(-min(k * t, 60.))) / k); }
  float n2(vec2 p) { return texture2D(chance, p).b; }`;

export const SKY_VERT = 'varying vec3 dir; void main() { dir = position; vec4 q = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.); gl_Position = q.xyww; }';

/** The sky as it's seen: the finished picture of it, with what must stay sharp (sun, moon, stars, lightning) and the haze low down. */
export const SKY = `
  varying vec3 dir; uniform float stars, moonLit, disc, time, bolt, boltAt; uniform vec3 moonDir, eye;
  ${COMMON}
  float h1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  void main() {
    vec3 d = normalize(dir); vec4 s = skyAt(d); vec3 c = s.rgb; float seen = s.a;
    c += c * flash * (.12 + 1.6 * exp(-pow(abs(atan(d.z, d.x) - boltAt), 2.) * 3.) * smoothstep(.0, .25, d.y));
    float m = dot(d, sunDir); c = mix(c, max(c, sunCol / max(sunCol.r, .001) * 14.), disc * smoothstep(.99996, .999975, m) * smoothstep(.02, .3, seen));
    if (stars > .01 && d.y > 0.) {
      vec2 g = vec2(atan(d.z, d.x) * 70. * sqrt(1. - d.y * d.y * .9), d.y * 78.), id = floor(g); vec2 f = fract(g) - .5 - (vec2(h1(id + 3.), h1(id + 7.)) - .5) * .7;
      float r = h1(id); c += mix(vec3(1., .86, .7), vec3(.75, .85, 1.), h1(id + 9.)) * smoothstep(.085, .0, length(f)) * pow(max(r - .72, 0.) * 3.57, 4.) * stars * seen * smoothstep(.02, .3, d.y);
    }
    float q = dot(d, moonDir);
    if (q > .999) {
      vec3 x = normalize(cross(moonDir, vec3(0., 1., 0.))), y = cross(x, moonDir); vec2 p = vec2(dot(d, x), dot(d, y)) / .0062; float r = length(p);
      vec3 n = vec3(p, sqrt(max(0., 1. - r * r))); float a = acos(clamp(1. - 2. * moonLit, -1., 1.)); float lit = smoothstep(-.03, .12, dot(n, vec3(sin(a), 0., -cos(a))));
      c = mix(c, vec3(1.25, 1.2, 1.08) * (.72 + .36 * n2(p * .13 + .3)) * (lit + .015), smoothstep(1., .93, r) * smoothstep(.05, .5, seen) * step(.001, moonDir.y) * min(1., stars * 1.6 + .25));
    }
    if (bolt > .01) {
      float up = d.y, x = atan(d.z, d.x) - boltAt; float w = (n2(vec2(up * 1.9, boltAt)) - .5) * .22 + (n2(vec2(up * 9., boltAt + .4)) - .5) * .045, b = abs(x - w), s2 = abs(x - w - (.30 - up) * .55 * step(up, .30) - (n2(vec2(up * 7., boltAt + .8)) - .5) * .06);
      float on = smoothstep(.62, .3, up) * step(0., up); c += vec3(.8, .86, 1.) * bolt * on * (smoothstep(.0028, .0007, b) * 9. + .012 / (b + .012) * .8 + step(.12, up) * smoothstep(.0016, .0004, s2) * 5.);
    }
    c = mix(c, hazeOf(d), hides(eye.y, d.y, 2500.) * smoothstep(.42, .0, d.y));
    c += (h1(gl_FragCoord.xy * .37) - .5) * .004;
    gl_FragColor = vec4(c, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Draws the whole sky once, clouds and all, into a long picture: round, by height. Alpha: how much of what's behind the clouds shows. */
export const BAKE = `
  varying vec2 at; uniform sampler2D airA, airB, chance; uniform vec3 sunDir, sunHigh, sunRaw, skyFlat, night, town; uniform vec3 wb; uniform float rich, dusk; uniform float heaps, deck, veil, gloom, seed, km, rain;
  const float ONE_PI = 3.14159265, TALL = 1.05;
  float glow(float c, float g) { return .0796 * (1. - g * g) / pow(1. + g * g - 2. * g * c, 1.5); }
  float n2(vec2 p) { return textureLod(chance, p, 0.).b; } /** Smooth however close: the card's own blending goes in steps. */
  vec2 far2(vec2 p) { p = p * 256. - .5; vec2 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); i = (i + .5) / 256.; vec2 e = vec2(1. / 256., 0.); return mix(mix(textureLod(chance, i, 0.).ba, textureLod(chance, i + e.xy, 0.).ba, f.x), mix(textureLod(chance, i + e.yx, 0.).ba, textureLod(chance, i + e.xx, 0.).ba, f.x), f.y); }
  float f2(vec2 p) { return textureLod(chance, p, 0.).a; }
  float n9(vec2 p) { return far2(p).x; } float f9(vec2 p) { return far2(p).y; }
  float n3(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); vec2 u = (i.xy + vec2(37., 17.) * i.z + f.xy + .5) / 256.; vec2 r = textureLod(chance, u, 0.).yx; return mix(r.x, r.y, f.z); }
  /** Fair-weather clouds: at most one to a square of 2.6 km, wider than high, on a flat foot at the same height. p in km, y from the foot. */
  float one(vec3 p, vec2 shift, float share, bool fine) {
    vec2 g = p.xz / 2.6 + shift, id = floor(g); vec4 a = textureLod(chance, (id + .5) / 256., 0.), b = textureLod(chance, (id + 90.5) / 256., 0.); if (a.r > share) return 0.;
    float R = mix(.42, 1.12, b.r * b.r) , T = R * mix(.42, .72, a.g); vec2 c = (g - id - .5) * 2.6 - (vec2(b.g, a.g) - .5) * 2. * (1.2 - R);
    float turn = b.g * 6.3; c = vec2(c.x * cos(turn) + c.y * sin(turn), (c.y * cos(turn) - c.x * sin(turn)) * 1.45);
    float r = length(c) / R + (n2(p.xz * .33 + .2) - .5) * .62; if (r > 1.) return 0.;
    float top = T * sqrt(1. - r * r) * (.42 + 1.05 * n2(p.xz * .47 + .6)), d = (top - p.y) / (.42 * R); if (d < 0.) return 0.;
    d = min(d, (1. - r) * 2.4);                                                  // thins out to its sides
    if (!fine) return clamp(d * 1.6, 0., 1.);
    vec3 q = p * 5.2; float puff = 0., w = .55; for (int i = 0; i < 4; i++) { puff += w * (1. - abs(2. * n3(q) - 1.)); q = q * 2.17 + 5.; w *= .5; }
    return clamp((d - (1.03 - puff) * mix(.5, .95, clamp(p.y / T, 0., 1.))) * mix(3.4, 2., rich), 0., 1.) * smoothstep(0., .05, p.y);
  }
  float cloud(vec3 p, float h, bool fine) { p.y = h * TALL; float share = heaps * 1.05; return max(one(p, vec2(seed), share, fine), heaps > .3 ? one(p, vec2(.47, .53) + seed, share * .55, fine) : 0.); }
  void main() {
    float az = (at.x - .5) * 2. * ONE_PI, v = clamp((at.y - .002) / .996, 0., 1.), el = v * v * .5 * ONE_PI; vec3 d = vec3(cos(az) * cos(el), sin(el), sin(az) * cos(el));
    float m = dot(d, sunDir), off = acos(clamp(dot(normalize(d.xz + 1e-6), normalize(sunDir.xz + 1e-6)), -1., 1.)) / ONE_PI;
    vec2 t = vec2((off * 35. + .5) / 36., (sqrt(el / (.5 * ONE_PI)) * 39. + .5) / 40.);
    vec3 c = (texture2D(airA, t).rgb + texture2D(airB, t).rgb * (.65 * glow(m, .8) + .35 * glow(m, .3))) * wb;
    { float l = dot(c, vec3(.2126, .7152, .0722)); c = max(mix(vec3(l), c, 1. + .55 * rich), 0.); c *= mix(vec3(1.), mix(vec3(1.25, .92, .62), vec3(.72, .90, 1.22), smoothstep(.02, .42, d.y)), rich * .75); c *= mix(vec3(1.), mix(mix(vec3(2.3, 1.35, 1.15), vec3(2.2, 1.55, .95), smoothstep(.02, .09, d.y)), vec3(.46, .70, 1.18), smoothstep(.06, .42, d.y)), dusk);
      c *= mix(vec3(1.), vec3(.50, .74, .98), smoothstep(.02, .42, d.y) * smoothstep(8., 20., km) * (1. - max(rich, dusk))); }
    vec3 rim = (texture2D(airA, vec2(t.x, .1)).rgb + texture2D(airB, vec2(t.x, .1)).rgb * .09) * wb;
    c += night * (.55 + .9 * exp(-d.y * 5.)) + town * exp(-d.y * 7.) * (1. + .5 * cos(az - 2.1));
    float seen = 1.; vec3 up = skyFlat / ONE_PI;
    if (veil > .01 && d.y > .01) {   // thin ice cloud, drawn out by the wind
      vec2 p = d.xz / (d.y + .13) * .30 + seed; p += (vec2(n9(p * .3), n9(p * .3 + .4)) - .5) * .08;
      float a = smoothstep(.48, 1.0, n9(p * vec2(.10, .5)) * .55 + f9(p * vec2(.12, 1.1)) * .5) * veil * smoothstep(.02, .22, d.y);
      c = mix(c, sunHigh * (.10 + .9 * glow(m, .7)) + up, a * .32); seen *= 1. - a * .35;
    }
    #ifndef QUICK
    if (heaps > .01 && d.y > .008) {
      const float LOW = 1.05; float H = TALL, near = LOW / (d.y + .012), far = min((LOW + H) / (d.y + .012), 42.), n = 72., gap = (far - near) / n;
      float j = textureLod(chance, gl_FragCoord.xy / 256., 0.).r, through = 1.; vec3 lit = vec3(0.); float where = 0., all = 0.;
      float clearing = smoothstep(.985, .9985, m);   // no cloud stands before a sun that is shining
      vec3 toSun = normalize(sunDir + vec3(0., .06, 0.));
      if (near < far) for (float i = 0.; i < n; i++) {
        float s = near + (i + j) * gap; vec3 p = d * s; float h = (s * (d.y + .012) - LOW) / H; if (h < 0. || h > 1.) continue;
        float k = cloud(p, h, true) * (1. - clearing) * smoothstep(30., 14., s); if (k < .01) continue;
        float shade = 0.; for (float q = 1.; q < 5.; q++) { float w = q * q * .055; vec3 r = p + toSun * w; float hh = h + toSun.y * w / H; if (hh > 1.) break; shade += cloud(r, max(hh, 0.), q < 3.) * w * .9; }
        float take = 1. - exp(-k * gap * 13.), direct = exp(-shade * 11.) + .22 * exp(-shade * 2.2);
        vec3 col = sunHigh * direct * (.27 + .55 * glow(m, .75) * exp(-k * 1.5)) * mix(.7, 1.05, h) + up * mix(.40, 1.05, h) * (1. - gloom * .45) + rim * .30 * rich;
        lit += through * take * col; where += through * take * s; all += through * take; through *= 1. - take; if (through < .015) break;
      }
      if (all > .001) { float a = 1. - through, away = 1. - exp(-(where / all) * 1.0 / max(km, 8.)); c = c * through + mix(lit, rim * a, clamp(away, 0., .92)) ; seen *= through; }
    }
    #endif
    if (deck > .01) {   // a closed layer: light comes through it, most overhead; under rain it hangs in rags
      vec2 p = d.xz / (d.y + .16) * .55; vec2 bend = (vec2(n9(p * .11 + seed), n9(p * .11 + seed + .5)) - .5) * .7;
      float a = n9(p * .10 + bend * .25 + seed) * .6 + n9(p * .27 + bend * .4) * .4, b = f9(p * .42 + bend), rag = a * .7 + b * .3;
      vec3 through = (sunRaw * max(sunDir.y, 0.) + skyFlat) / ONE_PI * mix(.52, .085, gloom), tone = mix(vec3(1.), vec3(.90, 1., 1.), gloom * .7);
      float deep = mix(.35, 1.35, gloom), low = smoothstep(.32, .0, d.y);
      vec3 l = through * tone * (.62 + .62 * d.y) * exp((.5 - rag) * deep * 1.5 * mix(1., .35, rain * smoothstep(.5, .1, d.y)));
      l *= 1. + low * gloom * .75 * smoothstep(.0, .06, d.y + .05);                                                            // the lighter gap under a dark layer
      l += (night * 1.2 + town * 1.3 * exp(-d.y * 3.)) * (.7 + .6 * rag);
      float cover = deck >= .97 ? 1. : smoothstep(1. - deck * 1.05, 1.25 - deck * .9, rag + .1) * smoothstep(.10, .36, d.y);   // a gap over the horizon where it's breaking up
      c = mix(c, l, cover); seen *= 1. - cover;
    }
    gl_FragColor = vec4(max(c, 0.), seen);
  }`;

/** What the car reflects: the sky, the woods as a dark band, the ground, and the floodlights. */
export const AROUND = `
  varying vec3 dir; uniform vec3 ground, woods, lamp; uniform float low; uniform vec2 masts[6];
  ${COMMON}
  void main() {
    vec3 d = normalize(dir), c = skyAt(vec3(d.x, max(d.y, 0.), d.z)).rgb;
    float a = atan(d.z, d.x), h = .075 + .06 * n2(vec2(a * .35, .2)); c = mix(vec3(dot(c, vec3(.3, .6, .1))), c, 1. - .5 * low); c = mix(c, mix(woods, hazeOf(d), hides(1., 0., 110.)), smoothstep(h + .02, h - .02, d.y));
    float road = smoothstep(.9, .5, abs(d.z / max(-d.y, .02)) / 5.); c = mix(c, ground * mix(.62, 1., road), smoothstep(.01, -.04, d.y));
    for (int i = 0; i < 6; i++) c += lamp * smoothstep(.9975, .9993, dot(d, normalize(vec3(masts[i].x, 9.6, masts[i].y))));
    gl_FragColor = vec4(c, 1.);
  }`;

export const PLANT_VERT = `
  attribute vec4 spot, cell; attribute vec2 kind; varying vec2 vUv; varying vec3 vAt; varying vec2 card; varying float tint, far, dist; uniform float time, wind;
  void main() {
    vec3 base = vec3(spot.x, floorAt, spot.y); vec2 to = cameraPosition.xz - base.xz; dist = length(to);
    vec2 side = normalize(vec2(to.y, -to.x)); if (kind.y > .5) side = normalize(vec2(-spot.y, spot.x));
    float w = abs(spot.z), flip = sign(spot.z), sway = kind.y > .5 ? 0. : (sin(time * 1.7 + spot.x) + .5 * sin(time * 3.9 + spot.y * 2.)) * uv.y * uv.y * wind * .02 * spot.w;
    vec3 p = base + vec3(side.x, 0., side.y) * (position.x * w + sway) + vec3(0., uv.y * spot.w - .02, 0.);
    vUv = vec2(cell.x + (flip > 0. ? uv.x : 1. - uv.x) * cell.z, cell.y + (1. - uv.y) * cell.w); vAt = p; card = vec2(position.x * 2., uv.y); tint = kind.x; far = kind.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  }`.replace('attribute vec4 spot', 'uniform float floorAt; attribute vec4 spot');

export const PLANT = `
  varying vec2 vUv; varying vec3 vAt; varying vec2 card; varying float tint, far, dist; uniform sampler2D plants, woods; uniform vec3 flood; uniform vec2 masts[6]; uniform float wet, dry;
  ${COMMON}
  void main() {
    vec4 t = far > .5 ? texture2D(woods, vUv) : texture2D(plants, vUv); if (far > .5) { float shut = smoothstep(.40, .24, card.y + (n2(vec2(vUv.x * 1.7, .3)) - .5) * .25); t.rgb *= mix(1., .62, shut * (1. - t.a)); t.a = max(t.a, shut); }   // no light through the undergrowth
    t.rgb = mix(vec3(dot(t.rgb, vec3(.3, .6, .1))), t.rgb, .74) * vec3(.98, .97, 1.08);
    float a = clamp((t.a * (1. + dist * .0022) - .46) / max(fwidth(t.a), .08) + .5, 0., 1.); if (a < .06) discard;
    vec3 to = normalize(cameraPosition - vAt), side = normalize(cross(vec3(0., 1., 0.), to)), n = normalize(side * card.x * .8 + vec3(0., card.y * 1.1 - .25, 0.) + to * .7);
    vec3 col = t.rgb * tint * mix(vec3(1.), vec3(1.12, 1.02, .72), dry * .5) * (1. - wet * .28) * 1.15 * (.72 + .5 * n2(vUv * 3.1 + tint));
    float sun = max(dot(n, sunDir) * .75 + .25, 0.), behind = pow(max(dot(-to, sunDir), 0.), 4.) * .7;
    vec3 light = sunCol * (sun * .62 + behind) * mix(.55, 1., card.y) + skyCol * (.40 + .42 * card.y) * (1. + flash);
    float pool = 0.; for (int i = 0; i < 6; i++) { vec2 q = vAt.xz - masts[i] * vec2(.8, .5); pool += exp(-dot(q, q) / 260.); }
    vec3 c = col / ONE_PI * (light + flood * min(pool, 1.) * .7);
    vec3 d = -to; c = mix(c, hazeOf(d), hides(cameraPosition.y, d.y, dist));
    gl_FragColor = vec4(c, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Ground: put into three.js's own material, so it takes the same sun, shadows and sky as the car. */
export const GROUND_HEAD = `
  varying vec3 gAt; varying vec4 gMirror; uniform sampler2D woods, roadTex, grassTex, mirror, under; uniform vec2 underSize, masts[6]; uniform vec3 flood; uniform vec4 house; uniform float duskNow; uniform float carLit, low, byLamp, wet, pools, rainNow, time, dry, mirrored, rich;
  ${COMMON}
  float gTight, gRough, gPool, gFilm, gRoad, gDark; vec3 gN;
  float band(float x, float a, float b) { float e = fwidth(x) + 1e-4; return smoothstep(a - e, a + e, x) * (1. - smoothstep(b - e, b + e, x)); }
  float gh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  /** Rings where drops land. */
  vec2 rings(vec2 p, float k) { vec2 id = floor(p), f = fract(p) - .5; float r = gh(id + k), t = fract(time * (1.1 + r * .5) + r * 9.), a = step(r, rainNow * 1.15 + .04); vec2 o = f - (vec2(gh(id + 2.7), gh(id + 5.1)) - .5) * .45; float l = length(o), w = l - t * .42; return o / max(l, .01) * sin(w * 62.) * smoothstep(.055, .0, abs(w)) * (1. - t) * a; }`;

export const GROUND_COLOR = `
  vec2 p = gAt.xz; float far = length(p - cameraPosition.xz), bend = max(abs(p.x) - 7., 0.), z = p.y + .0045 * bend * bend, a = abs(z), px = max(fwidth(p.x), fwidth(p.y));
  vec3 road = texture2D(roadTex, p / .95).rgb * .5 + texture2D(roadTex, p.yx / 2.9 + .37).rgb * .5;
  road = mix(vec3(.20, .197, .19), road, .62);
  float wear = n2(p * .013 + .2), stain = n2(p * .041 + .6), fine = n2(p * .19);
  road *= mix(.92, 1.42, wear) * (.90 + .2 * stain) * (.95 + .1 * fine);
  float line2 = exp(-pow((a - .8) / .26, 2.)) * (.55 + .45 * n2(vec2(p.x * .006, z * .15))); road *= 1. - .30 * line2;                    // rubber where the tyres run
  float lay = abs(z + .02 * (n2(vec2(p.x * .05, .3)) - .5)); road *= 1. - .34 * smoothstep(.007 + px, .002, lay) * (.5 + .5 * n2(vec2(p.x * .02, .8)));
  vec2 cr = p * .021 + (vec2(n2(p * .03), n2(p * .03 + .5)) - .5) * .12; float crack = smoothstep(.0045 + px * .06, .0, abs(n2(cr) - .5)) * smoothstep(.46, .56, n2(p * .011 + .7)); road = mix(road, vec3(.022), crack * .85 * smoothstep(.05, .015, px));   // sealed cracks
  for (int i = 0; i < 2; i++) { float q = float(i), way = z - (q > 0. ? 1.9 - .010 * (p.x - 5.) * (p.x - 5.) : -2.4 + .006 * (p.x + 9.) * (p.x + 9.)), rub = smoothstep(.10, .05, abs(abs(way) - .62)) * smoothstep(.30, .60, n2(vec2(p.x * .03 + q * .4, .55))); road *= 1. - .22 * rub * (.6 + .4 * fine); }   // where somebody braked and turned
  float paint = band(a, 4.12, 4.26), start = band(p.x, -4.7, -3.9) * step(a, 4.12), chip = smoothstep(.34, .72, n2(p * .31) * .7 + texture2D(roadTex, p * .8).r * .9);
  vec2 sq = vec2(p.x + 4.7, z) * 7.854, sh = clamp(sin(sq) / (fwidth(sq) + 1e-4), -1., 1.); float check = .5 + .5 * sh.x * sh.y;
  road = mix(road, vec3(.60, .60, .57) * (.8 + .2 * fine), paint * mix(.45, .92, chip));
  road = mix(road, mix(vec3(.030), vec3(.60, .60, .57), check), start * mix(.45, .92, chip));
  float blk = p.x / 1.3, soft = clamp(fwidth(blk) * 1.5, 0., 1.), odd = mix(step(.5, fract(blk * .5)), .5, soft);
  vec3 curb = mix(vec3(.52, .085, .012), vec3(.012, .035, .19), odd) * (.75 + .5 * n2(p * .13)); curb = mix(curb, vec3(.12), .30 * smoothstep(.4, .75, n2(p * .23 + .4)) + .25 * smoothstep(4.62, 4.45, a));
  // Grass: the same blades at two sizes so no pattern shows; greener and drier patches, clumps, and bare sand by the road.
  vec3 gr = texture2D(grassTex, p / 1.7).rgb, gr2 = texture2D(grassTex, vec2(p.x * .28 - p.y * .96, p.x * .96 + p.y * .28) / 4.3).rgb;
  float patchy = n2(p * .0085 + .1), clump = n2(p * .052 + .35), tiny = n2(p * .23 + .7);
  vec3 grass = mix(gr, gr2, .45) * (.72 + .62 * clump) * (.80 + .42 * tiny); grass = mix(vec3(dot(grass, vec3(.3, .6, .1))), grass, .62) * vec3(.84, .82, .98); grass *= .78 + .5 * n2(p * .021 + .9); grass *= mix(vec3(1.), mix(vec3(.74, .92, .62), vec3(1.42, 1.18, 1.05), smoothstep(.25, .8, patchy)), .85);
  grass = mix(grass, grass * vec3(1.42, 1.16, .95), dry * .75);
  float bare = smoothstep(.62, .80, n2(p * .027 + .8) * .7 + tiny * .3) * .75 + (1. - smoothstep(5.2, 5.6 + clump * 1.5, a + (tiny - .5) * .5)) * step(5.1, a) * .62;
  grass = mix(grass, vec3(.30, .25, .175) * (.62 + .6 * tiny), clamp(bare, 0., .9));
  gRoad = 1. - smoothstep(4.42, 4.45 + px, a); float onCurb = band(a, 4.44, 5.15);
  float under2 = 0.; vec2 uu = p / underSize + .5; vec4 un = vec4(0.); if (all(greaterThan(uu, vec2(0.))) && all(lessThan(uu, vec2(1.)))) un = texture2D(under, uu); gDark = un.a; gTight = un.g; if (un.r > 0.) gDark = 1. - (1. - gDark * .95) * (1. - .55 * textureLod(under, uu, 5.).a);
  float shelter = smoothstep(.45, 1., un.r + (tiny - .5) * .3) * .7 * smoothstep(.5, .1, rainNow);                                                                        // dry under a parked car
  float hollow = n2(p * .019 + .45) * .62 + n2(p * .067 + .15) * .30 + fine * .08 + line2 * .055 - .02 * smoothstep(3., 4.1, a);
  gFilm = wet * (1. - shelter) * smoothstep(-.1, .35, wet * 1.35 - .35 * (1. - hollow) - .18 * n2(p * .09 + .2) * (1. - rainNow));
  gPool = smoothstep(1. - pools * .62, 1.05 - pools * .55, hollow) * step(.01, pools) * (1. - shelter) * max(gRoad, onCurb * .3);
  vec3 col = mix(mix(grass, curb, onCurb), road, gRoad); float hard = max(gRoad, onCurb);
  col *= mix(1., mix(.62, .40, hard), gFilm); col = mix(col, col * vec3(.26, .26, .25), gPool);
  gRough = mix(mix(.96, .74, hard), mix(.92, .34, hard), gFilm); gRough = mix(gRough, .045, gPool);
  gN = vec3(0., 1., 0.); float close = smoothstep(22., 5., far);
  vec2 bump = (vec2(texture2D(roadTex, p / .95 + vec2(.002, 0.)).g, texture2D(roadTex, p / .95 + vec2(0., .002)).g) - texture2D(roadTex, p / .95).g) * hard * (1. - gPool) * close; gN.xz -= bump * mix(.55, .22, gFilm);
  if (rainNow > .02 && rich > .5) { float seenR = smoothstep(16., 4., far); if (seenR > 0.) gN.xz += (rings(p * 5.5, .1) + rings(p * 8.3 + 3.3, 4.7) * .8 + rings(p.yx * 3.7 + 1.7, 8.2)) * .16 * seenR * max(gPool, gFilm * .32 * hard); }
  gN.xz += (vec2(n2(p * .35 + time * .05), n2(p * .35 - time * .06 + .5)) - .5) * .02 * gPool * (.2 + rainNow);
  gN = normalize(gN); diffuseColor.rgb = col;`;

export const GROUND_LIGHT = `
  if (byLamp < .5 && sunDir.y > .01 && sunDir.y < .5) {   // long shadows of the woods when the sun is low, a little soft
    vec2 h = normalize(sunDir.xz); float rise = sunDir.y / length(sunDir.xz), b = dot(gAt.xz, h), c = dot(gAt.xz, gAt.xz), lit = 1.;
    for (int i = 0; i < 2; i++) { float r = i > 0 ? 128. : 66., tall = i > 0 ? 10. : 15., s = -b + sqrt(max(b * b - c + r * r, 0.)), y = s * rise / tall; vec2 q = gAt.xz + h * s; if (y < 1.) lit *= 1. - .8 * smoothstep(.45, .95, textureLod(woods, vec2(atan(q.y, q.x) / (2. * ONE_PI) * (i > 0 ? 8. : 3.) + .2, 1. - y), 1.6).a); }
    reflectedLight.directDiffuse *= lit; reflectedLight.directSpecular *= lit;
  }
  if (house.w > 0. && sunDir.y > 0. && byLamp < .5 && sunDir.z < -.02) {   // and of the buildings across the track
    vec2 h = normalize(sunDir.xz); float s = (house.z - gAt.z) / h.y, x = gAt.x + h.x * s, y = s * sunDir.y / length(sunDir.xz), e = .06 + s * .012;
    float lit = s > 0. ? 1. - smoothstep(house.w + e, house.w - e, y) * smoothstep(house.x - e, house.x + e, x) * smoothstep(house.y + e, house.y - e, x) : 1.; reflectedLight.directDiffuse *= lit; reflectedLight.directSpecular *= lit;
  }
  reflectedLight.directDiffuse /= carLit; reflectedLight.directSpecular /= carLit;
  float open = (1. - gDark * .975) * (1. - gTight * .8); reflectedLight.directDiffuse *= (1. - gTight * .85) * mix(vec3(1.), vec3(1.12, .98, .80), low); reflectedLight.indirectDiffuse = mix(vec3(dot(reflectedLight.indirectDiffuse, vec3(.3, .6, .1))), reflectedLight.indirectDiffuse, 1. - .3 * low) * (1. - .30 * low) * (1. - .70 * duskNow); reflectedLight.indirectDiffuse *= open * (1. + flash); reflectedLight.directSpecular = min(reflectedLight.directSpecular * mix(.35, .7, gPool), vec3(1.6));
  vec3 look = normalize(cameraPosition - gAt); float nv = max(dot(look, gN), 0.), f = .02 + .98 * pow(1. - nv, 5.), gloss = clamp(max(gPool, gFilm * .62 * max(gRoad, .12)), 0., 1.);
  reflectedLight.indirectSpecular *= mix(mix(.18, .42, gRoad), 1., gloss) * mix(1., .35, gDark);
  if (mirrored > .5 && gloss > .02) {   // what stands over the road, upside down in it: sharp in puddles, drawn out on the film
    vec2 mu = gMirror.xy / gMirror.w, shift = gN.xz * vec2(.10, .16); vec3 m = vec3(0.); float w = 0., wide = mix(.036, mix(.0022, .018, rainNow), gPool) * mix(1., mix(.22, .6, rainNow), smoothstep(.1, .8, gDark));
    for (int i = -4; i <= 4; i++) { float k = float(i) + gh(gl_FragCoord.xy * .713) - .5, g = exp(-k * k * .11); m += min(texture2D(mirror, clamp(mu + shift + vec2(sin(k * 2.4) * wide * .16, k * wide), .001, .999)).rgb, vec3(6.)) * g; w += g; }
    float r = mix(clamp(f * .6 + .012, 0., 1.), clamp(f + .02, 0., 1.), gPool); reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, m / w * r, gloss * mirrored);
  }
  { vec2 q = gAt.xz * vec2(.038, .075); reflectedLight.directDiffuse *= mix(1., exp(-dot(q, q)), byLamp); }
  float pool = 0.; for (int i = 0; i < 6; i++) { vec2 q = gAt.xz - masts[i] * vec2(.35, .10); pool += exp(-dot(q, q) / 70.); }
  reflectedLight.directDiffuse += diffuseColor.rgb / ONE_PI * flood * min(pool, 1.) * .8 * mix(1., .55, gDark);`;

export const GROUND_END = `
  { vec3 d = -normalize(cameraPosition - gAt); float t = distance(cameraPosition, gAt); outgoingLight = mix(outgoingLight, hazeOf(d), hides(cameraPosition.y, d.y, t)); }`;

/** Rain: thin quads that fall inside a box that goes with the camera. The nearer, the longer and fainter. */
export const RAIN_VERT = `
  attribute vec4 drop; uniform float time, rainNow, tall; uniform vec3 room; varying float side, a; varying vec3 vAt;
  void main() {
    float speed = 7.5 + drop.w * 2.5; vec3 slant = normalize(vec3(.10, -1., .03)); vec3 p = drop.xyz * room; p += slant * speed * time; p = mod(p - cameraPosition + room * .5, room) - room * .5 + cameraPosition;
    float near = distance(p, cameraPosition), len = tall * (.10 + .10 * drop.w) * (1. + rainNow * .6);
    vec3 to = normalize(cameraPosition - p), across = normalize(cross(slant, to)); float wide = max(.0008, near * .00048) * (1. + .5 * rainNow);
    vec3 q = p + slant * position.y * len + across * position.x * wide; side = position.x; vAt = q;
    a = smoothstep(.5, 1.6, near) * smoothstep(room.x * .5, room.x * .3, near) * step(fract(drop.x * 91.7), rainNow * .95 + .05);
    gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.);
  }`;
export const RAIN = `
  varying float side, a; varying vec3 vAt; uniform vec3 flood; uniform vec2 masts[6]; uniform float rainNow;
  ${COMMON}
  void main() {
    if (a < .01) discard; vec3 d = normalize(vAt - cameraPosition); float back = 0.;
    for (int i = 0; i < 6; i++) { vec3 l = normalize(vec3(masts[i].x, floorY + 9.6, masts[i].y) - vAt); back += pow(max(dot(d, l), 0.), 14.) + .035; }
    vec3 c = skyCol * .30 * (1. + flash * 1.5) + flood * back * 1.0;
    gl_FragColor = vec4(c, a * (1. - side * side * 4. * .6) * mix(.16, .22, rainNow));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** The lamps' beams, seen in rain and fog. */
export const BEAM_VERT = 'varying vec2 vUv; varying vec3 vN, vAt; void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vAt = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.); }';
export const BEAM = `
  varying vec2 vUv; varying vec3 vN, vAt; uniform vec3 flood; uniform float mist;
  void main() { float n = abs(dot(normalize(vN), normalize(cameraPosition - vAt))); gl_FragColor = vec4(flood * .13 * mist * n * n * pow(vUv.y, 1.6), 1.);
    #include <colorspace_fragment>
  }`;

/** Spray over the road in heavy rain: soft low clouds that drift. */
export const SPRAY_VERT = `
  attribute vec4 drop; uniform float time, floorAt; varying vec2 vUv, seed, over; varying float far;
  void main() { vec3 b = vec3((fract(drop.x + time * .012 * (.5 + drop.w)) - .5) * 34., floorAt, (drop.y - .5) * 11.); vec2 to = normalize(cameraPosition.xz - b.xz); far = distance(b, cameraPosition); vUv = uv; seed = drop.zw;
    b += vec3(to.y, 0., -to.x) * position.x * (4. + 3. * drop.w) + vec3(0., uv.y * (.35 + .4 * drop.z), 0.); over = b.xz; gl_Position = projectionMatrix * viewMatrix * vec4(b, 1.); }`;
export const SPRAY = `
  varying vec2 vUv, seed, over; varying float far; uniform vec3 flood; uniform float rainNow, time;
  ${COMMON}
  void main() { float a = smoothstep(0., .3, vUv.x) * smoothstep(1., .7, vUv.x) * smoothstep(1., .1, vUv.y) * smoothstep(0., .12, vUv.y) * (.25 + 1.1 * n2(vUv * vec2(.12, .05) + seed + time * .01)); a *= smoothstep(.35, 1., rainNow) * .34 * smoothstep(1.5, 4., far) * smoothstep(.0, .9, length(max(abs(over) - vec2(2.5, .9), 0.)));   // never through the car
    gl_FragColor = vec4(skyCol / ONE_PI * 1.05 + flood * .07, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Where drops hit the road: a small crown for a moment, and in heavy rain a low mist of spray. */
export const SPLASH_VERT = `
  attribute vec4 drop; uniform float time, rainNow, floorAt; uniform vec2 reach; varying vec2 vUv; varying float life, on; varying vec3 vAt; varying float far;
  void main() {
    float beat = time * (2.2 + drop.w) + drop.z * 17., n = floor(beat); life = fract(beat); vec2 r = fract(vec2(drop.x, drop.y) + n * vec2(.7549, .5698));
    vec2 p = (r - .5) * reach; vec3 base = vec3(p.x, floorAt, p.y); vec2 to = normalize(cameraPosition.xz - p); far = distance(base, cameraPosition);
    on = step(drop.z, rainNow * 1.1) * step(abs(p.y), 4.4 + 2. * drop.w); float s = (.010 + .018 * drop.w) * (.5 + life) * (1. + rainNow * .5);
    vec3 q = base + vec3(to.y, 0., -to.x) * position.x * s * 1.7 + vec3(0., (position.y + .5) * s * (1.5 - life), 0.); vUv = uv; vAt = q; gl_Position = on > .5 ? projectionMatrix * viewMatrix * vec4(q, 1.) : vec4(2., 2., 2., 1.);
  }`;
export const SPLASH = `
  varying vec2 vUv; varying float life, on; varying vec3 vAt; varying float far; uniform vec3 flood;
  ${COMMON}
  void main() {
    float x = abs(vUv.x - .5) * 2., rim = smoothstep(.22, .0, abs(vUv.y - (.25 + .6 * x * x))); float a = rim * (1. - life) * smoothstep(1., .85, x) * smoothstep(16., 7., far);
    gl_FragColor = vec4(skyCol * .30 + flood * .10, a * .32);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
