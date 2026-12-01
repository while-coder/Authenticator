import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { target: 'es2022', modulePreload: false },
  plugins: [vue(), {
    name: 'extension-html',
    transformIndexHtml(html) {
      return html.replace(/ crossorigin(?=[ >])/g, '');
    },
  }],
});
