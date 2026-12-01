# Authenticator 浏览器扩展

Microsoft Edge Manifest V3 扩展。弹窗包括 TOTP 账号列表、搜索、点击复制、倒计时和主题。可手动添加、编辑及删除账号，导入二维码图片、设置或迁移链接、TXT 或 JSON，也可导出与 Authenticator 应用互通的 TXT。

## 本地验证和打包

从仓库根目录运行。

```sh
npm ci
npm run test:extension
npm run package:extension
```

在 Edge 打开 `edge://extensions`，启用开发人员模式并加载解压缩扩展，选择 `packages/extension/dist`。商店 ZIP 和 300×300 图标位于 `store/generated`。扩展独立于桌面和移动应用发版，商店版本见 `public/manifest.json`。

## 同步行为

- 浏览器数据同步默认关闭。请在 Edge 登录同一账户并开启浏览器的扩展同步。每台设备在扩展内选择浏览器数据同步并输入同一个至少 12 字符的密码。打开弹窗时会拉取，编辑时会发送本机变更，设置中也可立即处理。实际跨设备传输时机由 Edge 决定。
- 浏览器同步仅写入按设备隔离的加密记录及加密元数据，密码通过 PBKDF2-SHA-256 派生 AES-GCM 密钥。账号冲突按记录版本合并，删除也会同步。浏览器存储有全局和单项配额，超限时本机账号仍会保存。
- GitHub Gist 同步使用与现有 Authenticator 应用相同的非公开 Gist 备份格式。每台设备可选择其中一种同步方式。在此设备停用同步会保留本机账号和远端备份。

## Edge 商店

使用 Microsoft Partner Center 的 Edge 工作区新建扩展。上传 ZIP，填写商店说明和审核测试说明，并上传生成的图标。将 `store/privacy.html` 部署到公开可访问的 HTTPS 地址后，在隐私页填入该地址。[Microsoft Edge 官方提交流程](https://learn.microsoft.com/zh-cn/microsoft-edge/extensions/publish/publish-extension)。
