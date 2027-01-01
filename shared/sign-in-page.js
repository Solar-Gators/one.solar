/**
 * What the sign-in page shows beside the sign-in box: a picture, a title, a text and links. An Admin changes them under Admin → one.solar →
 * Banner & messages; they are in the settings "appearance" as signIn: { picture, alt, x, y, title, text, links }. What isn't there is as it comes.
 * The Alumni page opens with the same picture (heroPicture).
 *
 * Anybody can read the page, so nothing in the settings is trusted: texts are escaped, a link that isn't http, https or a path on this site is
 * left out, and a picture that doesn't load makes room for the standard one. No database in here (tests/signInPage.test.mjs).
 */
export const STANDARD = {
  picture: 'shared/assets/landing-flare.jpg',
  alt: "Flare, the Solar Gators' solar car, on track",
  x: 45, y: 60,   // as in onesolar.css
  title: 'The UF Solar Gators engineering hub',
  text: 'Parts orders, work and timelines, inventory, events and evals for the team, with one account.',
  links: [{ name: 'Solar Gators website', href: 'https://ufsolargators.org/' }, { name: 'Team wiki', href: 'https://wiki.ufsolargators.org/' }, { name: 'Alumni', href: 'sgaa/' }],
};
/** The most of each; the database has the same. */
export const MOST = { title: 80, text: 300, alt: 200, links: 6, name: 40, href: 300 };
export const PICTURES = 'site-pictures';   // the public bucket

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const words = (v, most) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');

/** An address as it is kept, or '' for one a link can't have. "example.org" gets its https://. */
export function linkAddress(typed) {
  let s = String(typed ?? '').trim();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]|$)/i.test(s)) s = `https://${s}`;
  if (s.length > MOST.href) return '';
  if (/^https?:\/\/[a-z0-9][^\s"'<>\\\x00-\x1f\x7f]*$/i.test(s)) return URL.canParse?.(s) === false ? '' : s;
  return /^(\/|\/?[A-Za-z0-9_-]+([/#?][A-Za-z0-9_.~%#?=&/+-]*)?)$/.test(s) ? s : '';
}
/** Where a kept address leads; root: this site's first page. '' when it may not be a link. */
export function linkHref(kept, root) {
  const s = linkAddress(kept);
  if (!s || /^https?:/i.test(s)) return s;
  try {
    const to = new URL(s.replace(/^\/+/, ''), root);
    return to.origin === new URL(root).origin ? to.href : '';
  } catch { return ''; }
}

const percent = (n) => (typeof n === 'number' && n >= 0 && n <= 100 ? n : null);
/**
 * The settings as the page needs them, whatever is in them. pictureUrl(name) → the address of a picture of the team's own.
 * own: it has a picture of its own; at: its place in CSS, '' where the page's own style says it.
 */
export function signInLook(appearance, pictureUrl = () => '') {
  const s = appearance?.signIn && typeof appearance.signIn === 'object' ? appearance.signIn : {};
  let src = '';
  try { src = typeof s.picture === 'string' && s.picture ? String(pictureUrl(s.picture) || '') : ''; } catch { /* the standard one */ }
  const own = !!src;
  const [x, y] = s.picture && !own ? [null, null] : [percent(s.x), percent(s.y)];   // (aimed at a picture that isn't there)
  return {
    own, src, alt: own ? words(s.alt, MOST.alt) : STANDARD.alt,
    at: x !== null && y !== null ? `${x}% ${y}%` : own ? '50% 50%' : '',
    logo: /^data:image\/(png|jpeg|webp|svg\+xml)[;,]/i.test(appearance?.logo) ? appearance.logo : '',   // Admin → Logo & accent
    title: words(s.title, MOST.title) || STANDARD.title,
    text: words(s.text, MOST.text) || STANDARD.text,
    links: Array.isArray(s.links) ? s.links.slice(0, MOST.links).map((l) => ({ name: words(l?.name, MOST.name), href: linkAddress(l?.href) })).filter((l) => l.name && l.href) : STANDARD.links,
  };
}

/** The attributes of an <img> that shows the picture: the team's own, else the page's standard one ({ src, alt }). */
export function pictureAttrs(look, standard) {
  const at = look.at ? ` style="object-position: ${esc(look.at)}"` : '';
  return look.own ? `src="${esc(look.src)}" alt="${esc(look.alt)}" width="1400" height="700"${at} data-standard="${esc(standard.src)}" data-standard-alt="${esc(standard.alt)}"`
    : `src="${esc(standard.src)}" alt="${esc(standard.alt)}" width="1400" height="700"${at}`;
}
/** The team's own logos seen so far on this page → 'dark', 'light' (it needs the navy behind it, not the white tile) or 'gone' (it doesn't load). */
const seen = new Map();
/** pixels: r, g, b, a, … Is more of a see-through logo lost on white than on navy? */
export function isLightLogo(pixels) {
  let all = 0, shown = 0, light = 0, dark = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    all++;
    if (pixels[i + 3] < 128) continue;
    shown++;
    const y = (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
    if (y > 0.8) light++;
    else if (y < 0.25) dark++;
  }
  return shown < all * 0.98 && light > dark && light >= shown * 0.2;
}
function look(img) {
  try {
    const pen = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }).getContext('2d');
    pen.drawImage(img, 0, 0, 64, 64);
    return isLightLogo(pen.getImageData(0, 0, 64, 64).data) ? 'light' : 'dark';
  } catch { return 'dark'; }
}
/** The logo and "one.solar" beside it. A logo of the team's own shows once it is known what it looks like: nothing moves or changes color after that. */
function brandHtml(logo, appUrl) {
  const standard = esc(appUrl('shared/assets/solar-gators-logo.png'));
  const is = logo ? seen.get(logo) : 'gone';
  return `<a class="os-landing-brand${is ? '' : ' is-waiting'}" href="${esc(appUrl(''))}">
        <span class="os-landing-logo${is === 'light' ? ' is-light' : ''}">${is === 'gone' ? `<img src="${standard}" alt="Solar Gators" width="800" height="237">`
    : `<img src="${esc(logo)}" alt="Solar Gators" data-logo data-standard="${standard}" data-standard-alt="Solar Gators">`}</span>
        <span>one<span class="brand-accent">.solar</span></span>
      </a>`;
}

/** From now on, a picture or logo of the team's own that doesn't load is replaced by the standard one, and a logo shows once it is there. */
export function standIn(doc) {
  doc.addEventListener('error', swap, true);
  doc.addEventListener('load', (e) => {
    const img = e.target;
    if (img?.dataset?.logo === undefined) return;
    const is = look(img);
    seen.set(img.getAttribute('src'), is);
    img.parentElement.classList.toggle('is-light', is === 'light');
    img.closest('.os-landing-brand').classList.remove('is-waiting');
  }, true);
}
function swap(e) {
  const img = e.target;
  const src = img?.dataset?.standard;
  if (!src) return;
  if (img.dataset.logo !== undefined) seen.set(img.getAttribute('src'), 'gone');
  img.alt = img.dataset.standardAlt || '';
  img.style.objectPosition = '';
  delete img.dataset.standard;   // once: if this one doesn't load either, that's it
  img.src = src;
}

/** The page around the sign-in box. appUrl: an address on this site. sideHtml: what stands above the links (login.js puts the box there itself). */
export function landingHtml(look, appUrl, sideHtml = '') {
  const links = look.links.map((l) => {
    const href = linkHref(l.href, appUrl(''));
    return href && `<a href="${esc(href)}"${/^https?:/i.test(l.href) ? ' rel="noopener"' : ''}>${esc(l.name)}</a>`;
  }).filter(Boolean);
  return `
    <section class="os-landing-hero" aria-label="UF Solar Gators">
      ${brandHtml(look.logo, appUrl)}
      <div class="os-landing-photo"><img ${pictureAttrs(look, { src: appUrl(STANDARD.picture), alt: STANDARD.alt })}></div>
      <div class="os-landing-copy">
        <p class="os-landing-title">${esc(look.title)}</p>
        <p>${esc(look.text)}</p>
      </div>
    </section>
    <section class="os-landing-side">${sideHtml}${links.length ? `<nav class="os-landing-links" aria-label="Public links">
      ${links.join('\n      ')}
    </nav>` : ''}</section>`;
}
