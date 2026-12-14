/** Shared patch_keeper tool definition, usable by Host plugins and tests. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { heal } from './heal.js'
import { patchApplicability, PATCHES, PATCH_DEFAULTS as DEFAULT_FLAGS } from './patches.js'
import { packageDir, resolveProfileDir } from './paths.js'
import { teamStatus } from './team-auto-enable.js'
import { revertPatch } from './patch.js'

export function formatSummary(summary) {
  return summary.items.map((entry) => {
    const upstream = entry.upstream
      ? ` · upstream ${entry.upstream.installed || '?'} → ${entry.upstream.state}${entry.upstream.cached ? ' (cached)' : ''}`
      : ''
    const gate = entry.action === 'skipped' ? ` [${entry.gate?.reason || 'gated'}]` : ''
    return `${entry.id}: ${entry.action} [${entry.state ?? '-'}]${upstream}${gate}${entry.detail ? ` — ${entry.detail}` : ''}`
  }).join('\n')
}

/** Tool output includes Team status only for read-only status calls. */
function withTeam(summary, ctx, team) {
  return `${formatSummary(summary)}\n## Agent Teams\n${teamStatus(ctx, team)}`
}

export function createPatchKeeperTool({ ctx, team, settings = {}, defaults = DEFAULT_FLAGS, platform = process.platform }) {
  const tool = defineTool({
    name: 'patch_keeper',
    description: 'Inspect or apply this profile\'s local plugin patches. action=status is read-only; apply writes safe patches; revert undoes one patch. Reports Agent Teams state with status.',
    parameters: {
      action: {
        type: 'string',
        enum: ['status', 'apply', 'revert'],
        default: 'status',
        description: 'Action to perform. Defaults to status.',
      },
      id: {
        type: 'string',
        description: 'Patch id to apply or revert. Without it, apply handles all eligible patches.',
      },
      refresh: {
        type: 'boolean',
        description: 'Force an online upstream check instead of using cached assessment.',
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const action = args?.action ?? 'status'
      const id = typeof args?.id === 'string' && args.id !== '' ? args.id : undefined
      const refresh = args?.refresh === true
      const profileDir = resolveProfileDir(ctx, exec)
      if (!profileDir) return { text: 'cannot resolve profile directory' }
      // Refresh explicitly opts into the online npm-pack check; status by default is cached.
      const options = { settings, platform, refresh, allowNetwork: refresh }

      if (action === 'revert') {
        if (!id) return { text: 'revert requires an id' }
        const patch = PATCHES.find((item) => item.id === id)
        if (!patch) return { text: `unknown patch id ${JSON.stringify(id)}` }
        const gate = await patchApplicability(patch, { profileDir, settings, platform })
        if (!gate.enabled) return { text: `refused ${id}: ${gate.reason}` }
        const done = revertPatch(patch, packageDir(patch.package, profileDir))
        const text = done.ok
          ? `reverted ${id} (${done.changed.join(', ') || 'no file changed'})`
          : `refused ${id}: ${done.error ?? done.state}`
        return { text }
      }

      const dryRun = action === 'status'
      const summary = await heal(profileDir, {
        ...options,
        dryRun,
        autoApply: action === 'apply',
        id: action === 'apply' ? id : undefined,
      })
      const lines = [
        `${PATCHES.length} static patch definition(s), ${defaults.dsBotSubagents === true ? 'subagents on' : 'subagents off'}`,
        withTeam(summary, ctx, team),
      ]
      return { text: lines.join('\n') }
    },
  })
  return tool
}
