export function setupDesktop($, feedback, toast, native) {
  const { desktop } = native;
  $('open-devtools').onclick = async () => {
    try {
      await desktop.openDevtools();
    } catch {
      toast('无法打开调试面板。');
      native.log('warn', 'Could not open developer tools');
    }
  };
  $('desktop-settings').hidden = false;
  void setupUpdater($, feedback, toast, native);
}

async function setupUpdater($, feedback, toast, native) {
  const { desktop } = native;
  const checkButton = $('check-update');
  const installButton = $('install-update');
  let update;
  let installed = false;

  try {
    $('app-version').textContent = '当前版本 ' + await desktop.getVersion();
    if (!await desktop.updatesConfigured()) {
      feedback('update-status', '此构建未配置应用内更新。');
      return;
    }
  } catch {
    feedback('update-status', '无法读取更新配置。', true);
    native.log('warn', 'Could not read updater configuration');
    return;
  }

  async function checkForUpdate(silent = false) {
    checkButton.disabled = true;
    installButton.disabled = true;
    feedback('update-status', silent ? '' : '正在检查更新…');
    try {
      const previous = update;
      update = await desktop.checkForUpdate({ timeout: 15000 });
      if (previous) void previous.close().catch(() => {});
      installButton.hidden = !update;
      if (update) {
        const message = '发现新版本 ' + update.version + '。';
        feedback('update-status', message);
        if (silent) toast(message);
        native.log('info', 'A desktop update is available');
      } else if (!silent) {
        feedback('update-status', '已是最新版本。');
      }
    } catch {
      if (!silent) feedback('update-status', '无法检查更新，请稍后重试。', true);
      native.log('warn', 'Desktop update check failed');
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
        await update.install({
          onProgress: percent => feedback('update-status', '正在下载更新… ' + percent + '%'),
          onInstalling: () => feedback('update-status', '正在安装更新…'),
        });
        installed = true;
        installButton.textContent = '重启应用';
        native.log('info', 'Desktop update installed');
      }
      await desktop.relaunch();
    } catch {
      feedback('update-status', installed ? '更新已安装，请重启应用。' : '更新失败，请重试。', true);
      native.log('warn', installed ? 'Could not restart after update' : 'Desktop update installation failed');
    } finally {
      checkButton.disabled = installed;
      installButton.disabled = false;
    }
  };

  if (import.meta.env.PROD) void checkForUpdate(true);
  else checkButton.disabled = false;
}
