# 补丁管家

本插件把少量经过确认的本地源码改动写成静态补丁，并在 profile 加载后非阻塞地检查、重放或还原它们。

## 安全规则

- 每个 edit 必须唯一命中 `find`（未应用）或 `marker`（已应用）；其他情况一律判冲突，不写盘。
- `marker` 是唯一权威状态：插入型补丁不能用 find/replace 命中数判断，否则会把刚打好的补丁误判成冲突。
- 函数替换保留字面 `$&` / `$1`，不触发 `String.replace` 的替换模式展开。
- 写文件先预写同目录唯一临时文件并保存原始字节/权限，再 rename 提交；任何提交失败都会恢复原始文件，避免半写，也避免污染 pnpm store hardlink。
- 已退役补丁会还原到上游文本；状态文件 `.dsh-patch-keeper-state.json` 只保存检查缓存和退役 id。

## 工具

只有一个工具：`patch_keeper`。

- `action: status`（默认）：只读检查，并把 Agent Teams 状态并入输出。
- `action: apply`：应用所有或指定 `id` 的安全补丁。
- `action: revert`：按 `id` 还原一条补丁。
- `action: report`：只读快照（bundle 列表、依赖版本、补丁状态、state、consent 条数），不写盘。
- `refresh: true`：强制重新检查上游 npm 包；默认只读缓存。

## Team 自动开启

只在能可靠区分「未设置」与「明确 false」时，才把根会话的 Agent Teams 从 unset 打开；明确 false 或无法可靠区分均保守跳过。

## 重启技能

插件按当前平台自动部署随包重启技能，并用 VERSION 做版本闸：同版本或目标版本更高时不覆盖。`win32` 对应 `restart-desktop`，`linux` 对应 `restart-dsh-wsl`。

## Windows 维护工具

`platform/win32/tools/` 仅保留桌面 CDP URL 探测与旧兼容清单管理脚本，作为手工维护工具，不参与插件运行时。
