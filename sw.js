/**
 * Service worker for all of one.solar (the site root, so one install covers every app and opens the home screen).
 * Makes the site installable as an app (PWA) and lets pages open without a connection. Always tries the network
 * first; the saved copy is only used when offline. The database (Supabase) and other sites are never cached: those
 * requests pass straight through.
 * Browsers keep a file for 10 minutes without asking, so right after a release a page could get some old and some new
 * files, and not start. So for 10 minutes after it first sees a new version, it asks again for every page, script and style.
 */
const CACHE = 'onesolar-v1';
const PUSH = 'onesolar-push';   // whose push notifications these are (shared/push.js)

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'onesolar-car' && k !== PUSH).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const SEEN = 'sw-seen';   // the newest version this browser has met, and when
const KEPT_MS = 600_000;
let fresh = null;         // the answer of justUpdated for the page that opened last
async function justUpdated() {
  const { sha } = await (await fetch('version.json', { cache: 'no-store' })).json();
  if (!sha) return false;
  const cache = await caches.open(CACHE);
  let seen = await (await cache.match(SEEN))?.json();
  if (seen?.sha !== sha) await cache.put(SEEN, new Response(JSON.stringify(seen = { sha, at: Date.now() })));
  return Date.now() - seen.at < KEPT_MS;
}
const CODE = /\.(js|css)$/;
/** A tab also keeps files itself and wouldn't ask the service worker. This makes it ask; the browser's own copy still answers. */
function askMe(res) {
  const headers = new Headers(res.headers);
  headers.set('cache-control', 'no-cache');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
/** Offline, or no answer within 2 seconds: carry on as if nothing is new. */
const inTime = (p) => Promise.race([p.catch(() => false), new Promise((ok) => setTimeout(ok, 2000, false))]);
function load(req) {
  const page = req.mode === 'navigate';
  if (!page && !CODE.test(new URL(req.url).pathname)) return fetch(req);
  if (page || !fresh) fresh = inTime(justUpdated());
  const usual = page && fetch(req);   // a page doesn't wait for the answer first
  if (usual) usual.catch(() => {});
  return fresh.then((is) => (is ? fetch(req, { cache: 'no-cache' }) : usual || fetch(req)));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    load(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return CODE.test(new URL(req.url).pathname) && res.ok ? askMe(res) : res;
      })
      .catch(async () => (await caches.match(req)) || (req.mode === 'navigate' && (await caches.match('./'))) || Response.error())
  );
});

/**
 * A push notification (189). The browser wants something shown for each one, so a message for somebody who isn't signed in
 * here any more (a shared computer) says only that there is one.
 */
self.addEventListener('push', (e) => e.waitUntil((async () => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown without its words */ }
  const who = await (await (await caches.open(PUSH)).match(new URL('who', self.registration.scope).href))?.text();
  const mine = !!who && who === m.to;
  await self.registration.showNotification(mine ? m.title || 'You have an update' : 'one.solar', {
    body: mine ? m.body || '' : 'Sign in to see your messages.', tag: mine ? m.tag : 'sign-in', renotify: true, data: { path: mine ? m.path || '' : '' },
    icon: 'shared/assets/icon-192.png', badge: 'shared/assets/badge-96.png', ...(mine && m.at ? { timestamp: Date.parse(m.at) } : {}),
  });
})()));

/** A tap opens the page: the tab that has it already, or a new one, so nothing half typed is lost. Only pages of this site. */
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const scope = self.registration.scope;
  let url = scope;
  try { const u = new URL(e.notification.data?.path || '', scope); if (u.href.startsWith(scope)) url = u.href; } catch { /* the home screen */ }
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((all) => {
    const open = all.find((c) => c.url === url);
    return open ? open.focus() : self.clients.openWindow(url);
  }));
});
