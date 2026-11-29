/** Service worker: caches the app shell for offline use and applies updates on demand. */
const VERSION = "1.2.0";
const CACHE = "mercado-" + VERSION;
const SHELL = ["./", "index.html", "styles.css", "manifest.webmanifest", "lib/zxing.min.js", "js/app.js", "js/db.js", "js/util.js", "js/scanner.js", "js/backup.js", "js/planner.js", "js/cloud.js", "data/sustitutos.json", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  /** Pre-cache the whole shell; the new worker waits until the user taps "Actualizar". */
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener("activate", (e) => {
  /** Remove caches from older versions and take control of open pages. */
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("message", (e) => {
  /** Activate the waiting version when the page asks for it. */
  if (e.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (e) => {
  /** Serve same-origin files cache-first; let API calls (Open Food Facts, GitHub) go to the network. */
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
