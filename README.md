# dsh-patch-keeper

WSL /  headless DSH 使用的本地补丁管家：精确字符串补丁、版本感知自愈、退役还原、运行中监视，以及 WSL 服务重启后的原会话续跑。

## 功能

- 启动时自动重放安全补丁
- `fs.watch` 监视补丁文件与目标包 `package.json`
- ds-bot 版本/文件哈希缓存，升级后自动复验
- 上游实现相同功能后自动退役
- 退役补丁自动还原到上游原文
- registry / seed 显式同步
- 工具：`patch_status`、`patch_apply`、`patch_revert`
- CLI：`status`、`apply`、`revert`、`sync`
- 附带 `restart-dsh-wsl` 技能：systemd 瞬态单元重启 + 原 Session 续跑

## 安装

在 WSL 的 DSH profile 中执行：

```bash
dsh plugin --profile web add github:CherishLJ/dsh-patch-keeper
```

或下载 Release 中的插件包后安装：

```bash
dsh plugin --profile web add ./local-dsh-patch-keeper-1.1.1.tgz
```

## 配置

插件默认读取：

```text
$DSH_HOME/patches/registry.json
```

首次运行从 `patches/seed.json` 播种。之后 registry 是运行真源；需要从 seed 同步时：

```bash
node bin/patch-keeper.mjs sync
```

## WSL 重启续跑

把技能复制到：

```bash
cp -r skills/restart-dsh-wsl ~/.agents/skills/
```

使用：

```bash
~/.agents/skills/restart-dsh-wsl/scripts/restart-dsh-wsl.sh restart --acknowledge-session-loss
~/.agents/skills/restart-dsh-wsl/scripts/restart-dsh-wsl.sh verify
```

sudo 密码从 `$DSH_HOME/secrets/sudo-password`（权限 600）读取，不进入进程参数。

## 开发

```bash
node --test test/*.test.js
node bin/patch-keeper.mjs status
```

修改源码后部署到 profile：

```bash
./scripts/deploy.sh
```

详见 [docs/DETAIL.md](docs/DETAIL.md)。

## License

MIT
