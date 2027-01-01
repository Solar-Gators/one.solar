/**
 * GatorWire in one.solar: the one.solar top bar above GatorWire (hooked into the build by
 * tools/gatorwire-onesolar.mjs; looks in onesolar-skin.css). The logo goes to the one.solar home
 * screen, and the switch at the right is the shared Light / Dark setting. Signed out, there's a "Sign in" link too:
 * the team's wiring needs it, working on your own doesn't.
 */
import { setTheme } from '../shared/onesolar.js';
import { syncLogo, linkAppName } from '../shared/account-menu.js';
import { mountAppSwitcher } from '../shared/app-switcher.js';
import { appIcon } from '../shared/icons.js';
import { startBanner } from '../shared/banner.js';

let signedIn = false;
try { signedIn = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$|^sg-orders-fake-session$/.test(k)); } catch { /* storage blocked */ }
const bar = document.createElement('header');
bar.className = 'os-bar';
bar.innerHTML = `
  <a class="os-brand" href="../" aria-label="one.solar: all Solar Gators apps">
    <img class="os-logo brand-logo" data-auto-logo src="../shared/assets/solar-gators-logo.png" alt="Solar Gators" width="800" height="237">
    <span class="os-divider" aria-hidden="true"></span>
    <span>one<span class="os-accent">.solar</span></span>
    <span class="os-app">${appIcon('gatorwire')}GatorWire</span>
  </a>
  <div class="os-end">${signedIn ? '' : '<a class="os-signin" href="../sign-in/?next=/gatorwire/">Sign in</a>'}<button type="button" class="os-theme"></button></div>`;
document.body.prepend(bar);
syncLogo();
if (signedIn) import('../orders/js/supabase.js').then(({ supabase }) => startBanner(supabase), () => {});   // the team's announcement, under the bar
mountAppSwitcher({ after: bar.querySelector('.os-brand') }); // ⊞: jump to any other one.solar app (Ctrl + K)
linkAppName(bar.querySelector('.os-app'));   // the name isn't part of the logo's link: that one goes to Today

const flip = bar.querySelector('.os-theme');
const draw = () => {
  const dark = document.documentElement.dataset.theme === 'dark';
  flip.textContent = dark ? '☀️' : '🌙';
  flip.title = flip.ariaLabel = `Switch to ${dark ? 'light' : 'dark'}`;
};
flip.onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
draw();
