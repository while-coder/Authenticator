import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';
import { logNative } from './logger.js';

export function setupDesktop($, feedback, toast) {
  $('open-devtools').onclick = async () => {
    try {
      await invoke('open_devtools');
    } catch {
      toast('无法打开调试面板。');
      logNative('warn', 'Could not open developer tools');
    }
  };
  $('desktop-settings').hidden = false;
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
