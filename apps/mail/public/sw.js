/*
 * GentleMail's service worker: shows the notifications the server pushes (src/lib/notifications.ts)
 * and opens the conversation when one is tapped. It caches nothing: the webmail always loads fresh.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    (async () => {
      // The number on the app's icon, where the device shows one (installed app).
      if (typeof data.badge === "number" && "setAppBadge" in navigator) {
        await (data.badge > 0 ? navigator.setAppBadge(data.badge) : navigator.clearAppBadge()).catch(() => {});
      }
      // Open windows refresh their list of mail.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of windows) w.postMessage({ type: "gentlemail:new-mail", badge: data.badge ?? null });

      // Browsers expect every push to show something (Safari stops delivering otherwise).
      await self.registration.showNotification(data.title || "GentleMail", {
        body: data.body || "",
        tag: data.tag || undefined,
        // A new message in the same conversation replaces the last one, and still rings.
        renotify: !!data.tag,
        icon: "/icon-192.png",
        badge: "/badge-96.png",
        timestamp: Date.now(),
        requireInteraction: false,
        data: { url: data.url || "/" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Reuse a window of the webmail when there is one, rather than opening another.
      const win = windows.find((w) => new URL(w.url).origin === target.origin);
      if (win) {
        await win.focus();
        if ("navigate" in win) return win.navigate(target.href).catch(() => self.clients.openWindow(target.href));
        return;
      }
      return self.clients.openWindow(target.href);
    })(),
  );
});
