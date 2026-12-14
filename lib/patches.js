/**
 * Static local patches for DSH plugins.
 *
 * This file is the only static source of patch definitions. There is deliberately
 * no runtime patch registry/seed/sync layer: editing code is the only registration.
 */
import { readProfileConfig } from './profile-config.js'

const dsBotEdit = (name, marker, find, replace) => ({
  name,
  marker,
  find,
  replace,
  file: 'src/host/tools.js',
})

const subagents = {
  id: 'ds-bot-allow-subagents',
  title: 'Bot 可派子代理（allowSubagents 开关）',
  package: 'ds-bot',
  platforms: ['linux', 'win32'],
  why: '让 bot.allowSubagents=true 放行原生 delegation 工具；不配置时保持上游默认。',
  edits: [
    dsBotEdit(
      'config-driven hidden sets',
      'const BASE_HIDDEN_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS]]',
      [
        'const HIDDEN_TOOL_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS], DELEGATION_TOOLS]',
        'const HIDDEN_TOOLS = HIDDEN_TOOL_GROUPS.flat()',
        "const HIDDEN_SECTIONS = new Set([...HIDDEN_TOOLS.map(name => `tool:${name}`), 'tool:goal', 'team:policy'])",
      ].join('\n'),
      [
        '// LOCAL PATCH (dsh-patch-keeper): delegation remains the upstream default; only',
        '// `allowSubagents: true` opts a Bot into native DSH subagents/teammates/workflows.',
        'const BASE_HIDDEN_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS], DELEGATION_TOOLS]',
        'const hiddenGroupsFor = (rt) => (rt?.config?.allowSubagents === true',
        '  ? [BASE_HIDDEN_GROUPS[0]]',
        '  : BASE_HIDDEN_GROUPS)',
        'const hiddenListFor = (rt) => hiddenGroupsFor(rt).flat()',
        'const hiddenSectionsFor = (rt) => new Set([...hiddenListFor(rt).map(name => `tool:${name}`), \'tool:goal\', \'team:policy\'])',
      ].join('\n'),
    ),
    dsBotEdit(
      'mask per-profile groups',
      'const groups = hiddenGroupsFor(rt)',
      [
        '    const groups = HIDDEN_TOOL_GROUPS',
        '      .map(group => group.filter(name => !denied.has(name) && !held.added?.has(name)',
        '        && (initial ? (served === undefined || served.has(name)) : pending.has(name))))',
        '      .filter(group => group.length > 0)',
      ].join('\n'),
      [
        '    const groups = hiddenGroupsFor(rt)',
        '      .map(group => group.filter(name => !denied.has(name) && !held.added?.has(name)',
        '        && (initial ? (served === undefined || served.has(name)) : pending.has(name))))',
        '      .filter(group => group.length > 0)',
      ].join('\n'),
    ),
    dsBotEdit(
      'name the tools actually hidden',
      'hiddenListFor(rt).join(\', \')',
      "      rt.warn('ds-bot: hiding %s on agent/created failed: %s', HIDDEN_TOOLS.join(', '), error)",
      "      rt.warn('ds-bot: hiding %s on agent/created failed: %s', hiddenListFor(rt).join(', '), error)",
    ),
    dsBotEdit(
      'filter with per-profile lists',
      'const hidden = new Set([...hiddenListFor(rt)',
      '    const hidden = new Set([...HIDDEN_TOOLS, ...hiddenSessionTools(id)])',
      [
        '    const hidden = new Set([...hiddenListFor(rt), ...hiddenSessionTools(id)])',
        '    const hiddenSections = hiddenSectionsFor(rt)',
      ].join('\n'),
    ),
    dsBotEdit(
      'drop only configured sections',
      'if (hiddenSections.has(name)) return true',
      '    if (HIDDEN_SECTIONS.has(name)) return true',
      '      if (hiddenSections.has(name)) return true',
    ),
    dsBotEdit(
      'aggregate includes configured base set',
      'const hiddenToolsFor = id => new Set([...hiddenListFor(rt)',
      '  const hiddenToolsFor = id => new Set([...HIDDEN_TOOLS, ...hiddenSessionTools(id)])',
      '  const hiddenToolsFor = id => new Set([...hiddenListFor(rt), ...hiddenSessionTools(id)])',
    ),
    dsBotEdit(
      'guard passes when opted in',
      'if (rt?.config?.allowSubagents === true) return undefined',
      '    return DELEGATION_TOOLS.includes(exec.name) ? DELEGATION_REFUSAL : undefined',
      [
        '    if (rt?.config?.allowSubagents === true) return undefined',
        '    return DELEGATION_TOOLS.includes(exec.name) ? DELEGATION_REFUSAL : undefined',
      ].join('\n'),
    ),
  ],
}

const partsEdit = (name, marker, find, replace) => ({
  name,
  marker,
  find,
  replace,
  file: 'src/host/parts.js',
})

const manualCompact = {
  id: 'ds-bot-manual-compact',
  title: 'Bot 会话可手动 /compact',
  package: 'ds-bot',
  platforms: ['linux', 'win32'],
  why: '让显式 /compact 经 condenseRange 与 writeCheckpoint 生成 DS Bot checkpoint；自动压缩路径不变。',
  edits: [partsEdit(
    'allow compactNow for Bot Sessions',
    'LOCAL PATCH (dsh-patch-keeper): allow /compact inside a Bot Session',
    [
      '    engine.compactNow = function compactNowOutsideBots(target, signal, commandId) {',
      '      if (ownedByBot(target)) return refuseCompaction()',
      '      return original.compactNow.call(this, target, signal, commandId)',
      '    }',
    ].join('\n'),
    [
      '    engine.compactNow = function compactNowOutsideBots(target, signal, commandId) {',
      '      // LOCAL PATCH (dsh-patch-keeper): allow /compact inside a Bot Session.',
      '      // Route through condenseRange so the wrapped summarize writes DS Bot\'s',
      '      // checkpoint and the context epoch/memory advance as with any other',
      '      // condensation. Automatic paths are untouched.',
      '      if (ownedByBot(target)) {',
      '        return condenseRange(target, () => original.compactNow.call(this, target, signal, commandId))',
      '      }',
      '      return original.compactNow.call(this, target, signal, commandId)',
      '    }',
    ].join('\n'),
  )],
}

const compactCommandGate = {
  id: 'ds-bot-manual-compact-command-gate',
  title: 'Bot 会话 /compact 命令闸门',
  package: 'ds-bot',
  platforms: ['linux', 'win32'],
  why: '命令层不再用同名影子命令拦截 /compact；其他 DSH 命令保持上游拒绝。',
  edits: [{
    file: 'src/host/agent-commands.js',
    name: 'skip compact shadow command',
    marker: "if (definition.name === 'compact') continue",
    find: [
      '    for (const definition of definitions) {',
      '      try {',
    ].join('\n'),
    replace: [
      '    for (const definition of definitions) {',
      '      // LOCAL PATCH (dsh-patch-keeper): let /compact reach the compactNow path.',
      "      if (definition.name === 'compact') continue",
      '      try {',
    ].join('\n'),
  }],
}

const checkpointFallback = {
  id: 'ds-bot-checkpoint-fallback',
  title: 'checkpoint 摘要模型回退',
  package: 'ds-bot',
  platforms: ['linux', 'win32'],
  why: '会话旧模型下线时，checkpoint 摘要可回退到 Bot 当前模型。',
  edits: [
    partsEdit(
      'add current Bot model route',
      'LOCAL PATCH (dsh-patch-keeper): add the Bot current model as checkpoint fallback',
      [
        '    const forSwitch = switchRanges.has(session.id)',
        '    const routes = [{ ...route, sameRoute: true }]',
        '    if (forSwitch) {',
        '      const bot = rt.selfOf(session.id) === undefined ? undefined : rt.botOf(rt.selfOf(session.id))',
        '      const ref = bot === undefined ? undefined : await Promise.resolve(rt.desiredModel?.(bot)).catch(() => undefined)',
        '      const wanted = splitRef(ref)',
        '      if (wanted !== undefined && routes.every(one => one.provider !== wanted.provider || one.model !== wanted.model)) routes.push({ ...wanted, sameRoute: false })',
        '    }',
      ].join('\n'),
      [
        '    const forSwitch = switchRanges.has(session.id)',
        '    const routes = [{ ...route, sameRoute: true }]',
        '    if (forSwitch) {',
        '      const bot = rt.selfOf(session.id) === undefined ? undefined : rt.botOf(rt.selfOf(session.id))',
        '      const ref = bot === undefined ? undefined : await Promise.resolve(rt.desiredModel?.(bot)).catch(() => undefined)',
        '      const wanted = splitRef(ref)',
        '      if (wanted !== undefined && routes.every(one => one.provider !== wanted.provider || one.model !== wanted.model)) routes.push({ ...wanted, sameRoute: false })',
        '    }',
        '    // LOCAL PATCH (dsh-patch-keeper): add the Bot current model as checkpoint fallback.',
        '    if (!forSwitch) {',
        '      const bot = rt.selfOf(session.id) === undefined ? undefined : rt.botOf(rt.selfOf(session.id))',
        '      const ref = bot === undefined ? undefined : await Promise.resolve(rt.desiredModel?.(bot)).catch(() => undefined)',
        '      const wanted = splitRef(ref)',
        '      if (wanted !== undefined && routes.every(one => one.provider !== wanted.provider || one.model !== wanted.model)) {',
        '        routes.push({ ...wanted, sameRoute: false })',
        '      }',
        '    }',
      ].join('\n'),
    ),
    partsEdit(
      'continue to the next route',
      'LOCAL PATCH (dsh-patch-keeper): keep trying the next route',
      [
        '        // A cancelled request is the caller\'s own decision, not a route that cannot answer.',
        '        if (!forSwitch || signal?.aborted) throw failure',
        '        last = failure',
        "        rt.warn('ds-bot: no checkpoint from %s/%s for %s: %s', one.provider, one.model, session.id, failure?.message ?? failure)",
      ].join('\n'),
      [
        '        // A cancelled request is the caller\'s own decision, not a route that cannot answer.',
        '        // LOCAL PATCH (dsh-patch-keeper): keep trying the next route.',
        '        if (signal?.aborted) throw failure',
        '        if (!forSwitch && index + 1 < routes.length) {',
        '          last = failure',
        "          rt.warn('ds-bot: no checkpoint from %s/%s for %s (%s); trying the next route', one.provider, one.model, session.id, failure?.message ?? failure)",
        '          continue',
        '        }',
        '        if (!forSwitch) throw failure',
        '        last = failure',
        "        rt.warn('ds-bot: no checkpoint from %s/%s for %s: %s', one.provider, one.model, session.id, failure?.message ?? failure)",
      ].join('\n'),
    ),
  ],
}

const BRIDGE_OLD = [
  '  buildDiff(health) {',
  '    const expected = this.expectedBuild();',
  "    if (!expected) return { expected: '', actual: String(health?.build || ''), stale: false };",
  "    const actual = String(health?.build || '');",
  '    return { expected, actual, stale: actual !== expected };',
  '  }',
  '',
].join('\n')

const PROBE_OLD = [
  '        bridgeBuild: diff.actual,',
  '        expectedBuild: diff.expected,',
  '        staleBuild: diff.stale,',
  '      };',
  '',
].join('\n')

const INDEX_OLD = [
  '        staleBuild: probe.staleBuild === true,',
  '      },',
  '',
].join('\n')

const CLIENT_OLD = [
  '      if (status?.bridge?.staleBuild) {',
  '        alerts.push({',
  "          tone: 'warn',",
  "          text: '桥进程还是旧构建（升级后旧进程仍在服务），重启桥后新逻辑才会生效',",
  "          action: 'restart',",
  '        });',
  '      }',
  '',
].join('\n')

const remoteBridgeBuild = {
  id: 'workbuddy-remote-bridge-build',
  title: 'WorkBuddy 纯客户端模式不误报旧桥构建',
  package: 'workbuddy-to-dsh',
  platforms: ['linux'],
  gate: async ({ profileDir }) => {
    const config = await readProfileConfig(profileDir)
    return config.workbuddy?.autoStart === false
      ? { enabled: true, reason: 'workbuddy.autoStart === false' }
      : { enabled: false, reason: 'workbuddy.autoStart 不为 false' }
  },
  why: 'Linux 纯客户端模式下远端桥指纹差异仅提示，不再错误要求重启本地桥。',
  edits: [
    {
      file: 'dsh-plugin/lib/bridge.mjs',
      name: 'buildDiff: remote mismatch',
      marker: 'if (this.autoStart === false) {\n      return { expected, actual, stale: false, remote: actual !== expected };',
      find: BRIDGE_OLD,
      replace: BRIDGE_OLD.replace(
        '    return { expected, actual, stale: actual !== expected };',
        [
          '    // LOCAL PATCH (dsh-patch-keeper): pure clients compare a local script hash',
          '    // with a remote bridge. Difference is informational, never stale here.',
          '    if (this.autoStart === false) {',
          '      return { expected, actual, stale: false, remote: actual !== expected };',
          '    }',
          '    return { expected, actual, stale: actual !== expected };',
        ].join('\n'),
      ),
    },
    {
      file: 'dsh-plugin/lib/bridge.mjs',
      name: 'probe: expose remote flag',
      marker: 'remoteBuildDiffers: diff.remote === true',
      find: PROBE_OLD,
      replace: PROBE_OLD.replace(
        '        staleBuild: diff.stale,',
        '        staleBuild: diff.stale,\n        remoteBuildDiffers: diff.remote === true,',
      ),
    },
    {
      file: 'dsh-plugin/lib/index.js',
      name: 'status: expose remote flag',
      marker: 'remoteBuildDiffers: probe.remoteBuildDiffers === true',
      find: INDEX_OLD,
      replace: INDEX_OLD.replace(
        '        staleBuild: probe.staleBuild === true,',
        '        staleBuild: probe.staleBuild === true,\n        remoteBuildDiffers: probe.remoteBuildDiffers === true,',
      ),
    },
    {
      file: 'dsh-plugin/lib/client.js',
      name: 'overview: informational remote alert',
      marker: 'if (status?.bridge?.remoteBuildDiffers) {',
      find: CLIENT_OLD,
      replace: CLIENT_OLD + [
        "      // LOCAL PATCH (dsh-patch-keeper): remote bridge build mismatch is normal.",
        '      if (status?.bridge?.remoteBuildDiffers) {',
        '        alerts.push({',
        "          tone: 'info',",
        "          text: '桥运行在另一台主机上，构建指纹不同属正常，无需处理',",
        '          action: null,',
        '        });',
        '      }',
        '',
      ].join('\n'),
    },
  ],
}

/** All static patch definitions. */
export const PATCHES = [
  subagents,
  manualCompact,
  compactCommandGate,
  checkpointFallback,
  remoteBridgeBuild,
]

export const PATCH_DEFAULTS = {
  dsBotSubagents: true,
  dsBotManualCompact: true,
  dsBotCheckpointFallback: false,
}

const FLAG_BY_PATCH = new Map([
  ['ds-bot-allow-subagents', 'dsBotSubagents'],
  ['ds-bot-manual-compact', 'dsBotManualCompact'],
  ['ds-bot-manual-compact-command-gate', 'dsBotManualCompact'],
  ['ds-bot-checkpoint-fallback', 'dsBotCheckpointFallback'],
])

function switchEnabled(setting, defaults, flag) {
  const value = setting?.[flag]
  return value === undefined ? defaults[flag] === true : value === true
}

function platformEnabled(patch, platform) {
  return !Array.isArray(patch.platforms) || patch.platforms.includes(platform)
}

/** Resolve declarative gates; config flags are explicit user intent and win. */
export async function patchApplicability(patch, {
  profileDir,
  settings = {},
  platform = process.platform,
} = {}) {
  if (!platformEnabled(patch, platform)) {
    return { enabled: false, reason: `platform ${platform} not in ${JSON.stringify(patch.platforms)}` }
  }
  const flag = FLAG_BY_PATCH.get(patch.id)
  if (flag !== undefined && !switchEnabled(settings, PATCH_DEFAULTS, flag)) {
    return { enabled: false, reason: `${flag} is false` }
  }
  if (typeof patch.gate === 'function') {
    const result = await patch.gate({ profileDir, settings, platform })
    if (result?.enabled !== true) {
      return { enabled: false, reason: result?.reason || 'gate declined' }
    }
  }
  return { enabled: true, reason: 'eligible' }
}

export async function activePatches(options) {
  const out = []
  for (const patch of PATCHES) {
    const gate = await patchApplicability(patch, options)
    out.push({ patch, gate })
  }
  return out
}
