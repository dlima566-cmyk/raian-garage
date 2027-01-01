// Service worker simples: cache do app shell (não guarda dados do Firebase).
const CACHE = "raian-garage-v23";
const SHELL = ["./", "index.html", "styles.css?v=23", "app.js?v=23", "config.js?v=23",
  "manifest.webmanifest", "assets/logo.svg", "assets/icon-192.png", "assets/icon-512.png", "assets/icon-192.svg", "assets/icon-512.svg"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // Firebase: sempre rede
  e.respondWith(
    fetch(e.request).then(r => {
      // network-first: config.js/app.js novos nunca ficam presos no cache;
      // só guarda resposta boa (erro de rede/servidor não apaga o shell bom)
      if (r.ok) {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
