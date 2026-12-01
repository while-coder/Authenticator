import { createApp } from 'vue';
import { nativeKey } from './platform/native.js';
import VaultView from './views/VaultView.vue';
import vaultStyles from './views/vault.css?url';

export function mountAuthenticator(native) {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = vaultStyles;
  document.head.append(stylesheet);
  const app = createApp(VaultView);
  app.provide(nativeKey, native);
  app.mount('#app');
  return app;
}
