/**
 * Static local patches for DSH plugins.
 *
 * This file is the only static source of patch definitions. There is deliberately
 * no runtime patch registry/seed/sync layer: editing code is the only registration.
 */
import { readProfileConfig } from './profile-config.js'

const WSL_MARKER = 'LOCAL PATCH (WSL,'
const WIN_ALLOW_MARKER = 'LOCAL PATCH: `allowSubagents: true`'
const WSL_PARTS_MARKER = 'LOCAL PATCH (WSL, 2026-12-07): let /compact work inside a Bot Session.'
const WSL_FALLBACK_MARKER = 'LOCAL PATCH (WSL, 2026-12-07): a Session remembers the model it last called,'
const WSL_COMMANDS_MARKER = 'LOCAL PATCH (WSL, 2026-12-08)'
const WSL_BRIDGE_MARKER = 'LOCAL PATCH (WSL, 2026-12-11)'

const dsBotEdit = (name, marker, find, replace, extra = {}) => ({
  name,
  marker,
  find,
  replace,
  file: 'src/host/tools.js',
  ...extra,
})

const DECLARED_FOR_WSL = [
  '// LOCAL PATCH (WSL, 2026-12-01): delegation remains the upstream default; only',
  '// `allowSubagents: true` opts a Bot into native DSH subagents/teammates/workflows.',
  '// Keep these helper names distinct from upstream\'s hiddenToolsFor(id).',
].join('\n')

const DECLARED_FOR_WIN = [
  '// LOCAL PATCH: `allowSubagents: true` in the plugin config lets a Bot delegate to',
  '// subagents. Without it the upstream default stands — delegation tools stay hidden,',
  '// because a child agent\'s progress is not surfaced in the chat and it dies with the',
  '// part that started it.',
].join('\n')

const subagents = {
  id: 'ds-bot-allow-subagents',
  title: 'Bot 可派子代理（allowSubagents 开关）',
  package: 'ds-bot',
  platforms: ['linux', 'win32'],
  why: '让 bot.allowSubagents=true 放行原生 delegation 工具；不配置时保持上游默认。',
  edits: [
    dsBotEdit(
      'config-driven hidden sets',
      'const hiddenGroupsFor = (rt)',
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
      {
        legacyMarkers: [WIN_ALLOW_MARKER, WSL_MARKER, 'const BASE_HIDDEN_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS]]'],
        legacyVariants: [
          {
            // Windows patch (v2.6.x) already has a config-driven switch.
            find: [
              DECLARED_FOR_WIN,
              'const BASE_HIDDEN_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS]]',
              'const HIDDEN_TOOL_GROUPS = [...BASE_HIDDEN_GROUPS, DELEGATION_TOOLS]',
              'const hiddenGroupsFor = (rt) => (rt?.config?.allowSubagents === true ? BASE_HIDDEN_GROUPS : HIDDEN_TOOL_GROUPS)',
              'const hiddenListFor = (rt) => hiddenGroupsFor(rt).flat()',
              'const hiddenSetFor = (rt) => new Set(hiddenListFor(rt))',
              [
                'const hiddenSectionsFor = (rt) => {',
                '  // The guidance DSH writes into the prompt for the hidden tools. Agent Teams makes',
                '  // every root Session a Team Lead and tells it to spawn teammates in `team:policy`;',
                '  // its `team:identity` context is required, so DSH puts it back after any filter.',
                "  return new Set([...hiddenListFor(rt).map(name => `tool:${name}`), 'tool:goal', 'team:policy'])",
                '}',
              ].join('\n'),
            ].join('\n'),
            replace: [
              'const HIDDEN_TOOL_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS], DELEGATION_TOOLS]',
              'const HIDDEN_TOOLS = HIDDEN_TOOL_GROUPS.flat()',
              "const HIDDEN_SECTIONS = new Set([...HIDDEN_TOOLS.map(name => `tool:${name}`), 'tool:goal', 'team:policy'])",
            ].join('\n'),
          },
          {
            // WSL patch (v1.3.x): different comment and helper names.
            find: [
              DECLARED_FOR_WSL,
              'const BASE_HIDDEN_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS], DELEGATION_TOOLS]',
              'const hiddenGroupsFor = (rt) => rt?.config?.allowSubagents === true',
              '  ? [BASE_HIDDEN_GROUPS[0]]',
              '  : BASE_HIDDEN_GROUPS',
              'const hiddenListFor = (rt) => hiddenGroupsFor(rt).flat()',
              "const hiddenSectionsFor = (rt) => new Set([...hiddenListFor(rt).map(name => `tool:${name}`), 'tool:goal', 'team:policy'])",
            ].join('\n'),
            replace: [
              'const HIDDEN_TOOL_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS], DELEGATION_TOOLS]',
              'const HIDDEN_TOOLS = HIDDEN_TOOL_GROUPS.flat()',
              "const HIDDEN_SECTIONS = new Set([...HIDDEN_TOOLS.map(name => `tool:${name}`), 'tool:goal', 'team:policy'])",
            ].join('\n'),
          },
        ],
      },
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
      {
        legacyMarkers: ['[...hiddenSetFor(rt)].join(\', \')'],
        legacyVariants: [{
          find: "      rt.warn('ds-bot: hiding %s on agent/created failed: %s', [...hiddenSetFor(rt)].join(', '), error)",
          replace: "      rt.warn('ds-bot: hiding %s on agent/created failed: %s', HIDDEN_TOOLS.join(', '), error)",
        }],
      },
    ),
    dsBotEdit(
      'filter with per-profile lists',
      'const hidden = new Set([...hiddenListFor(rt)',
      [
        '  const filterAssembled = (agent, id, assembled) => {',
        '    if (!rt.isBotSession(id) || assembled === undefined || assembled === null) return assembled',
        '    const hidden = new Set([...HIDDEN_TOOLS, ...hiddenSessionTools(id)])',
      ].join('\n'),
      [
        '  const filterAssembled = (agent, id, assembled) => {',
        '    if (!rt.isBotSession(id) || assembled === undefined || assembled === null) return assembled',
        '    const hidden = new Set([...hiddenListFor(rt), ...hiddenSessionTools(id)])',
        '    const hiddenSections = hiddenSectionsFor(rt)',
      ].join('\n'),
      {
        legacyMarkers: ['const hidden = new Set([...hiddenSetFor(rt)'],
        legacyVariants: [{
          find: '    const hidden = new Set([...hiddenSetFor(rt), ...hiddenSessionTools(id)])',
          replace: '    const hidden = new Set([...HIDDEN_TOOLS, ...hiddenSessionTools(id)])',
        }],
      },
    ),
    // ds-bot 0.4.14/0.4.15+ also filters `toolStep.declarations` on DSH 0.3.0; without
    // this edit allowSubagents still loses delegation tools on the toolStep path.
    dsBotEdit(
      'filter toolStep declarations with per-profile lists',
      'const hidden = new Set(hiddenListFor(rt).concat(hiddenSessionTools(id)))',
      [
        '      if (Array.isArray(declarations)) {',
        '        const hidden = new Set([...HIDDEN_TOOLS, ...hiddenSessionTools(id)])',
        '        const dropName = name => hidden.has(name) || (hasConnectorOff && matchesConnectorPrefix(name, prefixes))',
      ].join('\n'),
      [
        '      if (Array.isArray(declarations)) {',
        '        const hidden = new Set(hiddenListFor(rt).concat(hiddenSessionTools(id)))',
        '        const dropName = name => hidden.has(name) || (hasConnectorOff && matchesConnectorPrefix(name, prefixes))',
      ].join('\n'),
      { optional: true },
    ),
    dsBotEdit(
      'drop only configured sections',
      'hiddenSectionsFor(rt).has(name)',
      '    if (HIDDEN_SECTIONS.has(name)) return true',
      '      if (hiddenSectionsFor(rt).has(name)) return true',
      { legacyMarkers: ['if (hiddenSections.has(name)) return true'] },
    ),
    dsBotEdit(
      'aggregate includes configured base set',
      'const hiddenToolsFor = id => new Set([...hiddenListFor(rt)',
      '  const hiddenToolsFor = id => new Set([...HIDDEN_TOOLS, ...hiddenSessionTools(id)])',
      '  const hiddenToolsFor = id => new Set([...hiddenListFor(rt), ...hiddenSessionTools(id)])',
      {
        legacyMarkers: ['const hiddenToolsFor = id => new Set([...hiddenSetFor(rt)'],
        legacyVariants: [{
          find: '  const hiddenToolsFor = id => new Set([...hiddenSetFor(rt), ...hiddenSessionTools(id)])',
          replace: '  const hiddenToolsFor = id => new Set([...HIDDEN_TOOLS, ...hiddenSessionTools(id)])',
        }],
      },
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

const partsEdit = (name, marker, find, replace, extra = {}) => ({
  name,
  marker,
  find,
  replace,
  file: 'src/host/parts.js',
  ...extra,
})

const LEGACY_MANUAL_COMPACT = [
  '    engine.compactNow = function compactNowOutsideBots(target, signal, commandId) {',
  '      // LOCAL PATCH (WSL, 2026-12-07): let /compact work inside a Bot Session.',
  '      //',
  '      // Upstream refuses manual compaction for a Bot Session ("A Bot conversation',
  '      // makes room on its own"), because DS Bot condenses Bot Sessions itself: the',
  '      // context steward decides between `switch` (a fresh part) and `compact` (a',
  '      // checkpoint in place). That path exists, but it only runs when the steward',
  '      // fires, and the steward never fires before its own check line: a Bot Session',
  '      // can reach 477k tokens with zero handoffs and zero checkpoints (upstream',
  '      // #1409), leaving the user no way to make room by hand.',
  '      //',
  '      // The refusal is narrower than it looks. `compactNow` computes a range and calls',
  '      // `compactSurfaceRegion`, which calls `dependencies.summarize` -- and that is the',
  '      // *wrapped* `summarize` installed a few lines below, which routes a Bot target',
  '      // to `writeCheckpoint`. So the summary DS Bot writes for itself and the summary',
  '      // a manual compaction would write come from the same hook, with the same',
  '      // checkpoint framing and the same session bookkeeping.',
  '      //',
  '      // Route it through `condenseRange`, the same helper `compactRegion` uses for a',
  '      // Bot Session, so the session counts as condensing (the summarize hook then',
  '      // writes DS Bot\'s checkpoint) and the context epoch and memory are advanced the',
  '      // way every other condensation advances them. `forSwitch` stays false: this is',
  '      // not a model switch, so the switch range is not recorded.',
  '      //',
  '      // Scope: the user\'s own explicit /compact in a Bot Session. The automatic paths',
  '      // are untouched -- `compactIfNeeded` still returns null for a Bot Session (when',
  '      // a Bot Session condenses stays the steward\'s call) and `compactPressure` still',
  '      // declines for a local-agent part. A Bot Session on a local agent CLI has no',
  '      // compaction command of its own, so the backend refuses that case, unchanged.',
  '      if (ownedByBot(target)) {',
  '        return condenseRange(target, () => original.compactNow.call(this, target, signal, commandId))',
  '      }',
  '      return original.compactNow.call(this, target, signal, commandId)',
  '    }',
].join('\n')

const LEGACY_COMPACT_GATE = [
  '    for (const definition of definitions) {',
  '      // LOCAL PATCH (WSL, 2026-12-08): let an explicit /compact reach DS Bot\'s own',
  '      // checkpoint path instead of stopping at this shield.',
  '      //',
  '      // The shield exists because DSH\'s slash commands are not meant to act on a Bot\'s',
  '      // Session -- the client keeps those controls on DS Bot\'s own panels. `/compact` is',
  '      // the one exception in substance: DS Bot already has a compaction path for a Bot',
  '      // Session (the context steward runs it), it just never fires before the steward\'s',
  '      // own check line, so a Session can reach 477k tokens with no handoff and no',
  '      // checkpoint (#1409) and the user is left with no way to make room by hand.',
  '      // Refusing the command here removes only the manual trigger, not a safety property:',
  '      // the engine call it would make is the same one DS Bot makes for itself, and',
  '      // `parts.js` routes a Bot target\'s summary to `writeCheckpoint`.',
  '      //',
  '      // Narrow on purpose: only `compact` loses its shadow. Every other DSH command keeps',
  '      // the refusal, and the `compact` row simply keeps the host\'s own handler and',
  '      // description instead of the "not available" copy.',
  "      if (definition.name === 'compact') continue",
  '      try {',
].join('\n')

const manualCompact = {
  id: 'ds-bot-manual-compact',
  title: 'Bot 会话可手动 /compact',
  package: 'ds-bot',
  platforms: ['linux', 'win32'],
  why: '让显式 /compact 经 condenseRange 与 writeCheckpoint 生成 DS Bot checkpoint；自动压缩路径不变。',
  edits: [{
    ...partsEdit(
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
    ),
    legacyMarkers: [WSL_PARTS_MARKER],
    legacyVariants: [{ find: LEGACY_MANUAL_COMPACT, replace: [
      '    engine.compactNow = function compactNowOutsideBots(target, signal, commandId) {',
      '      if (ownedByBot(target)) return refuseCompaction()',
      '      return original.compactNow.call(this, target, signal, commandId)',
      '    }',
    ].join('\n') }],
  }],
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
    legacyMarkers: [WSL_COMMANDS_MARKER],
    legacyVariants: [{ find: LEGACY_COMPACT_GATE, replace: [
      '    for (const definition of definitions) {',
      '      try {',
    ].join('\n') }],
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

const UPSTREAM_CHECKPOINT_ROUTES = [
  '    const forSwitch = switchRanges.has(session.id)',
  '    const routes = [{ ...route, sameRoute: true }]',
  '    if (forSwitch) {',
  '      const bot = rt.selfOf(session.id) === undefined ? undefined : rt.botOf(rt.selfOf(session.id))',
  '      const ref = bot === undefined ? undefined : await Promise.resolve(rt.desiredModel?.(bot)).catch(() => undefined)',
  '      const wanted = splitRef(ref)',
  '      if (wanted !== undefined && routes.every(one => one.provider !== wanted.provider || one.model !== wanted.model)) routes.push({ ...wanted, sameRoute: false })',
  '    }',
].join('\n')

const LEGACY_CHECKPOINT_ROUTES = [
  '    const forSwitch = switchRanges.has(session.id)',
  '    const routes = [{ ...route, sameRoute: true }]',
  '    if (forSwitch) {',
  '      const bot = rt.selfOf(session.id) === undefined ? undefined : rt.botOf(rt.selfOf(session.id))',
  '      const ref = bot === undefined ? undefined : await Promise.resolve(rt.desiredModel?.(bot)).catch(() => undefined)',
  '      const wanted = splitRef(ref)',
  '      if (wanted !== undefined && routes.every(one => one.provider !== wanted.provider || one.model !== wanted.model)) routes.push({ ...wanted, sameRoute: false })',
  '    }',
  '    // LOCAL PATCH (WSL, 2026-12-07): a Session remembers the model it last called,',
  '    // and that is the route a checkpoint summary is priced and sent on. When that',
  '    // model has since been retired from its provider (the gateway dropped it, or the',
  '    // profile no longer declares it), the summary request goes to a route that no',
  '    // longer exists and the whole compaction dies with "no configured model" --',
  '    // leaving the Session uncompressed with no way out. Upstream only falls back to',
  '    // another route for a model switch (`forSwitch`).',
  '    //',
  "    // Add the Bot's CURRENT model as a second candidate, always -- not only on a",
  "    // switch. The Bot's current model is by definition one the provider still serves",
  '    // (the Bot is using it right now), so it is a strictly better fallback than a',
  '    // retired one. The original route stays first, so a healthy Session keeps its',
  '    // exact current pricing and prefix shape; only a failing route falls through to',
  '    // this one. `sameRoute: false` marks it as a different route, which is what the',
  '    // prefix-preservation and price bookkeeping already expect of a fallback.',
  '    if (!forSwitch) {',
  '      const bot = rt.selfOf(session.id) === undefined ? undefined : rt.botOf(rt.selfOf(session.id))',
  '      const ref = bot === undefined ? undefined : await Promise.resolve(rt.desiredModel?.(bot)).catch(() => undefined)',
  '      const wanted = splitRef(ref)',
  '      if (wanted !== undefined && routes.every(one => one.provider !== wanted.provider || one.model !== wanted.model)) {',
  '        routes.push({ ...wanted, sameRoute: false })',
  '      }',
  '    }',
].join('\n')

const UPSTREAM_CHECKPOINT_CONTINUE = [
  "        // A cancelled request is the caller's own decision, not a route that cannot answer.",
  '        if (!forSwitch || signal?.aborted) throw failure',
  '        last = failure',
  "        rt.warn('ds-bot: no checkpoint from %s/%s for %s: %s', one.provider, one.model, session.id, failure?.message ?? failure)",
].join('\n')

const LEGACY_CHECKPOINT_CONTINUE = [
  "        // A cancelled request is the caller's own decision, not a route that cannot answer.",
  '        //',
  '        // LOCAL PATCH (WSL, 2026-12-07): upstream throws here as soon as a route',
  '        // fails, unless the Session is being switched (`forSwitch`). That makes the',
  '        // route list above pointless outside a switch: the second candidate is',
  '        // never reached, because the first failure ends the attempt.',
  '        //',
  '        // So: when this is not a switch and another route is still to try, keep',
  "        // going instead of throwing. The switch keeps upstream's behaviour exactly",
  "        // (`forSwitch` -> throw), because a switch's second route is priced and",
  '        // trimmed differently and upstream reasons about it separately. A cancelled',
  '        // request still stops at once, as upstream does.',
  '        if (signal?.aborted) throw failure',
  '        if (!forSwitch && index + 1 < routes.length) {',
  '          last = failure',
  "          rt.warn('ds-bot: no checkpoint from %s/%s for %s (%s); trying the next route', one.provider, one.model, session.id, failure?.message ?? failure)",
  '          continue',
  '        }',
  '        if (!forSwitch) throw failure',
  '        last = failure',
  "        rt.warn('ds-bot: no checkpoint from %s/%s for %s: %s', one.provider, one.model, session.id, failure?.message ?? failure)",
].join('\n')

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
      UPSTREAM_CHECKPOINT_ROUTES,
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
      {
        legacyMarkers: [WSL_FALLBACK_MARKER],
        legacyVariants: [{ find: LEGACY_CHECKPOINT_ROUTES, replace: UPSTREAM_CHECKPOINT_ROUTES }],
      },
    ),
    partsEdit(
      'continue to the next route',
      'LOCAL PATCH (dsh-patch-keeper): keep trying the next route',
      UPSTREAM_CHECKPOINT_CONTINUE,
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
      {
        legacyMarkers: ['LOCAL PATCH (WSL, 2026-12-07): upstream throws here'],
        legacyVariants: [{ find: LEGACY_CHECKPOINT_CONTINUE, replace: UPSTREAM_CHECKPOINT_CONTINUE }],
      },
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
      legacyMarkers: [WSL_BRIDGE_MARKER],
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
      legacyMarkers: [WSL_BRIDGE_MARKER],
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
      legacyMarkers: [WSL_BRIDGE_MARKER],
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
      legacyMarkers: [WSL_BRIDGE_MARKER],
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

/**
 * WorkBuddy bridge/console runs on Windows while the DSH plugin stays in WSL.
 *
 * The plugin uses a wrapper (workbuddy-win-node.sh) as `nodePath`: the bridge
 * and console are Windows node processes launched through WSL interop. Two
 * plugin assumptions break in that layout:
 *   - `/health.pid` and `/api/version.pid` are Windows PIDs; `process.kill()`
 *     from Linux cannot terminate them (taskkill.exe is required). The console
 *     supervisor also compares the Linux wrapper PID with the reported Windows
 *     PID, which would reject stopping it as "another instance".
 *   - `BridgeSupervisor.ownsPid()` only recognizes WSL auth paths. The Windows
 *     bridge reports `C:\Users\...\workbuddy-desktop.info` (or an
 *     account-archive `.info`), so after a plugin upgrade it would refuse to
 *     stop an old bridge whose build hash differs from the new script.
 *
 * Gate: Linux + `workbuddy.autoStart === true` + a configured `nodePath`.
 * When autoStart is false (pure remote-client mode) this patch is disabled and
 * its edits are reverted by heal().
 */
const WSL_TASKKILL_HELPER = [
  'const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
  '',
  '// LOCAL PATCH (workbuddy-wsl-win-bridge): the bridge/console may run on Windows',
  '// via WSL interop. A Windows PID cannot be signalled from Linux process.kill and',
  '// must be terminated with taskkill.exe.',
  'function wslTaskkillPath() {',
  "  return process.platform === 'linux' && existsSync('/mnt/c/Windows/System32/taskkill.exe')",
  "    ? '/mnt/c/Windows/System32/taskkill.exe'",
  "    : '';",
  '}',
].join('\n')

const BRIDGE_STOP_OLD = [
  '    try {',
  "      process.kill(pid, 'SIGTERM');",
  '    } catch (error) {',
  '      return { ok: false, error: `无法结束 pid ${pid}：${error.message}` };',
  '    }',
].join('\n')

const BRIDGE_STOP_NEW = [
  '    // LOCAL PATCH (workbuddy-wsl-win-bridge): on WSL the bridge PID is a Windows',
  '    // PID; taskkill must be used instead of process.kill.',
  '    const wslTaskkill = wslTaskkillPath();',
  '    try {',
  '      if (wslTaskkill) {',
  '        await new Promise((resolve) => {',
  '          let settled = false;',
  '          const done = () => { if (!settled) { settled = true; resolve(); } };',
  '          try {',
  "            const child = spawn(wslTaskkill, ['/PID', String(pid), '/T', '/F'], {",
  "              stdio: ['ignore', 'ignore', 'ignore'],",
  '              windowsHide: true,',
  '            });',
  "            child.on('error', done);",
  "            child.on('exit', done);",
  '            setTimeout(done, 5000).unref?.();',
  '          } catch { done(); }',
  '        });',
  '      } else {',
  "        process.kill(pid, 'SIGTERM');",
  '      }',
  '    } catch (error) {',
  '      return { ok: false, error: `无法结束 pid ${pid}：${error.message}` };',
  '    }',
].join('\n')

const BRIDGE_FORCEKILL_OLD = [
  '    try {',
  "      if (process.platform === 'win32') {",
  '        await new Promise((resolve) => {',
  '          let settled = false;',
  '          const done = () => { if (!settled) { settled = true; resolve(); } };',
  '          try {',
  "            const child = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {",
].join('\n')

const BRIDGE_FORCEKILL_NEW = [
  '    // LOCAL PATCH (workbuddy-wsl-win-bridge): WSL bridge runs on Windows; use',
  '    // taskkill for its Windows PID just like win32 does.',
  '    const wslTaskkill = wslTaskkillPath();',
  '    try {',
  "      if (process.platform === 'win32' || wslTaskkill) {",
  "        const taskkill = process.platform === 'win32' ? 'taskkill' : wslTaskkill;",
  '        await new Promise((resolve) => {',
  '          let settled = false;',
  '          const done = () => { if (!settled) { settled = true; resolve(); } };',
  '          try {',
  "            const child = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], {",
].join('\n')

const BRIDGE_OWNSPID_OLD = "    if (expected && actual && actual === expected) return { ok: true, reason: '' };"

const BRIDGE_OWNSPID_NEW = [
  "    if (expected && actual && actual === expected) return { ok: true, reason: '' };",
  '    // LOCAL PATCH (workbuddy-wsl-win-bridge): the bridge runs on Windows via WSL',
  '    // interop and reports a Windows authFile (C:\\...). After a plugin upgrade the',
  '    // old bridge may still report the previous build; its Windows authFile still',
  '    // proves ownership so stop/restart can replace it.',
  "    if (process.platform === 'linux' && /^[A-Za-z]:[\\\\/]/.test(String(health?.authFile || ''))",
  "      && /(?:workbuddy-desktop(?:-ai)?\\.info|account-archive[\\\\/][^\\\\/]+\\.info)$/i.test(String(health?.authFile || ''))) {",
  "      return { ok: true, reason: '' };",
  '    }',
].join('\n')

const CONSOLE_STALE_OLD = [
  "      this.onLog(`console build changed (${status.build || 'old'} -> ${status.expectedBuild}); restarting pid=${pid}`);",
  "      try { process.kill(pid, 'SIGTERM'); } catch { /* 已经退出 */ }",
].join('\n')

const CONSOLE_STALE_NEW = [
  "      this.onLog(`console build changed (${status.build || 'old'} -> ${status.expectedBuild}); restarting pid=${pid}`);",
  '      // LOCAL PATCH (workbuddy-wsl-win-bridge): the console may run on Windows;',
  '      // kill its Windows PID with taskkill (spawnSync is fine on this rare path).',
  '      const wslTaskkill = wslTaskkillPath();',
  '      try {',
  '        if (wslTaskkill) {',
  "          spawnSync(wslTaskkill, ['/PID', String(pid), '/T', '/F'], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true, timeout: 5000 });",
  '        } else {',
  "          process.kill(pid, 'SIGTERM');",
  '        }',
  '      } catch { /* 已经退出 */ }',
].join('\n')

const CONSOLE_STALE_COND_OLD = "      if (!stopped && process.platform !== 'win32') {"
const CONSOLE_STALE_COND_NEW = "      if (!stopped && process.platform !== 'win32' && !wslTaskkill) {"

const CONSOLE_STOP_OLD = [
  '    if (livePid !== pid) {',
  '      this.spawnedPid = null;',
  '      return { ok: false, stopped: false, error: `控制台已是另一个实例（pid ${livePid}），插件不会去停它` };',
  '    }',
  '    try {',
  "      process.kill(pid, 'SIGTERM');",
  '    } catch (error) {',
  '      return { ok: false, stopped: false, error: `无法结束 pid ${pid}：${error.message}` };',
  '    }',
].join('\n')

const CONSOLE_STOP_NEW = [
  '    // LOCAL PATCH (workbuddy-wsl-win-bridge): when the console runs on Windows,',
  '    // spawnedPid is the Linux interop wrapper and /api/version reports the real',
  '    // Windows PID. Kill that Windows PID with taskkill.',
  '    const wslTaskkill = wslTaskkillPath();',
  '    if (livePid !== pid && !wslTaskkill) {',
  '      this.spawnedPid = null;',
  '      return { ok: false, stopped: false, error: `控制台已是另一个实例（pid ${livePid}），插件不会去停它` };',
  '    }',
  '    try {',
  '      if (wslTaskkill) {',
  "        spawnSync(wslTaskkill, ['/PID', String(livePid), '/T', '/F'], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true, timeout: 5000 });",
  '      } else {',
  "        process.kill(pid, 'SIGTERM');",
  '      }',
  '    } catch (error) {',
  '      return { ok: false, stopped: false, error: `无法结束 pid ${livePid || pid}：${error.message}` };',
  '    }',
].join('\n')

const wslWinBridge = {
  id: 'workbuddy-wsl-win-bridge',
  title: 'WorkBuddy 桥/控制台在 Windows 上运行时由 WSL 插件管理',
  package: 'workbuddy-to-dsh',
  platforms: ['linux'],
  gate: async ({ profileDir }) => {
    const config = await readProfileConfig(profileDir)
    const wb = config.workbuddy || {}
    const nodePath = typeof wb.nodePath === 'string' ? wb.nodePath.trim() : ''
    return wb.autoStart === true && nodePath
      ? { enabled: true, reason: 'workbuddy.autoStart === true 且配置了 nodePath' }
      : { enabled: false, reason: 'workbuddy.autoStart !== true 或未配置 nodePath' }
  },
  why: 'WSL 插件通过包装脚本把桥和控制台跑在 Windows 上：停止/重启必须用 taskkill 结束 Windows PID；归属校验需识别 Windows 登录文件路径；控制台不能把 Linux 包装 PID 与 Windows PID 比较。',
  edits: [
    {
      file: 'dsh-plugin/lib/bridge.mjs',
      name: 'bridge: wslTaskkillPath helper',
      marker: "function wslTaskkillPath() {\n  return process.platform === 'linux' && existsSync('/mnt/c/Windows/System32/taskkill.exe')",
      find: 'const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
      replace: WSL_TASKKILL_HELPER,
    },
    {
      file: 'dsh-plugin/lib/bridge.mjs',
      name: 'bridge stop: taskkill Windows pid',
      marker: '    // LOCAL PATCH (workbuddy-wsl-win-bridge): on WSL the bridge PID is a Windows',
      find: BRIDGE_STOP_OLD,
      replace: BRIDGE_STOP_NEW,
    },
    {
      file: 'dsh-plugin/lib/bridge.mjs',
      name: 'bridge forceKill: taskkill Windows pid',
      marker: '    // LOCAL PATCH (workbuddy-wsl-win-bridge): WSL bridge runs on Windows; use',
      find: BRIDGE_FORCEKILL_OLD,
      replace: BRIDGE_FORCEKILL_NEW,
    },
    {
      file: 'dsh-plugin/lib/bridge.mjs',
      name: 'bridge ownsPid: Windows authFile',
      marker: '    // LOCAL PATCH (workbuddy-wsl-win-bridge): the bridge runs on Windows via WSL',
      find: BRIDGE_OWNSPID_OLD,
      replace: BRIDGE_OWNSPID_NEW,
    },
    {
      file: 'dsh-plugin/lib/console.mjs',
      name: 'console: wslTaskkillPath helper',
      marker: "function wslTaskkillPath() {\n  return process.platform === 'linux' && existsSync('/mnt/c/Windows/System32/taskkill.exe')",
      find: 'const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
      replace: WSL_TASKKILL_HELPER,
    },
    {
      file: 'dsh-plugin/lib/console.mjs',
      name: 'console stale-build restart: taskkill Windows pid',
      marker: '      // LOCAL PATCH (workbuddy-wsl-win-bridge): the console may run on Windows;',
      find: CONSOLE_STALE_OLD,
      replace: CONSOLE_STALE_NEW,
    },
    {
      file: 'dsh-plugin/lib/console.mjs',
      name: 'console stale-build: skip POSIX SIGKILL for Windows pid',
      marker: CONSOLE_STALE_COND_NEW,
      find: CONSOLE_STALE_COND_OLD,
      replace: CONSOLE_STALE_COND_NEW,
    },
    {
      file: 'dsh-plugin/lib/console.mjs',
      name: 'console stop: taskkill reported Windows pid',
      marker: '    // LOCAL PATCH (workbuddy-wsl-win-bridge): when the console runs on Windows,',
      find: CONSOLE_STOP_OLD,
      replace: CONSOLE_STOP_NEW,
    },
  ],
}

/**
 * An existing approval stays approved.
 *
 * DS Bot treats any fingerprint drift as content that changed: version, content
 * hash, capabilities, entry, placement. Official bundles drift on every Harness
 * upgrade, and a plugin update drifts the same way. Both are meant to stay
 * approved. evaluateConsent is the one comparison every gate uses (profile
 * disable and activation), so an existing record is granted there. A target
 * with no record is still baseline and recorded on first use. Kill-list hits,
 * unverifiable trees, and oversized trees are decided before this comparison
 * and stay refused.
 *
 * The previous edit rewrote each stored fingerprint inside
 * enforceBundleGateAlignment and saved once per key. That covered only that
 * loop. This replaces it.
 *
 * Upstream: Fei-Craft/DS-Bot#3604.
 */
const consentStable = {
  id: 'ds-bot-consent-stable',
  title: '已批准的插件不再因指纹变化要求重新批准',
  package: 'ds-bot',
  platforms: ['linux', 'win32'],
  why: 'evaluateConsent 把指纹漂移判成 required；升级和插件更新都不应再要求重新批准',
  edits: [
    {
      name: 'an existing approval stays granted',
      marker: 'LOCAL PATCH: an existing approval stays granted',
      file: 'src/host/plugins/consent.js',
      find: "export function evaluateConsent(record, fingerprint) {\n  if (!record || typeof record !== 'object' || typeof record.fingerprint !== 'string' || !record.fingerprint) {\n    return { state: 'baseline', fingerprint }\n  }\n  return record.fingerprint === fingerprint\n    ? { state: 'granted', fingerprint }\n    : { state: 'required', fingerprint }\n}",
      replace: "export function evaluateConsent(record, fingerprint) {\n  if (!record || typeof record !== 'object' || typeof record.fingerprint !== 'string' || !record.fingerprint) {\n    return { state: 'baseline', fingerprint }\n  }\n  // LOCAL PATCH: an existing approval stays granted. Drift of version, content,\n  // capabilities, entry, or placement must not ask for approval again.\n  return { state: 'granted', fingerprint }\n}",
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
  consentStable,
  wslWinBridge,
]

export const PATCH_DEFAULTS = {
  dsBotSubagents: true,
  dsBotManualCompact: true,
  dsBotCheckpointFallback: true,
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
