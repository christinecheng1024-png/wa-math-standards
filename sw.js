/* Offline support. Bump VERSION whenever you publish changes so installed copies update. */
const VERSION = "v10";
const CACHE = "wa-math-" + VERSION;
const FILES = [
  "./",
  "index.html",
  "assets/styles.css",
  "assets/app.js",
  "data/standards.json",
  "data/translations.json",
  "data/coherence.json",
  "data/sba.json",
  "data/sampleitems.json",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
  "icons/favicon-32.png"
];

self.addEventListener("install", (e) => {
  // cache: "reload" skips the browser's HTTP cache (GitHub Pages lets it keep files 10 minutes),
  // so a new version never stores an old copy of a file.
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("wa-math-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Serve from the cache right away, and refresh the cache from the network in the background.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req.mode === "navigate" ? req : new Request(req.url, { cache: "no-cache" }))
        .then((res) => { if (res.ok) cache.put(req, res.clone()); return res; })
        .catch(() => cached);
      return cached || network;
    })
  );
});
