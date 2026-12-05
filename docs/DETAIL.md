# 补丁管家

本地插件补丁一旦落在 `node_modules` 里，就会被 `pnpm install`、profile 升级或「重装一下试试」悄悄冲掉，而且**不报错**——表现是「配置明明写了却不生效」。这个插件把补丁从散落的 shell 脚本收进一份登记表，并让它们自己守住自己。

## 它做什么

- **启动即修**：每次 Host 启动时比对登记表与实装文件，把退回上游的补丁重新打上，并写一条 warn 日志说明修了哪几条。
- **运行中盯盘**：对补丁碰过的文件挂 `fs.watch`，安装把它们改回去后约 0.25 秒内修回，不必等到下次启动。
- **冲突不硬写**：某处编辑既不是原版也不是补丁版（说明上游改了这段），整条补丁被拒绝并报出是哪个文件哪处编辑；绝不半写、绝不覆盖别人手改的内容。
- **可逆**：`patch_revert` 按登记表反向还原，同样先查冲突。
- **留底**：第一次改某个文件前，把原件复制到 `$DSH_HOME/patches/backups/<profile>/<包名>/`。

## 怎么用

三个工具，会话里直接问即：

| 工具 | 用途 |
| --- | --- |
| `patch_status` | 列出每条补丁的 id、目标包、状态（`applied` / `missing` / `partial` / `conflict` / `unavailable`），只读 |
| `patch_apply` | 打上缺失或半套的补丁；给 `id` 只修一条，不给则全部 |
| `patch_revert` | 撤销一条，恢复上游原文 |

## 命令行

同一份引擎也暴露成 CLI，给脚本和 cron 用：

```bash
node bin/patch-keeper.mjs status            # 全部在位则退出码 0
node bin/patch-keeper.mjs apply [--id ID]
node bin/patch-keeper.mjs revert --id ID
# 三个命令都接受 --target 包名=目录，用来对副本做试运行
node bin/patch-keeper.mjs status --target ds-bot=/tmp/ds-bot-copy
```

老入口 `~/.dsh/local-patches/apply-ds-bot-patches.sh` 现在是**薄壳**，参数与退出码不变（`--check` / 默认应用 / `--revert` / `--target`），内部直接 `exec` 上面的 CLI。它旁边的 `.patch` 与 `orig/` 是插件化之前的旧副本，已无人读取。

## 登记表

真身是 `$DSH_HOME/patches/registry.json`。首次启动时用插件自带的 `patches/seed.json` 播种（当前是 ds-bot 的三条）。

```json
{
  "version": 1,
  "patches": [
    {
      "id": "some-plugin-x",
      "package": "dsh-something",
      "title": "人看的标题",
      "note": "为什么需要这条补丁",
      "enabled": true,
      "edits": [
        { "file": "lib/index.js", "name": "这处编辑叫什么", "old": "上游原文", "new": "补丁后原文" }
      ]
    }
  ]
}
```

规则：

- `old` 与 `new` 都是**精确字符串**，各自必须在文件里唯一命中；`old` 不许为空，两者不许相同。
- `file` 相对目标包的根目录，不许含 `..`。
- 目标包按**当前 profile** 解析：`$DSH_PROFILE_DIR/node_modules/<package>`。同一份登记表在 web / desktop / tui 各 profile 下自动指向各自的实装。
- 同一个包可以有多条补丁（ds-bot 就是三条），按文件顺序生效。

## 加一条补丁

1. 先手工把目标文件改成你想要的样子，留住「改前」和「改后」两段原文。
2. 把这两段填成一条 `edits`，`old` = 改前、`new` = 改后。
3. 用 `patch_revert` 验证反向能还原（说明 `new` 确实唯一），再 `patch_apply` 打回去。
4. 前提是最小片段：够唯一即可，别把整段函数贴进去——片段越短，上游小改时越不容易冲突。

## 边界

- **Node 侧模块要重启才生效**。补丁写入磁盘后，本次运行的 Host 仍然用着已加载的代码；启动时修好的补丁从**下一次启动**起生效。前端产物（如 `client.js`）下次页面加载即生效。
- 它只处理**精确字符串替换**，不处理二进制、符号链接、`node_modules` 之外的文件。
- 它不接管 `pnpm`：安装过程本身不受影响，只是安装完会被修回来。
- 判断「上游改了」靠唯一命中；如果上游恰好把同一段文本挪到了别处且仍唯一，插件会认为是原版并照打——需要人看一眼 diff。

## 附带能力：会话挂载即开启 Agent Teams

本插件除了看住文件补丁，还带一个**与补丁无关的运行时功能**（实现见 `lib/team-auto-enable.js`，移植自 Windows 桌面 profile 的 `@local/local-patches`）：

**每个根会话一挂载就把「启用智能体团队协作」打开。**

### 为什么上游的 `defaultEnabled` 不够

profile 里已挂了 `agent-team / defaultEnabled: true`，但官方实现有两个窄门槛：

```js
if (source !== "startup" || agent.session.header.origin === "subagent") return
if (this.projection.stateOf(agent.session).enabled !== undefined) return
```

1. **`source !== "startup"`** ⇒ 恢复（resume）回来的会话永远拿不到默认值；
2. **`enabled !== undefined`** ⇒ 任何存过选择的会话（包括用户手动关掉的）都不改写。

于是「重启后恢复的会话」「被 ds-bot 恢复的 Bot 会话」拿不到 Team。本模块改成按会话判定：没开就开。

### 实现要点

- 走官方入口 `ctx.agentTeams.setEnabled(root, true, signal)`，追加合法的 `team/mode` 事件并 flush。**不自己造事件类型** —— `team/mode` 是 DSH 的必读事件，旧读取器会拒绝未知类型。
- **只对根会话写**：Team 选择是整棵子树共享的，`setEnabled` 对后代直接抛 `TEAM_LEAD_REQUIRED`；实现用 `subagents.rootOf(agent) === agent` 过滤。
- 监听 `agent/created`（挂在顶层 ctx，无 scope 标签才能收到所有 Agent 的事件），**不按 `source` 过滤、不按已保存选择跳过**。
- 另补一次活会话扫描：`agent/created` 只对新会话触发，插件加载时已活着的（多为 resume 出来的）要显式扫一遍；服务可能还没激活，按 0/250/1000/3000ms 递增重试等服务就位。
- 失败只记 warn、不抛错：这个监听器在 `agent/created` 的串行投递链上，抛错会让**整个 Agent 创建失败**。

### 与 ds-bot 的边界（别混淆）

Team 开着 **不等于** Bot 能派子代理。ds-bot 上游把委派工具对 Bot 会话屏蔽并用 guard 拒绝，那是它自己的 `allowSubagents` 开关（由 `ds-bot-allow-subagents` 补丁放开）。**两件独立的事。**

### 查状态

会话里问 `local_team_status`（与 Windows 同名同义）：列出每个活着的根会话的 Team 状态，以及本插件的处理统计（见到 / 开启 / 原本已开 / 跳过 / 失败）。

```bash
# 不需要重启即可验证：插件已随宿主加载
```

---

## 2026-12-05 优化：版本感知、退役与 WSL 重启续跑

### 退役

- `ds-bot-idle-ack`：正式下线，启动时若磁盘上仍有补丁会自动还原。
- `dsh-grok-kit-foreign-request`：正式下线；目标包已卸载，不再影响状态与退出码。
- 退役记录保存在 profile 根 `.dsh-patch-keeper-state.json`，快照在 `$DSH_HOME/patches/retired/`。

### ds-bot 自愈

- ds-bot 已升级到 **0.4.7**。
- `ds-bot-allow-subagents` 保持 7 处锚点并自动应用。
- 插件记录 ds-bot 版本、判定与文件哈希；版本/文件未变时复用缓存，不再每次 `npm pack`。
- 版本变化时重新评估锚点与上游是否已自行实现该功能；上游真实现后自动退役。
- `fs.watch` 同时监视补丁文件与各目标包的 `package.json`，升级后自动复验。

### 统一入口

- Host 插件：`patch_status` / `patch_apply` / `patch_revert`。
- CLI：`status` / `apply` / `revert` / `sync`。
- `sync` 会先备份 registry，再用 seed 覆盖，避免 seed 与 registry 静默漂移。

### WSL 重启续跑

技能：`~/.agents/skills/restart-dsh-wsl/`。

- 通过 `systemd-run` 瞬态单元分离重启 `dsh-wsl.service`。
- 重启前记录发起会话的 `DSH_SESSION_ID` 到 `$DSH_HOME/logs/restart-wsl/pending-continuation.json`。
- 服务恢复后由 patch-keeper 调用官方 `sessionController.prompt()` 送回同一 Session。
- 成功回执：`$DSH_HOME/logs/restart-wsl/last-continuation.json`。
- sudo 密码从 `$DSH_HOME/secrets/sudo-password`（600）读取，不进入进程参数。

### 验证

- `node --test test/*.test.js`：13/13 通过。
- ds-bot 0.4.7 子代理补丁：`applied`。
- 两条旧补丁：`retired-skip`。
- 纯重启：`RESULT=OK`。
- 真实 WSL Session 续跑：回执 Session 与发起 Session 一致，交接文件已消费。

---

## Git 与部署方式（2026-12-05）

`dsh-patch-keeper` 现在是独立 Git 仓库；其父目录均不是 Git 仓库，不存在嵌套仓。

profile 依赖从 `link:` 改为 `file:`：

```json
"@local/dsh-patch-keeper": "file:/home/jie/.dsh/bot/workspace/dsh-patch-keeper"
```

这样 pnpm 会在 profile 的 `node_modules` 中安装真实目录，并由 pnpm 建立 peer 依赖链接，不再依赖 DSH loader 对 symlink realpath 的特殊解析。

修改源码后运行：

```bash
/home/jie/.dsh/bot/workspace/dsh-patch-keeper/scripts/deploy.sh
```

该脚本在目标 profile 执行 `pnpm install --force`，刷新 file 依赖快照与 peer 链接。之后重启 `dsh-wsl.service` 生效。
