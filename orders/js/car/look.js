/**
 * What the car is made of: paint under clear lacquer, woven carbon, aluminium, rubber, a clear canopy and real-looking solar cells.
 * Everything is drawn by formula: no pictures to load. Which finish a shape gets comes from its material's name and its part's name.
 * _look, in the car's file, says per corner how open it is to the sky, and for cells the place in the cell and a tone.
 * A file without it still works: no baked shade, no fingers on the cells, no carbon inside the painted shell.
 */
const VERT = `attribute vec4 _look; varying vec4 vLook; varying vec3 vAt, vFace;`;
const NOISE = `float lh(vec3 p) { p = fract(p * .3183 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`;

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
  if (/^Solar cells/.test(name)) return ['cell', { color: [0.0022, 0.0042, 0.0125], roughness: 0.38, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.09 }];
  if (/canopy/i.test(name)) return ['glass', { color: [0.02, 0.03, 0.035], roughness: 0.03, metalness: 0, opacity: 0.12 }];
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
  const uniforms = { shade: { value: 1 } }, made = new Map(), kinds = new Map(), old = new Set();
  function hook(m, kind, cells) {
    kinds.set(m, [kind, cells]);
    m.onBeforeCompile = (s) => {
      s.uniforms.shadeAmount = uniforms.shade;
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLook = _look; vFace = normal; vAt = position * vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vLook; varying vec3 vAt, vFace; uniform float shadeAmount; const float cells = ${cells ? '1.' : '0.'};\n${NOISE}`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FINISH[kind]}`)
        .replace('#include <clearcoat_normal_fragment_begin>', `#include <clearcoat_normal_fragment_begin>\n${kind === 'cell' ? 'vec3 tip = (fract(vLook.w * vec3(7.3, 13.7, 3.1)) - .5) * .022; clearcoatNormal = normalize(clearcoatNormal + tip); normal = normalize(normal + tip);' : ''}`)
        .replace('#include <aomap_fragment>', `float open = mix(1., vLook.x, shadeAmount), nv = saturate(dot(geometryNormal, geometryViewDir));
          reflectedLight.indirectDiffuse *= open * (.35 + .65 * open);
          float so = saturate(pow(nv + open, exp2(-16. * material.roughness - 1.)) - 1. + open);
          reflectedLight.indirectSpecular *= so;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect *= ${/paint|hull/.test(kind) ? '1.7' : '1.'} * saturate(pow(nv + open, .4) - 1. + open);
          #endif`);
      // Clear plastic: see through it face on, the sky in it at a slant.
      if (kind === 'glass') s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `float slant = .04 + .96 * pow(1. - saturate(abs(dot(normal, normalize(vViewPosition)))), 5.);
          vec3 shine = reflectedLight.directSpecular + reflectedLight.indirectSpecular; float veil = saturate(opacity + slant * .85 + max(shine.r, max(shine.g, shine.b)) * .35);
          gl_FragColor = vec4((shine + totalDiffuse * .5) / max(veil, .02), veil);`);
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
      if (kind === 'glass') { m.transparent = true; m.depthWrite = false; }
      hook(m, kind, /cell|hull/.test(kind) && has);
      made.set(key, m);
    }
    old.add(was);
    s.material = made.get(key);
  }
  old.forEach((m) => m.dispose());
  return {
    /** How much of the baked shade shows: all of it on a closed car, less when parts are apart. */
    shade(k) { uniforms.shade.value = k; },
    /** A copy of a material forgets its finish: put it back, or for a see-through copy leave it off. */
    copy(from, to, ghostly) { const k = kinds.get(from); if (!k) return; if (ghostly) Object.assign(to, { clearcoat: 0, envMapIntensity: 0.3 }); else hook(to, ...k); },
  };
}
