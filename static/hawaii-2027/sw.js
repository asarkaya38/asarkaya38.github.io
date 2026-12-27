const cacheName = "hawaii-2027-v2";
const shell = ["./", "./index.html", "./styles.css", "./lock.js", "./app.js", "./trip-state.js", "../ledger-2027/sync.js", "./trip.enc.json", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith("hawaii-2027-") && key !== cacheName)
    .map(key => caches.delete(key)))));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  const sharedSync = "../ledger-2027/sync.js";
  const isSharedSync = url.href === new URL(sharedSync, self.registration.scope).href;
  if (request.method !== "GET" || (!isSharedSync && !url.href.startsWith(self.registration.scope))) return;
  const relative = isSharedSync ? sharedSync : "./" + url.pathname.slice(new URL(self.registration.scope).pathname.length);
  if (request.mode !== "navigate" && !shell.includes(relative)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const key = request.mode === "navigate" ? "./" : relative;
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(key, response.clone());
      return response;
    } catch {
      return await cache.match(key) || Response.error();
    }
  })());
});
