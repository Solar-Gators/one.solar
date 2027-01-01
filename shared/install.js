/**
 * one.solar: getting the app, the same everywhere (the account menu of every app, My account, and the one-time offer of push
 * notifications). It knows the phone or computer and the browser, and shows the one way that works there:
 *
 *   howTo(device())     { way, title, steps } — way: 'steps', 'elsewhere' (another browser has to do it) or 'none'
 *   canInstall()        is there something to show? Not in the installed app itself
 *   installApp()        the browser's own question where it has one, otherwise the steps with pictures
 *   bindInstall(button) shows the button while there is, and hides it once it's installed
 *
 * The browsers' menus change now and then: their words are only here. tests/install.test.mjs has every device.
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** What this is: { os, ipad, browser, inApp (a page opened inside another app), old (an iPhone before 16.4: no push) }. */
export function device(nav = globalThis.navigator || {}) {
  const ua = nav.userAgent || '';
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1);
  const os = ipad || /iPhone|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : /CrOS/.test(ua) ? 'chromeos' : /Windows/.test(ua) ? 'windows' : /Macintosh|Mac OS X/.test(ua) ? 'mac' : 'linux';
  // inside Instagram, Facebook, LinkedIn, Teams…: they name themselves, an Android one says "wv", an iPhone one leaves Safari out
  const inApp = /Instagram|FBA[NV]|FB_IAB|LinkedInApp|Snapchat|TikTok|musical_ly|Discord|GroupMe|Slack|Teams(Mobile|\/)|GSA\//i.test(ua)
    || (os === 'android' && /; wv\)/.test(ua)) || (os === 'ios' && !/Safari\//.test(ua) && !nav.standalone);
  const browser = /EdgiOS|EdgA?\//.test(ua) ? 'edge' : /SamsungBrowser/.test(ua) ? 'samsung' : /FxiOS|Firefox\//.test(ua) ? 'firefox' : /OPR\/|OPT\//.test(ua) ? 'opera' : /CriOS|Chrome\//.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : 'other';
  const [, major, minor] = (os === 'ios' && /(?:iPhone OS|CPU OS|Version\/)[ ]?(\d+)[_.](\d+)/.exec(ua)) || [];
  return { os, ipad, browser, inApp, old: !!major && Number(major) + Number(minor) / 100 < 16.04 };
}

const BROWSER = { edge: 'Edge', samsung: 'Samsung Internet', firefox: 'Firefox', opera: 'Opera', chrome: 'Chrome', safari: 'Safari', other: 'This browser' };
const SYSTEM = { android: 'Android', chromeos: 'a Chromebook', windows: 'Windows', mac: 'a Mac', linux: 'Linux' };
/** "iPhone", "Edge on Windows": what a device is called in My account. */
export const deviceName = (d = device()) => (d.os === 'ios' ? (d.ipad ? 'iPad' : 'iPhone') : `${BROWSER[d.browser] === 'This browser' ? 'A browser' : BROWSER[d.browser]} on ${SYSTEM[d.os]}`);
/** "this iPhone", "this phone", "this computer" */
export const thisOne = (d = device()) => (d.os === 'ios' ? `this ${d.ipad ? 'iPad' : 'iPhone'}` : d.os === 'android' ? 'this phone' : 'this computer');

/** Where push notifications that are blocked are allowed again. */
export function unblock(d = device()) {
  if (d.os === 'ios') return `Turned off on your ${d.ipad ? 'iPad' : 'iPhone'}. Open Settings, Notifications, one.solar, then Allow Notifications.`;
  const name = deviceName(d).replace(/ on .*/, '');
  if (d.os === 'android') return `Blocked in ${name}. Tap ⋮, Site controls, Permissions, then turn Notifications on.`;
  if (d.browser === 'safari') return 'Blocked in Safari. Open Safari, Settings, Websites, Notifications, then set one.solar to Allow.';
  return `Blocked in ${name}. Click the icon left of the address, then set Notifications to Allow.`;
}

/** What to do on this one. In a step, *stars* are what it says on the screen; `pic` is one of PICS. */
export function howTo(d = device()) {
  const steps = (...s) => ({ way: 'steps', title: 'Get one.solar as an app', steps: s.map(([text, pic]) => ({ text, pic })) });
  if (d.os === 'ios') {
    const what = d.ipad ? 'iPad' : 'iPhone';
    if (d.inApp || d.browser !== 'safari') return { way: 'elsewhere', title: 'Open one.solar in Safari', browser: 'Safari', steps: [
      { text: d.inApp ? `You're reading this inside another app. Copy the address, then open *Safari* on your ${what}.` : `On an ${what}, this works from Safari. Copy the address, then open *Safari*.`, pic: 'compass' },
      { text: 'Paste the address at the top, and sign in.', pic: 'bar' },
      { text: 'Open the menu under your name and tap *Get the app*. It shows the rest.', pic: 'plus' }] };
    return steps(["Tap *Share* in Safari. If you don't see it, tap *⋯* first.", 'share'], ['Tap *Add to Home Screen*, keep *Open as Web App* on, and tap *Add*.', 'plus'], ['Open one.solar from your Home Screen from now on.', 'home']);
  }
  if (d.os === 'android') {
    if (d.inApp) return { way: 'elsewhere', title: 'Open one.solar in Chrome', browser: 'Chrome', steps: [
      { text: "You're reading this inside another app. Copy the address, then open *Chrome*.", pic: 'compass' }, { text: 'Paste the address at the top, and sign in.', pic: 'bar' }, { text: 'Open the menu under your name and tap *Get the app*.', pic: 'plus' }] };
    const last = ['Open one.solar from your Home screen.', 'home'];
    if (d.browser === 'samsung') return steps(['Tap *☰* at the bottom right.', 'menu'], ['Tap *Add page to*, then *Home screen*, and tap *Add*.', 'plus'], last);
    if (d.browser === 'firefox') return steps(['Tap *⋮* next to the address.', 'dots'], ['Tap *Install*, then *Add*.', 'plus'], last);
    return steps(['Tap *⋮* next to the address.', 'dots'], ['Tap *Install and create shortcut* (on some phones *Add to Home screen*), then *Install*.', 'plus'], last);
  }
  const open = d.os === 'mac' ? ['Open one.solar from the Dock or Launchpad.', 'home'] : ['Open one.solar from the Start menu or the desktop.', 'home'];
  if (d.browser === 'edge') return steps(['Click *⋯* at the top right.', 'more'], ['Choose *More tools*, then *Apps*, then *Install one.solar*.', 'plus'], open);
  if (d.browser === 'chrome' || d.browser === 'opera') return steps(['Click the install picture at the right end of the address. No picture there? Click *⋮*, then *Cast, save, and share*.', 'install'], ['Click *Install* (in the menu: *Install page as app*).', 'plus'], d.os === 'linux' || d.os === 'chromeos' ? ['Open one.solar from your apps.', 'home'] : open);
  if (d.browser === 'safari') return steps(['Click *File* at the top of the screen, then *Add to Dock*. (macOS Sonoma or newer.)', 'plus'], ['Click *Add*.', 'install'], ['Open one.solar from the Dock.', 'home']);
  return { way: 'elsewhere', title: `${BROWSER[d.browser]} can't make an app of a website here`, browser: d.os === 'windows' ? 'Edge' : 'Chrome', steps: [
    { text: `Copy the address, then open *${d.os === 'windows' ? 'Edge' : 'Chrome'}*.`, pic: 'compass' }, { text: 'Paste the address at the top, and sign in.', pic: 'bar' }, { text: 'Open the menu under your name and choose *Get the app*.', pic: 'plus' }] };
}

/** Small drawings of what to look for, in the text's own color. */
const P = (d) => `<svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PICS = {
  share: P('<path d="M17 20h-4v20h22V20h-4"/><path d="M24 30V7m-7 7 7-7 7 7"/>'),
  plus: P('<rect x="8" y="8" width="32" height="32" rx="8"/><path d="M24 17v14M17 24h14"/>'),
  home: P('<rect x="13" y="4" width="22" height="40" rx="5"/><rect x="18" y="12" width="12" height="12" rx="3" fill="var(--accent, #fa4616)" stroke="none"/><path d="M21 39h6"/>'),
  dots: P('<circle cx="24" cy="12" r="2.5" fill="currentColor"/><circle cx="24" cy="24" r="2.5" fill="currentColor"/><circle cx="24" cy="36" r="2.5" fill="currentColor"/>'),
  more: P('<circle cx="12" cy="24" r="2.5" fill="currentColor"/><circle cx="24" cy="24" r="2.5" fill="currentColor"/><circle cx="36" cy="24" r="2.5" fill="currentColor"/>'),
  menu: P('<path d="M10 14h28M10 24h28M10 34h28"/>'),
  install: P('<rect x="6" y="9" width="36" height="25" rx="3"/><path d="M17 41h14M24 15v12m-5-5 5 5 5-5"/>'),
  compass: P('<circle cx="24" cy="24" r="18"/><path d="m31 17-4 10-10 4 4-10z"/>'),
  bar: P('<rect x="5" y="16" width="38" height="16" rx="8"/><path d="M13 24h16"/>'),
};
const words = (s) => esc(s).replace(/\*([^*]+)\*/g, '<strong>$1</strong>');
/** The steps as a list with pictures (the dialog here, and My account on an iPhone). */
export const stepsHtml = (how = howTo()) => `<ol class="get-steps">${how.steps.map((s) => `<li><span class="get-pic">${PICS[s.pic]}</span><span>${words(s.text)}</span></li>`).join('')}</ol>`;

export const installed = () => !!(globalThis.matchMedia?.('(display-mode: standalone)').matches || globalThis.navigator?.standalone);
let prompt = null, done = false;
const watching = new Set();
const tell = () => watching.forEach((f) => f());
if (globalThis.addEventListener && globalThis.document) {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; tell(); });
  addEventListener('appinstalled', () => { prompt = null; done = true; tell(); });
}
export const canInstall = () => !installed() && !done;

/** Resolves true when the browser installed it. */
export async function installApp() {
  if (prompt) {
    const p = prompt;
    prompt = null;   // it can be used once
    p.prompt();
    const yes = (await p.userChoice).outcome === 'accepted';
    if (yes) done = true;
    tell();
    return yes;
  }
  const how = howTo();
  const d = document.createElement('dialog');
  d.className = 'ask-dialog get-app';
  d.setAttribute('aria-labelledby', 'get-app-title');
  d.innerHTML = `<h2 id="get-app-title">${esc(how.title)}</h2>${stepsHtml(how)}
    ${device().os === 'ios' && device().old ? '<p class="muted small">Push notifications need iOS 16.4 or newer: Settings, General, Software Update.</p>' : ''}
    <div class="form-actions">${how.way === 'elsewhere' ? '<button type="button" class="btn" data-copy>Copy the address</button>' : ''}<button type="button" class="btn btn-primary" data-close autofocus>Got it</button></div>`;
  d.addEventListener('click', async (e) => {
    if (e.target === d || e.target.closest('[data-close]')) return d.close();
    const copy = e.target.closest('[data-copy]');
    if (!copy) return;
    const address = new URL('../', import.meta.url).href;
    try { await navigator.clipboard.writeText(address); copy.textContent = 'Copied'; } catch { copy.outerHTML = `<code>${esc(address)}</code>`; }
  });
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return false;
}

/** "Get the app" in a menu. `before` runs first (closing the menu). */
export function bindInstall(button, before = () => {}) {
  if (!button) return;
  const show = () => { if (button.isConnected || !watching.has(show)) button.hidden = !canInstall(); else watching.delete(show); };
  button.onclick = () => { before(); installApp(); };
  show();
  watching.add(show);
}
