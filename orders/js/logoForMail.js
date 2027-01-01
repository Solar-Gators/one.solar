/**
 * The team's own logo, for emails and Teams messages: those can't show the one in the settings, so it is also kept as a picture with an address
 * (the public bucket of the sign-in page's picture), and the settings have its name ("logoMail", 190). The sender puts it under every message.
 */
import { supabase } from './supabase.js';
import { PICTURES } from '../../shared/sign-in-page.js';

/** 3 times as big as it's shown, so it stays sharp: at most 140 by 47 points, at the left. */
const WIDE = 420, HIGH = 141;

export async function addLogoForMail(logo) {
  const picture = new Image();
  picture.src = logo;
  await picture.decode().catch(() => { throw new Error("That picture can't be read. Try a PNG."); });
  const w = picture.naturalWidth || WIDE, h = picture.naturalHeight || HIGH;
  const by = Math.min(WIDE / w, HIGH / h);
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDE, height: Math.max(1, Math.round(h * by)) });
  canvas.getContext('2d').drawImage(picture, 0, 0, Math.round(w * by), canvas.height);
  const file = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
  if (!file) throw new Error("That picture can't be read. Try a PNG.");
  const name = `${crypto.randomUUID()}.png`;
  const { error } = await supabase.storage.from(PICTURES).upload(name, file, { contentType: 'image/png', cacheControl: '31536000', upsert: false });
  if (error) throw new Error(`The logo didn't upload: ${error.message}`);
  return name;
}
