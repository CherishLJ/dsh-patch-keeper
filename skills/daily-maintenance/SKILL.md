# daily-maintenance

每日插件维护：更新可更新插件、重放 ds-bot 本地补丁、按需重启桌面客户端。

## 用法

```powershell
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass `
  -File "$env:USERPROFILE\.agents\skills\daily-maintenance\scripts\Invoke-DailyPluginMaintenance.ps1"
```

参数：`-DryRun` 只报告不写盘；`-NoRestart` 明确不重启；`-ForceRestart` 显式要求重启。

## 它做什么

1. 备份 profile 的关键清单到 `.manual-update-backups/`
2. 市场 API 需要浏览器登录会话，脚本调用一律 401 → 直接跳过，改走 registry 通道
3. registry 通道：逐个比对 profile 依赖与 npm 上的最新版，用应用自带的 pnpm 安装
4. 调用 `@local/dsh-patch-keeper` 的 CLI 重放 ds-bot 本地补丁，冲突时失败关闭
5. 只在确实需要时重启桌面客户端（分离工作者，不占调用方进程树）

## 输出

- 日志：`~/.dsh/logs/daily-plugin-maintenance/daily-<stamp>.log`
- 状态：同目录 `daily-<stamp>.state.json`

## 注意

- 不要并发运行两份：它们会同时写 profile 的 package.json。
- 跑之前宿主最好处于空闲；重启由脚本自己按需触发。