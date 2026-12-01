import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { target: 'es2022', modulePreload: false },
  plugins: [{
    name: 'extension-html',
    transformIndexHtml(html) {
      return html.replace(/ crossorigin(?=[ >])/g, '');
    },
  }],
  server: { fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] } },
});
