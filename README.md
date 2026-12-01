# Authenticator

用 JavaScript 和 Web Crypto 离线生成 TOTP。支持标准设置二维码、Google Authenticator 单张与多张迁移码、图片、设置链接和手动输入。

## 项目结构

- `packages/core` 是两端共用的 Vue 3 workspace 包，包含应用和扩展共用的 Vue 页面、响应式样式、TOTP、保险库、导入导出和同步逻辑。
- `packages/app` 启动 Tauri 或 PWA，`packages/extension` 启动浏览器扩展。两者通过 `@authenticator/core/mount` 挂载同一个 Vue 页面并注入各自的 native 适配器。
- core 的 `NativeWeb` 提供剪贴板、相机、文件下载和 PWA 安装能力。Tauri 适配器实现原生扫码、文件保存和更新，扩展适配器提供标签页、权限和浏览器同步存储。

## 本地运行

```sh
npm ci
npm test
npm run dev
```

打开 `http://127.0.0.1:1428`。要测试 PWA 的离线模式，运行 `npm run build` 和 `npm run preview`。上线时把 `dist/` 部署到 HTTPS 静态站点。PWA 安装入口由浏览器提供，iPhone 可用 Safari 的「添加到主屏幕」。

## 原生应用

应用逻辑和界面共用同一套 JavaScript。Tauri 提供 Windows、macOS、Linux、Android 和 iOS 外壳。先安装对应平台的 [Tauri 构建依赖](https://v2.tauri.app/start/prerequisites/)。
原生 Apple 构建以 macOS 12.3 和 iOS 15.4 为运行版本下限，以支持 WebView 的对话框和加密 API。

| 目标 | 构建方式 |
| --- | --- |
| Windows、macOS、Linux | 在对应系统运行 `npm run tauri -- build` |
| Android | 设置 Android SDK、NDK 和 JDK，运行 `npm run tauri -- android init`，生成图标后运行 `npm run tauri -- android build --apk` |
| iOS | 在 macOS 安装 Xcode，运行 `npm run tauri -- ios init`，生成图标并配置 Apple 签名，然后运行 `npm run tauri -- ios build` |

应用位于 `packages/app/`，源图标位于 `packages/icon/icon.png`。替换源图标后，在仓库根目录运行 `npm run sync:icons`，同时刷新 Tauri 和 PWA 图标。初始化移动端工程后运行同一命令，更新已生成工程内的图标。

用 VS Code 打开仓库根目录，在「运行和调试」中选择对应平台的 `Launch Authenticator` 配置并按 F5。调试任务会构建 Rust 程序，再等待 Vite 在 `127.0.0.1:1428` 就绪。如果已手动运行开发服务器，请先结束该终端任务，以便 VS Code 启动自己的 Vite 任务。

原生移动端使用系统相机扫描。桌面和 PWA 可以选择图片，或在浏览器和系统允许时使用相机。

原生版将诊断事件写入系统应用日志目录中的 `authenticator.log`，不记录验证码密钥、GitHub PAT 或同步密码。桌面端路径为 Windows 的 `%LOCALAPPDATA%/com.whilecode.authenticator/logs`、macOS 的 `~/Library/Logs/com.whilecode.authenticator`、Linux 的 `${XDG_DATA_HOME:-~/.local/share}/com.whilecode.authenticator/logs`。

在「添加账号」中可以导入 UTF-8 文件或粘贴二维码截图。桌面版也支持粘贴从文件管理器复制的二维码图片、TXT 和 JSON 文件。重复账号会跳过，并显示匹配的账号名和服务名。

- TXT 每行一个 `otpauth://` 设置链接或 `otpauth-migration://` 链接。多张 Google 迁移码的链接需放在同一个文件中。
- JSON 使用数组，每项可为上述链接字符串，或含 `label` 和 Base32 `secret` 的 TOTP 账号对象。可选字段为 `issuer`、`algorithm`、`digits` 和 `period`。

在「设置 → 导出账号」导出 `authenticator.txt`。桌面版先选择导出目录，所选目录已有同名文件时会询问是否覆盖。移动版通过系统保存对话框保存，网页版由浏览器下载。文件每行一个 TOTP 设置链接，可用「添加账号 → 导入文件」恢复账号。导出的验证码密钥未加密，请妥善保存文件。

## Gist 自动同步

新建本机保险库会自动打开，验证码使用保存在本机应用存储中的密钥加密。已有本机密码的保险库继续使用原密码解锁。

1. 打开「设置」，点击「Gist 同步」旁的「?」，创建具有 Gist 读写权限的 GitHub PAT。
2. 输入 GitHub PAT 和至少 3 个字符的同步密码，点击「连接并同步」。Authenticator 会自动查找该账号已有的非公开同步 Gist，找不到时自动创建。
3. 在其他设备上使用同一 GitHub 账号的 PAT 和原同步密码连接。

保险库打开且应用在前台时，会在修改、恢复联网、返回窗口和每分钟自动同步。Gist 只保存一个名为 `authenticator` 的加密文件。设备下载后按最新修改或删除与本机记录合并并保存，再按需加密上传。删除记录会继续同步，历史 Gist 版本仍可能包含旧密文。云端备份使用 PBKDF2-SHA256 派生的 AES-GCM 密钥。GitHub PAT 和同步密码保存在本机加密保险库内。

Microsoft Authenticator 中的普通 TOTP 账号可以在对应网站重新绑定，并导入新的设置码。微软推送、数字匹配和无密码登录仍由相应的登录流程处理。

## GitHub Actions 发布

CI 在 PR 事件上运行前端测试、构建 Web/PWA，并检查 Windows Rust 工程。发布工作流读取 `CHANGELOG.md` 中 `## X.Y.Z` 下的说明，重建对应标签的正式 Release，再上传 Windows x64 和 ARM64 NSIS 安装包、macOS 通用 DMG、Linux x64 AppImage、Android 签名 APK 和 AAB、iOS arm64 未签名 IPA，以及 PWA 和 Edge 扩展 ZIP。iOS IPA 需要重新签名才能安装到设备。

PWA 部署和 Edge 扩展打包与桌面构建并行。桌面构建成功后构建 Android 和 iOS，随后由共享工作流整理桌面附件名称，并把 `latest.json` 上传到固定的 `updater` Release。

用 `npm run release -- patch` 查看目标版本，按回车后更新并同步版本文件，也可指定 `minor`、`major` 或 `X.Y.Z`。省略参数时使用当前根版本。版本文件有改动时，提交后再运行 `npm run release`。新标签按回车确认推送，已有标签输入 `y` 确认替换。发布命令同时推送当前分支和版本标签，由标签触发 Release。加 `--dry-run` 可以预演操作。

版本以根目录的 `package.json` 为准，Tauri 打包直接读取该版本。如果手动修改了根版本，运行 `npm run sync:versions` 将版本同步到工作区包、浏览器扩展清单、Cargo 清单和两个锁文件。加 `--dry-run` 可以预览改动。

1. 更新公钥位于 `packages/app/src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`，当前与 wmdebugger 和 sbox 共用。
2. 在仓库的 Actions Secret `BUILD_SIGNING_JSON` 中设置与公钥配对的 `TAURI_SIGNING_PRIVATE_KEY`。私钥有密码时也设置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。缺省时沿用同名的独立 Secret。
3. Android 签名需要 `ANDROID_KEYSTORE_BASE64`（Base64 编码的密钥库）、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS` 和 `ANDROID_KEY_PASSWORD`。可放入 `BUILD_SIGNING_JSON` 或配置同名的独立 Secret。
4. 首次发布创建 `gh-pages` 分支后，在仓库 **Settings → Pages** 选择 **Deploy from a branch**，分支设为 `gh-pages`，目录设为 `/ (root)`。
5. 推送匹配根版本的 `vX.Y.Z` 标签，或手动运行 Release 工作流。若当前版本的标签已经存在，工作流必须从该标签指向的提交运行。

桌面版启动时会检查 `updater` Release 中的更新清单，也可在「设置 → 桌面设置」手动检查。发现新版本后，由用户确认下载和安装。

## 浏览器扩展

Microsoft Edge 扩展支持工具栏查看和复制验证码，以及加密的浏览器数据同步。安装与打包方式见 [浏览器扩展](packages/extension/README.md)。
