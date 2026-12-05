---
name: restart-dsh-wsl
description: 重启 WSL 里的 dsh-wsl systemd 服务，并可让重启动作的发起源会话在服务恢复后自动续跑。仅用于 WSL dsh web profile。
---

# restart-dsh-wsl

用于在 WSL 内重启 `dsh-wsl.service`。脚本通过 `systemd-run` 创建瞬态单元执行分离重启，因此调用方会话即使被 `systemctl restart` 终止，重启工作者仍会跑完。

## 最重要

续跑对象是 **WSL 里执行重启脚本的那个 DSH 会话**，不是 Windows 桌面会话。

脚本从 WSL 进程的 `DSH_SESSION_ID` 取原会话，写入：

```text
$DSH_HOME/logs/restart-wsl/pending-continuation.json
```

WSL 服务恢复后，`@local/dsh-patch-keeper` 插件消费该文件，通过官方 `sessionController.prompt()` 把续跑提示词送回同一个 Session。成功后会写：

```text
$DSH_HOME/logs/restart-wsl/last-continuation.json
```

## 脚本

```bash
SCRIPT=/home/jie/.agents/skills/restart-dsh-wsl/scripts/restart-dsh-wsl.sh
```

```bash
# 只读状态
$SCRIPT status

# 预演，不写文件
$SCRIPT dry-run

# 重启并续跑当前 WSL DSH 会话
$SCRIPT restart --acknowledge-session-loss

# 显式指定会话与提示词
$SCRIPT restart --acknowledge-session-loss \
  --session-id '<wsl-session-id>' \
  --prompt 'WSL dsh 已重启，请从上次中断处继续。'

# 纯重启，不续跑
$SCRIPT restart --no-continue

# 重启后核验
$SCRIPT verify
```

## 参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--session-id` | `$DSH_SESSION_ID` | 要续跑的原 WSL Session |
| `--prompt` | `WSL dsh 已重启，请从上次中断处继续，并检查未完成的调度任务。` | 送回原会话的提示词 |
| `--delay` | `8` | 工作者动手前等待秒数 |
| `--timeout` | `60` | 等待服务与端口恢复的超时秒数 |
| `--service` | `dsh-wsl.service` | systemd 服务名 |
| `--port` | `3080` | 服务监听端口 |
| `--acknowledge-session-loss` | 关 | 处于 DSH 会话内时必需 |
| `--no-continue` | 关 | 只重启，不写交接文件 |

## sudo

脚本优先使用 `sudo -n`；需要密码时从：

```text
$DSH_HOME/secrets/sudo-password
```

读取，并通过 `sudo -S` 传入，不把密码放进进程参数。该文件权限为 `600`。

## 安全边界

- 只操作 `dsh-wsl.service`，不碰 Windows 桌面客户端。
- 不新增 Windows 计划任务。
- `dry-run` 不写文件。
- 已有未消费交接文件时拒绝覆盖。
- 续跑交接按 `profileDir` 隔离。
- 重启失败会保留日志，`verify` 返回非零退出码。