/**
 * The admin app's service worker. Scoped to /admin/ by where it is served
 * from, so the public site is never controlled by it.
 *
 * It exists to make the dashboard installable and to open without a signal,
 * not to make it fast: pages are network-first so a deploy is picked up on the
 * next launch, and only fall back to the last copy seen when the network
 * fails. `/_next/static/` files are content-hashed and never change under a
 * name, so those are served from cache once fetched.
 *
 * Everything else — Firestore, Auth, the callables, Google sign-in — passes
 * straight through. Admin data must always be live or visibly absent, never a
 * stale copy from this cache.
 *
 * Bump VERSION to drop every cache an older worker left behind.
 */

const VERSION = "v1";
const PAGES = `admin-pages-${VERSION}`;
const STATIC = `admin-static-${VERSION}`;
const FALLBACK = "/admin/bookings";

self.addEventListener("install", (event) => {
  event.waitUntil(
    precacheFallback()
      .catch(() => {}) // offline at install: the first online launch fills it
      .then(() => self.skipWaiting())
  );
});

/**
 * Caches the fallback page and every `/_next/static/` file it references.
 * The page that registers this worker has already loaded its scripts before
 * the worker could see them, so without this the first offline launch would
 * get the HTML and none of the JavaScript that renders it.
 */
async function precacheFallback() {
  const response = await fetch(FALLBACK, { cache: "no-store" });
  if (!response.ok) return;
  const html = await response.clone().text();
  await (await caches.open(PAGES)).put(FALLBACK, response);

  const assets = Array.from(new Set(html.match(/\/_next\/static\/[^"'\s\\)]+/g) ?? []));
  const cache = await caches.open(STATIC);
  await Promise.all(assets.map((url) => cache.add(url).catch(() => {})));
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith("admin-") && key !== PAGES && key !== STATIC).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

/**
 * The page sends the `/_next/static/` files it loaded before this worker
 * controlled it — lazily loaded chunks never appear in the HTML that
 * `precacheFallback` reads — so they are cached too.
 */
self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache-static" || !Array.isArray(event.data.urls)) return;
  const urls = event.data.urls.filter((url) => {
    try {
      const u = new URL(url);
      return u.origin === self.location.origin && u.pathname.startsWith("/_next/static/");
    } catch {
      return false;
    }
  });
  event.waitUntil(
    caches.open(STATIC).then((cache) =>
      Promise.all(
        urls.map(async (url) => {
          if (!(await cache.match(url))) await cache.add(url).catch(() => {});
        })
      )
    )
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate" && url.pathname.startsWith("/admin")) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  }
});

async function networkFirst(request) {
  const cache = await caches.open(PAGES);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = (await cache.match(request, { ignoreSearch: true })) ?? (await cache.match(FALLBACK));
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}
