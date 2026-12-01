<script setup>
import { onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue';
import { useNative } from '../platform/native.js';
import { setupView } from './popup-view.js';

const native = useNative();
const root = useTemplateRef('root');
const visibleCards = shallowRef([]);
let controller;
onMounted(() => { controller = setupView(root.value, native, visibleCards); });
onBeforeUnmount(() => controller?.dispose());
</script>

<template>
  <div ref="root">
    <div class="shell">
      <header class="top">
        <button id="back" class="icon" type="button" aria-label="返回账号列表" title="返回账号列表" hidden>‹</button>
        <img :src="native.iconUrl" width="36" height="36" alt="">
        <div class="brand"><strong>Authenticator</strong><span>身份验证器</span></div>
        <button id="expand" class="icon" type="button" aria-label="在新标签页打开" title="在新标签页打开">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 5h6v6M19 5l-8 8M11 5H5v14h14v-6"/></svg>
        </button>
        <button id="settings" class="icon" type="button" aria-label="设置" title="设置">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 17h16M9 4v6m6 4v6"/></svg>
        </button>
      </header>
      <main>
        <section id="home" aria-labelledby="accounts-title">
          <div class="section-head">
            <h1 id="accounts-title">验证码</h1>
            <button id="add" class="primary" type="button">＋ 添加账号</button>
          </div>
          <input id="search" type="search" aria-label="搜索账号" placeholder="搜索服务或账号" hidden>
          <div id="accounts" class="accounts">
          <article v-for="card in visibleCards" :key="card.id" class="card" :data-id="card.id">
            <div class="account-info"><strong class="issuer">{{ card.account.issuer || card.account.label }}</strong><span class="label" :hidden="!card.account.issuer">{{ card.account.label }}</span></div>
            <button class="code" type="button" :aria-label="'复制 ' + (card.account.issuer || card.account.label) + ' 验证码 ' + card.code" @click="controller.copyCode(card)">
              <span class="digits">{{ card.display }}</span><span class="copy-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 5V4H4v12h1"/></svg></span>
            </button>
            <div class="timing"><progress :max="card.account.period" :value="card.remaining" :aria-label="(card.account.issuer || card.account.label) + ' 验证码剩余时间'"></progress><span class="seconds">{{ Math.ceil(card.remaining) }} 秒</span></div>
            <button class="edit icon" type="button" :aria-label="'编辑 ' + (card.account.issuer || card.account.label)" @click="controller.editRecord(card.id)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 15 9.8-9.8a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Zm8-8 3 3"/></svg></button>
          </article>
        </div>
          <div id="empty" class="empty" hidden>
            <strong>还没有账号</strong>
            <p>添加设置密钥或导入二维码，随时查看验证码。</p>
          </div>
          <div id="no-results" class="empty" hidden>未找到匹配的账号。</div>
        </section>
        <section id="editor" aria-labelledby="editor-title" hidden>
          <h1 id="editor-title">添加账号</h1>
          <div id="editor-tabs" class="tabs">
            <button id="show-import" type="button" aria-pressed="true">导入</button>
            <button id="show-manual" type="button" aria-pressed="false">手动输入</button>
          </div>
          <form id="import-form">
            <label>设置链接或备份文本<textarea name="source" rows="4" placeholder="otpauth://totp/…"></textarea></label>
            <button class="primary" type="submit">导入文本</button>
            <label class="file-control">选择二维码、TXT 或 JSON 文件<input id="import-files" type="file" accept="image/*,.txt,.json" multiple></label>
          </form>
          <form id="manual-form" hidden>
            <label>账号<input name="label" required maxlength="200" placeholder="例如 name@example.com"></label>
            <label>服务<input name="issuer" maxlength="200" placeholder="例如 GitHub"></label>
            <label>设置密钥<input name="secret" type="password" required maxlength="2048" autocomplete="off" spellcheck="false" placeholder="Base32 密钥"></label>
            <details id="advanced">
              <summary>高级参数</summary>
              <div class="advanced">
                <label>算法<select name="algorithm"><option>SHA1</option><option>SHA256</option><option>SHA512</option></select></label>
                <label>位数<select name="digits"><option>6</option><option>7</option><option>8</option></select></label>
                <label>周期（秒）<input name="period" type="number" required min="1" max="3600" value="30"></label>
              </div>
            </details>
            <div class="row">
              <button class="primary" type="submit">保存</button>
              <button id="delete" type="button" class="danger" hidden>删除账号</button>
            </div>
          </form>
        </section>
        <section id="preferences" aria-labelledby="settings-title" hidden>
          <h1 id="settings-title">设置</h1>
          <div class="panel">
            <label class="setting-line">主题<select id="theme"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label>
          </div>
          <div class="panel">
            <h2>账号同步</h2>
            <div id="connected" hidden>
              <p id="sync-description"></p>
              <div class="row">
                <button class="primary" id="sync-now" type="button">立即同步</button>
                <button id="disconnect" type="button">在此设备停用</button>
              </div>
            </div>
            <form id="sync-form">
              <label>同步方式<select name="provider" id="provider"><option value="browser">浏览器数据同步</option><option value="gist">GitHub Gist</option></select></label>
              <p id="provider-hint">登录同一 Edge 账户并开启扩展同步。其他设备需要输入相同的同步密码。</p>
              <div id="gist-fields" hidden>
                <label>GitHub 令牌<input name="token" type="password" autocomplete="off" spellcheck="false"></label>
                <label>Gist ID 或链接（可选）<input name="id" autocomplete="off" spellcheck="false"></label>
              </div>
              <label>同步密码<input name="password" type="password" required autocomplete="off"></label>
              <button class="primary" type="submit">启用同步</button>
            </form>
          </div>
          <div class="panel">
            <h2>备份</h2>
            <p>TXT 文件包含可重新导入的设置密钥，请妥善保存。</p>
            <button id="export" type="button">导出 TXT</button>
          </div>
        </section>
      </main>
      <footer><span id="status" role="status"></span><span id="sync-label"></span></footer>
    </div>
  </div>
</template>

<style src="./popup.css"></style>
