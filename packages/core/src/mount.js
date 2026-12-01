import { createApp } from 'vue';
import { nativeKey } from './platform/native.js';

export function mountAuthenticator(view, native) {
  const app = createApp(view);
  app.provide(nativeKey, native);
  app.mount('#app');
  return app;
}
