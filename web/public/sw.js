// Tweakdex service worker: shows update alerts sent by web push. It caches nothing.
// Payload (from worker/src/tweakdex_worker/push.py): { title, body, url, tag }.

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === "string" ? data.title.slice(0, 80) : "Tweakdex";
  const body = typeof data.body === "string" ? data.body.slice(0, 200) : "A new version is available.";
  const tag = typeof data.tag === "string" ? data.tag.slice(0, 64) : "tweakdex";
  event.waitUntil(self.registration.showNotification(title, { body, tag, icon: "/icon.svg", data: { url: data.url } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only ever open a page on this site.
  let target = new URL("/notifications", self.location.origin);
  try {
    const url = new URL(event.notification.data && event.notification.data.url, self.location.origin);
    if (url.origin === self.location.origin) target = url;
  } catch {
    // keep the default
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (client.url === target.href && "focus" in client) return client.focus();
      }
      return self.clients.openWindow(target.href);
    }),
  );
});
