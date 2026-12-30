/**
 * "Picture for Volt Hut": a picture, one of our icons, or letters, and the spellings that are the same company. Opened by the
 * pencil or the tile on a page (logoPages.js) and by Admin → Logos and icons. The database checks who may.
 */
import { esc, fmtDate } from './ui.js';
import { pickDialog } from './pickDialog.js';
import { logoApi } from './logoPages.js';
import { icon } from '../../shared/icons.js';
import { vendorLetters } from '../../shared/look.js';
import { LOGO_ICONS, letteredTile, logoKey, refreshLogos } from '../../shared/logos.js';
import { logoPicture, PICTURE_TYPES } from '../../shared/logo-files.js';
import { toast } from '../../shared/toast.js';

const COLORS = [['', 'White'], ['#0021a5', 'UF blue'], ['#fa4616', 'UF orange'], ['#1c2733', 'Black']];

/** A tile as it would be with what is picked now (not saved yet). */
export function tileOfLogo({ name, look, icon: ico, dark, src, letters = '', color = '' }, size, px) {
  const own = look === 'letters' && letteredTile({ name, letters, color });
  const { cls, inner, style = '' } = look === 'picture' && src ? { cls: `is-logo${dark ? ' is-on-dark' : ''}`, inner: `<img src="${esc(src)}" alt="">` }
    : look === 'icon' && ico ? { cls: 'tone-blue', inner: icon(ico, px) } : own || { cls: 'is-vendor', inner: esc(vendorLetters(name)) };
  return `<span class="os-tile is-${size} ${cls}"${style ? ` style="${style}"` : ''} aria-hidden="true">${inner}</span>`;
}

/** What the database keeps about a logo, to save it as it was (Undo). */
const asSaved = (l, src) => ({ name: l.name, also: l.also, look: l.look, icon: l.icon, dark: l.dark, letters: l.letters, color: l.color, kinds: l.kinds, ...(l.look === 'picture' ? { picture: src } : {}) });

/** Opens the window. kind: where it was pressed (vendor, sponsor, fund), '' from the Admin list. → true once something was saved. */
export async function changeLogo(name, kind = '', { kinds = kind ? [kind] : [] } = {}) {
  let was = null, before = '';
  try {
    was = await logoApi.open(name);
    if (was?.look === 'picture') before = (await logoApi.pictures([was.id]))[was.id]?.[1] || '';
  } catch (err) {
    toast(err.message, 'bad');
    return false;
  }
  const now = { name: was?.name || name, look: was?.look || 'picture', icon: was?.icon || '', dark: !!was?.dark, letters: was?.letters || '', color: was?.color || '', src: before, also: [...(was?.also || [])] };

  const body = `<div data-logo-form>
    <div class="segmented" role="group" aria-label="What to show">${[['picture', 'A picture'], ['icon', 'An icon'], ['letters', 'Letters']].map(([v, l]) => `<button type="button" data-look="${v}">${l}</button>`).join('')}</div>
    <div data-for="picture">
      <div class="logo-drop" data-drop><span data-big></span><div><p><strong>Paste a picture</strong> with Ctrl + V, or drop it here.</p>
        <button type="button" class="btn btn-sm" data-choose>Choose a file</button> <span class="muted small">PNG, JPG or WebP</span>
        <input type="file" accept="${PICTURE_TYPES.join(',')}" aria-label="Picture" hidden></div></div>
      <label class="logo-dark"><input type="checkbox" data-dark${now.dark ? ' checked' : ''}> White logo: put it on a dark tile</label>
    </div>
    <div data-for="icon" class="logo-icons" role="group" aria-label="Icons">${LOGO_ICONS.map(([k, l]) => `<button type="button" data-icon="${k}" aria-label="${esc(l)}" title="${esc(l)}">${icon(k, 20)}</button>`).join('')}</div>
    <div data-for="letters" class="logo-letters">
      <label>Letters <input type="text" data-letters maxlength="4" value="${esc(now.letters)}" placeholder="${esc(vendorLetters(now.name))}" autocomplete="off"></label>
      <div role="group" aria-label="Color">${COLORS.map(([c, l]) => `<button type="button" data-color="${c}" title="${l}" aria-label="${l}" style="background:${c || '#fff'}"></button>`).join('')}
        <label title="Another color"><span class="sr-only">Another color</span><input type="color" data-any-color value="${esc(now.color || '#0021a5')}"></label></div>
    </div>
    <p class="logo-label">How it will look</p>
    <div class="logo-previews" data-previews></div>
    <p class="logo-label" id="logo-also">Also written as</p>
    <div class="logo-also" role="group" aria-labelledby="logo-also" data-also></div>
    ${was ? `<p class="muted small logo-by">${was.first ? 'From the first set' : 'Last changed'}${was.by ? ` by ${esc(was.by)}` : ''}, ${fmtDate(was.at)}</p>` : ''}</div>`;

  const open = (form) => {
    const at = (s) => form.querySelector(s), errors = at('[data-pick-errors]'), file = at('[type="file"]');
    const pressed = (attr, value) => form.querySelectorAll(`[data-${attr}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === value)));
    const draw = () => {
      pressed('look', now.look);
      pressed('icon', now.icon);
      pressed('color', now.color);
      form.querySelectorAll('[data-for]').forEach((d) => { d.hidden = d.dataset.for !== now.look; });
      at('[data-big]').innerHTML = tileOfLogo(now, 'xl', 32);
      at('[data-previews]').innerHTML = ['is-light', 'is-dark'].map((c) => `<div class="${c}"><span>${tileOfLogo(now, 'sm', 14)} Small, in a list</span>
        <span>${tileOfLogo(now, 'lg', 22)}<span><strong>${esc(now.name)}</strong><small>Bigger, on its page</small></span></span></div>`).join('');
      at('[data-also]').innerHTML = `${now.also.map((a, i) => `<span class="tag">${esc(a)} <button type="button" data-not="${i}" aria-label="${esc(`${a} isn't ${now.name}`)}">×</button></span>`).join('')}
        <button type="button" class="btn btn-sm" data-add>+ Add</button>`;
    };
    const say = (text) => { errors.innerHTML = text ? `<div class="alert alert-error" role="alert">${esc(text)}</div>` : ''; };
    const takeFile = async (f) => {
      if (!f) return;
      const got = await logoPicture(f);
      say(got.problem);
      if (got.src) Object.assign(now, { look: 'picture', src: got.src }), draw();
    };
    /** "+ Add" becomes a box; Enter or leaving it adds the spelling. */
    const addSpelling = (button) => {
      const box = Object.assign(document.createElement('input'), { type: 'text', maxLength: 120, className: 'logo-also-new' });
      box.setAttribute('aria-label', `Another way ${now.name} is written`);
      button.replaceWith(box);
      box.focus();
      let done = false;
      const add = () => {
        if (done) return;
        done = true;
        const text = box.value.trim();
        if (text && ![now.name, ...now.also].some((n) => logoKey(n) === logoKey(text))) now.also.push(text);
        else if (text) toast(`"${text}" already counts as ${now.name}.`);
        draw();
      };
      box.addEventListener('blur', add);
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') e.preventDefault(), add(), at('[data-add]').focus();
        if (e.key === 'Escape') e.preventDefault(), e.stopPropagation(), (box.value = ''), add(), at('[data-add]').focus();
      });
    };
    form.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-choose')) return file.click();
      if (b.hasAttribute('data-add')) return addSpelling(b);
      if (b.dataset.look) now.look = b.dataset.look, say('');
      else if (b.dataset.icon) now.icon = b.dataset.icon, say('');
      else if (b.dataset.color !== undefined) now.color = b.dataset.color;
      else if (b.dataset.not) now.also.splice(Number(b.dataset.not), 1);
      else return;
      draw();
      if (b.dataset.not) at('[data-add]').focus();
    });
    file.addEventListener('change', () => takeFile(file.files[0]).then(() => { file.value = ''; }));
    at('[data-dark]').addEventListener('change', (e) => { now.dark = e.target.checked; draw(); });
    at('[data-letters]').addEventListener('input', (e) => { now.letters = e.target.value.trim(); draw(); });
    at('[data-any-color]').addEventListener('input', (e) => { now.color = e.target.value; draw(); });
    const drop = at('[data-drop]');
    form.addEventListener('dragover', (e) => (e.preventDefault(), drop.classList.add('is-over')));
    form.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    form.addEventListener('drop', (e) => (e.preventDefault(), drop.classList.remove('is-over'), takeFile(e.dataTransfer.files[0])));
    form.closest('dialog').addEventListener('paste', (e) => {
      const f = [...(e.clipboardData?.files || [])][0];
      if (f) e.preventDefault(), takeFile(f);
    });
    draw();
  };

  const answer = await pickDialog({ title: `Picture for ${now.name}`, body, onOpen: open, read: async () => {
    if (now.look === 'picture' && !now.src) throw new Error('Choose a picture first, or take an icon or the letters.');
    if (now.look === 'icon' && !now.icon) throw new Error('Pick an icon first.');
    const { name: n, also, look, icon: ico, dark, letters, color, src } = now;
    return { saved: await logoApi.save({ ...(was ? { id: was.id, seen: was.at } : {}), name: n, also, look, icon: ico, dark, letters, color, kinds, ...(look === 'picture' && src !== before ? { picture: src } : {}) }) };
  } });
  if (!answer) return false;
  await refreshLogos().catch(() => {});
  document.dispatchEvent(new CustomEvent('os-logo-changed'));
  toast(now.look === 'letters' ? `${now.name} shows letters now.` : `${now.name} has its ${now.look === 'icon' ? 'icon' : 'picture'} everywhere now.`, 'ok', { undo: async () => {
    try {
      const { saved } = answer;
      const old = was ? asSaved(was, before) : { name: now.name, also: [], look: 'letters', kinds: [] };
      if (was || saved) await logoApi.save({ ...old, ...(saved ? { id: saved.id, seen: saved.at } : {}) });
      await refreshLogos();
      document.dispatchEvent(new CustomEvent('os-logo-changed'));
      toast(`Put ${now.name} back as it was.`);
    } catch (err) {
      toast(err.message, 'bad');
    }
  } });
  return true;
}
