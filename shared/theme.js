/*
 * one.solar: light or dark before the page draws (no white flash). Load it in <head> as a plain script:
 *   <script src="../shared/theme.js"></script>
 * localStorage "theme" is "light", "dark", or missing (follow the device). Every app shares it.
 * It also applies the team's accent color (localStorage "onesolar:brand"), so it's right from the first paint.
 */
(function () {
  var t = null;
  try { t = localStorage.getItem('theme'); } catch (e) {}
  var dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  // Paper is white: a page on a dark screen prints in the light colors, with the logo for white, and is dark again after.
  var turned = null;
  function swapLogo(from, to) {
    document.querySelectorAll('img.brand-logo[src$="' + from + '"]').forEach(function (i) { i.src = i.src.slice(0, -from.length) + to; });
  }
  addEventListener('beforeprint', function () {
    var r = document.documentElement;
    if (r.getAttribute('data-theme') !== 'dark') return;
    turned = r;
    r.setAttribute('data-theme', 'light');
    swapLogo('-logo-dark.png', '-logo.png');
  });
  addEventListener('afterprint', function () {
    if (!turned) return;
    turned.setAttribute('data-theme', 'dark');
    swapLogo('-logo.png', '-logo-dark.png');
    turned = null;
  });
  // The team's accent color, if an admin set one (Admin → Logo & accent; see getBrand in onesolar.js).
  try {
    var a = (JSON.parse(localStorage.getItem('onesolar:brand')) || {}).accent;
    if (/^#[0-9a-f]{6}$/i.test(a || '')) {
      var s = document.documentElement.style, d = '#';
      for (var i = 1; i < 7; i += 2) d += ('0' + Math.round(parseInt(a.slice(i, i + 2), 16) * 0.85).toString(16)).slice(-2);
      s.setProperty('--orange', a); s.setProperty('--orange-dark', d); s.setProperty('--focus', a + '55'); s.setProperty('--uf-orange', a);
    }
  } catch (e) {}
  // An app's page says "Loading…" until its code is here (<p class="first-load">). If that takes long, or can't work, say
  // so and offer Reload, which asks for the page's files again: right after a release the browser can still have old ones.
  var says = '';
  function slow() {
    var p = document.querySelector('.first-load');
    if (!p) return;
    p.innerHTML = (says || 'Still loading. Reload to try again.') + ' <button type="button" class="btn btn-sm">Reload</button>';
    p.querySelector('button').onclick = function () {
      this.disabled = true;
      var go = function () { location.reload(); };
      setTimeout(go, 8000);
      Promise.all(performance.getEntriesByType('resource').map(function (r) {
        return r.name.indexOf(location.origin + '/') === 0 && /\.(js|css)$/.test(r.name.split('?')[0]) ? fetch(r.name, { cache: 'reload' }).catch(function () {}) : 0;
      })).then(go);
    };
  }
  setTimeout(slow, 8000);
  addEventListener('error', function (e) {
    if (e.error instanceof SyntaxError) says = 'one.solar was just updated. Reload to open the new version.';   // old and new files don't fit
    else if (e.target && e.target.tagName === 'SCRIPT') says = 'one.solar didn’t finish loading. Check your connection, then reload.';
    else return;
    slow();
  }, true);
  // The sidebar frame (shared/frame.js) only mounts once sign-in is checked. If this device was signed in last time
  // (localStorage "onesolar:framed", set by mountFrame), draw its outline now so pages don't flash the old top bar.
  // osBootDone() takes it away: frame.js calls it when the real sidebar is up, the router when you turn out signed out.
  var root = document.documentElement;
  window.osBootDone = function (signedIn) {
    root.classList.remove('os-boot', 'os-boot-mini');
    if (signedIn === false) { try { localStorage.removeItem('onesolar:framed'); } catch (e) {} }
  };
  try {
    var framedApp = !/\/(?:sign-in|evals|sgaa|gatorwire)\//.test(location.pathname);   // pages without the sidebar
    if (framedApp && localStorage.getItem('onesolar:framed') === '1') {
      root.classList.add('os-boot');
      if (localStorage.getItem('onesolar:side-mini') === '1') root.classList.add('os-boot-mini');
      setTimeout(window.osBootDone, 15000);   // never stuck if something fails to load
    }
  } catch (e) {}
})();
