// CACHE and FILES are generated from the built files. A new version waits until
// all old clients close. Never cache API requests, credentials or collection data.
const urls = FILES.map(file => new URL(file, self.registration.scope).href);
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(urls.map(url => new Request(url, {cache:"reload"})))));
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || url.pathname.includes("/api/")) return;
  url.search = "";
  url.hash = "";
  if (url.href === self.registration.scope + "index.html") url.href = self.registration.scope;
  // An iframe with an opaque origin bypasses service workers. Start these
  // navigations with the equivalent sandbox enforced by the response instead.
  if (url.href === self.registration.scope + "offline-card-frame.html" ||
      url.href === self.registration.scope + "offline-visual-frame.html") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const file = url.href.slice(self.registration.scope.length + "offline-".length);
      const cached = await cache.match(self.registration.scope + file);
      if (!cached) return Response.error();
      const headers = new Headers(cached.headers);
      headers.set("Content-Security-Policy", "sandbox allow-scripts");
      return new Response(cached.body, {headers});
    })());
    return;
  }
  if (urls.includes(url.href)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(url.href)) || fetch(event.request)));
  }
});
