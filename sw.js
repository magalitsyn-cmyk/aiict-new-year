// Офлайн-режим: сначала сеть, при её отсутствии — кэш
const CACHE = "aiict-advent-v7-splash";
// Если сеть не ответила за это время — отдаём закэшированную версию, а не ждём
const NET_TIMEOUT = 3000;
const ASSETS = ["./", "index.html", "style.css", "script.js", "data.js", "config.js", "manifest.webmanifest",
  "icons/icon.svg", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
  "img/ded-moroz.svg", "img/snegurochka.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const net = fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  });
  const cached = () => caches.match(req, { ignoreSearch: true });
  // Медленная сеть: через NET_TIMEOUT берём кэш (если он есть), ответ сети всё равно обновит кэш
  const slow = new Promise((resolve) => setTimeout(resolve, NET_TIMEOUT)).then(cached)
    .then((r) => r || net);
  e.waitUntil(net.catch(() => {}));
  e.respondWith(
    Promise.race([net, slow])
      .catch(() => cached().then((r) => r || caches.match("index.html")))
  );
});

// Push-уведомления
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Центр ИИЦТ", {
    body: d.body || "", tag: d.tag, icon: "icons/icon-192.png", badge: "icons/icon-192.png",
    data: { url: d.url || "./" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./", self.location.href).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if ("focus" in c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
