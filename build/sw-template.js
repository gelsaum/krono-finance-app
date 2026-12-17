// A complete version is cached before installation succeeds. Updates activate
// when the previous app windows close, keeping HTML and hashed assets together.
const CORE_FILES = __CORE_FILES__;
const CACHE_PREFIX = 'krono-app:' + self.registration.scope + ':';
const CACHE_NAME = CACHE_PREFIX + '__VERSION__';
const coreURLs = new Set(CORE_FILES.map(file => new URL(file, self.registration.scope).href));
const indexURL = new URL('index.html', self.registration.scope).href;
let cachePromise = null;
const openCache = () => (cachePromise ||= caches.open(CACHE_NAME));
self.addEventListener('install', event => {
  event.waitUntil(openCache().then(cache => cache.addAll([...coreURLs])));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/mcp' || url.pathname.startsWith('/mcp/')) return;
  const navigation = request.mode === 'navigate' && url.href.startsWith(self.registration.scope);
  if (!navigation && !coreURLs.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await openCache();
    const cached = await cache.match(navigation ? indexURL : request);
    if (cached) return cached;
    try {
      return await fetch(request);
    } catch {
      if (navigation) {
        const fallback = await cache.match(indexURL);
        if (fallback) return fallback;
      }
      return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
    }
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type === 'ACTIVATE_UPDATE') event.waitUntil(self.skipWaiting());
});

self.addEventListener('push',event=>{
  const payload=event.data?.json()||{};
  event.waitUntil(self.registration.showNotification('KRONO',{
    body:payload.body||'KRONO',tag:'krono-reminders',icon:'./icons/krono-192.png'
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const tab=windows.find(w=>w.url.startsWith(self.registration.scope));
    if(tab){await tab.focus();tab.postMessage('krono-reminders');}
    else await self.clients.openWindow(self.registration.scope+'#reminders');
  })());
});
