// Business Desk service worker: app shell offline, brief always fetched fresh when online.
const CACHE = "bizdesk-v252";
const SHELL = ["./", "index.html", "mapfx.js", "assets/world-merc.jpg", "assets/countries.json", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-180.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith("brief.json")) return; // page handles offline fallback itself
  if (url.pathname.includes("/assets/covers/") || /world-merc\.jpg|countries\.json$/.test(url.pathname)) {   // map covers never change: from the cache first
    e.respondWith(caches.open(CACHE).then(c => c.match(e.request).then(r => r || fetch(e.request).then(n => { c.put(e.request, n.clone()); return n; })))); return; }
  const fresh = e.request.mode === "navigate" || /\.(html|js|webmanifest)$|\/$/.test(url.pathname);   // the app itself: always ask the server (no 10-minute browser cache)
  e.respondWith((fresh ? fetch(e.request.mode === "navigate" ? e.request.url : e.request, { cache: "no-cache", credentials: "same-origin" }) : fetch(e.request)).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match("index.html"))));
});

// Phone notifications (sent by the hourly update when a new edition is ready)
self.addEventListener("push", e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Business Desk", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Business Desk", { body: d.body || "", tag: d.tag || "bd", icon: "icons/icon-192.png", badge: "icons/icon-192.png", data: { url: d.url || "./" } }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(l => { for (const c of l) { if ("focus" in c) { c.navigate && c.navigate(url).catch(() => {}); return c.focus(); } } return clients.openWindow(url); }));
});
