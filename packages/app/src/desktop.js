import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { register, unregister } from '@tauri-apps/plugin-global-shortcut';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';
import { logNative } from './logger.js';

const BOSS_KEY_STORAGE = 'authenticator.bossKeyEnabled';
const BOSS_KEY = 'CommandOrControl+Shift+H';

export function setupDesktop($, feedback, toast) {
  $('desktop-settings').hidden = false;
  const autostart = $('autostart');
  const bossKey = $('boss-key');
  const window = getCurrentWindow();
  let togglingWindow = false;
  let autostartBusy = false;

  async function refreshAutostart() {
    if (autostartBusy) return;
    autostartBusy = true;
    autostart.disabled = true;
    try {
      autostart.checked = await isEnabled();
      feedback('autostart-status');
      autostart.disabled = false;
    } catch {
      feedback('autostart-status', '无法读取开机启动状态。', true);
      logNative('warn', 'Could not read autostart status');
    } finally {
      autostartBusy = false;
    }
  }

  autostart.onchange = async () => {
    const enabled = autostart.checked;
    autostartBusy = true;
    autostart.disabled = true;
    try {
      await (enabled ? enable() : disable());
      feedback('autostart-status');
      logNative('info', enabled ? 'Autostart enabled' : 'Autostart disabled');
    } catch {
      autostart.checked = !enabled;
      feedback('autostart-status', '无法修改开机启动设置。', true);
      logNative('warn', 'Could not change autostart status');
    } finally {
      autostartBusy = false;
      autostart.disabled = false;
    }
  };
  $('settings').addEventListener('click', refreshAutostart);

  async function onShortcut(event) {
    if (event.state !== 'Pressed' || togglingWindow) return;
    togglingWindow = true;
    try {
      if (await window.isVisible()) await window.hide();
      else {
        await window.show();
        await window.unminimize();
        await window.setFocus();
      }
    } catch {
      logNative('warn', 'Could not toggle the main window');
    } finally {
      togglingWindow = false;
    }
  }

  async function applyBossKey(enabled, persist = false) {
    bossKey.disabled = true;
    try {
      if (enabled) await register(BOSS_KEY, onShortcut);
      else if (persist) await unregister(BOSS_KEY);
      bossKey.checked = enabled;
      feedback('boss-key-status');
    } catch {
      bossKey.checked = persist && !enabled;
      feedback('boss-key-status', enabled ? '无法注册老板键，快捷键可能已被占用。' : '无法停用老板键。', true);
      logNative('warn', 'Could not change global shortcut registration');
      return;
    } finally {
      bossKey.disabled = false;
    }
    if (persist) {
      try {
        localStorage.setItem(BOSS_KEY_STORAGE, String(enabled));
        logNative('info', enabled ? 'Global shortcut enabled' : 'Global shortcut disabled');
      } catch {
        feedback('boss-key-status', '当前设置已生效，但无法保存到下次启动。', true);
        logNative('warn', 'Could not save global shortcut preference');
      }
    }
  }

  bossKey.onchange = () => void applyBossKey(bossKey.checked, true);
  $('boss-key-combination').textContent = /Macintosh/i.test(navigator.userAgent) ? '⌘+Shift+H' : 'Ctrl+Shift+H';
  let bossKeyEnabled = true;
  try {
    bossKeyEnabled = localStorage.getItem(BOSS_KEY_STORAGE) !== 'false';
  } catch {
    logNative('warn', 'Could not read global shortcut preference');
  }
  void applyBossKey(bossKeyEnabled);
  void setupUpdater($, feedback, toast);
}

async function setupUpdater($, feedback, toast) {
  const checkButton = $('check-update');
  const installButton = $('install-update');
  let update;
  let installed = false;

  try {
    $('app-version').textContent = '当前版本 ' + await getVersion();
    if (!await invoke('updates_configured')) {
      feedback('update-status', '此构建未配置应用内更新。');
      return;
    }
  } catch {
    feedback('update-status', '无法读取更新配置。', true);
    logNative('warn', 'Could not read updater configuration');
    return;
  }

  async function checkForUpdate(silent = false) {
    checkButton.disabled = true;
    installButton.disabled = true;
    feedback('update-status', silent ? '' : '正在检查更新…');
    try {
      const previous = update;
      update = await check({ timeout: 15000 });
      if (previous) void previous.close().catch(() => {});
      installButton.hidden = !update;
      if (update) {
        const message = '发现新版本 ' + update.version + '。';
        feedback('update-status', message);
        if (silent) toast(message);
        logNative('info', 'A desktop update is available');
      } else if (!silent) {
        feedback('update-status', '已是最新版本。');
      }
    } catch {
      if (!silent) feedback('update-status', '无法检查更新，请稍后重试。', true);
      logNative('warn', 'Desktop update check failed');
    } finally {
      checkButton.disabled = false;
      installButton.disabled = false;
    }
  }

  checkButton.onclick = () => void checkForUpdate();
  installButton.onclick = async () => {
    if (!update) return;
    checkButton.disabled = true;
    installButton.disabled = true;
    try {
      if (!installed) {
        feedback('update-status', '正在下载更新…');
        let received = 0;
        let total = 0;
        await update.downloadAndInstall(event => {
          if (event.event === 'Started') total = event.data.contentLength ?? 0;
          else if (event.event === 'Progress') {
            received += event.data.chunkLength;
            if (total) feedback('update-status', '正在下载更新… ' + Math.min(100, Math.floor(100 * received / total)) + '%');
          } else if (event.event === 'Finished') feedback('update-status', '正在安装更新…');
        }, { timeout: 180000 });
        installed = true;
        installButton.textContent = '重启应用';
        logNative('info', 'Desktop update installed');
      }
      await relaunch();
    } catch {
      feedback('update-status', installed ? '更新已安装，请重启应用。' : '更新失败，请重试。', true);
      logNative('warn', installed ? 'Could not restart after update' : 'Desktop update installation failed');
    } finally {
      checkButton.disabled = installed;
      installButton.disabled = false;
    }
  };

  if (import.meta.env.PROD) void checkForUpdate(true);
  else checkButton.disabled = false;
}
