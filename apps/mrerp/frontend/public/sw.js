// ADR-0184: shows notifications on the phone's lock screen and opens the right item when tapped.
// Nothing is cached here: every page and file still comes from the server.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { /* shown without details below */ }
  event.waitUntil(self.registration.showNotification(data.title || 'MR ECOM', {
    body: data.body || '', icon: '/icon-192.png', tag: data.uuid || undefined, data: { uuid: data.uuid || '' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const uuid = (event.notification.data && event.notification.data.uuid) || ''
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window' })
    const page = pages.find((item) => new URL(item.url).pathname === '/')
    if (page) {
      page.postMessage({ type: 'mrerp:open-notification', uuid })
      try { await page.focus(); return } catch { /* open a new one */ }
    }
    await self.clients.openWindow(uuid ? `/?notice=${encodeURIComponent(uuid)}` : '/')
  })())
})
