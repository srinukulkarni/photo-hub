/* Photo Hub service worker: app shell network-first (always fresh when online), vendor files cache-first. */
const V = "photohub-1.0.0", SHELL = ["./", "index.html", "css/style.css", "js/analyze.js", "js/extras.js", "js/enhance.js", "js/app.js", "js/scanworker.js", "manifest.json", "icons/icon-192.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  const vendor = u.pathname.includes("/vendor/");
  e.respondWith(vendor
    ? caches.match(r).then(m => m || fetch(r).then(x => { const cp = x.clone(); caches.open(V).then(c => c.put(r, cp)); return x; }))
    : fetch(r).then(x => { const cp = x.clone(); caches.open(V).then(c => c.put(r, cp)); return x; }).catch(() => caches.match(r)));
});
