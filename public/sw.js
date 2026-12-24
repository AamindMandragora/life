// Network first; falls back to cache so the app shell opens offline.
const CACHE = 'life-v3-26';
const SHELL = ['/', '/index.html', '/app.js', '/ui.js', '/core.js', '/sheet.js', '/cal.js', '/views.js', '/pages.js', '/widgets.js', '/together.js', '/notify.js', '/goals.js', '/share.js', '/extcal.js', '/special.js', '/school.js', '/places.js', '/gallery.js', '/plan.js', '/vendor/ical.min.js', '/style.css', '/manifest.webmanifest', '/icons/icon.svg'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/auth/')) return;
  const isApi = url.pathname.startsWith('/api/');
  e.respondWith(fetch(e.request).then((r) => { if (r.ok && !isApi) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request).then((r) => r || (isApi ? new Response('{"error":"offline"}', { status: 503, headers: { 'content-type': 'application/json' } }) : caches.match('/index.html')))));
});
self.addEventListener('push', (e) => {
  let d = { title: 'Life', body: '' };
  try { d = { ...d, ...e.data.json() }; } catch { try { d.body = e.data.text(); } catch {} }
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, tag: d.tag, data: { url: d.url || '/#/' }, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || '/#/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => { for (const w of ws) if ('focus' in w) { w.navigate?.(url); return w.focus(); } return self.clients.openWindow(url); }));
});
