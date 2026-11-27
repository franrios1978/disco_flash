const CACHE = "disco-flash-v1";
const PRECACHE = [
  "./",
  "./index.html",
  "./main.js",
  "./manifest.webmanifest",
  "./css/global.css",
  "./components/disco-app.js",
  "./components/player-controls.js",
  "./components/strobe-stage.js",
  "./styles/disco-app.css.js",
  "./styles/player-controls.css.js",
  "./styles/sheet.js",
  "./styles/strobe-stage.css.js",
  "./tracks/catalog.json",
  "./tracks/dub-techno.js",
  "./tracks/dub-techno.track.js",
  "./tracks/dub-techno-2.js",
  "./tracks/dub-techno-2.track.js",
  "./tracks/dub-techno-deep.js",
  "./tracks/dub-techno-deep.track.js",
  "./tracks/dub-techno-steel.js",
  "./tracks/dub-techno-steel.track.js",
  "./tracks/detroit-techno.js",
  "./tracks/detroit-techno.track.js",
  "./tracks/hardgroove-techno.js",
  "./tracks/hardgroove-techno.track.js",
  "./assets/images/icon-192.png",
  "./assets/images/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put("./index.html", copy));
          return response;
        })
        .catch(() => caches.match("./index.html")),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});
