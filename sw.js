// Service worker: keeps the app shell available offline.
// Same-origin files: network first (so updates show right away), cache as fallback.
// Supabase data/API calls are never cached.
const CACHE = "fc-shell-v62";
const SHELL = [
  "./", "./index.html", "./manifest.webmanifest", "./css/app.css",
  "./js/app.js", "./js/config.js", "./js/supabase.js", "./js/ui.js", "./js/router.js", "./js/auth.js",
  "./js/api.js", "./js/components.js", "./js/theme.js", "./js/workoutForm.js", "./js/exercises.js", "./js/exercisePicker.js",
  "./js/views/train.js", "./js/views/calendar.js", "./js/views/tracking.js", "./js/personal.js", "./js/chart.js", "./js/wordmark.js", "./js/restTimer.js", "./js/goal.js", "./js/recap.js",
  "./js/views/landing.js", "./js/views/auth.js", "./js/views/feed.js", "./js/views/post.js",
  "./js/views/composer.js", "./js/views/profile.js", "./js/views/groups.js", "./js/views/explore.js",
  "./js/views/notifications.js", "./js/views/settings.js", "./js/views/admin.js",
  "./fonts/PatrickHand-Regular.ttf", "./icons/icon.svg", "./icons/icon-192.png", "./icons/icon-512.png"
];
const CDN = "https://cdn.jsdelivr.net/";

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    e.respondWith(
      // no-cache: always ask the server whether the file changed (GitHub Pages lets browsers
      // reuse files for 10 minutes otherwise, so phones kept showing the old version)
      fetch(req, { cache: "no-cache" }).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      }).catch(() => caches.match(req).then(r => r || caches.match("./index.html")))
    );
  } else if (req.url.startsWith(CDN)) {
    // The pinned supabase-js library never changes: cache first
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
  }
  // everything else (Supabase API, auth, realtime) goes straight to the network
});
