/**
 * Logos on the pages of Orders, Finances, Sponsors and Admin: what shared/logos.js needs from the database, and the pencil or tile
 * that opens the window to change one (logoWindow.js, fetched when it's pressed). Migration os_logos.
 */
import { supabase } from './supabase.js';
import { icon } from '../../shared/icons.js';
import { startLogos, logosReady, canEditLogo } from '../../shared/logos.js';

function unwrap({ data, error }) {
  if (error) throw Object.assign(new Error(error.message || 'Something went wrong.'), { code: error.code });
  return data;
}
export const logoApi = {
  list: async () => unwrap(await supabase.rpc('os_logo_list')),
  pictures: async (ids) => unwrap(await supabase.rpc('os_logo_pictures', { p_ids: ids })),
  open: async (name) => unwrap(await supabase.rpc('os_logo_open', { p_name: name })),
  admin: async () => unwrap(await supabase.rpc('os_logo_all')),
  save: async (logo) => unwrap(await supabase.rpc('os_logo_save', { p: logo })),
  addMany: async (rows) => unwrap(await supabase.rpc('os_logo_import', { p_rows: rows })),
};

/** Once somebody is signed in (main.js): from here on, tiles show logos. */
export const startPageLogos = (uid) => startLogos({ uid, list: logoApi.list, pictures: logoApi.pictures });

/**
 * A company's tile on its own page: for who may change logos, pressing it changes the picture. box: the element around the
 * tile. kind: vendor, sponsor or fund. pencil: with a small pencil on its corner.
 */
export async function pressToChange(box, name, kind, { pencil = false } = {}) {
  await logosReady();
  const tile = box?.querySelector('.os-tile[data-logo]');
  if (!tile || !name || !canEditLogo(name, kind)) return;
  const button = Object.assign(document.createElement('button'), { type: 'button', className: `os-tile-change${pencil ? ' has-pencil' : ''}`, title: `Change the picture for ${name}` });
  button.setAttribute('aria-label', button.title);
  tile.before(button);
  button.append(tile);
  tile.setAttribute('aria-hidden', 'true');
  if (pencil) button.insertAdjacentHTML('beforeend', `<span class="os-tile-pencil">${icon('pencil', 13)}</span>`);
  button.addEventListener('click', async () => (await import('./logoWindow.js')).changeLogo(name, kind));
}
