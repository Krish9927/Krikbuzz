/* Loaded into the generated service worker (vite.config.js: workbox.importScripts). */
/* global clients */

// A click on a match alert focuses a tab already on that match, or opens it.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    (async () => {
      const tabs = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      const same = tabs.find((c) => c.url === url);
      if (same) return same.focus();
      const ours = tabs.find((c) => new URL(c.url).origin === self.location.origin);
      if (ours) {
        await ours.focus();
        return ours.navigate?.(url);
      }
      return clients.openWindow(url);
    })(),
  );
});
