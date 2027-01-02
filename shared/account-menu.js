/**
 * one.solar: the account area at the right of the top bar, the same in every app.
 *
 *   renderAccount(document.querySelector('#account'), {
 *     user,                 // the Supabase user, or null when signed out
 *     name, role,           // shown on the button ("Riley Tester", "Chief Engineer")
 *     beforeSignOut,        // async () => false to stay signed in (something isn't saved): nothing is cleared then
 *     onSignOut,            // async () => …
 *     ai: true,             // "Your AI" under My account (accepted team members only: guests can't connect one)
 *     links: [{ label, href }],  // extra menu items (optional)
 *     signIn: true,         // show "Sign in" when signed out (false for apps without accounts)
 *   });
 *
 * Signed in: a button with your name and position that opens a menu (My account, the app's own
 * links, Appearance: Auto / Light / Dark, Sign out). Signed out: a light/dark switch and Sign in.
 * Looks come from shared/onesolar.css (.account-menu, .account-pop, .theme-pick).
 */
import { maySignOut } from './forget.js';
import { appUrl, signInUrl, getTheme, setTheme, applyTheme, getBrand } from './onesolar.js';
import { bindInstall } from './install.js';
import { shownRoles } from './positions.js';
import { canReport, openReportDialog } from './error-reporter.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The positions under your name in the top bar: the first one, and "+2" for the rest ("Chief Engineer +2"),
 * with all of them in the tooltip. `label` is "Chief Engineer · Admin · President", in the roles' set order.
 */
export function roleBadge(label) {
  const all = String(label || '').split('·').map((s) => s.trim()).filter(Boolean);
  return `<span class="account-role" title="${esc(all.join(', '))}">${esc(all[0] || '')}${all.length > 1 ? ` <span class="account-more">+${all.length - 1}</span>` : ''}</span>`;
}
/** "Chief Engineer · Admin": the roles' labels in their set order (Admin → Roles), without Member when there are others. */
export function roleLabelOf(all, roles) {
  const keys = shownRoles(all, roles);
  const mine = (roles || []).filter((r) => keys.includes(r.key)).sort((a, b) => (a.sort ?? 100) - (b.sort ?? 100));
  const shown = mine.length > 1 ? mine.filter((r) => r.key !== 'member') : mine;
  const missing = keys.filter((k) => !(roles || []).some((r) => r.key === k));   // labels not loaded: the key itself
  return [...shown.map((r) => r.label), ...(shown.length ? [] : missing)].join(' · ');
}

/** The top bar's logo: the team's own (Admin → Logo & accent), or the Solar Gators logo, which has a light and a dark version. */
export function syncLogo() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const own = getBrand().logo;
  for (const img of document.querySelectorAll('img.brand-logo[data-auto-logo]')) {
    img.src = own || appUrl(`shared/assets/solar-gators-logo${dark ? '-dark' : ''}.png`);
  }
}
new MutationObserver(syncLogo).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
syncLogo();

/** Where an app opens, as an address on its own page. Its folder's name, except these. (GatorWire is one page without addresses.) */
const HOMES = { orders: '#/home', 'scope-map': '#/scope', sgaa: '#/', gatorwire: './' };
export const appHome = (path = location.pathname) => {
  const folder = path.split('/').filter((x) => x && !x.includes('.')).pop() || '';
  return HOMES[folder] || `#/${folder}`;
};
const FIRST = { '#/finances': /^#\/finances\/(purchases|budget|funding)$/, '#/scope': /^#\/scope\/map$/ };   // the first page's own addresses
/** Is this address (its hash) the app's first page? */
export const isHome = (hash, home) => {
  const at = hash.split('?')[0].replace(/\/$/, '');
  return !home.startsWith('#') || ['', '#', home].includes(at) || !!FIRST[home]?.test(at);
};
/**
 * The app's name at the top left ("Sponsors") is a link to that app's first page, in every app (shared/frame.js and renderAccount
 * call this). In the page's HTML it's inside the logo's link, which goes to Today, so it moves out of it. The address is one on
 * this same page: nothing loads anew, what's half typed is asked about, and Back returns, as with any link. On the first page
 * itself a click does nothing.
 */
export function linkAppName(name = document.querySelector('.topbar .brand > .brand-app')) {
  if (!name) return;
  const home = appHome();
  const a = Object.assign(document.createElement('a'), { className: name.className, href: home, title: `${name.textContent.trim()}: first page` });
  a.append(...name.childNodes);   // with the app's mark, where there is one
  a.addEventListener('click', (e) => {
    if (!e.button && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && isHome(location.hash, home)) e.preventDefault();
  });
  if (name.id) a.id = name.id;
  name.parentElement.after(a);
  name.remove();
}

const themeButtons = () => {
  const t = getTheme();
  return ['auto', 'light', 'dark']
    .map((m) => `<button type="button" data-theme-set="${m}" aria-pressed="${t === m}"${m === 'auto' ? ' title="Follow this device\'s setting"' : ''}>${m[0].toUpperCase() + m.slice(1)}</button>`)
    .join('');
};

export function renderAccount(host, { user, name = '', role = '', beforeSignOut, onSignOut, ai = false, links = [], signIn = true } = {}) {
  linkAppName();
  if (!user) {
    const dark = document.documentElement.dataset.theme === 'dark';
    host.innerHTML = `<button type="button" class="btn btn-ghost btn-sm theme-flip" title="Switch to ${dark ? 'light' : 'dark'}" aria-label="Switch to ${dark ? 'light' : 'dark'}">${dark ? '☀️' : '🌙'}</button>
      ${signIn ? `<a class="btn btn-primary btn-sm" href="${esc(signInUrl())}">Sign in</a>` : ''}`;
    host.querySelector('.theme-flip').onclick = () => {
      setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      renderAccount(host, { user, name, role, beforeSignOut, onSignOut, ai, links, signIn });
    };
    return;
  }
  // Drawn again while it's open (the page is still loading): it stays open.
  const was = host.querySelector('.account-pop:not([hidden])'), held = host.contains(document.activeElement);
  host.innerHTML = `<div class="account-menu">
      <button type="button" class="account-link" aria-expanded="false" aria-haspopup="true" title="${esc(user.email || '')}">
        <span class="account-name" title="${esc(name || user.email || '')}">${esc(name || user.email || '')}</span>
        ${role ? roleBadge(role) : ''}
      </button>
      <div class="account-pop" hidden>
        <a href="${esc(appUrl('account/'))}">My account &amp; notifications</a>
        ${ai ? `<a href="${esc(appUrl('account/#/account/ai'))}">Your AI</a>` : ''}
        ${links.map((l) => `<a href="${esc(l.href)}">${esc(l.label)}</a>`).join('')}
        <div class="theme-pick" role="group" aria-label="Appearance">
          <span>Appearance</span>
          <div class="theme-options">${themeButtons()}</div>
        </div>
        <button type="button" data-install hidden>Get the app</button>
        ${canReport() ? '<button type="button" data-report>Report a problem</button>' : ''}
        <button type="button" data-sign-out>Sign out</button>
      </div>
    </div>`;
  const btn = host.querySelector('.account-link');
  const pop = host.querySelector('.account-pop');
  const open = (on) => {
    pop.hidden = !on;
    btn.setAttribute('aria-expanded', String(on));
  };
  bindInstall(pop.querySelector('[data-install]'), () => open(false));
  if (was) open(true);
  if (was && held) btn.focus();
  btn.onclick = (e) => {
    e.stopPropagation();
    open(pop.hidden);
  };
  pop.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-theme-set]');
    if (t) {
      setTheme(t.dataset.themeSet);
      pop.querySelector('.theme-options').innerHTML = themeButtons();
      return;
    }
    if (e.target.closest('[data-report]')) {
      open(false);
      openReportDialog();
      return;
    }
    if (e.target.closest('[data-sign-out]')) {
      open(false);
      if (beforeSignOut && !(await beforeSignOut())) return;
      if (!(await maySignOut())) return;
      await onSignOut?.();
    }
  });
  if (!bound.has(host)) {
    bound.add(host);
    const close = () => {
      const p = host.querySelector('.account-pop');
      if (p && !p.hidden) {
        p.hidden = true;
        host.querySelector('.account-link')?.setAttribute('aria-expanded', 'false');
        return true;
      }
    };
    // composedPath, not contains(): the theme buttons are redrawn while the click is still going.
    document.addEventListener('click', (e) => !e.composedPath().includes(host) && close());
    document.addEventListener('keydown', (e) => e.key === 'Escape' && close() && host.querySelector('.account-link')?.focus());
  }
}
const bound = new WeakSet();

export { applyTheme };
