
const prefix = 'authenticator-' + self.registration.scope + '-';
const cacheName = prefix + "64ca350c3981a05acc8cdfaa635ce87de73890df970ea4e9c3ef68ba6c776a07";
self.addEventListener('install', event => event.waitUntil(
  caches.open(cacheName).then(cache => cache.addAll(["./","./index.html","./manifest.webmanifest","./icon-192.png","./icon-512.png","./apple-touch-icon.png","./assets/vault-DRyZAQVJ.css","./assets/index-B5z-zTxY.js","./assets/native-xQY1lQyf.js","./assets/vault-ptFxn9YH.js","./assets/dist-js-CEE8wLK8.js","./assets/dist-js-BPR8gjgx.js","./assets/dist-js-D4epncdL.js"]))
));
self.addEventListener('activate', event => event.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(caches.open(cacheName).then(cache => cache.match('./index.html')).then(page => page || fetch(event.request)));
    return;
  }
  event.respondWith(caches.open(cacheName).then(cache => cache.match(event.request, { ignoreVary: true }))
    .then(asset => asset || fetch(event.request)));
});
