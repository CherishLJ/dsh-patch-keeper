---
name: restart-dsh-wsl
description: 重启 WSL 内的 dsh-wsl systemd 服务；重启采用 systemd-run 分离执行，调用方会话被终止后工作者仍会跑完。仅用于 WSL dsh web profile。
---

# restart-dsh-wsl

用于重启 `dsh-wsl.service`。服务恢复后运行 `patch-keeper` CLI 重放静态补丁；不再写任何续跑交接文件。

## 用法

```bash
SCRIPT="$DSH_HOME/bot/workspace/dsh-patch-keeper/skills/restart-dsh-wsl/scripts/restart-dsh-wsl.sh"
$SCRIPT status
$SCRIPT dry-run
$SCRIPT restart --acknowledge-session-loss
$SCRIPT verify
node "$DSH_HOME/bot/workspace/dsh-patch-keeper/bin/patch-keeper.mjs" apply --refresh
```

## 安全边界

- 只操作 `dsh-wsl.service`，不碰 Windows 桌面客户端。
- `dry-run` 不写文件；重启必须由 `--acknowledge-session-loss` 明确确认。
- 补丁重放失败只报告冲突，不自动回滚或改写用户手改内容。
- sudo 密码从 `$DSH_HOME/secrets/sudo-password` 读取，经 stdin 传入，不进入进程参数。
