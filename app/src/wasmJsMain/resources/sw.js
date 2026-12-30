/*
 * Service worker of the Learn Chinese web app (PWA): makes it work offline.
 *
 * precache-manifest.js (written at build time by tools/web_manifest.py, next to this file) defines
 *   self.PRECACHE_VERSION  a hash of the app shell; a new value installs a new shell cache
 *   self.PRECACHE          [{url, hash}] the app shell: index.html, the .js/.wasm files, manifest, icons,
 *                          and the assets the app cannot start without (course JSON, fonts)
 *   self.ASSETS_VERSION    a hash of assets-manifest.json
 * assets-manifest.json   {version, count, total, files: [{path, size, hash}]}: every file under assets/,
 *                          to know which recordings exist and to drop changed files from the cache.
 *
 * Every URL is relative to the scope (https://jmazyar.github.io/LearnChinese/), so the app works under any
 * base path.
 *
 * Caches:
 *   lc-shell-<PRECACHE_VERSION>  the shell of one version, filled on install, deleted when a newer one activates
 *   lc-assets                    assets/** and composeResources/**, cache-first, kept between versions
 *                                (files whose hash changed are deleted on activate)
 *   lc-fonts                     cross-origin font files (fallback fonts the Compose runtime may download)
 *
 * Messages from the page (navigator.serviceWorker.controller.postMessage(...)):
 *   {type: "skip-waiting"}     activate a waiting new version now
 *   {type: "fill-cache"}       download every asset not cached yet (the whole app offline); see fillCache()
 */

importScripts("precache-manifest.js");

const SCOPE = self.registration.scope; // ends with "/"
const SHELL_CACHE = "lc-shell-" + self.PRECACHE_VERSION;
const ASSETS_CACHE = "lc-assets";
const FONTS_CACHE = "lc-fonts";
const RUNTIME_PREFIXES = ["assets/", "composeResources/"];
const ASSETS_MANIFEST = "assets-manifest.json";
const MANIFEST_KEY = new URL("__assets-manifest__.json", SCOPE).href; // the manifest whose files are in lc-assets
const FONT_FILE = /\.(ttf|otf|woff2?)(\?|$)/i;

const url = (path) => new URL(path, SCOPE).href;
// A file path of the manifests as a URL, escaped like the app's assetUrl() (WebPlatform.kt), so the
// cache keys equal the URLs the app requests even for names with %, # or ?.
const fileUrl = (path) => url(path.replace(/%/g, "%25").replace(/#/g, "%23").replace(/\?/g, "%3F"));
const relative = (href) => (href.startsWith(SCOPE) ? href.slice(SCOPE.length).split(/[?#]/)[0] : null);

// ------------------------------------------------------------------ install and activate

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const urls = self.PRECACHE.map((entry) => fileUrl(entry.url));
    // cache: "reload" skips the HTTP cache, so the files match the hashes of this version.
    await Promise.all(urls.map(async (href) => {
      if (await cache.match(href)) return;
      const response = await fetch(href, { cache: "reload" });
      if (!response.ok) throw new Error(`${href}: ${response.status}`);
      await cache.put(href, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("lc-shell-") && name !== SHELL_CACHE) await caches.delete(name);
    }
    await refreshAssets().catch((e) => console.warn("assets manifest not refreshed:", e));
    await self.clients.claim();
    // Then download every remaining asset in the background, so the whole app works offline.
    await fillCache();
  })());
});

/** Deletes cached assets whose hash changed or that are gone, and stores the new assets manifest. */
async function refreshAssets() {
  const cache = await caches.open(ASSETS_CACHE);
  const old = await cache.match(MANIFEST_KEY);
  const oldManifest = old ? await old.json() : null;
  if (oldManifest && oldManifest.version === self.ASSETS_VERSION) return;
  const response = await fetch(url(ASSETS_MANIFEST), { cache: "no-cache" });
  if (!response.ok) throw new Error(`${ASSETS_MANIFEST}: ${response.status}`);
  const manifest = await response.clone().json();
  const hashes = new Map(manifest.files.map((f) => [fileUrl(f.path), f.hash]));
  if (oldManifest) {
    for (const f of oldManifest.files) {
      const href = fileUrl(f.path);
      if (hashes.get(href) !== f.hash) await cache.delete(href);
    }
  }
  await cache.put(MANIFEST_KEY, response);
}

async function assetsManifest() {
  const cache = await caches.open(ASSETS_CACHE);
  let response = await cache.match(MANIFEST_KEY);
  if (!response) {
    response = await fetch(url(ASSETS_MANIFEST), { cache: "no-cache" });
    if (!response.ok) throw new Error(`${ASSETS_MANIFEST}: ${response.status}`);
    await cache.put(MANIFEST_KEY, response.clone());
  }
  return response.json();
}

// ------------------------------------------------------------------ fetch

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const path = relative(request.url);

  if (path === null) {
    // Another origin: keep font files (the Compose runtime may fetch fallback fonts) for offline use.
    if (FONT_FILE.test(request.url)) event.respondWith(cacheFirst(FONTS_CACHE, request));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(navigation(request));
    return;
  }
  if (path === ASSETS_MANIFEST) {
    // The app reads it to know which recordings exist, also offline.
    event.respondWith(assetsManifestResponse(request));
    return;
  }
  if (RUNTIME_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    event.respondWith(cacheFirst(ASSETS_CACHE, request));
    return;
  }
  event.respondWith(shellFirst(request));
});

// The app shell (the page, its .js and .wasm, the manifest and icons) is network-first: online, a new
// publish takes effect on the next visit (the HTTP cache and ETags keep that cheap); offline, or when
// the network is too slow, the cached copy is used. Fresh copies refresh the cache.
const NETWORK_TIMEOUT_MS = 5000;

async function networkFirst(cacheName, key, request) {
  const cache = await caches.open(cacheName);
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), NETWORK_TIMEOUT_MS)),
    ]);
    if (response.ok) {
      await cache.put(key, response.clone());
      return response;
    }
    const cached = await cache.match(key, { ignoreSearch: true });
    return cached || response;
  } catch (e) {
    const cached = await cache.match(key, { ignoreSearch: true });
    if (cached) return cached;
    throw e;
  }
}

/** Pages always get index.html (any path or ?query under the scope), from the network when possible. */
async function navigation(request) {
  try {
    return await networkFirst(SHELL_CACHE, url("index.html"), new Request(url("index.html"), { cache: "no-cache" }));
  } catch (e) {
    return new Response("Offline, and the app is not cached yet.", {
      status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

/** The assets manifest of this version (stored on activate), else from the network. */
async function assetsManifestResponse(request) {
  const cached = await (await caches.open(ASSETS_CACHE)).match(MANIFEST_KEY);
  if (cached) return cached;
  return fetch(request);
}

async function shellFirst(request) {
  return networkFirst(SHELL_CACHE, request.url.split(/[?#]/)[0], request);
}

async function cacheFirst(cacheName, request) {
  const cache = await caches.open(cacheName);
  const key = request.url.split("#")[0];
  // Assets the app needs to start (course JSON, fonts) are precached with the shell.
  const cached = (cacheName === ASSETS_CACHE && await (await caches.open(SHELL_CACHE)).match(key, { ignoreVary: true }))
    || await cache.match(key, { ignoreVary: true });
  const range = request.headers.get("Range");
  if (cached) return range ? partial(cached, range) : cached;
  // Fetch the whole file (not just the requested range) so it can be cached.
  const response = await fetch(range ? key : request);
  if (response.ok && response.status === 200 && response.type !== "opaque") {
    await cache.put(key, response.clone());
    return range ? partial(response, range) : response;
  }
  return response;
}

/** A 206 answer for a Range request (audio elements on Safari need one) cut from a cached whole file. */
async function partial(response, range) {
  const blob = await response.blob();
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m) return new Response(blob, { status: 200, headers: response.headers });
  let start, end;
  if (m[1] === "") { // the last N bytes
    start = Math.max(0, blob.size - Number(m[2]));
    end = blob.size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? blob.size - 1 : Math.min(Number(m[2]), blob.size - 1);
  }
  if (start >= blob.size || start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${blob.size}` } });
  }
  const headers = new Headers(response.headers);
  headers.set("Content-Range", `bytes ${start}-${end}/${blob.size}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(blob.slice(start, end + 1), { status: 206, statusText: "Partial Content", headers });
}

// ------------------------------------------------------------------ the whole app offline

const FILL_WORKERS = 4;
let filling = null; // the running fillCache() promise

/**
 * Downloads every file of assets-manifest.json that is not cached yet, so the whole app (all lessons,
 * recordings, pictures and the dictionary) works offline. Runs after install and whenever a page asks
 * ("fill-cache" on every start), so an interrupted download continues where it stopped. Failures are
 * skipped and retried next time. Progress goes to every page as
 *   {type: "offline-progress", done, count, bytes, total}  and finally
 *   {type: "offline-ready", complete, done, count, bytes, total}
 */
function fillCache() {
  if (!filling) filling = doFillCache().catch((e) => console.warn("offline download:", e)).finally(() => { filling = null; });
  return filling;
}

async function broadcast(message) {
  for (const client of await self.clients.matchAll({ includeUncontrolled: true, type: "window" })) {
    client.postMessage(message);
  }
}

async function doFillCache() {
  const manifest = await assetsManifest();
  const cache = await caches.open(ASSETS_CACHE);
  const cached = new Set();
  for (const name of [ASSETS_CACHE, SHELL_CACHE]) {
    for (const request of await (await caches.open(name)).keys()) cached.add(request.url);
  }
  const progress = { done: 0, count: manifest.files.length, bytes: 0, total: manifest.total || 0 };
  const todo = [];
  for (const f of manifest.files) {
    if (cached.has(fileUrl(f.path))) { progress.done++; progress.bytes += f.size; } else todo.push(f);
  }
  if (todo.length === 0) {
    await broadcast({ type: "offline-ready", complete: true, ...progress });
    return;
  }
  let lastPost = 0;
  const post = async (force) => {
    const now = Date.now();
    if (force || now - lastPost > 500) { lastPost = now; await broadcast({ type: "offline-progress", ...progress }); }
  };
  await post(true);
  let next = 0, failed = 0;
  const worker = async () => {
    while (next < todo.length) {
      const f = todo[next++];
      const href = fileUrl(f.path);
      try {
        const response = await fetch(href, { cache: "no-cache" });
        if (!response.ok) throw new Error(String(response.status));
        await cache.put(href, response);
        progress.done++;
        progress.bytes += f.size;
      } catch (e) {
        failed++;
        console.warn("offline download failed:", href, e);
      }
      await post(false);
    }
  };
  await Promise.all(Array.from({ length: FILL_WORKERS }, worker));
  await broadcast({ type: "offline-ready", complete: failed === 0, ...progress });
}

// ------------------------------------------------------------------ messages

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "skip-waiting") self.skipWaiting();
  else if (data.type === "fill-cache") event.waitUntil(fillCache());
});
