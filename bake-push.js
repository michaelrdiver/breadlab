self.addEventListener('push', event => {
  let data;
  try { data = event.data?.json(); } catch { return; }
  if (data?.kind !== 'breadlab-bake') return;
  event.waitUntil(self.registration.showNotification('Bread Lab', {
    body: data.body || 'A bake timer finished.',
    tag: `breadlab-bake-${data.id}`
  }));
});

self.addEventListener('notificationclick', event => {
  if (!event.notification.tag?.startsWith('breadlab-bake-')) return;
  event.notification.close();
  event.waitUntil((async () => {
    const home = new URL('./', self.registration.scope);
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = clients.find(client => {
      const url = new URL(client.url);
      return url.origin === home.origin &&
        (url.pathname === home.pathname || url.pathname === `${home.pathname}index.html`);
    });
    if (existing) await existing.focus();
    else await self.clients.openWindow(home.href);
  })());
});
