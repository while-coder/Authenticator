import { invoke } from '@tauri-apps/api/core';
import { accountId, formatAccountUri, importTotpKey, normalizeAccount, parseImport, parseImportFile, totp } from './otp.js';
import { connectGist, syncGist } from './gist.js';
import { decodeBytes, equalRecords, isVaultChange, mergeRecords, nextTimestamp, openVault, orderedAccounts, vaultNeedsPassword } from './vault.js';
import { setupCardDrag } from './card-drag.js';
import { logNative } from './logger.js';
import { isImageFile, pastedImportFiles, readClipboardImages, readQr, readQrFile } from './import-media.js';

const $ = id => document.getElementById(id);
const paths = {
  shield: '<path d="M12 22s7-3 7-9V5l-7-3-7 3v8c0 6 7 9 7 9Z"/><path d="m9 12 2 2 4-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sync: '<path d="M20 7a8 8 0 0 0-14-2L3 8m0-5v5h5m-4 9a8 8 0 0 0 14 2l3-3m0 5v-5h-5"/>',
  settings: '<path d="M10 3h4l.5 2.6 2 .9 2.3-1.3 2 3.5-1.9 1.8v2.2l1.9 1.8-2 3.5-2.3-1.3-2 .9L14 21h-4l-.5-2.6-2-.9-2.3 1.3-2-3.5 1.9-1.8v-2.2L3.2 9.5l2-3.5 2.3 1.3 2-.9L10 3Z"/><circle cx="12" cy="12" r="3"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M5 15v5h14v-5"/>',
  scan: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5m0-3h16"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m3 17 5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="8.5" r="1"/>',
  clipboard: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H6a2 2 0 0 0-2 2v13a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7a2 2 0 0 0-2-2h-2M9 12h6m-6 4h6"/>',
  file: '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10Zm0 0v7h7M8 14h8m-8 3h8"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  edit: '<path d="m15 5 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z"/>',
  trash: '<path d="M3 6h18m-2 0-1 14H6L5 6m4 0V3h6v3m-4 4v6m3-6v6"/>',
};
function icon(node, name) {
  node.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
}
document.querySelectorAll('[data-icon]').forEach(node => icon(node, node.dataset.icon));

const native = Boolean(window.__TAURI_INTERNALS__);
const mobileNative = native && (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
const desktopNative = native && !mobileNative;
const dialogs = [...document.querySelectorAll('dialog')];
const cards = new Map();
const grid = $('cards');
const cardDrag = setupCardDrag(grid, () => session && !busy, moveCard);
const renameDialog = $('rename-dialog');
const renameForm = $('rename-form');
const settingsDialog = $('settings-dialog');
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
let installPrompt;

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
  grid.replaceChildren();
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
  document.querySelectorAll('#import-dialog button:not([data-close]), #sync-form button, #linked button, #delete-confirm, #sync-now, #rename-dialog button')
    .forEach(button => { button.disabled = value; });
}

async function operation(action) {
  if (busy || !session) return;
  setBusy(true);
  try {
    const owner = session;
    const work = () => owner === session && action(owner);
    if (navigator.locks) await navigator.locks.request('authenticator-write-v1', work);
    else await work();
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
    session = navigator.locks ? await navigator.locks.request('authenticator-write-v1', unlock) : await unlock();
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
window.addEventListener('storage', event => {
  if (isVaultChange(event)) onVaultChange();
});

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value) node.textContent = value;
  return node;
}

function makeCard(record) {
  const account = record.account;
  const title = element('h2', '', account.issuer || account.label);
  title.title = title.textContent;
  const identity = element('div', 'card-identity');
  identity.append(title);
  if (account.issuer) {
    const label = element('p', '', account.label);
    label.title = account.label;
    identity.append(label);
  }
  const rename = element('button', 'icon card-rename');
  rename.title = '重命名 ' + account.label;
  rename.setAttribute('aria-label', rename.title);
  icon(rename, 'edit');
  rename.onclick = () => {
    if (busy) return;
    renameId = record.id;
    $('rename-label').value = account.label;
    $('rename-issuer').value = account.issuer;
    feedback('rename-feedback');
    renameDialog.showModal();
    $('rename-label').select();
  };
  const remove = element('button', 'icon card-remove');
  remove.title = '删除 ' + account.label;
  remove.setAttribute('aria-label', remove.title);
  icon(remove, 'trash');
  remove.onclick = () => {
    selected = record.id;
    $('delete-copy').textContent = '删除「' + account.label + '」的验证码？启用同步后，删除也会同步到其他设备。';
    $('delete-dialog').showModal();
  };
  const header = element('header');
  const actions = element('div', 'card-actions');
  actions.append(rename, remove);
  header.append(identity, actions);
  const code = element('span', 'code-value', '••••••');
  const copyIcon = element('span');
  icon(copyIcon, 'copy');
  const copy = element('button', 'code');
  copy.setAttribute('aria-label', '复制 ' + account.label + ' 的验证码');
  copy.append(code, copyIcon);
  const progress = element('progress');
  progress.max = account.period;
  progress.setAttribute('aria-label', '验证码剩余时间');
  const left = element('span');
  const foot = element('div', 'card-foot');
  foot.append(progress, left);
  const node = element('article', 'card');
  node.dataset.id = record.id;
  node.setAttribute('aria-label', account.issuer ? account.issuer + ' · ' + account.label : account.label);
  node.append(header, copy, foot);
  const card = { node, record, key: importTotpKey(account), code, progress, left, window: -1, value: '' };
  copy.onclick = async () => {
    if (!session || card.window !== Math.floor(Date.now() / 1000 / account.period) || !card.value) return;
    try {
      await navigator.clipboard.writeText(card.value);
      toast('验证码已复制');
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(code);
      selection.removeAllRanges();
      selection.addRange(range);
      toast('已选中验证码，可手动复制');
    }
  };
  return card;
}

function render() {
  if (!state) return;
  const all = orderedAccounts(state.records);
  const query = $('search').value.trim().toLowerCase();
  const shown = all.filter(({ account }) => (account.issuer + ' ' + account.label).toLowerCase().includes(query));
  const reorderable = shown.length > 1;
  grid.toggleAttribute('data-reorderable', reorderable);
  for (const id of cards.keys()) if (!shown.some(record => record.id === id)) cards.delete(id);
  const nodes = shown.map(record => {
    let card = cards.get(record.id);
    if (!card || JSON.stringify(card.record.account) !== JSON.stringify(record.account)) {
      card = makeCard(record);
      cards.set(record.id, card);
    }
    if (reorderable) {
      card.node.tabIndex = 0;
      card.node.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
    } else {
      card.node.removeAttribute('tabindex');
      card.node.removeAttribute('aria-keyshortcuts');
    }
    return card.node;
  });
  if (grid.children.length !== nodes.length || nodes.some((node, index) => node !== grid.children[index])) {
    cardDrag.cancel();
    grid.replaceChildren(...nodes);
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
    card.progress.value = remaining;
    card.left.textContent = Math.ceil(remaining) + ' 秒';
    if (window === card.window) continue;
    card.window = window;
    card.value = '';
    card.code.textContent = '••••••';
    card.key.then(key => totp(account, now, key)).then(value => {
      if (card.window !== window) return;
      card.value = value;
      card.code.textContent = value;
    }).catch(() => { card.code.textContent = '计算失败'; });
  }
}
setInterval(tick, 250);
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
      if (keepFocus) from.focus();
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
  const { label, issuer } = Object.fromEntries(new FormData(renameForm));
  try {
    await operation(async owner => {
      const current = state.records.find(record => record.id === renameId && !record.deleted);
      if (!current || !renameDialog.open) return;
      if (!label.trim()) throw Error('请输入账号名。');
      const account = normalizeAccount({ ...current.account, label, issuer });
      if (account.label === current.account.label && account.issuer === current.account.issuer) {
        renameDialog.close();
        return;
      }
      const record = { ...current, account, at: nextTimestamp(state.records), device: state.device };
      const records = mergeRecords(state.records, [record]);
      if (!await save(owner, { ...state, records })) return;
      renameDialog.close();
      render();
      (cards.get(record.id)?.node.querySelector('.card-rename') ?? $('search')).focus();
      scheduleSync();
      toast('名称已保存');
    });
  } catch (error) {
    if (renameDialog.open) feedback('rename-feedback', error.message, true);
  }
};

function showImport() {
  importReadSequence++;
  feedback('import-status');
  $('import-dialog').showModal();
}
$('add').onclick = showImport;
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close();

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
  $('camera').lastChild.textContent = '扫描二维码';
  if (cancelNativeScan) {
    void cancelNativeScan().catch(() => {});
    cancelNativeScan = null;
  }
}

function cancelImportRead() {
  importReadSequence++;
  stopCamera();
}

$('import-dialog').addEventListener('close', () => {
  cancelImportRead();
  batch = null;
  for (const form of $('import-dialog').querySelectorAll('form')) form.reset();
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
    const imported = await Promise.all(accounts.map(async account => ({ id: await accountId(account), account })));
    if (owner !== session || !isCurrent()) return;
    const versions = new Map(state.records.map(record => [record.id, record]));
    const records = [];
    const duplicates = new Set();
    let at = nextTimestamp(state.records);
    for (const { id, account } of imported) {
      const existing = versions.get(id);
      if (existing && !existing.deleted) {
        const { issuer, label } = existing.account;
        duplicates.add(issuer ? issuer + ' / ' + label : label);
        continue;
      }
      const record = { id, at: at++, device: state.device, deleted: false, account };
      versions.set(id, record);
      records.push(record);
    }
    if (records.length && await save(owner, {
      ...state, records: mergeRecords(state.records, records),
    })) {
      render();
      scheduleSync();
    }
    if (!isCurrent()) return;
    summary.added += records.length;
    summary.skipped += skipped;
    summary.duplicateCount += imported.length - records.length;
    for (const match of duplicates) summary.matches.add(match);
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
    await importText($('uri').value, isCurrent);
    if (isCurrent()) event.target.reset();
  } catch (error) { if (isCurrent()) importError(error); }
};
$('manual-form').onsubmit = async event => {
  event.preventDefault();
  const isCurrent = beginImportRead();
  try {
    const data = Object.fromEntries(new FormData(event.target));
    await addAccounts([normalizeAccount({ ...data, algorithm: 'SHA1', digits: 6, period: 30 })], 0, isCurrent);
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

window.addEventListener('paste', event => {
  if (!session || busy || !event.clipboardData) return;
  const files = pastedImportFiles(event.clipboardData);
  if (!files.length) {
    if (desktopNative && $('import-dialog').open && !event.target?.closest?.('input, textarea, [contenteditable]')) {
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

async function readClipboardFiles() {
  if (!desktopNative) return readClipboardImages(navigator.clipboard);
  if (navigator.clipboard?.read) {
    const images = await readClipboardImages(navigator.clipboard).catch(() => []);
    if (images.length) return images;
  }
  const files = await invoke('read_import_clipboard');
  return files.map(({ name, mime, data }) => new File([decodeBytes(data)], name, { type: mime }));
}

async function pasteImports() {
  const isCurrent = beginImportRead();
  try {
    const files = await readClipboardFiles();
    if (!isCurrent()) return;
    if (files.length) await importFiles(files, isCurrent);
    else importError(Error('剪贴板里没有二维码图片或支持的导入文件。'));
  } catch (error) {
    const message = typeof error === 'string' ? error : '无法读取剪贴板，请用粘贴快捷键或选择文件。';
    if (isCurrent()) importError(Error(message));
  }
}

$('paste-image').hidden = !desktopNative && typeof navigator.clipboard?.read !== 'function';
if (desktopNative) $('paste-image').lastChild.textContent = '粘贴截图或文件';
$('paste-image').onclick = pasteImports;

$('camera').onclick = async () => {
  if (scanning) { cancelImportRead(); return; }
  const isCurrent = beginImportRead();
  scanning = true;
  feedback('import-status', '正在打开相机…');
  try {
    if (mobileNative) {
      const { scan, cancel, Format, requestPermissions } = await import('@tauri-apps/plugin-barcode-scanner');
      if (await requestPermissions() !== 'granted') throw Error('请允许相机访问，或选择二维码图片。');
      if (!isCurrent()) return;
      cancelNativeScan = cancel;
      const result = await scan({ formats: [Format.QRCode] });
      if (!isCurrent()) return;
      cancelNativeScan = null;
      if (!await importQr(result.content, isCurrent)) throw Error('没有识别到二维码。');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) throw Error('此环境无法打开相机，请选择二维码图片。');
    const active = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    if (!isCurrent()) { active.getTracks().forEach(track => track.stop()); return; }
    stream = active;
    const video = $('video');
    video.srcObject = stream;
    video.hidden = false;
    await video.play();
    if (!isCurrent()) return;
    $('camera').lastChild.textContent = '关闭相机';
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

function renderSync() {
  const config = state?.sync;
  $('sync-form').hidden = Boolean(config);
  $('linked').hidden = !config;
  $('sync-strip').hidden = !config;
  $('sync-now').hidden = !config;
  if (config) $('gist-link').href = 'https://gist.github.com/' + config.id;
  $('sync-status').textContent = config ? syncMessage || '自动同步已启用' : '';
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
  if (state?.sync && navigator.onLine && document.visibilityState === 'visible') {
    pendingSync = setTimeout(() => {
      if (busy || cardDrag.isDragging() || dialogs.some(dialog => dialog.open)) scheduleSync(1500);
      else void runSync();
    }, delay);
  }
}

async function saveMergedRecords(owner, records) {
  if (owner !== session) throw Error('同步已中止。');
  if (equalRecords(state.records, records)) return;
  if (!await save(owner, { ...state, records })) throw Error('同步已中止。');
  render();
}

async function runSync() {
  if (!state?.sync) return;
  await operation(async owner => {
    syncMessage = '正在同步…';
    feedback('sync-feedback', syncMessage);
    renderSync();
    try {
      const next = await syncRequest(signal => syncGist(state.sync, state, keyCache, signal,
        records => saveMergedRecords(owner, records)));
      if (owner !== session) return;
      state = next;
      syncMessage = '已同步 · ' + new Date(next.sync.lastSync).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      feedback('sync-feedback', syncMessage);
      renderSync();
    } catch (error) {
      if (owner !== session) return;
      syncMessage = '同步失败';
      logNative('warn', 'Gist sync failed');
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
};
$('gist-help').onclick = () => $('gist-help-dialog').showModal();
settingsDialog.addEventListener('close', () => { if (!settingsDialog.open) $('sync-form').reset(); });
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
    const contents = accounts.map(formatAccountUri).join('\n') + '\n';
    if (native) {
      if (owner !== session || !await invoke('save_accounts', { contents })) return;
      if (owner === session && settingsDialog.open) feedback('export-feedback', '已导出 ' + accounts.length + ' 个账号。');
    } else {
      const url = URL.createObjectURL(new Blob([contents], { type: 'text/plain;charset=utf-8' }));
      const link = element('a');
      link.href = url;
      link.download = 'authenticator.txt';
      settingsDialog.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      feedback('export-feedback', '已发起下载。');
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
$('sync-form').onsubmit = async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  await operation(async owner => {
    feedback('sync-feedback', '正在连接 GitHub…');
    try {
      if (!data.token.trim() || data.syncPassword.trim().length < 3) throw Error('请输入 GitHub PAT 和至少 3 个字符的同步密码。');
      const config = { token: data.token.trim(), password: data.syncPassword };
      const next = await syncRequest(signal => connectGist(config, state, keyCache, signal,
        records => saveMergedRecords(owner, records)));
      if (!await save(owner, next)) return;
      event.target.reset();
      syncMessage = '已同步';
      feedback('sync-feedback', '自动同步已启用。');
      render();
    } catch (error) {
      if (owner === session) feedback('sync-feedback', error.message, true);
    }
  });
};
$('disconnect').onclick = async () => {
  await operation(async owner => {
    try {
      if (!await save(owner, { ...state, sync: null })) return;
      keyCache = {};
      syncMessage = '';
      clearTimeout(pendingSync);
      feedback('sync-feedback', '已断开同步。');
      renderSync();
    } catch (error) { feedback('sync-feedback', error.message, true); }
  });
};

window.addEventListener('online', () => scheduleSync(0));
document.addEventListener('visibilitychange', () => { tick(); scheduleSync(); });
setInterval(() => scheduleSync(0), 60000);
window.addEventListener('pagehide', cancelImportRead);
$('install').onclick = async () => {
  await installPrompt?.prompt();
  installPrompt = null;
  $('install').hidden = true;
};
if (!native && import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    $('install').hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    $('install').hidden = true;
  });
}
if (vaultNeedsPassword()) updateLockScreen();
else void openSession();

if (native) logNative('info', 'Application interface initialized');
if (desktopNative) {
  void import('./desktop.js').then(({ setupDesktop }) => setupDesktop($, feedback, toast))
    .catch(() => logNative('warn', 'Could not initialize desktop settings'));
}
