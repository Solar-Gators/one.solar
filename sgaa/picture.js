/**
 * Every picture for the Alumni page is drawn again before it is uploaded (163), whatever its size or type: only what can be seen in it
 * is kept, not where or with what it was taken. The file is always called photo.jpg. A picture this browser can't read isn't uploaded.
 */
const LONGEST = 1600;

const unreadable = () => new Error('This browser can\'t read that picture. Save it as a JPEG or take a screenshot of it, and choose that.');

function load(src) {
  return new Promise((ok, bad) => {
    const img = new Image();
    if (!/^(blob|data):/.test(src)) img.crossOrigin = 'anonymous';
    img.onload = () => ok(img);
    img.onerror = () => bad(unreadable());
    img.src = src;
  });
}

/** A File, or the address of a picture that is already on the site → a new JPEG file. most: bytes it may have; then it is less fine, if it has to be. */
export async function cleanPicture(from, { most = Infinity } = {}) {
  const own = typeof from !== 'string';
  const src = own ? URL.createObjectURL(from) : from;
  try {
    const img = await load(src);
    const [w, h] = [img.naturalWidth || 1200, img.naturalHeight || 800];   // (an SVG may have no size of its own)
    const scale = Math.min(1, LONGEST / Math.max(w, h));
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });
    const g = c.getContext('2d');
    g.fillStyle = 'white';   // see-through parts would turn black
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    let blob;
    for (const fine of [0.85, 0.7, 0.5]) {
      blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', fine));
      if (!blob || blob.size <= most) break;
    }
    if (!blob) throw unreadable();
    return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
  } finally {
    if (own) URL.revokeObjectURL(src);
  }
}
