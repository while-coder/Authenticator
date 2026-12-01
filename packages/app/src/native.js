import { NativeWeb } from '@authenticator/core/native';
import { decodeBytes } from '@authenticator/core/vault';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { info, warn } from '@tauri-apps/plugin-log';

export class NativeTauri extends NativeWeb {
  kind = 'tauri';

  constructor() {
    super();
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    if (mobile) {
      this.qrScanner = async () => {
        const { scan, cancel, Format, requestPermissions } = await import('@tauri-apps/plugin-barcode-scanner');
        if (await requestPermissions() !== 'granted') throw Error('请允许相机访问，或选择二维码图片。');
        return { scan: async () => (await scan({ formats: [Format.QRCode] })).content, cancel };
      };
    } else {
      this.desktop = {
        getVersion,
        openDevtools: () => invoke('open_devtools'),
        updatesConfigured: () => invoke('updates_configured'),
        async checkForUpdate(options) {
          const { check } = await import('@tauri-apps/plugin-updater');
          const update = await check(options);
          if (!update) return null;
          return {
            version: update.version,
            close: () => update.close(),
            install({ onProgress, onInstalling }) {
              let received = 0;
              let total = 0;
              return update.downloadAndInstall(event => {
                if (event.event === 'Started') total = event.data.contentLength ?? 0;
                else if (event.event === 'Progress') {
                  received += event.data.chunkLength;
                  if (total) onProgress(Math.min(100, Math.floor(100 * received / total)));
                } else if (event.event === 'Finished') onInstalling();
              }, { timeout: 180000 });
            },
          };
        },
        async relaunch() {
          const { relaunch } = await import('@tauri-apps/plugin-process');
          return relaunch();
        },
      };
    }
  }

  get canReadClipboardFiles() {
    return Boolean(this.desktop) || super.canReadClipboardFiles;
  }

  async readClipboardFiles() {
    if (!this.desktop) return super.readClipboardFiles();
    if (super.canReadClipboardFiles) {
      const images = await super.readClipboardFiles().catch(() => []);
      if (images.length) return images;
    }
    const files = await invoke('read_import_clipboard');
    return files.map(({ name, mime, data }) => new File([decodeBytes(data)], name, { type: mime }));
  }

  saveAccounts(contents) {
    return invoke('save_accounts', { contents });
  }

  watchInstallation() {}

  log(level, event) {
    // Callers pass fixed diagnostic messages without vault data, tokens or raw errors.
    void (level === 'warn' ? warn(event) : info(event)).catch(() => {});
  }
}
