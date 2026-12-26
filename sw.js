const CACHE_NAME = "poi-map-v76";
const BASE_PATH = "/POI"; // Should match the BASE_PATH in config.php
const ASSETS = [
  `${BASE_PATH}/index.html`,
  `${BASE_PATH}/manifest.json`,
  `${BASE_PATH}/src/app.js`,
  `${BASE_PATH}/src/api.js`,
  `${BASE_PATH}/src/map.js`,
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css",
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap",
  `${BASE_PATH}/POI-192.png`,
  `${BASE_PATH}/POI-512.png`
];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.all(
        ASSETS.map((url) => cache.add(url).catch((err) => console.error("SW: Errore caricamento asset:", url, err)))
      );
    })
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
    }).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  // Lascia al browser le richieste non GET e quelle verso domini esterni.
  // In questo modo un errore Transitous, Leaflet, font o tile non diventa
  // un'Unhandled Promise Rejection del service worker.
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== self.location.origin) {
    return;
  }

  // Strategia: Network First per l'index, Cache First per il resto
  if (e.request.mode === "navigate") {
    e.respondWith(
      fetch(e.request).catch(() => {
        return caches.match(`${BASE_PATH}/index.html`).then((cached) => {
          return cached || caches.match(`${BASE_PATH}/`);
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(e.request)
      .then((cached) => cached || fetch(e.request))
      .catch(() => {
        // respondWith deve sempre ricevere una Response valida.
        return new Response("Offline", {
          status: 503,
          statusText: "Service Unavailable",
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      })
  );
});
