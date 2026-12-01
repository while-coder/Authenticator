import { inject } from 'vue';
import { readClipboardImages } from '../import-media.js';

export const nativeKey = Symbol('authenticator-native');

export function useNative() {
  const native = inject(nativeKey);
  if (!native) throw Error('Authenticator platform has not been configured.');
  return native;
}

export class NativeWeb {
  kind = 'web';
  iconUrl = './icon-192.png';
  desktop = null;
  qrScanner = null;

  get canReadClipboardFiles() {
    return typeof navigator.clipboard?.read === 'function';
  }

  writeClipboard(text) {
    return navigator.clipboard.writeText(text);
  }

  readClipboardFiles() {
    return readClipboardImages(navigator.clipboard);
  }

  openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('此环境无法打开相机，请选择二维码图片。');
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  }

  withVaultLock(name, operation) {
    return navigator.locks ? navigator.locks.request(name, operation) : operation();
  }

  async saveAccounts(contents, container) {
    const url = URL.createObjectURL(new Blob([contents], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'authenticator.txt';
    container.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return true;
  }

  watchInstallation(onPrompt, onInstalled, signal) {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      onPrompt(event);
    }, { signal });
    window.addEventListener('appinstalled', onInstalled, { signal });
  }

  async readTheme() {
    return localStorage.getItem('authenticator.theme') ?? 'system';
  }

  async saveTheme(theme) {
    localStorage.setItem('authenticator.theme', theme);
  }

  onThemeChanged(update) {
    const listener = event => {
      if (event.key === 'authenticator.theme' || event.key === null) update(event.newValue ?? 'system');
    };
    window.addEventListener('storage', listener);
    return () => window.removeEventListener('storage', listener);
  }

  log() {}
}
