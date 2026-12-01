# Authenticator

Authenticator 是一款双重验证（2FA）应用，可以离线生成基于时间的一次性验证码（TOTP）。支持导入 Google Authenticator 迁移二维码、导出账号备份，以及通过 GitHub Gist 加密同步。

**[在线使用 Authenticator（GitHub Pages）](https://while-coder.github.io/Authenticator/)**

## 使用方式

| 版本 | 入口 |
| --- | --- |
| 网页版（PWA） | [打开网页版](https://while-coder.github.io/Authenticator/)。首次联网加载并缓存后，可离线打开。 |
| 桌面版 | [GitHub Releases](https://github.com/while-coder/Authenticator/releases) 提供 Windows x64 / ARM64 安装包、macOS 通用 DMG 和 Linux x64 AppImage。macOS 需要 12.3 或更新版本。 |
| Microsoft Edge 扩展 | 从工具栏查看和复制验证码。安装、调试和浏览器同步见[扩展文档](packages/extension/README.md)。 |

在支持 PWA 安装的浏览器中，可以从地址栏或浏览器菜单安装网页版。在 iPhone 上，用 Safari 打开在线地址，选择「分享 → 添加到主屏幕」。

## 添加和备份账号

- 打开「添加账号」，可以扫描标准设置二维码、选择图片、粘贴二维码截图、导入设置链接或手动输入密钥。支持单张和多张 Google Authenticator 迁移二维码。原生移动端使用系统相机，网页版扫码取决于浏览器和系统权限。
- TXT 文件使用 UTF-8 编码，每行写一个 `otpauth://` 或 `otpauth-migration://` 链接。多张迁移二维码对应的链接需放在同一个文件中。JSON 文件使用数组，每项可以是链接字符串，也可以是包含 `label` 和 Base32 `secret` 的对象，可选字段有 `issuer`、`algorithm`、`digits` 和 `period`。
- 导入会跳过重复账号，并显示匹配的账号名和服务名。从 Microsoft Authenticator 迁移普通 TOTP 账号时，可在对应服务重新绑定并导入新的设置码。微软推送、数字匹配和无密码登录仍在原登录流程中完成。

在「设置 → 导出账号」可保存 `authenticator.txt`。桌面版选择导出目录，遇到同名文件会询问是否覆盖。移动版使用系统保存对话框，网页版由浏览器下载。通过「添加账号 → 导入文件」可以恢复备份。导出的 TXT 包含明文密钥，请妥善保存。

## GitHub Gist 同步

账号加密保存在本机保险库。新建的保险库自动打开，已有本机密码的保险库继续用原密码解锁。需要跨设备同步时，可连接 GitHub Gist。

1. 打开「设置」，点击「Gist 同步」旁的「?」，按提示创建具有 Gist 读写权限的 GitHub 个人访问令牌（PAT）。
2. 输入 PAT 和至少 3 个字符的同步密码，点击「连接并同步」。应用会查找当前 GitHub 账号已有的非公开同步 Gist，找不到时创建一个。
3. 在其他设备使用同一 GitHub 账号的 PAT 和原同步密码连接。

保险库打开且应用在前台时，会在账号修改、恢复联网、返回窗口和每分钟定时同步。同步按最新修改或删除合并记录。Gist 中的 `authenticator` 文件使用由 PBKDF2-SHA256 派生的 AES-GCM 密钥加密，历史版本可能保留旧密文。PAT 和同步密码保存在本机加密保险库中。

## 本地开发

使用 Node.js 24，在仓库根目录安装依赖并启动开发服务器。

```sh
npm ci
npm run dev
```

打开 `http://127.0.0.1:1428`。运行 `npm test` 检查核心功能，运行 `npm run test:extension` 检查扩展。

验证 PWA 离线模式时，先构建，再打开预览服务器，联网加载页面后切换到离线状态。

```sh
npm run build
npm run preview
```

构建产物在根目录的 `dist/`，可以部署到 HTTPS 静态站点。

| 路径 | 内容 |
| --- | --- |
| `packages/core` | 共用的 Vue 3 界面、TOTP、保险库、导入导出和同步逻辑 |
| `packages/app` | PWA 和 Tauri 应用入口及平台适配 |
| `packages/extension` | Edge 扩展入口及浏览器适配 |

### 桌面构建与调试

按目标系统安装构建依赖，然后在对应系统运行 `npm run tauri -- build`。 [Tauri 构建依赖](https://v2.tauri.app/start/prerequisites/)

在 VS Code 的「运行和调试」中选择对应平台的 **Launch Authenticator** 配置并按 F5。调试任务会构建 Rust 程序并启动 Vite。若已手动运行开发服务器，先停止该进程以释放 1428 端口。

应用图标源文件为 `packages/icon/icon.png`。替换后运行 `npm run sync:icons` 更新 Tauri 和 PWA 图标。

桌面诊断日志为 `authenticator.log`，存放在以下目录。验证码密钥、GitHub PAT 和同步密码不写入日志。

| 系统 | 日志目录 |
| --- | --- |
| Windows | `%LOCALAPPDATA%/com.whilecode.authenticator/logs` |
| macOS | `~/Library/Logs/com.whilecode.authenticator` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/com.whilecode.authenticator/logs` |

## 发布与部署

拉取请求会触发 CI，运行核心测试、构建 PWA、打包 Edge 扩展并检查 Windows Rust 工程。Release 工作流在推送 `vX.Y.Z` 标签或手动运行时触发，从 [CHANGELOG.md](CHANGELOG.md) 对应版本读取发布说明。

1. 运行 `npm run release -- patch` 更新并同步版本文件，也可指定 `minor`、`major` 或 `X.Y.Z`。版本文件改动提交后，运行 `npm run release` 并按提示推送当前分支和标签。可加 `--dry-run` 预演。手动修改根目录 `package.json` 的版本后，运行 `npm run sync:versions` 同步其余版本文件。
2. 为桌面更新签名，在 Actions Secret `BUILD_SIGNING_JSON` 中配置 `TAURI_SIGNING_PRIVATE_KEY`，私钥有密码时也配置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。工作流也支持同名独立 Secret。公钥在 `packages/app/src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey` 中配置。
3. 发布时，桌面安装包、PWA ZIP 和 Edge 扩展 ZIP 会上传到 GitHub Release，PWA 构建产物同时推送到 `gh-pages` 分支。手动运行工作流时，若版本标签已存在，使用该标签指向的提交。

GitHub Pages 使用仓库 **Settings → Pages → Deploy from a branch**，选择 `gh-pages` 分支和 `/ (root)`。配置 Actions Secret `PAGES_DEPLOY_TOKEN` 后，发布工作流可用该令牌推送并触发 Pages 构建。细粒度令牌只需授权本仓库的 **Contents: Read and write**。未配置时，工作流会用 `GITHUB_TOKEN` 更新分支。

桌面构建成功后，工作流将 `latest.json` 上传到固定的 `updater` Release。桌面版在启动时检查更新，也可以在「设置 → 桌面设置」中手动检查。发现新版本后，由用户确认下载和安装。
