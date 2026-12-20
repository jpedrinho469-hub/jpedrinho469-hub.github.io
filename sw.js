// Service worker mínimo: só existe pra o Chrome permitir instalar o site
// como aplicativo. Não guarda cache — os placares vêm sempre da rede.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch (err) { d = { title: "FUTBIT", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "FUTBIT", {
    body: d.body || "", icon: "icon-futbit.svg", badge: "icon-futbit.svg",
    tag: d.tag || "futbit", renotify: true, vibrate: [200, 100, 200],
    data: { url: d.url || "/" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) return c.focus(); }
    return clients.openWindow(e.notification.data && e.notification.data.url || "/");
  }));
});
