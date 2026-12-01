import { shallowReactive } from 'vue';
import { prepareAccountImport } from '../accounts.js';
import { accountId, formatAccountsTxt, importTotpKey, normalizeAccount, parseImportFile, totp } from '../otp.js';
import { connectGist, gistId, syncGist } from '../gist.js';
import { isImageFile, readQrFile } from '../import-media.js';
import { equalRecords, isVaultChange, nextTimestamp, openVault, orderedAccounts } from '../vault.js';
import { syncBrowser, syncPrefix } from '../browser-sync.js';


export function setupView(root, native, visibleCards) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const byId = id => root.querySelector('#' + id);
  const sections = ['home', 'editor', 'preferences'];
  const manual = byId('manual-form');
  const importer = byId('import-form');
  const syncForm = byId('sync-form');
  const theme = byId('theme');
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  const keyCache = new Map();
  const gistCache = {};
  const codeCards = new Map();
  let state;
  let editing;
  let screen = 'home';
  let running = false;
  let refreshNeeded = false;
  let browserSyncTimer;

  function message(text = '', error = false) {
    if (signal.aborted) return;
    byId('status').textContent = text;
    byId('status').classList.toggle('error', error);
  }

  function show(next) {
    screen = next;
    for (const id of sections) byId(id).hidden = id !== next;
    byId('back').hidden = next === 'home';
    byId('settings').hidden = next === 'preferences';
    message();
    (next === 'home' ? byId('add') : byId(next === 'editor' ? 'editor-title' : 'settings-title')).focus();
  }

  function updateTheme() {
    document.documentElement.dataset.theme = theme.value === 'system'
      ? (systemTheme.matches ? 'dark' : 'light')
      : theme.value;
  }

  function renderSync() {
    const config = state.sync;
    syncForm.hidden = Boolean(config);
    byId('connected').hidden = !config;
    const name = config?.provider === 'browser' ? '浏览器数据同步' : 'GitHub Gist';
    byId('sync-label').textContent = config ? name : '仅本机';
    if (config) {
      const last = config.lastSync ? new Date(config.lastSync).toLocaleString('zh-CN') : '尚未同步';
      byId('sync-description').textContent = config.provider === 'browser'
        ? name + ' · 本机最近处理 ' + last
        : name + ' · 最近同步 ' + last;
    }
  }

  function renderAccounts() {
    const search = byId('search');
    const records = orderedAccounts(state.records);
    const query = search.value.trim().toLocaleLowerCase();
    search.hidden = !records.length;
    byId('empty').hidden = !!records.length;
    const visible = records.filter(({ account }) =>
      (account.issuer + ' ' + account.label).toLocaleLowerCase().includes(query));
    byId('no-results').hidden = !records.length || !!visible.length;
    byId('export').disabled = !records.length;
    const kept = new Set(visible.map(record => record.id));
    for (const id of codeCards.keys()) if (!kept.has(id)) codeCards.delete(id);
    visibleCards.value = visible.map(({ id, account }) => {
      let card = codeCards.get(id);
      if (!card) {
        card = shallowReactive({
          id, account, code: '', display: '··· ···', counter: null,
          remaining: account.period, key: importTotpKey(account),
        });
        codeCards.set(id, card);
      }
      card.account = account;
      return card;
    });
    tick();
  }

  function render() {
    renderAccounts();
    renderSync();
  }

  async function copyCode(card) {
    try {
      const code = await totp(card.account, Date.now(), await card.key);
      await native.writeClipboard(code);
      message('已复制验证码。');
    } catch {
      message('无法写入剪贴板，请检查浏览器权限。', true);
    }
  }

  function tick() {
    if (screen !== 'home') return;
    const now = Date.now();
    for (const card of codeCards.values()) {
      const { period } = card.account;
      const until = period - (now / 1000) % period;
      card.remaining = until;
      const counter = Math.floor(now / 1000 / period);
      if (counter === card.counter) continue;
      card.counter = counter;
      card.key.then(key => totp(card.account, now, key)).then(code => {
        if (counter !== card.counter) return;
        const middle = Math.ceil(code.length / 2);
        card.display = code.slice(0, middle) + ' ' + code.slice(middle);
        card.code = code;
      }).catch(() => message('无法生成验证码，请检查账号设置。', true));
    }
  }

  async function run(operation, { quiet = false } = {}) {
    if (running) {
      if (!quiet) message('操作正在进行，请稍后重试。');
      return;
    }
    running = true;
    try {
      return await native.withVaultLock('authenticator-extension-vault', async () => {
        if (signal.aborted) return;
        const vault = await openVault();
        if (signal.aborted) return;
        state = vault.state;
        async function save(next) {
          await vault.write(next);
          if (signal.aborted) return;
          state = next;
          render();
        }
        return await operation(save);
      });
    } catch (error) {
      message(error.message || '操作失败。', true);
    } finally {
      running = false;
      if (refreshNeeded) {
        refreshNeeded = false;
        refresh();
      }
    }
  }

  function refresh() {
    if (running) {
      refreshNeeded = true;
      return;
    }
    run(() => render(), { quiet: true });
  }

  async function applySync(save, config = state.sync, connecting = false) {
    if (!config) return;
    const saveMerged = async records => {
      if (!equalRecords(state.records, records)) await save({ ...state, records });
    };
    let next;
    if (config.provider === 'browser') {
      const records = await syncBrowser(native.browserStorage, config.password, state, keyCache, saveMerged);
      next = { ...state, records, sync: { ...config, lastSync: Date.now() } };
    } else {
      const sync = connecting ? connectGist : syncGist;
      next = await sync(config, state, gistCache, AbortSignal.timeout(20000), saveMerged);
    }
    await save(next);
  }

  async function afterChange(save, success) {
    show('home');
    message(success);
    if (state.sync) {
      try { await applySync(save); }
      catch (error) { message(success + ' 同步失败：' + error.message, true); }
    }
  }

  function setEditorMode(useManual) {
    importer.hidden = useManual;
    manual.hidden = !useManual;
    byId('show-manual').setAttribute('aria-pressed', useManual);
    byId('show-import').setAttribute('aria-pressed', !useManual);
  }

  function editAccount(record) {
    editing = record?.id;
    manual.reset();
    importer.reset();
    byId('editor-tabs').hidden = !!editing;
    byId('delete').hidden = !editing;
    byId('editor-title').textContent = editing ? '编辑账号' : '添加账号';
    byId('advanced').open = false;
    if (record) {
      for (const [key, value] of Object.entries(record.account)) {
        if (key !== 'secret') manual.elements[key].value = value;
      }
      byId('advanced').open = record.account.algorithm !== 'SHA1' || record.account.digits !== 6 || record.account.period !== 30;
    }
    manual.elements.secret.required = !editing;
    manual.elements.secret.placeholder = editing ? '留空以保留当前密钥' : 'Base32 密钥';
    setEditorMode(Boolean(editing));
    show('editor');
  }

  async function importAccounts(accounts, skipped) {
    await run(async save => {
      const { additions, duplicates } = await prepareAccountImport(state, accounts);
      skipped += duplicates.length;
      if (!additions.length) throw Error(skipped ? '没有可导入的新 TOTP 账号。' : '没有找到 TOTP 账号。');
      const addedIds = new Set(additions.map(record => record.id));
      await save({ ...state, records: [...state.records.filter(record => !addedIds.has(record.id)), ...additions] });
      await afterChange(save, '已导入 ' + additions.length + ' 个账号。' + (skipped ? ' 已跳过 ' + skipped + ' 项。' : ''));
    });
  }

  function handleFiles(files) {
    if (!files.length) return;
    (async () => {
      const entries = [];
      const images = [];
      let skipped = 0;
      for (const file of files) {
        if (file.size > 10 * 1024 * 1024) throw Error('文件超过 10 MB。');
        if (isImageFile(file)) {
          const value = await readQrFile(file);
          if (!value) throw Error('图片中没有识别到二维码。');
          images.push(value);
        } else {
          const result = parseImportFile(await file.text());
          entries.push(...result.accounts);
          skipped += result.skipped;
        }
      }
      if (images.length) {
        const result = parseImportFile(JSON.stringify(images));
        entries.push(...result.accounts);
        skipped += result.skipped;
      }
      await importAccounts(entries, skipped);
    })().catch(error => message(error.message, true));
  }

  byId('add').addEventListener('click', () => editAccount());
  byId('back').addEventListener('click', () => { show('home'); tick(); });
  for (const id of ['accounts-title', 'editor-title', 'settings-title']) byId(id).tabIndex = -1;
  byId('settings').addEventListener('click', () => show('preferences'));
  byId('expand').addEventListener('click', () => native.openFullView());
  byId('show-import').addEventListener('click', () => { setEditorMode(false); importer.elements.source.focus(); });
  byId('show-manual').addEventListener('click', () => { setEditorMode(true); manual.elements.label.focus(); });
  byId('search').addEventListener('input', renderAccounts);
  byId('import-files').addEventListener('change', event => {
    handleFiles([...event.target.files]);
    event.target.value = '';
  });
  importer.addEventListener('paste', event => {
    const files = [...event.clipboardData.files];
    if (files.length) {
      event.preventDefault();
      handleFiles(files);
    }
  });
  importer.addEventListener('submit', event => {
    event.preventDefault();
    try {
      const { accounts, skipped } = parseImportFile(importer.elements.source.value);
      importAccounts(accounts, skipped);
    } catch (error) { message(error.message, true); }
  });

  manual.addEventListener('submit', event => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(manual));
    const oldId = editing;
    run(async save => {
      const old = orderedAccounts(state.records).find(record => record.id === oldId);
      if (oldId && !old) throw Error('此账号已在另一窗口或设备上删除。');
      const account = normalizeAccount({ ...input, secret: input.secret || old?.account.secret || '' });
      const id = await accountId(account);
      if (id !== oldId && orderedAccounts(state.records).some(record => record.id === id)) {
        throw Error('该账号已存在。');
      }
      const at = nextTimestamp(state.records);
      const replacement = { id, account, at, device: state.device, deleted: false };
      const records = state.records.filter(record => record.id !== id || id === oldId)
        .map(record => record.id === oldId
          ? id === oldId ? replacement : { id: oldId, at, device: state.device, deleted: true }
          : record);
      if (id !== oldId) records.push(replacement);
      manual.elements.secret.value = '';
      await save({ ...state, records });
      await afterChange(save, '已保存账号。');
    });
  });

  byId('delete').addEventListener('click', () => {
    const id = editing;
    if (!confirm('删除此账号？启用同步的设备也会收到删除记录。')) return;
    run(async save => {
      const at = nextTimestamp(state.records);
      const records = state.records.map(record => record.id === id
        ? { id, at, device: state.device, deleted: true } : record);
      await save({ ...state, records });
      await afterChange(save, '已删除账号。');
    });
  });

  function updateProvider() {
    const gist = byId('provider').value === 'gist';
    byId('gist-fields').hidden = !gist;
    syncForm.elements.token.required = gist;
    byId('provider-hint').textContent = gist
      ? '使用有 gist 权限的 GitHub 令牌和现有备份的密码。未填写 ID 时会查找或创建非公开 Gist。'
      : '登录同一 Edge 账户并开启扩展同步。其他设备需要输入相同的同步密码。';
  }
  byId('provider').addEventListener('change', updateProvider);
  syncForm.addEventListener('submit', async event => {
    event.preventDefault();
    const config = Object.fromEntries(new FormData(syncForm));
    try {
      if (config.provider === 'browser') {
        if (config.password.length < 12) throw Error('浏览器同步密码至少需要 12 个字符。');
        delete config.token;
        delete config.id;
      } else {
        config.token = config.token.trim();
        if (!config.token) throw Error('请输入 GitHub 令牌。');
        config.id = config.id.trim() ? gistId(config.id) : '';
        if (!await native.requestGistAccess()) throw Error('需要允许访问 GitHub API 才能同步 Gist。');
      }
      await run(async save => {
        if (state.sync) throw Error('请先停用当前同步方式。');
        keyCache.clear();
        await applySync(save, config, true);
        syncForm.reset();
        updateProvider();
        message(config.provider === 'browser' ? '已启用。跨设备传输由 Edge 处理。' : '已连接 GitHub Gist。');
      });
    } catch (error) { message(error.message, true); }
  });

  byId('sync-now').addEventListener('click', () => run(async save => {
    if (!state.sync) return;
    await applySync(save);
    message(state.sync.provider === 'browser' ? '已处理本机同步数据。跨设备传输由 Edge 处理。' : 'Gist 同步完成。');
  }));
  byId('disconnect').addEventListener('click', () => run(async save => {
    const gist = state.sync?.provider === 'gist';
    if (gist) await native.releaseGistAccess();
    await save({ ...state, sync: null });
    keyCache.clear();
    for (const key of Object.keys(gistCache)) delete gistCache[key];
    message('已停用本设备的同步，远端备份仍保留。');
  }));
  byId('export').addEventListener('click', async () => {
    const contents = formatAccountsTxt(orderedAccounts(state.records).map(({ account }) => account));
    try {
      await native.saveAccounts(contents, root);
      message('已请求保存 TXT 备份。');
    } catch {
      message('无法保存导出文件。', true);
    }
  });
  theme.addEventListener('change', () => {
    updateTheme();
    native.saveTheme(theme.value).catch(error => message(error.message, true));
  });
  systemTheme.addEventListener('change', updateTheme, { signal });
  window.addEventListener('storage', event => { if (isVaultChange(event)) refresh(); }, { signal });
  const stopTheme = native.onThemeChanged(value => {
    theme.value = value;
    updateTheme();
  });
  const stopBrowserSync = native.onBrowserSyncChanged(keys => {
    if (state?.sync?.provider !== 'browser' ||
        !keys.some(key => key.startsWith(syncPrefix) && !key.startsWith(syncPrefix + state.device))) return;
    clearTimeout(browserSyncTimer);
    browserSyncTimer = setTimeout(async function pull() {
      if (running) {
        browserSyncTimer = setTimeout(pull, 600);
        return;
      }
      await run(save => state.sync?.provider === 'browser' && applySync(save), { quiet: true });
    }, 600);
  });
  if (native.fullView) {
    document.body.classList.add('full');
    byId('expand').hidden = true;
  }
  updateTheme();
  native.readTheme().then(value => {
    if (signal.aborted) return;
    theme.value = value;
    updateTheme();
  }).catch(error => message(error.message, true));
  run(async save => {
    render();
    if (state.sync) await applySync(save);
  });
  const ticker = setInterval(tick, 250);

  return {
    copyCode,
    editRecord(id) { editAccount(orderedAccounts(state.records).find(record => record.id === id)); },
    dispose() {
      lifecycle.abort();
      stopTheme();
      stopBrowserSync();
      clearTimeout(browserSyncTimer);
      clearInterval(ticker);
      keyCache.clear();
      document.body.classList.remove('full');
      delete document.documentElement.dataset.theme;
    },
  };
}
