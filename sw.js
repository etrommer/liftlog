const CACHE_NAME = "rep-rest-shell-v13";
const APP_FILES = ["./index.html", "./styles.css", "./app.mjs", "./model.mjs", "./sample-progress.json", "./manifest.webmanifest", "./icon.svg", "./icon-192.png", "./icon-512.png", "./fonts/archivo-latin.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith("rep-rest-shell-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    const appIndex = new URL("./index.html", self.registration.scope).href;
    event.respondWith(fetch(request).catch(() => caches.match(appIndex)));
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (!response.ok) return response;
        return caches.open(CACHE_NAME)
          .then((cache) => cache.put(request, response.clone()))
          .then(() => response);
      })
      .catch(() => caches.match(request))
  );
});
