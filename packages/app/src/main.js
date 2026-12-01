import { mountAuthenticator } from '@authenticator/core/mount';
import { NativeWeb } from '@authenticator/core/native';
import VaultView from '@authenticator/core/vault-view';
import vaultStyles from '@authenticator/core/vault.css?url';

const stylesheet = document.createElement('link');
stylesheet.rel = 'stylesheet';
stylesheet.href = vaultStyles;
document.head.append(stylesheet);

const native = window.__TAURI_INTERNALS__
  ? new (await import('./native.js')).NativeTauri()
  : new NativeWeb();

mountAuthenticator(VaultView, native);
