/**
 * DSH bundle entry: one patch_keeper tool, non-blocking startup maintenance.
 */
import z from '@deepseek-ai/schemastery'
import { fileURLToPath } from 'node:url'
import { deployRestartSkill } from './lib/deploy-skill.js'
import { heal } from './lib/heal.js'
import { resolveProfileDir } from './lib/paths.js'
import { installTeamAutoEnable } from './lib/team-auto-enable.js'
import { createPatchKeeperTool } from './lib/tool.js'
import { formatSummary } from './lib/summary.js'

export const name = 'patch-keeper'
export const inject = ['tools']
export const Config = z.object({
  dsBotSubagents: z.boolean(),
  dsBotManualCompact: z.boolean(),
  dsBotCheckpointFallback: z.boolean(),
})

function log(ctx, line, level = 'warn') {
  const sink = ctx.logger?.[level] ?? ctx.logger?.(level)
  if (typeof sink === 'function') sink.call(ctx.logger, line)
}

export function apply(ctx, config) {
  const settings = config ?? {}
  const team = installTeamAutoEnable(ctx)
  const pluginRoot = fileURLToPath(new URL('.', import.meta.url))

  ctx.tools.register(createPatchKeeperTool({ ctx, team, settings }))

  void (async () => {
    const profileDir = resolveProfileDir(ctx)
    if (!profileDir) return
    const summary = await heal(profileDir, { settings })
    const notable = summary.items.filter((item) => !['noop', 'retired-skip', 'skipped'].includes(item.action))
    if (notable.length > 0 || summary.conflicts.length > 0) log(ctx, `patch-keeper: ${formatSummary(summary)}`)
  })().catch((error) => log(ctx, `patch-keeper: startup self-heal failed: ${error?.message ?? error}`))

  void deployRestartSkill({ pluginRoot }).then((result) => {
    if (result.action === 'installed' || result.action === 'updated') {
      log(ctx, `patch-keeper: restart skill deployed (${result.action}, ${result.files} files) -> ${result.to}`, 'info')
    }
  }).catch((error) => log(ctx, `patch-keeper: skill deployment failed: ${error?.message ?? error}`))
}
