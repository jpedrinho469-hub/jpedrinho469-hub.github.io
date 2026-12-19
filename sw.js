// Service worker mínimo: só existe pra o Chrome permitir instalar o site
// como aplicativo. Não guarda cache — os placares vêm sempre da rede.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
