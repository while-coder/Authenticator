
const prefix = 'authenticator-' + self.registration.scope + '-';
const cacheName = prefix + "d64a8b6e9b9369c7362cd23511e16980a9a01610c819043ab9ec8e8de80da3e0";
self.addEventListener('install', event => event.waitUntil(
  caches.open(cacheName).then(cache => cache.addAll(["./","./index.html","./manifest.webmanifest","./icon-192.png","./icon-512.png","./apple-touch-icon.png","./assets/vault-BmHYDZi0.css","./assets/index-C4aI_w05.js","./assets/native-BKbiRLxx.js","./assets/vault-DHwTr9Nm.js","./assets/dist-js-kfvInvXn.js","./assets/dist-js-Dg1mGIDL.js","./assets/dist-js-CcSP1ARR.js"]))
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
