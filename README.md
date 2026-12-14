# dsh-patch-keeper

一个 DSH 插件，集中维护本 profile 对第三方插件的少量、精确、可还原的本地源码补丁。

## 设计边界

- 补丁定义是源码中的静态 `PATCHES`，没有运行时 registry/seed/sync。
- 只做精确字符串替换；每个 edit 必须有唯一 `find`/`replace` 判定锚点和唯一 `marker` 判定已应用状态；冲突一律不写。
- 写入使用同目录唯一临时文件 + unlink + rename，断开 pnpm hardlink，不留共享备份。
- Host 只注册一个工具 `patch_keeper`（`status` / `apply` / `revert`）；`status` 同时报告 Agent Teams 状态。
- CLI 同时支持 `status` / `apply` / `revert`，以及 `--profile-dir` / `--dry-run` / `--refresh`。
- `status` 默认使用缓存；只有 `refresh: true` 或 `--refresh` 才可能联网检查上游 npm 包。

## 默认开关

| 开关 | 默认 | 含义 |
| --- | --- | --- |
| `dsBotSubagents` | `true` | 允许 `bot.allowSubagents: true` 放行 delegation 工具 |
| `dsBotManualCompact` | `true` | 包含 parts.js 手动 compact 与 agent-commands.js 命令闸门两个补丁 |
| `dsBotCheckpointFallback` | `false` | checkpoint 摘要模型回退默认关闭 |

## WorkBuddy

`workbuddy-remote-bridge-build` 仅在 Linux 且 profile 的 `workbuddy.autoStart === false` 时应用。

## 命令行

```bash
node bin/patch-keeper.mjs status --profile-dir /path/to/profile
node bin/patch-keeper.mjs apply --profile-dir /path/to/profile
node bin/patch-keeper.mjs revert --id ds-bot-allow-subagents --profile-dir /path/to/profile
```

## 测试

```bash
node --test test/*.test.js
```
