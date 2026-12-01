import { nextTick, shallowReactive } from 'vue';
import { prepareAccountImport } from '../accounts.js';
import { accountId, formatAccountsTxt, importTotpKey, normalizeAccount, parseImport, parseImportFile, totp } from '../otp.js';
import { connectGist, syncGist } from '../gist.js';
import { syncBrowser, syncPrefix } from '../browser-sync.js';
import { equalRecords, isVaultChange, mergeRecords, nextTimestamp, openVault, orderedAccounts, vaultNeedsPassword } from '../vault.js';
import { setupCardDrag } from './card-drag.js';
import { isImageFile, pastedImportFiles, readQr, readQrFile } from '../import-media.js';

import { setupDesktop } from './desktop-settings.js';

export function setupView(root, native, visibleCards) {
  const lifecycle = new AbortController();
  const listen = (target, event, handler) => target.addEventListener(event, handler, { signal: lifecycle.signal });
  const $ = id => root.querySelector('#' + id);
  const logNative = (level, message) => native.log(level, message);
  const dialogs = [...root.querySelectorAll('dialog')];
  const cards = new Map();
  const grid = $('cards');
  const cardDrag = setupCardDrag(grid, () => session && !busy, moveCard, lifecycle.signal);
  const renameDialog = $('rename-dialog');
  const renameForm = $('rename-form');
  const settingsDialog = $('settings-dialog');
  const syncForm = $('sync-form');
  let session = null;
  let state = null;
  let opening = false;
  let vaultChanged = false;
  let busy = false;
  let pendingSync = null;
  let network = null;
  let keyCache = {};
  let syncMessage = '';
  let selected = null;
  let renameId = null;
  let exporting = false;
  let toastTimer;

  function toast(message) {
    const node = $('toast');
    node.textContent = message;
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.hidden = true; }, 3300);
  }

  function feedback(id, message = '', error = false) {
    const node = $(id);
    node.textContent = message;
    node.classList.toggle('error', error);
  }

  function updateLockScreen() {
    const needsPassword = !session && vaultNeedsPassword();
    for (const id of ['workspace', 'account-count', 'settings', 'add']) $(id).hidden = !session;
    if (!session) {
      $('search-wrap').hidden = true;
      $('sync-strip').hidden = true;
    }
    $('locked').hidden = Boolean(session) || (opening && !needsPassword);
    $('lock').hidden = !session?.passwordProtected;
    $('unlock-title').textContent = needsPassword ? '解锁保险库' : '打开保险库';
    $('unlock-copy').textContent = needsPassword ? '输入原本机密码查看验证码。' : '';
    $('unlock-submit').textContent = needsPassword ? '解锁' : '重试';
    $('unlock-submit').disabled = opening;
    $('password-wrap').hidden = !needsPassword;
    $('password').required = needsPassword;
  }

  function clearSession() {
    session = null;
    state = null;
    selected = null;
    renameId = null;
    keyCache = {};
    network?.abort();
    clearTimeout(pendingSync);
    dialogs.filter(dialog => dialog.open).forEach(dialog => dialog.close());
    cardDrag.cancel();
    visibleCards.value = [];
    renameForm.reset();
    cards.clear();
    $('search').value = '';
    $('sync-form').reset();
    $('unlock-form').reset();
  }

  function lock(message = '') {
    clearSession();
    updateLockScreen();
    feedback('unlock-error', message);
    $('password').focus();
  }

  async function save(owner, next) {
    if (owner !== session) return false;
    await owner.write(next);
    if (owner !== session) return false;
    state = next;
    return true;
  }

  function setBusy(value) {
    busy = value;
    if (value) cardDrag.cancel();
    root.querySelectorAll('#import-dialog button:not([data-close]), #sync-form button, #linked button, #delete-confirm, #sync-now, #rename-dialog button')
      .forEach(button => { button.disabled = value; });
  }

  async function operation(action) {
    if (busy || !session) return;
    setBusy(true);
    try {
      const owner = session;
      const work = () => owner === session && action(owner);
      await native.withVaultLock('authenticator-write-v1', work);
    } finally {
      setBusy(false);
    }
  }

  async function openSession(password) {
    if (session || opening) return;
    if (!globalThis.crypto?.subtle) {
      updateLockScreen();
      feedback('unlock-error', '此环境无法使用加密功能。请通过 HTTPS 或 localhost 打开。', true);
      return;
    }
    opening = true;
    updateLockScreen();
    feedback('unlock-error');
    try {
      const unlock = () => openVault(password);
      const opened = await native.withVaultLock('authenticator-write-v1', unlock);
      if (lifecycle.signal.aborted) return;
      session = opened;
      state = session.state;
      delete session.state;
      $('unlock-form').reset();
      syncMessage = '';
      render();
      scheduleSync(0);
    } catch (error) {
      feedback('unlock-error', error.message, true);
    } finally {
      opening = false;
      updateLockScreen();
      if (session && password !== undefined) $('add').focus();
      if (vaultChanged) {
        vaultChanged = false;
        onVaultChange();
      }
    }
  }
  $('unlock-form').addEventListener('submit', event => {
    event.preventDefault();
    void openSession(vaultNeedsPassword() ? $('password').value : undefined);
  });
  function onVaultChange() {
    if (opening) {
      vaultChanged = true;
      return;
    }
    if (vaultNeedsPassword()) lock('保险库已在另一个窗口更新，请重新解锁。');
    else {
      clearSession();
      void openSession();
    }
  }
  $('lock').onclick = () => lock();
  listen(window, 'storage', event => {
    if (isVaultChange(event)) onVaultChange();
  });

  function renameAccount(record) {
    if (busy) return;
    renameId = record.id;
    $('rename-label').value = record.account.label;
    $('rename-issuer').value = record.account.issuer;
    for (const name of ['algorithm', 'digits', 'period']) renameForm.elements[name].value = record.account[name];
    renameForm.querySelector('.totp-options').open = record.account.algorithm !== 'SHA1' ||
      record.account.digits !== 6 || record.account.period !== 30;
    feedback('rename-feedback');
    renameDialog.showModal();
    $('rename-label').select();
  }

  function deleteAccount(record) {
    selected = record.id;
    $('delete-copy').textContent = '删除「' + record.account.label + '」的验证码？启用同步后，删除也会同步到其他设备。';
    $('delete-dialog').showModal();
  }

  async function copyCode(card, event) {
    const { period } = card.record.account;
    const code = event.currentTarget.querySelector('.code-value');
    if (!session || card.window !== Math.floor(Date.now() / 1000 / period) || !card.value) return;
    try {
      await native.writeClipboard(card.value);
      toast('验证码已复制');
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(code);
      selection.removeAllRanges();
      selection.addRange(range);
      toast('已选中验证码，可手动复制');
    }
  }

  function render() {
    if (!state) return;
    const all = orderedAccounts(state.records);
    const query = $('search').value.trim().toLowerCase();
    const shown = all.filter(({ account }) => (account.issuer + ' ' + account.label).toLowerCase().includes(query));
    const ids = new Set(shown.map(record => record.id));
    for (const id of cards.keys()) if (!ids.has(id)) cards.delete(id);
    const next = shown.map(record => {
      let card = cards.get(record.id);
      if (!card || JSON.stringify(card.record.account) !== JSON.stringify(record.account)) {
        card = shallowReactive({
          record, key: importTotpKey(record.account), window: -1,
          value: '', display: '••••••', remaining: record.account.period,
        });
        cards.set(record.id, card);
      }
      return card;
    });
    if (next.length !== visibleCards.value.length || next.some((card, index) => card !== visibleCards.value[index])) {
      cardDrag.cancel();
      visibleCards.value = next;
    }
    $('account-count').textContent = all.length + ' 个账号';
    $('export-accounts').disabled = exporting || all.length === 0;
    $('search-wrap').hidden = all.length === 0;
    $('empty').hidden = shown.length > 0;
    $('empty-title').textContent = all.length ? '没有找到账号' : '添加你的第一个账号';
    $('empty-copy').textContent = all.length ? '试试其他账号名或服务名。' :
      '扫描网站提供的设置二维码，或导入 Google Authenticator 迁移码。';
    renderSync();
    tick();
  }

  function tick() {
    if (!state) return;
    const now = Date.now();
    for (const card of cards.values()) {
      const account = card.record.account;
      const window = Math.floor(now / 1000 / account.period);
      const remaining = account.period - (now / 1000 % account.period);
      card.remaining = remaining;
      if (window === card.window) continue;
      card.window = window;
      card.value = '';
      card.display = '••••••';
      card.key.then(key => totp(account, now, key)).then(value => {
        if (card.window !== window) return;
        card.value = value;
        card.display = value;
      }).catch(() => { card.display = '计算失败'; });
    }
  }
  const ticker = setInterval(tick, 250);
  $('search').oninput = render;

  async function moveCard(from, to, keepFocus = false) {
    try {
      await operation(async owner => {
        const visible = [...grid.children];
        const start = visible.indexOf(from);
        const end = visible.indexOf(to);
        if (start < 0 || end < 0 || start === end) return;
        const ids = visible.map(node => node.dataset.id);
        const visibleIds = new Set(ids);
        ids.splice(start, 1);
        ids.splice(end, 0, from.dataset.id);
        const byId = new Map(state.records.map(record => [record.id, record]));
        let next = 0;
        const records = state.records.map(record => visibleIds.has(record.id) ? byId.get(ids[next++]) : record);
        if (!await save(owner, { ...state, records })) return;
        render();
        if (keepFocus) { await nextTick(); from.focus(); }
        const position = orderedAccounts(records).findIndex(record => record.id === from.dataset.id);
        toast('已移动到第 ' + (position + 1) + ' 位');
      });
    } catch (error) {
      if (session) toast(error.message);
    }
  }

  grid.addEventListener('keydown', event => {
    if (!event.altKey || !event.target.matches('.card')) return;
    const from = event.target;
    const to = event.key === 'ArrowUp' ? from.previousElementSibling :
      event.key === 'ArrowDown' ? from.nextElementSibling : null;
    if (!to) return;
    event.preventDefault();
    void moveCard(from, to, true);
  });

  renameDialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  renameDialog.addEventListener('close', () => {
    if (renameDialog.open) return;
    renameId = null;
    renameForm.reset();
  });
  renameForm.onsubmit = async event => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(renameForm));
    try {
      await operation(async owner => {
        const current = state.records.find(record => record.id === renameId && !record.deleted);
        if (!current || !renameDialog.open) return;
        if (!input.label.trim()) throw Error('请输入账号名。');
        const account = normalizeAccount({ ...input, secret: input.secret || current.account.secret });
        if (JSON.stringify(account) === JSON.stringify(current.account)) {
          renameDialog.close();
          return;
        }
        const id = await accountId(account);
        if (owner !== session || !renameDialog.open) return;
        if (id !== current.id && orderedAccounts(state.records).some(record => record.id === id)) throw Error('该账号已存在。');
        const at = nextTimestamp(state.records);
        const record = { id, at, device: state.device, deleted: false, account };
        const changes = [record];
        if (id !== current.id) changes.push({ id: current.id, at, device: state.device, deleted: true });
        const records = mergeRecords(state.records, changes);
        if (!await save(owner, { ...state, records })) return;
        renameDialog.close();
        render();
        await nextTick();
        (grid.querySelector('[data-id="' + record.id + '"] .card-rename') ?? $('search')).focus();
        scheduleSync();
        toast('账号已保存');
      });
    } catch (error) {
      if (renameDialog.open) feedback('rename-feedback', error.message, true);
    }
  };

  const importDialog = $('import-dialog');
  const importTabs = [...$('import-methods').querySelectorAll('[role="tab"]')];

  function selectImportTab(tab) {
    if (tab.getAttribute('aria-selected') === 'true') return;
    if (scanning) {
      cancelImportRead();
      feedback('import-status');
    }
    for (const item of importTabs) {
      const isSelected = item === tab;
      item.setAttribute('aria-selected', String(isSelected));
      item.tabIndex = isSelected ? 0 : -1;
      $(item.getAttribute('aria-controls')).hidden = !isSelected;
    }
    $('import-body').scrollTop = 0;
  }

  for (const [index, tab] of importTabs.entries()) {
    listen(tab, 'click', () => {
      selectImportTab(tab);
      tab.focus();
    });
    listen(tab, 'keydown', event => {
      const count = importTabs.length;
      const next = {
        ArrowLeft: (index + count - 1) % count,
        ArrowRight: (index + 1) % count,
        Home: 0,
        End: count - 1,
      }[event.key];
      if (typeof next !== 'number' || importTabs[next].disabled) return;
      event.preventDefault();
      selectImportTab(importTabs[next]);
      importTabs[next].focus();
    });
  }

  function showImport() {
    importReadSequence++;
    feedback('import-status');
    selectImportTab(importTabs[0]);
    importDialog.showModal();
    $('import-body').scrollTop = 0;
  }
  $('add').onclick = showImport;
  for (const button of root.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close();

  let batch = null;
  let importReadSequence = 0;
  let stream = null;
  let scanning = false;
  let cancelNativeScan = null;
  const cameraErrors = new Map([
    ['NotFoundError', '未检测到摄像头，可以选择二维码图片或粘贴截图。'],
    ['NotAllowedError', '相机访问被拒绝，请检查相机权限，或选择二维码图片。'],
    ['NotReadableError', '无法启动摄像头。请检查是否被其他应用占用，或选择二维码图片。'],
  ]);
  function stopCamera() {
    scanning = false;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    $('video').srcObject = null;
    $('video').hidden = true;
    $('camera-label').textContent = '扫描二维码';
    if (cancelNativeScan) {
      void cancelNativeScan().catch(() => {});
      cancelNativeScan = null;
    }
  }

  function cancelImportRead() {
    importReadSequence++;
    stopCamera();
  }

  importDialog.addEventListener('close', () => {
    if (importDialog.open) return;
    cancelImportRead();
    batch = null;
    for (const form of importDialog.querySelectorAll('form')) form.reset();
    $('manual-form').querySelector('details').open = false;
    $('images').value = '';
    $('import-file').value = '';
  });

  function importSummary() {
    return { added: 0, skipped: 0, duplicateCount: 0, matches: new Set() };
  }

  async function addAccounts(accounts, skipped, isCurrent, summary = importSummary()) {
    const owner = session;
    await operation(async () => {
      if (!$('import-dialog').open || !isCurrent()) return;
      const { additions, duplicates } = await prepareAccountImport(state, accounts);
      if (owner !== session || !isCurrent()) return;
      if (additions.length && await save(owner, {
        ...state, records: mergeRecords(state.records, additions),
      })) {
        render();
        scheduleSync();
      }
      if (!isCurrent()) return;
      summary.added += additions.length;
      summary.skipped += skipped;
      summary.duplicateCount += duplicates.length;
      for (const { issuer, label } of duplicates) summary.matches.add(issuer ? issuer + ' / ' + label : label);
      feedback('import-status', '已添加 ' + summary.added + ' 个账号' +
        (summary.duplicateCount ? '，跳过 ' + summary.duplicateCount + ' 个重复账号（匹配「' + [...summary.matches].join('」、「') + '」）' : '') +
        (summary.skipped ? '，跳过 ' + summary.skipped + ' 个不受支持的条目' : '') + '。');
    });
  }

  async function importText(text, isCurrent, summary) {
    const { accounts, skipped, batch: part } = parseImport(text);
    if (!part || part.size === 1) {
      await addAccounts(accounts, skipped, isCurrent, summary);
      return;
    }
    if (!batch || batch.id !== part.id || batch.size !== part.size) batch = { ...part, entries: new Map() };
    batch.entries.set(part.index, { accounts, skipped });
    if (batch.entries.size !== batch.size) {
      feedback('import-status', '已读取 ' + batch.entries.size + ' / ' + batch.size + ' 张迁移码，请继续导入。');
      return;
    }
    const entries = [...batch.entries.values()];
    batch = null;
    await addAccounts(entries.flatMap(entry => entry.accounts), entries.reduce((sum, entry) => sum + entry.skipped, 0), isCurrent, summary);
  }

  function importError(error) {
    feedback('import-status', error?.message === 'Invalid URL' || error?.name === 'InvalidCharacterError'
      ? '无法识别二维码内容。' : error?.message || '无法读取二维码。', true);
  }

  $('uri-form').onsubmit = async event => {
    event.preventDefault();
    const isCurrent = beginImportRead();
    try {
      const value = $('uri').value.trim();
      if (/\r|\n|^[\[{]/.test(value)) {
        const { accounts, skipped } = parseImportFile(value);
        await addAccounts(accounts, skipped, isCurrent);
      } else {
        await importText(value, isCurrent);
      }
      if (isCurrent()) event.target.reset();
    } catch (error) { if (isCurrent()) importError(error); }
  };
  $('manual-form').onsubmit = async event => {
    event.preventDefault();
    const isCurrent = beginImportRead();
    try {
      const data = Object.fromEntries(new FormData(event.target));
      await addAccounts([normalizeAccount(data)], 0, isCurrent);
      if (isCurrent()) event.target.reset();
    } catch (error) { if (isCurrent()) importError(error); }
  };
  function beginImportRead() {
    cancelImportRead();
    const owner = session;
    const sequence = importReadSequence;
    return () => owner && owner === session && sequence === importReadSequence && $('import-dialog').open;
  }

  async function importQr(text, isCurrent, summary) {
    if (!isCurrent() || !text) return false;
    if (scanning) stopCamera();
    await importText(text, isCurrent, summary);
    return true;
  }

  async function importFiles(files, isCurrent) {
    const summary = importSummary();
    feedback('import-status', '正在读取文件…');
    for (const file of files) {
      if (!isCurrent()) break;
      try {
        if (isImageFile(file)) {
          const text = await readQrFile(file);
          if (isCurrent() && !await importQr(text, isCurrent, summary)) throw Error('图片中没有识别到二维码。');
        } else {
          const limitMb = /\.json$/i.test(file.name) ? 8 : 1;
          if (file.size > limitMb * 1024 * 1024) throw Error('导入文件不能超过 ' + limitMb + ' MB。');
          const text = await file.text();
          if (!isCurrent()) break;
          const { accounts, skipped } = parseImportFile(text);
          await addAccounts(accounts, skipped, isCurrent, summary);
        }
      } catch (error) { if (isCurrent()) importError(error); }
    }
  }

  $('choose-image').onclick = () => $('images').click();
  $('choose-file').onclick = () => $('import-file').click();
  $('images').onchange = $('import-file').onchange = event => {
    const files = [...event.target.files];
    event.target.value = '';
    if (files.length) void importFiles(files, beginImportRead());
  };

  listen(window, 'paste', event => {
    if (!session || busy || !event.clipboardData) return;
    const files = pastedImportFiles(event.clipboardData);
    if (!files.length) {
      if (native.desktop && $('import-dialog').open && !event.target?.closest?.('input, textarea, [contenteditable]')) {
        event.preventDefault();
        void pasteImports();
      }
      return;
    }
    if (!$('import-dialog').open) {
      if (dialogs.some(dialog => dialog.open)) return;
      showImport();
    }
    event.preventDefault();
    void importFiles(files, beginImportRead());
  });

  async function pasteImports() {
    const isCurrent = beginImportRead();
    try {
      const files = await native.readClipboardFiles();
      if (!isCurrent()) return;
      if (files.length) await importFiles(files, isCurrent);
      else importError(Error('剪贴板里没有二维码图片或支持的导入文件。'));
    } catch (error) {
      const message = typeof error === 'string' ? error : '无法读取剪贴板，请用粘贴快捷键或选择文件。';
      if (isCurrent()) importError(Error(message));
    }
  }

  $('paste-image').hidden = !native.canReadClipboardFiles;
  if (native.desktop) $('paste-image-label').textContent = '粘贴截图或文件';
  $('paste-image').onclick = pasteImports;

  $('camera').onclick = async () => {
    if (scanning) {
      cancelImportRead();
      feedback('import-status');
      return;
    }
    const isCurrent = beginImportRead();
    scanning = true;
    $('camera-label').textContent = '取消扫描';
    feedback('import-status', '正在打开相机…');
    try {
      if (native.qrScanner) {
        const { scan, cancel } = await native.qrScanner();
        if (!isCurrent()) return;
        cancelNativeScan = cancel;
        const content = await scan();
        if (!isCurrent()) return;
        cancelNativeScan = null;
        if (!await importQr(content, isCurrent)) throw Error('没有识别到二维码。');
        return;
      }
      const active = await native.openCamera();
      if (!isCurrent()) { active.getTracks().forEach(track => track.stop()); return; }
      stream = active;
      const video = $('video');
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (!isCurrent()) return;
      $('camera-label').textContent = '关闭相机';
      feedback('import-status', '请将二维码放在相机画面中。');
      const frame = async () => {
        if (!isCurrent() || !stream) return;
        try {
          if (video.readyState < 2 || !await importQr(readQr(video), isCurrent)) setTimeout(frame, 175);
        } catch (error) { if (isCurrent()) { stopCamera(); importError(error); } }
      };
      void frame();
    } catch (error) {
      if (!isCurrent()) return;
      stopCamera();
      logNative('warn', 'Camera scan failed');
      const message = cameraErrors.get(error?.name);
      const failure = error instanceof Error ? error : Error('相机未能完成扫描，可选择二维码图片。');
      importError(message ? Error(message) : failure);
    }
  };

  $('delete-confirm').onclick = async () => {
    try {
      await operation(async owner => {
        const id = selected;
        if (!id) return;
        const record = { id, at: nextTimestamp(state.records), device: state.device, deleted: true };
        if (!await save(owner, { ...state, records: mergeRecords(state.records, [record]) })) return;
        $('delete-dialog').close();
        render();
        scheduleSync();
        toast('账号已删除');
      });
    } catch (error) {
      $('delete-copy').textContent = error.message;
    }
  };
  $('delete-dialog').addEventListener('close', () => { selected = null; });

  function updateSyncProvider() {
    const gist = state?.sync ? state.sync.provider !== 'browser' : $('provider').value === 'gist';
    $('gist-fields').hidden = !gist;
    $('gist-help').hidden = !gist;
    const { token, syncPassword } = syncForm.elements;
    token.disabled = syncPassword.disabled = !gist;
    token.required = syncPassword.required = gist;
    $('provider-hint').textContent = gist
      ? 'Authenticator 会加密验证码密钥，并自动查找或创建非公开 Gist。'
      : '登录同一 Edge 账户并开启扩展同步。账号密文和解密密钥会一同保存在 Edge 同步中。';
  }

  function renderSync() {
    const config = state?.sync;
    const browser = config?.provider === 'browser';
    syncForm.hidden = Boolean(config);
    $('linked').hidden = !config;
    $('sync-strip').hidden = !config;
    $('sync-now').hidden = !config;
    $('gist-link').hidden = browser;
    if (config && !browser) $('gist-link').href = 'https://gist.github.com/' + config.id;
    $('connected-hint').textContent = browser
      ? '浏览器数据同步已启用。跨设备传输由 Edge 处理。'
      : '使用期间会自动同步。在其他设备上使用同一 GitHub 账号授权，并输入同一个同步密码。';
    const status = config ? syncMessage || (browser ? '浏览器数据同步' : '自动同步已启用') : '';
    $('sync-status').textContent = status;
    $('sync-now').title = status ? '立即同步 · ' + status : '立即同步';
    $('sync-strip').toggleAttribute('data-failed', syncMessage === '同步失败');
    updateSyncProvider();
  }

  async function syncRequest(work) {
    const controller = new AbortController();
    network = controller;
    const timer = setTimeout(() => controller.abort(), 18000);
    try { return await work(controller.signal); }
    catch (error) {
      if (error.name === 'AbortError') throw Error('连接已中止或超时，请稍后重试。');
      if (error instanceof TypeError) throw Error('无法连接 GitHub，请检查网络后重试。');
      throw error;
    } finally {
      clearTimeout(timer);
      if (network === controller) network = null;
    }
  }

  function scheduleSync(delay = 1000) {
    clearTimeout(pendingSync);
    const config = state?.sync;
    if (config && navigator.onLine && document.visibilityState === 'visible') {
      pendingSync = setTimeout(() => {
        const browser = config.provider === 'browser';
        if (busy || cardDrag.isDragging() || (!browser && dialogs.some(dialog => dialog.open))) scheduleSync(browser ? 250 : 1500);
        else void runSync();
      }, config.provider === 'browser' ? Math.min(delay, 250) : delay);
    }
  }

  async function saveMergedRecords(owner, records) {
    if (owner !== session) throw Error('同步已中止。');
    if (equalRecords(state.records, records)) return;
    if (!await save(owner, { ...state, records })) throw Error('同步已中止。');
    render();
  }

  async function syncAccountRecords(owner, config, connecting = false) {
    const saveMerged = records => saveMergedRecords(owner, records);
    if (config.provider === 'browser') {
      const records = await syncBrowser(native.browserStorage, state, saveMerged);
      const next = { ...state, records, sync: { provider: 'browser', lastSync: Date.now() } };
      if (connecting || Object.hasOwn(config, 'password')) {
        if (!await save(owner, next)) return null;
      }
      return next;
    }
    const worker = connecting ? connectGist : syncGist;
    const next = await syncRequest(signal => worker(config, state, keyCache, signal, saveMerged));
    return connecting && !await save(owner, next) ? null : next;
  }

  async function runSync() {
    if (!state?.sync) return;
    await operation(async owner => {
      const config = state.sync;
      syncMessage = '正在同步…';
      feedback('sync-feedback', syncMessage);
      renderSync();
      try {
        const next = await syncAccountRecords(owner, config);
        if (owner !== session || !next) return;
        state = next;
        const time = new Date(next.sync.lastSync).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        syncMessage = (config.provider === 'browser' ? '本机已处理 · ' : '已同步 · ') + time;
        feedback('sync-feedback', syncMessage);
        renderSync();
      } catch (error) {
        if (owner !== session) return;
        syncMessage = '同步失败';
        logNative('warn', 'Account sync failed');
        renderSync();
        feedback('sync-feedback', error.message, true);
      }
    });
  }

  $('settings').onclick = () => {
    if (syncMessage !== '同步失败') feedback('sync-feedback');
    feedback('export-feedback');
    renderSync();
    settingsDialog.showModal();
    settingsDialog.querySelector('.dialog-body').scrollTop = 0;
  };
  $('gist-help').onclick = () => $('gist-help-dialog').showModal();
  settingsDialog.addEventListener('close', () => {
    if (!settingsDialog.open) {
      syncForm.reset();
      updateSyncProvider();
    }
  });
  $('export-accounts').onclick = async event => {
    if (!session || exporting) return;
    const owner = session;
    const button = event.currentTarget;
    const accounts = orderedAccounts(state.records).map(record => record.account);
    if (!accounts.length) return;
    exporting = true;
    button.disabled = true;
    feedback('export-feedback');
    try {
      const contents = formatAccountsTxt(accounts);
      if (owner !== session || !await native.saveAccounts(contents, settingsDialog)) return;
      if (owner === session && settingsDialog.open) {
        feedback('export-feedback', native.kind === 'tauri' ? '已导出 ' + accounts.length + ' 个账号。' : '已发起下载。');
      }
    } catch (error) {
      logNative('warn', 'Account export failed');
      if (owner === session && settingsDialog.open) {
        feedback('export-feedback', typeof error === 'string' ? error : '无法保存导出文件。', true);
      }
    } finally {
      exporting = false;
      button.disabled = !state?.records.some(record => !record.deleted);
    }
  };
  $('sync-now').onclick = $('dialog-sync').onclick = runSync;
  $('provider').onchange = updateSyncProvider;
  syncForm.onsubmit = async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(syncForm));
    const browser = data.provider === 'browser';
    try {
      if (!browser && native.requestGistAccess && !await native.requestGistAccess()) {
        throw Error('需要允许访问 GitHub API 才能同步 Gist。');
      }
      await operation(async owner => {
        if (state.sync) return;
        feedback('sync-feedback', browser ? '正在启用浏览器数据同步…' : '正在连接 GitHub…');
        let config = { provider: 'browser' };
        if (!browser) {
          if (!data.token?.trim() || !data.syncPassword || data.syncPassword.trim().length < 3) {
            throw Error('请输入 GitHub PAT 和至少 3 个字符的同步密码。');
          }
          config = { provider: 'gist', token: data.token.trim(), password: data.syncPassword };
        }
        const next = await syncAccountRecords(owner, config, true);
        if (!next || owner !== session) return;
        syncForm.reset();
        syncMessage = browser ? '浏览器数据同步' : '已同步';
        feedback('sync-feedback', '自动同步已启用。');
        render();
      });
    } catch (error) {
      feedback('sync-feedback', error.message, true);
    }
  };
  $('disconnect').onclick = async () => {
    await operation(async owner => {
      try {
        const provider = state.sync?.provider;
        if (!await save(owner, { ...state, sync: null })) return;
        if (provider !== 'browser') await native.releaseGistAccess?.();
        keyCache = {};
        syncMessage = '';
        clearTimeout(pendingSync);
        feedback('sync-feedback', '已断开同步。');
        renderSync();
      } catch (error) { feedback('sync-feedback', error.message, true); }
    });
  };

  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  const theme = $('theme');
  function applyTheme(value) {
    theme.value = ['system', 'light', 'dark'].includes(value) ? value : 'system';
    document.documentElement.dataset.theme = theme.value === 'system'
      ? (systemTheme.matches ? 'dark' : 'light')
      : theme.value;
  }
  applyTheme('system');
  native.readTheme().then(value => {
    if (!lifecycle.signal.aborted) applyTheme(value);
  }).catch(() => {});
  const stopTheme = native.onThemeChanged(applyTheme);
  listen(systemTheme, 'change', () => applyTheme(theme.value));
  theme.onchange = () => {
    applyTheme(theme.value);
    native.saveTheme(theme.value).catch(() => toast('无法保存主题。'));
  };
  const expand = $('expand');
  if (expand) expand.onclick = () => native.openFullView().catch(() => toast('无法打开标签页。'));
  const stopBrowserSync = native.onBrowserSyncChanged?.(keys => {
    if (state?.sync?.provider === 'browser' &&
        keys.some(key => key.startsWith(syncPrefix) && !key.startsWith(syncPrefix + state.device))) scheduleSync(0);
  });

  listen(window, 'online', () => scheduleSync(0));
  listen(document, 'visibilitychange', () => { tick(); scheduleSync(); });
  const syncTimer = setInterval(() => scheduleSync(0), 60000);
  listen(window, 'pagehide', cancelImportRead);
  if (vaultNeedsPassword()) updateLockScreen();
  else void openSession();

  logNative('info', 'Application interface initialized');
  if (native.desktop) setupDesktop($, feedback, toast, native);

  return {
    renameAccount, deleteAccount, copyCode,
    dispose() {
      lifecycle.abort();
      cancelImportRead();
      stopTheme();
      stopBrowserSync?.();
      delete document.documentElement.dataset.theme;
      clearInterval(ticker);
      clearInterval(syncTimer);
      clearTimeout(toastTimer);
      clearSession();
    },
  };
}
