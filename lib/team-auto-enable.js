/** Agent Teams auto-enable, only when the session has no saved `enabled` choice. */

function service(ctx, name) {
  try { return typeof ctx?.get === 'function' ? ctx.get(name) : undefined } catch { return undefined }
}

function isRootAgent(agent, subagents) {
  try { return subagents.rootOf(agent) === agent } catch { return false }
}

/** Conservative tri-state read: undefined means genuinely unset/unreliable. */
export function teamEnabledOf(session, agentTeams) {
  try {
    const agent = session
    const target = agent?.session ?? agent
    const projection = agentTeams?.projection?.stateOf?.(target)
    if (projection && Object.prototype.hasOwnProperty.call(projection, 'enabled')) {
      return { enabled: projection.enabled === true, known: true }
    }
    if (typeof agentTeams?.isEnabled === 'function') {
      const direct = agentTeams.isEnabled(agent)
      if (direct === true) return { enabled: true, known: true }
    }
    // A readable projection with no `enabled` field is a reliable "unset" state:
    // this is precisely the case upstream's defaultEnabled also treats as unset.
    if (projection) {
      return { enabled: undefined, known: true }
    }
    if (session?.deriveHeader && typeof session.deriveHeader === 'function') {
      const header = session.deriveHeader()
      if (header && Object.prototype.hasOwnProperty.call(header, 'team')) {
        if (header.team && Object.prototype.hasOwnProperty.call(header.team, 'enabled')) {
          return { enabled: header.team.enabled === true, known: true }
        }
      }
    }
    return { enabled: undefined, known: false }
  } catch {
    return { enabled: undefined, known: false }
  }
}

export function installTeamAutoEnable(ctx) {
  const stats = { seen: 0, enabled: 0, alreadyOn: 0, skipped: 0, failed: 0 }

  const enableFor = async (agent, signal) => {
    const agentTeams = service(ctx, 'agentTeams')
    const subagents = service(ctx, 'subagents')
    if (!agentTeams || !subagents || !canDistinguish() || !isRootAgent(agent, subagents)) {
      stats.skipped += 1
      return 'skipped'
    }
    const teamState = teamEnabledOf(agent, agentTeams)
    const enabled = teamState.enabled
    if (!teamState.known) {
      stats.skipped += 1
      return 'skipped'
    }
    if (enabled === true) {
      stats.alreadyOn += 1
      return 'already-on'
    }
    if (enabled === false) {
      stats.skipped += 1
      return 'skipped'
    }
    // Genuinely unset: enable. Explicit false is never overwritten.
    try {
      await agentTeams.setEnabled(agent, true, signal)
      stats.enabled += 1
      return 'enabled'
    } catch {
      stats.failed += 1
      return 'failed'
    }
  }

  // If the reliable tri-state read is unavailable, skip rather than guess.
  const canDistinguish = () => {
    const agentTeams = service(ctx, 'agentTeams')
    return Boolean(agentTeams && typeof agentTeams.projection?.stateOf === 'function')
  }

  ctx.on('agent/created', async ({ agent, signal }) => {
    if (agent === undefined || !canDistinguish()) return
    stats.seen += 1
    await enableFor(agent, signal)
  })

  // Cover root sessions that were already live before this plugin was activated.
  if (typeof ctx.effect === 'function') ctx.effect(() => {
    void (async () => {
      if (!canDistinguish()) return
      const agentsService = service(ctx, 'agents')
      let list = []
      try { list = agentsService?.list?.() ?? [] } catch { return }
      for (const agent of list) {
        if (agent === undefined) continue
        stats.seen += 1
        await enableFor(agent)
      }
    })().catch(() => {})
  }, 'patch-keeper.teamAutoEnable.sweep')

  return { stats, enableFor, canDistinguish, sweepLiveAgents: async () => {
    if (!canDistinguish()) return 0
    const agentsService = service(ctx, 'agents')
    let list = []
    try { list = agentsService?.list?.() ?? [] } catch { return 0 }
    for (const agent of list) {
      stats.seen += 1
      await enableFor(agent)
    }
    return list.length
  } }
}

export function teamStatus(ctx, team) {
  const agentTeams = service(ctx, 'agentTeams')
  const subagents = service(ctx, 'subagents')
  const agents = service(ctx, 'agents')
  if (!agentTeams || !subagents) {
    return '本 profile 没有 Agent Teams（agentTeams / subagents 服务缺失），自动开启未激活。'
  }
  let list = []
  try { list = agents?.list?.() ?? [] } catch {}
  const rows = []
  for (const agent of list) {
    if (!isRootAgent(agent, subagents)) continue
    const state = teamEnabledOf(agent, agentTeams)
    rows.push({ id: agent.session?.id ?? agent.id, state: state.enabled })
  }
  const stats = team.stats
  const lines = [
    `根会话 ${rows.length} 个；Team 已开 ${rows.filter((r) => r.state === true).length} 个，明确关闭 ${rows.filter((r) => r.state === false).length} 个，未设置/不可判 ${rows.filter((r) => r.state === undefined).length} 个。`,
    `可靠区分能力：${team.canDistinguish() ? '可用' : '不可用（保守跳过）'}；本插件统计：见到 ${stats.seen}，开启 ${stats.enabled}，原本已开 ${stats.alreadyOn}，跳过 ${stats.skipped}，失败 ${stats.failed}。`,
  ]
  return lines.join('\n')
}
