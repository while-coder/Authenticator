<script setup>
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue';
import { useNative } from '../platform/native.js';
import { setupView } from './vault-view.js';
import UiIcon from './UiIcon.vue';
import TotpFields from './TotpFields.vue';

const native = useNative();
const root = useTemplateRef('root');
const visibleCards = shallowRef([]);
const reorderable = computed(() => visibleCards.value.length > 1);
let controller;
onMounted(() => { controller = setupView(root.value, native, visibleCards); });
onBeforeUnmount(() => controller?.dispose());
</script>

<template>
  <div ref="root" :class="{ 'vault-popup': native.compact }">
    <header class="top">
      <div class="shell top-inner">
        <div class="brand">
          <img :src="native.iconUrl" width="36" height="36" alt="">
          <div class="brand-copy">
            <h1>{{ native.kind === 'tauri' ? '验证码' : 'Authenticator' }}</h1>
            <p id="account-count" hidden></p>
          </div>
        </div>
        <div id="search-wrap" class="search" hidden><span data-icon="search"><UiIcon name="search" /></span><input id="search" type="search" aria-label="搜索账号或服务" placeholder="搜索账号或服务"></div>
        <div class="top-actions">
          <div id="sync-strip" class="status-strip" hidden>
            <span id="sync-status" role="status"></span>
            <button id="sync-now" class="icon" data-icon="sync" aria-label="立即同步" aria-describedby="sync-status" title="立即同步" hidden><UiIcon name="sync" /></button>
          </div>
          <button v-if="native.compact" id="expand" class="icon" type="button" aria-label="在新标签页打开" title="在新标签页打开"><UiIcon name="expand" /></button>
          <button id="lock" class="icon" aria-label="锁定" title="锁定" hidden><UiIcon name="lock" /></button>
          <button id="settings" class="icon" data-icon="settings" aria-label="设置" title="设置" aria-haspopup="dialog" hidden><UiIcon name="settings" /></button>
          <button id="add" class="primary" aria-label="添加账号" title="添加账号" hidden><UiIcon name="plus" /><span class="add-label">添加账号</span></button>
        </div>
      </div>
    </header>
    <main class="shell">
      <section id="locked" class="unlock" hidden>
        <div class="unlock-panel">
          <div class="emblem" data-icon="shield"><UiIcon name="shield" /></div>
          <h1 id="unlock-title">解锁保险库</h1>
          <p id="unlock-copy"></p>
          <form id="unlock-form">
            <div id="password-wrap" class="field">
              <label for="password">本机保险库密码</label>
              <input id="password" name="password" type="password" autocomplete="current-password" maxlength="256">
            </div>
            <p id="unlock-error" class="error" role="alert"></p>
            <button id="unlock-submit" class="primary" type="submit">解锁</button>
          </form>
        </div>
      </section>
      <section id="workspace" aria-label="验证码" hidden>
        <div id="cards" class="cards" :data-reorderable="reorderable ? '' : undefined">
          <article v-for="card in visibleCards" :key="card.record.id" class="card" :data-id="card.record.id"
            :tabindex="reorderable ? 0 : undefined" :aria-keyshortcuts="reorderable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined"
            :aria-label="card.record.account.issuer ? card.record.account.issuer + ' · ' + card.record.account.label : card.record.account.label">
            <header>
              <div class="card-identity">
                <h2 :title="card.record.account.issuer || card.record.account.label">{{ card.record.account.issuer || card.record.account.label }}</h2>
                <p v-if="card.record.account.issuer" :title="card.record.account.label">{{ card.record.account.label }}</p>
              </div>
              <div class="card-actions">
                <button class="icon card-rename" :title="'编辑 ' + card.record.account.label" :aria-label="'编辑 ' + card.record.account.label" @click="controller.renameAccount(card.record)"><UiIcon name="edit" /></button>
                <button class="icon card-remove" :title="'删除 ' + card.record.account.label" :aria-label="'删除 ' + card.record.account.label" @click="controller.deleteAccount(card.record)"><UiIcon name="trash" /></button>
              </div>
            </header>
            <button class="code" :aria-label="'复制 ' + card.record.account.label + ' 的验证码'" @click="controller.copyCode(card, $event)">
              <span class="code-value">{{ card.display }}</span><span><UiIcon name="copy" /></span>
            </button>
            <div class="card-foot"><progress :max="card.record.account.period" :value="card.remaining" aria-label="验证码剩余时间"></progress><span>{{ Math.ceil(card.remaining) }} 秒</span></div>
          </article>
        </div>
        <div id="empty" class="empty">
          <div class="emblem" data-icon="scan"><UiIcon name="scan" /></div>
          <h2 id="empty-title">添加你的第一个账号</h2>
          <p id="empty-copy">扫描网站提供的设置二维码，或导入 Google Authenticator 迁移码。</p>
        </div>
      </section>
    </main>
    <dialog id="import-dialog" aria-labelledby="import-title">
      <header class="dialog-head"><h2 id="import-title">添加账号</h2><button class="icon" aria-label="关闭" data-close data-icon="close" autofocus><UiIcon name="close" /></button></header>
      <div id="import-methods" class="import-methods" role="tablist" aria-label="添加方式">
        <button id="import-tab-qr" type="button" role="tab" aria-controls="import-panel-qr" aria-selected="true">二维码</button>
        <button id="import-tab-transfer" type="button" role="tab" aria-controls="import-panel-transfer" aria-selected="false" tabindex="-1">文件与链接</button>
        <button id="import-tab-manual" type="button" role="tab" aria-controls="import-panel-manual" aria-selected="false" tabindex="-1">手动输入</button>
      </div>
      <div id="import-body" class="dialog-body import-body">
        <div id="import-panel-qr" class="import-panel" role="tabpanel" aria-labelledby="import-tab-qr">
          <button id="camera" class="import-tile import-scan" type="button" aria-labelledby="camera-label" aria-describedby="camera-hint">
            <span class="import-tile-icon"><UiIcon name="scan" /></span>
            <span class="import-tile-copy">
              <strong id="camera-label">扫描二维码</strong>
              <span id="camera-hint">使用相机扫描设置码或迁移码</span>
            </span>
          </button>
          <video id="video" muted playsinline hidden></video>
          <div class="import-options">
            <button id="choose-image" type="button"><UiIcon name="image" />选择图片</button>
            <button id="paste-image" type="button" hidden><UiIcon name="clipboard" /><span id="paste-image-label">粘贴截图</span></button>
          </div>
          <input id="images" type="file" accept="image/*" multiple hidden>
        </div>
        <div id="import-panel-transfer" class="import-panel" role="tabpanel" aria-labelledby="import-tab-transfer" hidden>
          <button id="choose-file" class="import-tile" type="button" aria-labelledby="file-label" aria-describedby="file-hint">
            <span class="import-tile-icon"><UiIcon name="file" /></span>
            <span class="import-tile-copy">
              <strong id="file-label">选择文件</strong>
              <span id="file-hint">支持 TXT 和 JSON 备份</span>
            </span>
          </button>
          <input id="import-file" type="file" accept=".txt,.json,text/plain,application/json" hidden>
          <form id="uri-form" class="field">
            <label for="uri">设置或迁移链接</label>
            <textarea id="uri" name="uri" rows="3" placeholder="otpauth://…" required autocomplete="off" spellcheck="false" maxlength="65536"></textarea>
            <div class="dialog-actions"><button type="submit" class="primary">导入链接</button></div>
          </form>
        </div>
        <div id="import-panel-manual" class="import-panel" role="tabpanel" aria-labelledby="import-tab-manual" hidden>
          <form id="manual-form">
            <div class="field"><label for="label">账号名</label><input id="label" name="label" required maxlength="200"></div>
            <div class="field"><label for="issuer">服务名 <span class="optional">选填</span></label><input id="issuer" name="issuer" maxlength="200"></div>
            <div class="field full-width"><label for="secret">Base32 密钥</label><input id="secret" name="secret" type="password" required autocomplete="off" spellcheck="false" maxlength="1024"></div>
            <TotpFields />
            <div class="dialog-actions full-width"><button type="submit" class="primary">添加账号</button></div>
          </form>
        </div>
      </div>
      <p id="import-status" role="status" class="form-status"></p>
    </dialog>
    <dialog id="settings-dialog" aria-labelledby="settings-title">
      <header class="dialog-head"><h2 id="settings-title">设置</h2><button class="icon" aria-label="关闭" data-close data-icon="close" autofocus><UiIcon name="close" /></button></header>
      <div class="dialog-body">
        <section class="settings-section" aria-labelledby="theme-title">
          <h2 id="theme-title">外观</h2>
          <label class="theme-field">主题
            <select id="theme"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select>
          </label>
        </section>
        <section class="settings-section" aria-labelledby="export-title">
          <h2 id="export-title">导出账号</h2>
          <p id="export-hint">TXT 文件可重新导入 Authenticator。文件包含未加密的验证码密钥，请妥善保存。</p>
          <div class="dialog-actions"><button id="export-accounts" aria-describedby="export-hint" disabled><span data-icon="download"><UiIcon name="download" /></span>导出 TXT</button></div>
          <p id="export-feedback" role="status" class="form-status"></p>
        </section>
        <section class="settings-section" aria-labelledby="sync-title">
          <div class="settings-heading">
            <h2 id="sync-title">账号同步</h2>
            <button id="gist-help" class="help-button" type="button" aria-label="如何申请 Gist" title="如何申请 Gist" aria-haspopup="dialog"><span aria-hidden="true">?</span></button>
          </div>
          <div id="linked" hidden>
            <div class="connection"><span data-icon="sync"><UiIcon name="sync" /></span><strong>已连接</strong><a id="gist-link" target="_blank" rel="noopener noreferrer">查看 Gist</a></div>
            <p id="connected-hint"></p>
            <div class="dialog-actions"><button id="disconnect" class="danger">断开同步</button><button id="dialog-sync" class="primary">立即同步</button></div>
          </div>
          <form id="sync-form">
            <div class="field" :hidden="!native.browserStorage">
              <label for="provider">同步方式</label>
              <select id="provider" name="provider">
                <option v-if="native.browserStorage" value="browser">浏览器数据同步</option>
                <option value="gist">GitHub Gist</option>
              </select>
            </div>
            <p id="provider-hint"></p>
            <div id="gist-fields" hidden>
              <div class="field">
                <label for="token">GitHub PAT</label><input id="token" name="token" type="password" autocomplete="off" maxlength="512" placeholder="需具备 Gist 读写权限">
              </div>
              <div class="field">
                <label for="sync-password">同步密码</label><input id="sync-password" name="syncPassword" type="password" minlength="3" maxlength="256" autocomplete="off" aria-describedby="sync-hint">
                <p id="sync-hint" class="hint">至少 3 个字符。同一 Gist 的所有设备使用同一个同步密码。</p>
              </div>
            </div>
            <div class="dialog-actions"><button type="submit" class="primary">启用同步</button></div>
          </form>
          <p id="sync-feedback" role="status" class="form-status"></p>
        </section>
        <section id="desktop-settings" class="settings-section" aria-labelledby="desktop-title" hidden>
          <h2 id="desktop-title">桌面设置</h2>
          <p id="app-version" class="hint"></p>
          <div class="dialog-actions">
            <button id="check-update" disabled>检查更新</button>
            <button id="install-update" class="primary" hidden>下载并安装</button>
            <button id="open-devtools" type="button">打开调试面板</button>
          </div>
          <p id="update-status" role="status" class="form-status"></p>
        </section>
      </div>
    </dialog>
    <dialog id="gist-help-dialog" aria-labelledby="gist-help-title">
      <header class="dialog-head"><h2 id="gist-help-title">如何申请 Gist</h2><button class="icon" aria-label="关闭" data-close data-icon="close" autofocus><UiIcon name="close" /></button></header>
      <div class="dialog-body">
        <p>Authenticator 会自动查找或创建非公开 Gist。先在 GitHub 创建一个个人访问令牌（PAT）来授权读写。</p>
        <ol>
          <li>登录 GitHub，在 Tokens (classic) 中创建令牌并勾选 <code>gist</code>。如果使用 Fine-grained token，将账号的 <strong>Gists</strong> 权限设为 <strong>Read and write</strong>。</li>
          <li>生成后立即复制令牌，回到这里填写 GitHub PAT 和同步密码，再点「启用同步」。</li>
        </ol>
        <p><a href="https://github.com/settings/tokens/new?scopes=gist&amp;description=Authenticator" target="_blank" rel="noopener noreferrer">打开 GitHub 令牌设置</a></p>
      </div>
    </dialog>
    <dialog id="rename-dialog" aria-labelledby="rename-title">
      <header class="dialog-head"><h2 id="rename-title">编辑账号</h2><button class="icon" aria-label="关闭" data-close data-icon="close"><UiIcon name="close" /></button></header>
      <div class="dialog-body">
        <form id="rename-form">
          <div class="field"><label for="rename-label">账号名</label><input id="rename-label" name="label" required maxlength="200" autofocus></div>
          <div class="field"><label for="rename-issuer">服务名</label><input id="rename-issuer" name="issuer" maxlength="200"></div>
                    <div class="field"><label for="rename-secret">Base32 密钥</label><input id="rename-secret" name="secret" type="password" maxlength="1024" autocomplete="off" placeholder="留空以保留当前密钥"></div>
          <TotpFields />
          <p id="rename-feedback" role="status" class="form-status"></p>
          <div class="dialog-actions"><button type="button" data-close>取消</button><button type="submit" class="primary">保存账号</button></div>
        </form>
      </div>
    </dialog>
    <dialog id="delete-dialog" aria-labelledby="delete-title" aria-describedby="delete-copy">
      <header class="dialog-head"><h2 id="delete-title">删除账号</h2><button class="icon" aria-label="关闭" data-close data-icon="close"><UiIcon name="close" /></button></header>
      <div class="dialog-body">
        <p id="delete-copy"></p>
        <div class="dialog-actions"><button data-close autofocus>取消</button><button id="delete-confirm" class="danger solid">删除账号</button></div>
      </div>
    </dialog>
    <p id="toast" role="status" class="toast" hidden></p>
  </div>
</template>
