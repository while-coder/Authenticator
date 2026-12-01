# Authenticator 浏览器扩展

Microsoft Edge Manifest V3 扩展。工具栏弹窗和应用共用同一界面，支持 TOTP 账号列表、搜索、点击复制、倒计时和主题。可手动添加、编辑及删除账号，导入二维码图片、设置或迁移链接、TXT 或 JSON，也可导出与 Authenticator 应用互通的 TXT。

## 本地验证和打包

从仓库根目录运行。

```sh
npm ci
npm run test:extension
npm run package:extension
```

在 Edge 打开 `edge://extensions`，启用开发人员模式并加载解压缩扩展，选择 `packages/extension/dist`。商店 ZIP 和 300×300 图标位于 `store/generated`。扩展独立于桌面和移动应用发版，商店版本见 `public/manifest.json`。

`npm run package:extension` 同时生成可在 Edge 本地加载的 `dist` 目录和用于上传 Edge 商店的 ZIP。

## VS Code 调试

在仓库根目录打开 VS Code，选择「运行和调试」中的 **Launch Authenticator · Edge Extension**，按 F5。VS Code 会构建带源码映射的 `dist-debug`，在独立的 Edge 调试配置中加载扩展，然后打开扩展的完整页面。可直接在 `packages/core` 的 Vue 组件或 `packages/extension/src` 中设置断点。修改后重新启动调试会话即可重新构建。

## 同步行为

- 浏览器数据同步默认关闭。请在 Edge 登录同一账户并开启浏览器的扩展同步。在每台设备的扩展里启用浏览器数据同步，无需设置同步密码。已有密码版备份时，先更新并打开一台启用了旧版同步的设备，扩展会使用本机保存的旧密码迁移。打开弹窗时会拉取，编辑时会发送本机变更，设置中也可立即处理。实际跨设备传输时机由 Edge 决定。
- 扩展按设备生成 AES-GCM 密钥。密文和解密密钥一起交由 Edge 存储和同步，访问保护依赖 Edge 账户和浏览器配置文件。账号冲突按记录版本合并，删除也会同步。浏览器存储有全局和单项配额，超限时本机账号仍会保存。
- GitHub Gist 同步使用与现有 Authenticator 应用相同的非公开 Gist 备份格式。每台设备可选择其中一种同步方式。在此设备停用同步会保留本机账号和远端备份。

## Edge 商店

使用 Microsoft Partner Center 的 Edge 工作区新建扩展。上传 ZIP，填写商店说明和审核测试说明，并上传生成的图标。将 `store/privacy.html` 部署到公开可访问的 HTTPS 地址后，在隐私页填入该地址。[Microsoft Edge 官方提交流程](https://learn.microsoft.com/zh-cn/microsoft-edge/extensions/publish/publish-extension)。
