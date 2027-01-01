/** The sign-in page's own picture: a file in a public bucket; the settings keep its name (shared/sign-in-page.js). */
import { supabase } from './supabase.js';
import { PICTURES } from '../../shared/sign-in-page.js';

const files = () => supabase.storage.from(PICTURES);

/** '' when it has no address: then the page shows the standard picture. */
export const signInPictureUrl = (name) => files().getPublicUrl(name)?.data?.publicUrl || '';

/** Keeps a picture → the name for the settings. Every picture has a name of its own, so browsers may keep it for a year. */
export async function addSignInPicture(file) {
  const name = `${crypto.randomUUID()}.jpg`;
  const { error } = await files().upload(name, file, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
  if (error) throw new Error(`The picture didn't upload: ${error.message}`);
  return name;
}
