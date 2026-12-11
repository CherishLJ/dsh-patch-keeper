# dsh-patch-keeper

WSL /  headless DSH 使用的本地补丁管家：精确字符串补丁、版本感知自愈、退役还原、运行中监视，以及 WSL 服务重启后的原会话续跑。


## 代码仓与版本

本插件**不在本机维护代码仓**。源码与发布都在 GitHub：

- 仓库：<https://github.com/CherishLJ/dsh-patch-keeper>
- 安装：`dsh plugin --profile web add github:CherishLJ/dsh-patch-keeper`

任何改动都会发布新版本号；**大版本号与次版本号由 agent 自主决定**（行为不兼容或移除既有能力 → 升大版本号；新增能力或修 bug → 升次版本号）。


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

要固定到具体版本（profile 的依赖钉的是 tag，**只推 main 不会让 profile 用到新内容**）：

```bash
dsh plugin --profile web add github:CherishLJ/dsh-patch-keeper#v1.2.0
```

或下载 Release 中的插件包后安装：

```bash
dsh plugin --profile web add ./local-dsh-patch-keeper-1.2.0.tgz
```

> 升级插件后要**重新解析锁文件**：`pnpm install` 不会重新解析已锁定的 Git 依赖，
> 得用 `pnpm update "@local/dsh-patch-keeper"` 才会切到新 tag。

## 配置

插件默认读取：

```text
$DSH_HOME/patches/registry.json
```

首次运行从 `patches/seed.json` 播种。之后 registry 是运行真源；需要从 seed 同步时：

```bash
node bin/patch-keeper.mjs sync
```

> ⚠️ `sync` 是**整体覆盖**（`copyFileSync(seed, registry)`），不是合并 ——
> 只写在 registry 里、没写进 `patches/seed.json` 的补丁会被它抹掉。
> **新补丁必须同时登记进 `patches/seed.json`**，而且仓库那份与 profile 里已安装副本那份
> **两处都要写**（插件是 pnpm 装的独立副本，`defaultSeedPath()` 指向已安装副本）。
> `sync` 会先自动备份 registry 到 `registry.json.bak-<时间戳>`。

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
