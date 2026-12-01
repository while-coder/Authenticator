import { mountAuthenticator } from '@authenticator/core/mount';
import { NativeWeb } from '@authenticator/core/native';

const native = window.__TAURI_INTERNALS__
  ? new (await import('./native.js')).NativeTauri()
  : new NativeWeb();

mountAuthenticator(native);

if (native.kind === 'web' && import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
