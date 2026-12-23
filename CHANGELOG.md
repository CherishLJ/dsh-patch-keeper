# Changelog

本文件记录 `dsh-patch-keeper` 的行为变化。版本号跟随 `package.json`；`skills/*/VERSION` 是各技能自己的部署版本闸。

## 3.0.1 — 2026-12-24

### 修复

- `ds-bot-allow-subagents`：适配 `ds-bot` 0.4.15 新增的 `toolStep` 过滤块（原锚点命中 2 处导致 conflict）；补丁引擎新增 `optional: true` edit 支持，按需补齐 `toolStep` 子代理放行且保持旧登记表 marker 唯一，测试覆盖 0.4.15 fixture。
- `ds-bot` 补丁上游验证与分支版本对齐：发布 `3.0.1` 并同步 `main`、`workbuddy-wsl-win-bridge`、`unify-v3`。

## 未发布（基于 v3.0.0，2026-12-17）

### 变更

- `daily-maintenance` 3.1.2：Windows 桌面已卸掉 ds-bot 和 patch-keeper。脚本不再做 ds-bot 预检、配置断言和 patch-keeper 自愈；更新列表里再出现这两个名字就记为 `skipped-retired`，不安装。补丁表本身没改，WSL 仍用现有补丁。

## 未发布（基于 v3.0.0，2026-12-15）

### 新增

- `ds-bot-consent-stable` 补丁：改 `ds-bot` 的 `evaluateConsent()`，让**已有**的同意记录直接判 `granted`，不再比较版本、`contentHash`、能力、入口、槽位。
  - 目的：DSH 升级（`app.asar` 换版）和插件更新都会改指纹，上游因此要求重新批准；批准过一次就不该再问。
  - 没有记录的目标仍是 `baseline`，首次使用时按上游原逻辑记基线。
  - kill-list、无法校验的文件树、超哈希体积上限，在上游 `evaluateConsent` 之前就决定，不受影响。
  - 替代了初版的「在 `enforceBundleGateAlignment` 里改写已存指纹再比较」实现；那段改写已从 `ds-bot` 的 `index.js` 撤掉。
- `skills/daily-maintenance`：随包发布每日维护技能（`SKILL.md` + `scripts/Invoke-DailyPluginMaintenance.ps1`）。`deploy-skill.js` 从「每平台一个技能」改成「每平台一个技能列表」，逐条按 VERSION 部署；win32 现部署 `restart-desktop` 与 `daily-maintenance`，linux 仍是 `restart-dsh-wsl`。

### 修复

- 开关关闭时还原已打上的补丁：`heal` 在 gate 关闭且磁盘仍是补丁版时执行 revert（之前会保留补丁，`status` 的结论也会误导）。dry-run 下报告 `would-revert`。
- `partsEdit` 调用中多余的第 5 个实参（PR #1）。
- `daily-maintenance`：重启交接改为 helper 等 25s 再调 `restart-desktop`（加自身 5s 延迟），主脚本只确认子进程存活（2s）就返回 `dispatched` —— 之前主脚本睡 12s、重启约 13s 后发生，只给汇报留 ~1s；同时去掉 Windows 上永远不执行的 WorkBuddy 兜底措辞。

## 3.0.0 — 2026-12-14

- 统一为 v3 静态补丁引擎：`PATCHES` 为唯一来源，无运行时 registry/seed/sync。
- 精确字符串替换 + 唯一 `find`/`marker` 判定，冲突不写盘；同目录临时文件 + rename 原子提交，失败回滚，断开 pnpm hardlink。
- Host 工具 `patch_keeper` 与 CLI（`status` / `apply` / `revert`，`--profile-dir` / `--dry-run` / `--refresh` / `--platform`）。
- 平台自动部署重启技能（VERSION 版本闸）。