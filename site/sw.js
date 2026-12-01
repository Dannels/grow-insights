/* Grow Insights — offline cache.
   After one visit, the demo (pages, database engine, data, fonts) loads from this device, so it works on bad Wi-Fi or none.
   - Versioned, heavy files (engine, vendor libraries, data files with ?v=<hash>, fonts): cache first.
   - The app shell (HTML, JS, CSS, data manifest): network first with a short timeout, falling back to the cache,
     so updates arrive when online and a stalled network never blocks the demo. */
const CACHE = "grow-insights-v5";

// pre-cache everything on install, so one visit is enough to make the demo work offline
const SHELL = ["./", "index.html", "assets/app.css", "assets/theme.js", "assets/app.js", "assets/views.js", "assets/profiles.js", "assets/lab.js",
  "assets/brand/logo.png", "assets/brand/favicon.png", "assets/brand/orbit_6.gif",
  "assets/vendor/chartjs/chart.umd.min.js", "assets/vendor/arrow/Arrow.es2015.min.js", "assets/vendor/arrow/arrow-shim.mjs",
  "assets/vendor/duckdb/duckdb-browser.mjs", "assets/vendor/duckdb/duckdb-browser-eh.worker.js", "assets/vendor/duckdb/duckdb-eh.wasm"];
// Store the shell, engine and current data. Each file on its own, so one failure never blocks the rest.
async function warm() {
  const cache = await caches.open(CACHE);
  let urls = SHELL.slice(), ok = 0;
  try {
    const m = await (await fetch("data/manifest.json", { cache: "no-cache" })).json();
    await cache.put("data/manifest.json", new Response(JSON.stringify(m), { headers: { "Content-Type": "application/json" } }));
    urls = urls.concat(Object.keys(m.tables).map(t => `data/${t}.parquet?v=${m.version}`));
  } catch (err) { /* offline: keep what we have */ }
  for (const u of urls) {
    try { if (!(await cache.match(u))) { const r = await fetch(u); if (r.ok) await cache.put(u, r); } ok++; } catch (err) { /* try again next visit */ }
  }
  return { ok, total: urls.length };
}
self.addEventListener("install", e => e.waitUntil(warm().catch(() => {}).then(() => self.skipWaiting())));
// the page asks again once the dashboard has loaded (files are usually in the browser's HTTP cache by then)
self.addEventListener("message", e => {
  if (e.data?.type === "warm") e.waitUntil(warm().then(r => e.source?.postMessage({ type: "warmed", ...r })).catch(() => {}));
});
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

const isImmutable = url =>
  url.pathname.includes("/assets/vendor/") || url.pathname.includes("/assets/brand/") ||
  (url.pathname.endsWith(".parquet") && url.searchParams.has("v")) ||
  url.hostname === "fonts.gstatic.com" || url.hostname === "fonts.googleapis.com";

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") {
    const url = new URL(req.url);
    if (url.pathname.endsWith(".parquet")) {   // keep one version of each data file
      for (const k of await cache.keys()) { const u = new URL(k.url); if (u.pathname === url.pathname && u.search !== url.search) await cache.delete(k); }
    }
    await cache.put(req, res.clone());
  }
  return res;
}

async function networkFirst(req, timeoutMs = 4000) {
  const cache = await caches.open(CACHE);
  // revalidate with the server (a cheap 304 when unchanged) so a new deploy is picked up on the next load
  const net = fetch(req, { cache: "no-cache" }).then(async res => { if (res.ok) await cache.put(req, res.clone()); return res; });
  const timer = new Promise(r => setTimeout(r, timeoutMs, null));
  try {
    const first = await Promise.race([net, timer]);
    if (first) return first;
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || await net;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !isImmutable(url) && url.hostname !== "cdn.jsdelivr.net") return;
  if (req.headers.has("range")) return;                 // let the browser handle partial requests itself
  e.respondWith(isImmutable(url) || url.hostname === "cdn.jsdelivr.net" ? cacheFirst(req) : networkFirst(req));
});
