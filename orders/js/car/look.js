/**
 * What the car is made of: paint under clear lacquer, woven carbon, aluminium, rubber, a clear canopy and real-looking solar cells.
 * Everything is drawn by formula: no pictures to load. Which finish a shape gets comes from its material's name and its part's name.
 * _look, in the car's file, says per corner how open it is to the sky, and for cells the place in the cell and a tone.
 * A file without it still works: no baked shade, no fingers on the cells, no carbon inside the painted shell.
 */
const VERT = `attribute vec4 _look; varying vec4 vLook; varying vec3 vAt, vFace; varying vec3 vOut, vHere;`;
const NOISE = `float lh(vec3 p) { p = fract(p * .3183 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`;

/** Rain on the car: beads that stand on it, bigger ones that let go and run down its sides, a film where it's flat. Gives a slope in the plane q. */
const DROPS = `float dh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  vec3 bead(vec2 q, float n, float share) { vec2 c = floor(q * n), f = fract(q * n) - .5; float r = dh(c + n), s = .10 + .30 * dh(c + 3.1); vec2 o = f - (vec2(dh(c + 1.7), dh(c + 5.3)) - .5) * (1. - 2. * s); float l = length(o) / s, seen = 1. - smoothstep(.25, .8, max(fwidth(q.x), fwidth(q.y)) * n), a = step(r, share) * smoothstep(1., .85, l) * seen; return vec3(o / s * a, a); }
  vec3 runs(vec2 q, float t) { float c = floor(q.x * 34.), r = dh(vec2(c, 3.)), y = q.y * 2.2 + t * (.25 + .5 * r) + r * 7., f = fract(y), x = fract(q.x * 34.) - .5 + .22 * sin(q.y * 40. + r * 6.), seen = 1. - smoothstep(.25, .8, fwidth(q.x) * 34.), a = step(r, .30) * smoothstep(.16, .08, abs(x)) * smoothstep(.0, .04, f) * smoothstep(.75, .05, f) * seen; return vec3(x * 5. * a, -.6 * a * smoothstep(.1, .0, f), a); }`;

/** The extra lines each finish adds, after its colour and roughness are known. */
const FINISH = {
  // 2x2 twill, 4 mm tows. Seen from too far to resolve, it fades to its average.
  carbon: `vec3 an = abs(vFace); vec2 q = (an.y > an.x && an.y > an.z ? vAt.xz : an.x > an.z ? vAt.zy : vAt.xy) / .004;
    float seen = 1. - smoothstep(.35, 1.1, max(fwidth(q.x), fwidth(q.y))); vec2 c = floor(q), f = fract(q) - .5;
    float over = step(2., mod(c.x + c.y, 4.)), tow = 1. - 1.6 * pow(abs(over > .5 ? f.y : f.x), 2.);
    diffuseColor.rgb *= mix(1., (over > .5 ? 1.5 : .62) * tow, seen); roughnessFactor = mix(roughnessFactor, over > .5 ? .34 : .5, seen);`,
  // Silver fingers across each cell, and each cell its own shade of blue-black.
  cell: `float px = vLook.y * 66., w = fwidth(px), line = mix(1. - smoothstep(.04, .04 + w * 1.2, abs(fract(px) - .5)), .035, smoothstep(.25, .7, w));
    diffuseColor.rgb *= .72 + .62 * vLook.w; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.30, .32, .35), line * cells);
    vec2 e = min(vLook.yz, 1. - vLook.yz); diffuseColor.rgb *= mix(1., .55 + .45 * smoothstep(.0, .03, min(e.x, e.y)), cells);`,
  metal: `float br = lh(floor(vec3(vAt.x * 60., vAt.yz * 1800.))); roughnessFactor *= mix(1., .82 + .36 * br, 1. - smoothstep(.2, 1., fwidth(vAt.y) * 1800.));`,
  rubber: `diffuseColor.rgb *= .85 + .3 * lh(floor(vAt * 900.));`,
  // The inside of a painted shell is bare carbon.
  hull: `if (cells > .5 && !gl_FrontFacing) { diffuseColor.rgb = vec3(.02, .021, .023); roughnessFactor = .5; }`, paint: '', plain: '', glass: '',
};

/** Which finish: [kind, settings]. Colours are only set where the file's colour isn't what the real material looks like. */
function finishOf(name, part, group) {
  const n = +(/^Finish (\d+)$/.exec(name)?.[1] ?? -1), core = /ribs|Top body|Bottom body|Monocoque|bulkhead/i.test(part);
  if (/^Solar cells/.test(name)) return ['cell', { color: [0.0030, 0.0085, 0.034], roughness: 0.5, metalness: 0, specularIntensity: 0.35, clearcoat: 0.55, clearcoatRoughness: 0.12 }];
  if (/canopy/i.test(name)) return ['glass', { color: [0.075, 0.125, 0.165], roughness: 0.035, metalness: 0, opacity: 0.34 }];
  if (/^Lamp/.test(name)) return ['plain', { roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.03 }];
  if (n === 13 && /Solar/.test(part)) return ['plain', { color: [0.34, 0.36, 0.39], roughness: 0.32, metalness: 0.5 }];            // ribbon between cells
  if (n === 0) return ['paint', { color: [0.62, 0.62, 0.61], roughness: 0.5, metalness: 0, clearcoat: 1, clearcoatRoughness: /Solar/.test(part) ? 0.12 : 0.045 }];
  if (n === 1 || n === 18 || n === 19) return /loom/i.test(part) ? ['plain', {}] : /Monocoque/.test(part) ? carbon : ['hull', { color: [0.0024, 0.058, 0.31], roughness: 0.45, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04 }];
  if (n === 3 && /body|cover/i.test(part)) return ['paint', { color: [0.93, 0.13, 0.008], roughness: 0.45, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05 }];
  if ((core && (n === 8 || n === 15)) || /Driver seat/.test(part)) return carbon;
  if (n === 7 && /Roll cage/.test(part)) return ['plain', { color: [0.42, 0.44, 0.46], roughness: 0.38, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.2 }];
  if (n === 7) return ['metal', { color: [0.66, 0.67, 0.69], roughness: 0.36, metalness: 1 }];
  if (n === 8) return ['metal', { color: [0.085, 0.09, 0.10], roughness: 0.42, metalness: 0.75 }];
  if (n === 14 && !core) return ['metal', { color: [0.78, 0.40, 0.14], roughness: 0.33, metalness: 1 }];
  if (n === 6 || (n === 15 && /tire|Wheel/.test(part))) return ['rubber', { color: [0.014, 0.014, 0.015], roughness: 0.88, metalness: 0 }];
  if (n === 15) return ['plain', { color: [0.016, 0.017, 0.019], roughness: 0.55, metalness: 0 }];
  return ['plain', { metalness: 0 }];
}
const carbon = ['carbon', { color: [0.034, 0.035, 0.038], roughness: 0.42, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.14 }];

/** Gives every shape its finish. partName(shape): the part it's of. Returns { shade(k), copy(from, to, ghostly) }. */
export function dress({ T, shapes, partName }) {
  const uniforms = { shade: { value: 1 }, wet: { value: 0 }, rainNow: { value: 0 }, time: { value: 0 } }, made = new Map(), kinds = new Map(), old = new Set();
  function hook(m, kind, cells) {
    kinds.set(m, [kind, cells]);
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { shadeAmount: uniforms.shade, wetNow: uniforms.wet, rainNow: uniforms.rainNow, wetTime: uniforms.time });
      const drips = /paint|hull|cell|glass/.test(kind);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLook = _look; vFace = normal; vOut = mat3(modelMatrix) * normal; vHere = (modelMatrix * vec4(position, 1.)).xyz; vAt = position * vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vLook; varying vec3 vAt, vFace; varying vec3 vOut, vHere; uniform float shadeAmount, wetNow, rainNow, wetTime; const float cells = ${cells ? '1.' : '0.'};\n${NOISE}\n${drips ? DROPS : ''}`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FINISH[kind]}
          ${/rubber|carbon/.test(kind) ? 'roughnessFactor = mix(roughnessFactor, roughnessFactor * .55, wetNow); diffuseColor.rgb *= 1. - .3 * wetNow;' : ''}`)
        .replace('#include <clearcoat_normal_fragment_begin>', `#include <clearcoat_normal_fragment_begin>\n${kind === 'cell' ? 'vec3 tip = (fract(vLook.w * vec3(7.3, 13.7, 3.1)) - .5) * .022; clearcoatNormal = normalize(clearcoatNormal + tip); normal = normalize(normal + tip);' : ''}
          ${drips ? `if (wetNow > .02) {
            vec3 af = abs(normalize(vOut)); bool flat1 = af.y > .8 * max(af.x, af.z), front1 = af.x > af.z; vec2 q = flat1 ? vHere.xz : front1 ? vHere.zy : vHere.xy;
            float share = wetNow * (.35 + .4 * rainNow); vec3 b = bead(q, 75., share) + bead(q + .37, 150., share); if (!flat1) b += runs(q, wetTime) * step(.05, rainNow);
            vec3 slope = flat1 ? vec3(b.x, 0., b.y) : front1 ? vec3(0., b.y, b.x) : vec3(b.xy, 0.); vec3 lean = mat3(viewMatrix) * slope * .44;
            normal = normalize(normal + lean * .5);
            #ifdef USE_CLEARCOAT
              clearcoatNormal = normalize(clearcoatNormal + lean);
            #endif
          }` : ''}`)
        .replace('#include <aomap_fragment>', `float open = mix(1., vLook.x, shadeAmount), nv = saturate(dot(geometryNormal, geometryViewDir));
          reflectedLight.indirectDiffuse *= open * (.35 + .65 * open);
          float so = saturate(pow(nv + open, exp2(-16. * material.roughness - 1.)) - 1. + open);
          reflectedLight.indirectSpecular *= so;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect *= ${/paint|hull/.test(kind) ? '1.7' : kind === 'cell' ? '.5' : '1.'} * saturate(pow(nv + open, .4) - 1. + open);
          #endif`);
      // Clear plastic, a little smoky: see through it face on, the sky and the woods in it at a slant, and its cut lower edge.
      if (kind === 'glass') {
        const o = shapes.find((x) => x.userData.glass), p = o.geometry.attributes.position, v = new T.Vector3(), turn = new T.Quaternion(), large = new T.Vector3();
        o.updateWorldMatrix(true, false); o.matrixWorld.decompose(new T.Vector3(), turn, large);
        const up = new T.Vector3(0, 1, 0).applyQuaternion(turn.invert()); let low = Infinity;
        for (let i = 0; i < p.count; i++) low = Math.min(low, v.fromBufferAttribute(p, i).multiply(large).dot(up));
        s.uniforms.rimUp = { value: up }; s.uniforms.rimLow = { value: low };
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 rimUp; uniform float rimLow;');
      }
      if (kind === 'glass') s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `float turned = 1. - saturate(abs(dot(normal, normalize(vViewPosition)))), slant = .05 + .95 * pow(turned, 3.2), cut = 1. - smoothstep(.006, .03, dot(vAt, rimUp) - rimLow);
          vec3 shine = reflectedLight.directSpecular * .8 + reflectedLight.indirectSpecular * (1.1 + 1.6 * slant); float veil = saturate(opacity + slant * .62 + cut * .35 + max(shine.r, max(shine.g, shine.b)) * .25);
          vec3 body = reflectedLight.indirectDiffuse * (1. + .5 * turned) + reflectedLight.directDiffuse * .5;
          gl_FragColor = vec4((shine + body * veil * 1.5 + totalEmissiveRadiance * .8) / max(veil, .02), veil);`);
    };
    m.customProgramCacheKey = () => `look-${kind}-${cells ? 1 : 0}`;
  }
  for (const s of shapes) {
    const part = partName(s), was = s.material, [kind, set] = finishOf(was.name, part), key = `${was.uuid}|${kind}|${JSON.stringify(set)}`;
    const has = !!s.geometry.attributes._look;
    if (!has) s.geometry.setAttribute('_look', new T.BufferAttribute(new Uint8Array(s.geometry.attributes.position.count * 4).fill(255), 4, true));
    if (!made.has(key)) {
      const m = new T.MeshPhysicalMaterial(), { color, ...more } = set;
      T.MeshStandardMaterial.prototype.copy.call(m, was);
      m.defines = { STANDARD: '', PHYSICAL: '' };
      Object.assign(m, more);
      if (color) m.color.setRGB(...color);
      if (kind === 'glass') { m.transparent = true; m.depthWrite = false; s.userData.glass = true; }
      hook(m, kind, /cell|hull/.test(kind) && has);
      made.set(key, m);
    }
    old.add(was);
    s.material = made.get(key);
  }
  old.forEach((m) => m.dispose());
  return {
    /** Rain on it: the uniforms { wet, rainNow, time } of the world it stands in. */
    rain(u) { for (const k of ['wet', 'rainNow', 'time']) uniforms[k] = u[k]; },
    /** How much of the baked shade shows: all of it on a closed car, less when parts are apart. */
    shade(k) { uniforms.shade.value = k; },
    /** A copy of a material forgets its finish: put it back, or for a see-through copy leave it off. */
    copy(from, to, ghostly) { const k = kinds.get(from); if (!k) return; if (ghostly) Object.assign(to, { clearcoat: 0, envMapIntensity: 0.3 }); else hook(to, ...k); },
  };
}
