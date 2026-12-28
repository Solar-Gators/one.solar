/**
 * How this browser draws 3D: 'well' with a graphics chip, 'slowly' without one, or '' when it can't. Asked before anything
 * is fetched, and once: each try costs a drawing surface, of which a browser has few.
 */
let known = '';
export function draws() {
  if (known) return known;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return '';
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  known = /swiftshader|llvmpipe|basic render|software/i.test(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '') ? 'slowly' : 'well';
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return known;
}
