/*
 * Service worker of the Learn Chinese web app (PWA): makes the whole app work offline.
 *
 * precache-manifest.js (written at build time by tools/web_manifest.py, next to this file) defines
 *   self.PRECACHE_VERSION  a hash of the app shell; a new value installs a new shell cache
 *   self.PRECACHE          [{url, hash}] the app shell: index.html, app.css, js/, icons/, the web manifest,
 *                          content/ (course and stories) and generated/fonts/ (the fallback Chinese font)
 *   self.ASSETS_VERSION    a hash of assets-manifest.json
 * assets-manifest.json   {version, count, total, files: [{path, size, hash}], packed: {path: [pack, offset, size]}}:
 *                          the downloads (every file under generated/, the small recordings and pictures only inside
 *                          packs) and where each packed file sits in its pack
 *                          (dictionary, strokes, recordings, pictures, OCR models, onnxruntime, translator).
 *
 * Every URL is relative to the scope (e.g. https://<user>.github.io/LearnChinese/), so the app works under
 * any base path.
 *
 * Caches:
 *   lc-shell-<PRECACHE_VERSION>  the shell of one version, filled on install (files whose hash did not change
 *                                are copied from the previous shell cache), deleted when a newer one activates
 *   lc-assets                    generated/**, cache-first, kept between versions. Each entry carries the hash it
 *                                was checked against (header X-LC-Hash); entries whose hash changed or that are
 *                                no longer listed are deleted when a new assets manifest arrives
 *   lc-fonts                     cross-origin font files, cache-first
 *
 * Messages from the page (navigator.serviceWorker.controller.postMessage(...)):
 *   {type: "skip-waiting"}     activate a waiting new version now
 *   {type: "fill-cache"}       download every asset not cached yet (the whole app offline); see fillCache()
 * Messages to the pages:
 *   {type: "offline-progress", done, count, bytes, total}
 *   {type: "offline-ready", complete, done, count, bytes, total}
 */

importScripts("precache-manifest.js");

const SCOPE = self.registration.scope; // ends with "/"
const SHELL_CACHE = "lc-shell-" + self.PRECACHE_VERSION;
const ASSETS_CACHE = "lc-assets";
const FONTS_CACHE = "lc-fonts";
const ASSETS_PREFIX = "generated/";
const ASSETS_MANIFEST = "assets-manifest.json";
const SHELL_LIST_KEY = new URL("__precache__.json", SCOPE).href; // the PRECACHE list a shell cache was filled from
const MANIFEST_KEY = new URL("__assets-manifest__.json", SCOPE).href; // the assets manifest lc-assets follows
const HASH_HEADER = "X-LC-Hash";
const FONT_FILE = /\.(ttf|otf|woff2?)(\?|$)/i;
const NETWORK_TIMEOUT_MS = 5000;
const FILL_WORKERS = 4;
const VERIFY_MAX_BYTES = 96 * 1024 * 1024; // files up to this size are checked against their hash

/** The path of a URL under the scope (no query or fragment), percent-decoded; null for other URLs. */
function relativePath(href) {
  if (!href.startsWith(SCOPE)) return null;
  const path = href.slice(SCOPE.length).split(/[?#]/)[0];
  try { return decodeURIComponent(path); } catch { return path; }
}

/**
 * The cache key of a file path ("generated/audio/words/你好.mp3"): every segment escaped with
 * encodeURIComponent, so the key is the same however the page spelled the URL (the app escapes
 * names with encodeURIComponent; the URL parser escapes fewer characters).
 */
const keyOf = (path) => new URL(path.split("/").map(encodeURIComponent).join("/"), SCOPE).href;
const url = (path) => new URL(path, SCOPE).href;

async function sha256Prefix(buffer, length) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, length);
}

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

// ------------------------------------------------------------------ install and activate

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Files whose hash did not change since an earlier shell are copied from its cache.
    const previous = new Map();
    for (const name of await caches.keys()) {
      if (!name.startsWith("lc-shell-") || name === SHELL_CACHE) continue;
      const old = await caches.open(name);
      const list = await old.match(SHELL_LIST_KEY);
      if (!list) continue;
      for (const entry of await list.json().catch(() => [])) previous.set(entry.url + "\0" + entry.hash, old);
    }
    await Promise.all(self.PRECACHE.map(async (entry) => {
      const key = keyOf(entry.url);
      if (await cache.match(key)) return;
      const old = previous.get(entry.url + "\0" + entry.hash);
      const copy = old && await old.match(key);
      if (copy) return cache.put(key, copy);
      // cache: "reload" skips the HTTP cache, so the files match the hashes of this version.
      const response = await fetch(key, { cache: "reload" });
      if (!response.ok) throw new Error(`${entry.url}: HTTP ${response.status}`);
      await cache.put(key, response);
    }));
    await cache.put(SHELL_LIST_KEY, new Response(JSON.stringify(self.PRECACHE),
      { headers: { "Content-Type": "application/json" } }));
    await self.skipWaiting();
  })());
});

let activation = null; // the running activation; the background fill waits for it (it changes the manifest)

self.addEventListener("activate", (event) => {
  activation = (async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("lc-shell-") && name !== SHELL_CACHE) await caches.delete(name);
    }
    await refreshAssets().catch((e) => console.warn("assets manifest not refreshed:", e));
    await self.clients.claim();
  })();
  event.waitUntil(activation);
  // Then download every remaining asset in the background, so the whole app works offline. Not part of
  // the activation: fetches wait until it ends. The page also asks for it ("fill-cache") on every start.
  activation.finally(() => fillCache());
});

/**
 * Stores the assets manifest of this version and deletes cached assets whose hash changed or that are no
 * longer listed. Offline, the stored manifest stays.
 */
async function refreshAssets() {
  const cache = await caches.open(ASSETS_CACHE);
  const old = await cache.match(MANIFEST_KEY);
  const oldVersion = old ? (await old.json().catch(() => ({}))).version : null;
  if (oldVersion && oldVersion === self.ASSETS_VERSION) return;
  const response = await fetch(url(ASSETS_MANIFEST), { cache: "no-cache" });
  if (!response.ok) throw new Error(`${ASSETS_MANIFEST}: HTTP ${response.status}`);
  const manifest = await response.clone().json();
  await cache.put(MANIFEST_KEY, response);
  await pruneAssets(cache, manifest);
}

async function pruneAssets(cache, manifest) {
  const hashes = new Map(manifest.files.map((f) => [keyOf(f.path), f.hash]));
  for (const request of await cache.keys()) {
    if (request.url === MANIFEST_KEY) continue;
    const want = hashes.get(request.url);
    if (want === undefined) { await cache.delete(request); continue; }
    const cached = await cache.match(request);
    if (!cached || cached.headers.get(HASH_HEADER) !== want) await cache.delete(request);
  }
}

/** The assets manifest lc-assets follows (stored on activate), else the one on the server. */
async function assetsManifest() {
  const cache = await caches.open(ASSETS_CACHE);
  let response = await cache.match(MANIFEST_KEY);
  if (!response) {
    response = await fetch(url(ASSETS_MANIFEST), { cache: "no-cache" });
    if (!response.ok) throw new Error(`${ASSETS_MANIFEST}: HTTP ${response.status}`);
    await cache.put(MANIFEST_KEY, response.clone());
  }
  return response.json();
}

let manifestIndex = null; // {version, byKey: Map(key -> file), packed: Map(key -> {pack: file, offset, size})}

async function index() {
  const manifest = await assetsManifest();
  if (!manifestIndex || manifestIndex.version !== manifest.version) {
    const byKey = new Map(manifest.files.map((f) => [keyOf(f.path), f]));
    const packed = new Map();
    for (const [path, [pack, offset, size]] of Object.entries(manifest.packed || {})) {
      const file = byKey.get(keyOf(pack));
      if (file) packed.set(keyOf(path), { pack: file, offset, size });
    }
    manifestIndex = { version: manifest.version, byKey, packed };
  }
  return manifestIndex;
}

/** The manifest entry of a download, or {pack, offset, size} for a file inside a pack; null when not listed. */
async function manifestFile(key) {
  try {
    const { byKey, packed } = await index();
    return byKey.get(key) || packed.get(key) || null;
  } catch {
    return null;
  }
}

const CONTENT_TYPES = { mp3: "audio/mpeg", webp: "image/webp", png: "image/png", svg: "image/svg+xml", json: "application/json" };

/** A file cut out of its cached pack; null while the pack is not saved yet. */
const packBlobs = new Map(); // pack key -> {hash, blob}: the cached packs opened while this worker runs

async function fromPack({ pack, offset, size }, path) {
  const key = keyOf(pack.path);
  let open = packBlobs.get(key);
  if (!open || open.hash !== pack.hash) {
    const cached = await (await caches.open(ASSETS_CACHE)).match(key);
    if (!cached || cached.headers.get(HASH_HEADER) !== pack.hash) return null;
    open = { hash: pack.hash, blob: await cached.blob() }; // disk-backed: slices read only their bytes
    packBlobs.set(key, open);
  }
  const blob = open.blob.slice(offset, offset + size);
  const type = CONTENT_TYPES[path.split(".").pop().toLowerCase()] || "application/octet-stream";
  return new Response(blob, { status: 200, headers: { "Content-Type": type, "Content-Length": String(size) } });
}

// ------------------------------------------------------------------ fetch

/** True for an address of the app itself, false for a file opened directly (generated/licenses.txt in a new tab). */
const isAppPage = (path) => !path.startsWith(ASSETS_PREFIX) && (path === "index.html" || !/\.[a-z0-9]+$/i.test(path));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const path = relativePath(request.url);

  if (path === null) {
    // Another origin: keep font files for offline use; everything else goes to the network as usual.
    if (FONT_FILE.test(request.url)) event.respondWith(cacheFirstOther(request));
    return;
  }
  if (request.mode === "navigate" && isAppPage(path)) {
    // Every page of the app (any path under the scope, ?install, #/… routes) is index.html.
    event.respondWith(navigation());
    return;
  }
  if (path === ASSETS_MANIFEST) {
    // The app reads it to know which recordings exist, also offline.
    event.respondWith(assetsManifestResponse(request));
    return;
  }
  if (path.startsWith(ASSETS_PREFIX)) {
    event.respondWith(assetResponse(request, path));
    return;
  }
  event.respondWith(shellResponse(request, path));
});

/**
 * Network-first for the shell: online, a new publish takes effect on the next visit (the HTTP cache and
 * ETags keep that cheap); offline, or when the network is slower than NETWORK_TIMEOUT_MS, the cached copy
 * is used. The cache keeps exactly the files of this version (as installed): copies from the network are
 * not stored, since they may belong to another publish, and the next install copies unchanged files
 * from this cache by their hash.
 */
async function networkFirst(key, request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await Promise.race([fetch(request), timeout(NETWORK_TIMEOUT_MS)]);
    if (response.ok && response.status === 200) return response;
    return (await cache.match(key)) || response;
  } catch (e) {
    const cached = await cache.match(key);
    if (cached) return cached;
    throw e;
  }
}

async function navigation() {
  const key = keyOf("index.html");
  try {
    return await networkFirst(key, new Request(key, { cache: "no-cache" }));
  } catch {
    return new Response("Offline, and the app is not saved on this device yet.", {
      status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function shellResponse(request, path) {
  return networkFirst(keyOf(path), request);
}

async function assetsManifestResponse(request) {
  const cached = await (await caches.open(ASSETS_CACHE)).match(MANIFEST_KEY);
  return cached || fetch(request);
}

/** generated/**: cache-first (the shell cache holds the fonts, lc-assets everything else). */
async function assetResponse(request, path) {
  const key = keyOf(path);
  const range = request.headers.get("Range");
  const cached = (await (await caches.open(SHELL_CACHE)).match(key))
    || (await (await caches.open(ASSETS_CACHE)).match(key));
  if (cached) return range ? partial(cached, range) : cached;
  const file = await manifestFile(key);
  if (!file) return fetch(request); // not part of this version: the network decides (404)
  if (file.pack) {
    // A small file kept inside a pack: cut it out, or (pack not saved yet) the single file from the network.
    const sliced = await fromPack(file, path).catch(() => null);
    if (sliced) return range ? partial(sliced, range) : sliced;
    return fetch(request);
  }
  try {
    // The whole file (not just a requested range), so it can be cached.
    const response = await download(file);
    return range ? partial(response, range) : response;
  } catch (e) {
    return fetch(request);
  }
}

async function cacheFirstOther(request) {
  const cache = await caches.open(FONTS_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") await cache.put(request, response.clone());
  return response;
}

/** A 206 answer for a Range request (media elements on Safari need one) cut from a whole cached file. */
async function partial(response, range) {
  const blob = await response.blob();
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m || (m[1] === "" && m[2] === "")) return new Response(blob, { status: 200, headers: response.headers });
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

// ------------------------------------------------------------------ downloading assets

const inFlight = new Map(); // key -> Promise<Response>, so the page and the background fill never fetch a file twice

/**
 * Downloads one file of the assets manifest, checks it against its hash and stores it in lc-assets
 * tagged with that hash; resolves to a response for the page. A file whose content does not match
 * (a CDN still serving the previous publish) is stored tagged with the hash it really has: the app can
 * use it, and the next fill downloads it again. Rejects when the download fails.
 */
function download(file) {
  const key = keyOf(file.path);
  if (!inFlight.has(key)) {
    const promise = (async () => {
      const response = await fetch(key, { cache: "no-cache" });
      if (!response.ok || response.status !== 200) throw new Error(`HTTP ${response.status}`);
      const headers = new Headers(response.headers);
      // The body is already decoded and may differ in length from what the server sent.
      headers.delete("Content-Encoding");
      headers.delete("Content-Length");
      let body;
      if (file.size <= VERIFY_MAX_BYTES) {
        body = await response.arrayBuffer();
        const hash = await sha256Prefix(body, file.hash.length);
        headers.set(HASH_HEADER, hash);
        if (hash !== file.hash) console.warn("offline download: hash mismatch", file.path, hash, "!=", file.hash);
      } else {
        body = response.body;
        headers.set(HASH_HEADER, file.hash);
      }
      const stored = new Response(body, { status: 200, statusText: "OK", headers });
      const cache = await caches.open(ASSETS_CACHE);
      await cache.put(key, stored.clone());
      return stored;
    })();
    inFlight.set(key, promise);
    promise.then(() => inFlight.delete(key), () => inFlight.delete(key));
  }
  return inFlight.get(key).then((r) => r.clone());
}

// ------------------------------------------------------------------ the whole app offline

let filling = null; // the running fillCache() promise

/**
 * Downloads every file of assets-manifest.json that is not cached yet (or whose cached copy has another
 * hash), so the whole app (lessons, recordings, pictures, dictionary, camera OCR and translation) works
 * offline. Runs after activation and whenever a page asks ("fill-cache" on every start and when the
 * connection comes back), so an interrupted download continues where it stopped: files already cached
 * are never fetched again. A failed file does not stop the others; it is retried next time.
 */
function fillCache() {
  if (!filling) {
    filling = Promise.resolve(activation)
      .catch(() => {})
      .then(doFillCache)
      .catch((e) => console.warn("offline download:", e))
      .finally(() => { filling = null; });
  }
  return filling;
}

async function broadcast(message) {
  for (const client of await self.clients.matchAll({ includeUncontrolled: true, type: "window" })) {
    client.postMessage(message);
  }
}

async function doFillCache() {
  // A message can arrive before the activation has stored this version's manifest.
  await refreshAssets().catch((e) => console.warn("assets manifest not refreshed:", e));
  const manifest = await assetsManifest();
  const assets = await caches.open(ASSETS_CACHE);
  const shell = await caches.open(SHELL_CACHE);
  const shellKeys = new Set((await shell.keys()).map((r) => r.url));
  const progress = { done: 0, count: manifest.files.length, bytes: 0, total: manifest.total || 0 };
  const todo = [];
  for (const f of manifest.files) {
    const key = keyOf(f.path);
    let have = shellKeys.has(key);
    if (!have) {
      const cached = await assets.match(key);
      have = !!cached && cached.headers.get(HASH_HEADER) === f.hash;
    }
    if (have) { progress.done++; progress.bytes += f.size; } else todo.push(f);
  }
  if (todo.length === 0) {
    await broadcast({ type: "offline-ready", complete: true, ...progress });
    return;
  }
  // Small files first: the app becomes useful offline sooner, and the big models come last.
  todo.sort((a, b) => a.size - b.size);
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
      try {
        const response = await download(f);
        if (response.headers.get(HASH_HEADER) !== f.hash) throw new Error("content does not match its hash");
        progress.done++;
        progress.bytes += f.size;
      } catch (e) {
        failed++;
        console.warn("offline download failed:", f.path, e);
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
