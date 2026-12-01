import vue from '@vitejs/plugin-vue';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { port: 1428, strictPort: true },
  build: { target: 'es2022', outDir: '../../dist', emptyOutDir: true },
  plugins: [vue(), {
    name: 'offline-app-shell',
    generateBundle(_, bundle) {
      const publicFiles = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
      const urls = ['./', './index.html', ...publicFiles.map(name => './' + name),
        ...Object.keys(bundle).filter(name => name.startsWith('assets/')).map(name => './' + name)];
      const version = createHash('sha256');
      for (const name of ['index.html', ...publicFiles.map(name => 'public/' + name)]) {
        version.update(readFileSync(new URL(name, import.meta.url)));
      }
      for (const [name, asset] of Object.entries(bundle)) {
        version.update(name).update(asset.type === 'chunk' ? asset.code : asset.source);
      }
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `
const prefix = 'authenticator-' + self.registration.scope + '-';
const cacheName = prefix + ${JSON.stringify(version.digest('hex'))};
self.addEventListener('install', event => event.waitUntil(
  caches.open(cacheName).then(cache => cache.addAll(${JSON.stringify(urls)}))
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
` });
    },
  }],
});
