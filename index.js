/**
 * Patch keeper — exact-string local patches with version-aware self-healing.
 *
 * Startup and fs.watch both call the same selfHeal engine. Retired patches are
 * restored to upstream, active patches are re-applied when missing, and upstream
 * drift is reported instead of half-written.
 */
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { watch } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { revertPatch } from './lib/patch.js'
import { dshHome, loadRegistry, packageDir, profileDir } from './lib/registry.js'
import { installTeamAutoEnable } from './lib/team-auto-enable.js'
import { selfHeal } from './lib/heal.js'
import { consumeRestartHandoff } from './lib/restart-handoff.js'

export const name = 'patch-keeper'
export const inject = ['tools']
export const Config = z.object({
  autoApply: z.boolean(),
  watch: z.boolean(),
  registry: z.string(),
})

function warn(ctx, line) {
  const sink = ctx.logger?.warn ?? ctx.logger?.('warn')
  if (typeof sink === 'function') sink.call(ctx.logger, line)
}

function info(ctx, line) {
  const sink = ctx.logger?.info ?? ctx.logger?.('info')
  if (typeof sink === 'function') sink.call(ctx.logger, line)
}

function formatSummary(summary) {
  return summary.items.map((item) => {
    const upstream = item.upstream
      ? ` · 上游 ${item.upstream.installed || '?'} → ${item.upstream.state}${item.upstream.cached ? '（缓存）' : ''}`
      : ''
    return `${item.title}：${item.action} [${item.state}]${upstream}${item.detail ? ` — ${item.detail}` : ''}`
  }).join('\n')
}

function logNotable(ctx, summary, prefix = 'patch-keeper') {
  const notable = summary.items.filter((item) => !['noop', 'retired-skip', 'already-correct'].includes(item.action))
  if (notable.length === 0 && !summary.restartRequired) return
  warn(ctx, `${prefix}: ${formatSummary(summary)}${summary.restartRequired ? '\n需要重启 dsh-wsl 后生效。' : ''}`)
}

export async function apply(ctx, config) {
  const settings = config ?? {}
  const registryPath = settings.registry || join(dshHome(), 'patches', 'registry.json')

  // Team auto-enable is independent of file patches and must mount early.
  const team = installTeamAutoEnable(ctx)

  let registry
  try {
    registry = loadRegistry({ path: registryPath })
  } catch (error) {
    warn(ctx, `patch-keeper: cannot load ${registryPath}: ${String(error?.message ?? error)}`)
    return
  }
  if (registry.seeded) info(ctx, `patch-keeper: seeded ${registry.path} from the bundle`)

  const root = profileDir()
  const patches = registry.patches
  const targetOf = (patch) => packageDir(patch.package, root)

  let healing = false
  let pendingHeal = false
  const runHeal = async (options = {}) => {
    const summary = await selfHeal(root, patches, options)
    logNotable(ctx, summary)
    return summary
  }
  const scheduleHeal = (options = {}) => {
    if (healing) {
      pendingHeal = true
      return
    }
    healing = true
    void runHeal(options).catch((error) => {
      warn(ctx, `patch-keeper: self-heal failed: ${String(error?.message ?? error)}`)
    }).finally(() => {
      healing = false
      if (pendingHeal) {
        pendingHeal = false
        scheduleHeal(options)
      }
    })
  }

  // Startup repair + version assessment.
  await runHeal({ autoApply: settings.autoApply !== false })

  // Resume only the WSL Session that issued the restart.
  void consumeRestartHandoff(ctx, root).then((handoff) => {
    if (handoff.state !== 'none') {
      const line = `patch-keeper: restart handoff ${handoff.state}${handoff.sessionId ? ` session=${handoff.sessionId}` : ''}${handoff.error ? ` error=${handoff.error}` : ''}`
      if (handoff.state === 'delivered') info(ctx, line)
      else warn(ctx, line)
    }
  }).catch((error) => {
    warn(ctx, `patch-keeper: restart handoff failed: ${String(error?.message ?? error)}`)
  })

  // Watch patched files and package manifests so upgrades are noticed immediately.
  if (settings.watch !== false) {
    const dirs = new Map()
    const add = (dir, name) => {
      if (!dirs.has(dir)) dirs.set(dir, new Set())
      dirs.get(dir).add(name)
    }
    for (const patch of patches) {
      const pkgDir = targetOf(patch)
      add(pkgDir, 'package.json')
      for (const edit of patch.edits) add(dirname(join(pkgDir, edit.file)), basename(edit.file))
    }
    ctx.effect(() => {
      const closers = []
      let timer
      for (const [dir, names] of dirs) {
        try {
          const watcher = watch(dir, { persistent: false }, (_event, filename) => {
            if (filename && !names.has(String(filename))) return
            clearTimeout(timer)
            timer = setTimeout(() => scheduleHeal({ autoApply: true }), 250)
          })
          closers.push(watcher)
        } catch (error) {
          warn(ctx, `patch-keeper: cannot watch ${dir}: ${String(error?.message ?? error)}`)
        }
      }
      return () => {
        clearTimeout(timer)
        for (const watcher of closers) watcher.close()
      }
    }, 'patch-keeper.watch')
  }

  ctx.tools.register(defineTool({
    name: 'patch_status',
    description: 'Report every local plugin patch, including upstream version assessment, retired state, missing/partial/conflict state, and whether a restart is required. Read-only.',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute() {
      const summary = await selfHeal(root, patches, { dryRun: true, autoApply: false })
      const head = `${patches.length} patch(es), registry ${registry.path}, profile ${root}`
      return { text: [head, formatSummary(summary), summary.restartRequired ? 'restart required' : 'no restart required'].join('\n') }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'patch_apply',
    description: 'Run the version-aware self-heal engine: re-apply safe pending patches, restore retired patches, and retire patches the upstream now implements. Idempotent; conflicts are never written.',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute() {
      const summary = await runHeal({ autoApply: true })
      return { text: [formatSummary(summary), summary.restartRequired ? 'Node-side changes take effect after restarting dsh-wsl.' : 'nothing to do'].join('\n') }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'patch_revert',
    description: 'Undo one active local plugin patch, restoring the upstream text of the files it touched. Refuses when the patched text is no longer present.',
    parameters: {
      id: { type: 'string', required: true, description: 'Patch id from patch_status.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args) {
      const patch = patches.find((item) => item.id === args?.id)
      if (!patch) return { text: `unknown patch id ${JSON.stringify(args?.id)}` }
      const done = revertPatch(patch, targetOf(patch))
      return { text: done.ok ? `reverted ${patch.id} (${done.changed.join(', ') || 'no file changed'})` : `refused ${patch.id}: ${done.error ?? done.state}` }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'local_team_status',
    description: 'Report the Agent Teams state of every live root Session and what this plugin\'s auto-enable has done so far.',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute() {
      const agentTeams = typeof ctx.get === 'function' ? ctx.get('agentTeams') : undefined
      const subagents = typeof ctx.get === 'function' ? ctx.get('subagents') : undefined
      const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
      if (agentTeams === undefined || subagents === undefined) {
        return { text: '本 profile 里没有 Agent Teams（agentTeams / subagents 服务缺失），自动开启未激活。' }
      }
      let list = []
      try { list = agents?.list?.() ?? [] } catch { list = [] }
      const rows = []
      for (const agent of list) {
        if (!isRoot(agent, subagents)) continue
        let on = false
        try { on = agentTeams.isEnabled(agent) === true } catch { on = false }
        rows.push({ id: agent.session?.id ?? agent.id, on })
      }
      const off = rows.filter((row) => !row.on)
      const stats = team.stats
      const lines = [
        `活着的根会话：${rows.length} 个；Team 已开启 ${rows.length - off.length} 个，未开启 ${off.length} 个。`,
        `本插件统计：见到 ${stats.seen} 个，开启 ${stats.enabled} 个，原本已开 ${stats.alreadyOn} 个，跳过 ${stats.skipped} 个，失败 ${stats.failed} 个。`,
      ]
      if (off.length) lines.push(`未开启：${off.map((row) => row.id).join('、')}`)
      return { text: lines.join('\n') }
    },
  }))
}

function isRoot(agent, subagents) {
  try { return subagents.rootOf(agent) === agent } catch { return false }
}