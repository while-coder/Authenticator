import { NativeWeb } from '@authenticator/core/native';

const githubAccess = { origins: ['https://api.github.com/*'] };

export class NativeExtension extends NativeWeb {
  kind = 'extension';
  iconUrl = './icons/48.png';
  compact = new URLSearchParams(location.search).get('view') !== 'full';
  browserStorage = chrome.storage.sync;

  openFullView() {
    return chrome.tabs.create({ url: chrome.runtime.getURL('index.html?view=full') });
  }

  watchInstallation() {}

  requestGistAccess() {
    return chrome.permissions.request(githubAccess);
  }

  releaseGistAccess() {
    return chrome.permissions.remove(githubAccess);
  }

  async readTheme() {
    return (await chrome.storage.local.get({ theme: 'system' })).theme;
  }

  saveTheme(theme) {
    return chrome.storage.local.set({ theme });
  }

  onThemeChanged(update) {
    return this.onStorageChanged((changes, area) => {
      if (area === 'local' && changes.theme) update(changes.theme.newValue ?? 'system');
    });
  }

  onBrowserSyncChanged(update) {
    return this.onStorageChanged((changes, area) => {
      if (area === 'sync') update(Object.keys(changes));
    });
  }

  onStorageChanged(listener) {
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }
}
