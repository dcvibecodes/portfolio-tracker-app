const CACHE_NAME = "invest-more-v18";
const STATIC_ASSETS = [
  "/style.css",
  "/app.js",
  "/shortcuts.js",
  "/favicon.svg",
  "/favicon-32x32.png",
  "/favicon-16x16.png",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/manifest.json",
  "/fonts/fraunces-latin-var.woff2",
  "/fonts/outfit-latin-var.woff2",
];

// Install: cache static assets
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

// Page-initiated update reload: let the new worker take over immediately.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Fetch: network-only for API, network-first for static assets
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // All API traffic — including /api/session, setup/login/migrate/recovery,
  // account/password changes and /api/tokens* — is network-only and never
  // cached. Requests carrying an Authorization header (personal access
  // tokens) must never touch the cache either.
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(event.request).catch(() => {
        return new Response(JSON.stringify({ error: "Offline" }), {
          status: 503,
          headers: { "Content-Type": "application/json" }
        });
      })
    );
    return;
  }

  // Static assets: network-first. Never cache requests carrying an
  // Authorization header, and never cache the rendered sign-in/setup/
  // migration page (served with X-Auth-Page / no-store).
  if (event.request.headers.has("authorization")) {
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const cacheControl = response.headers.get("Cache-Control") || "";
        const isAuthPage = !!response.headers.get("X-Auth-Page") || cacheControl.includes("no-store");
        if (
          response.ok &&
          event.request.method === "GET" &&
          url.origin === self.location.origin &&
          !isAuthPage
        ) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) =>
            cache.put(event.request, clone)
          );
        }

        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
