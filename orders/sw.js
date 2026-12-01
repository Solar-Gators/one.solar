/**
 * The old Orders-only service worker (until 2026-12). one.solar's is now at the site root (../sw.js) and covers every
 * app. Copies of this one still installed on people's devices update to this file, which removes itself so the root
 * one takes over on the next page load. Installed home-screen apps keep working; reinstalling opens the home screen.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sg-orders')).map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
  );
});
