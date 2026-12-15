# dsh-patch-keeper

一个 DSH 插件，集中维护本 profile 对第三方插件的少量、精确、可还原的本地源码补丁。

## 设计边界

- 补丁定义是源码中的静态 `PATCHES`，没有运行时 registry/seed/sync。
- 只做精确字符串替换；每个 edit 必须有唯一 `find`/`replace` 判定锚点和唯一 `marker` 判定已应用状态；冲突一律不写。
- 写入先在同目录预写唯一临时文件，再 rename 提交；提交失败会用预先保存的原始字节和权限恢复，避免半写，同时断开 pnpm hardlink，不留共享备份。
- Host 只注册一个工具 `patch_keeper`（`status` / `apply` / `revert` / `report`）；`status` 同时报告 Agent Teams 状态。`report` 是只读核对。
- CLI 同时支持 `status` / `apply` / `revert`，以及 `--profile-dir` / `--dry-run` / `--refresh`。`--platform` 仅用于测试和跨平台维护，常规使用不必传。
- `status` 默认使用缓存；只有 `refresh: true` 或 `--refresh` 才可能联网检查上游 npm 包。

## 默认开关

| 开关 | 默认 | 含义 |
| --- | --- | --- |
| `dsBotSubagents` | `true` | 允许 `bot.allowSubagents: true` 放行 delegation 工具 |
| `dsBotManualCompact` | `true` | 包含 parts.js 手动 compact 与 agent-commands.js 命令闸门两个补丁 |
| `dsBotCheckpointFallback` | `true` | checkpoint 摘要可回退到 Bot 当前模型；设为 false 时撤掉已经打上的补丁 |

## WorkBuddy

`workbuddy-remote-bridge-build` 仅在 Linux 且 profile 的 `workbuddy.autoStart === false` 时应用。

## 只读核对

`report` 和 `patch_keeper(action: report)` 输出一份只读快照：profile 的 `dsh.profile.bundles`、依赖及实际安装版本、每条静态补丁的 `gate` 与磁盘 `state`、`.dsh-patch-keeper-state.json` 摘要、以及 ds-bot 的 consent 记录条数。不写任何文件。

```bash
node bin/patch-keeper.mjs report --profile-dir /path/to/profile
```

## 命令行

```bash
node bin/patch-keeper.mjs status --profile-dir /path/to/profile
node bin/patch-keeper.mjs report --profile-dir /path/to/profile
node bin/patch-keeper.mjs apply --profile-dir /path/to/profile
node bin/patch-keeper.mjs revert --id ds-bot-allow-subagents --profile-dir /path/to/profile
```

## 测试

```bash
node --test test/*.test.js
```
