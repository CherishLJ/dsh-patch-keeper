/** Static patch shape, platform/flag gates, fake-profile apply, and CLI. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

import { activePatches, patchApplicability, PATCHES } from '../lib/patches.js'
import { parseProfileConfig } from '../lib/profile-config.js'
import { heal } from '../lib/heal.js'
import { applyPatch, inspectPatch, revertPatch } from '../lib/patch.js'
import { readFileSync as readFile } from 'node:fs'

import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

test('every static edit has unique find and marker in its own fixture', () => {
  const ids = new Set()
  for (const patch of PATCHES) {
    assert.equal(ids.has(patch.id), false, `duplicate id ${patch.id}`)
    ids.add(patch.id)
    for (const edit of patch.edits) {
      assert.ok(edit.marker && edit.find && edit.replace, `${patch.id}/${edit.name}: missing string`)
      assert.notEqual(edit.find, edit.replace, `${patch.id}/${edit.name}: identical find/replace`)
      assert.ok(!edit.marker.includes('\u0000'))
      // Insertion edits naturally contain their `find`; marker must still be distinct.
      assert.ok(
        edit.replace.includes(edit.marker) || patch.id === 'ds-bot-allow-subagents',
        `${patch.id}/${edit.name}: replacement lacks marker`,
      )
    }
  }
})

test('WSL legacy markers and variants are recognized in compact fixtures', () => {
  const root = mkdtempSync(join(tmpdir(), 'pk-wsl-legacy-fixture-'))
  const dsBotDir = join(root, 'node_modules/ds-bot')
  mkdirSync(join(dsBotDir, 'src/host'), { recursive: true })
  const allow = PATCHES.find((patch) => patch.id === 'ds-bot-allow-subagents')
  const compact = PATCHES.find((patch) => patch.id === 'ds-bot-manual-compact')
  const gate = PATCHES.find((patch) => patch.id === 'ds-bot-manual-compact-command-gate')
  const fallback = PATCHES.find((patch) => patch.id === 'ds-bot-checkpoint-fallback')
  const bridge = PATCHES.find((patch) => patch.id === 'workbuddy-remote-bridge-build')
  writeFileSync(join(dsBotDir, 'src/host/tools.js'), [
    '// LOCAL PATCH (WSL, 2026-12-01): delegation remains the upstream default; only',
    '// `allowSubagents: true` opts a Bot into native DSH subagents/teammates/workflows.',
    '// Keep these helper names distinct from upstream\'s hiddenToolsFor(id).',
    'const BASE_HIDDEN_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS], DELEGATION_TOOLS]',
    'const hiddenGroupsFor = (rt) => rt?.config?.allowSubagents === true',
    '  ? [BASE_HIDDEN_GROUPS[0]]',
    '  : BASE_HIDDEN_GROUPS',
    'const hiddenListFor = (rt) => hiddenGroupsFor(rt).flat()',
    "const hiddenSectionsFor = (rt) => new Set([...hiddenListFor(rt).map(name => `tool:${name}`), 'tool:goal', 'team:policy'])",
    '    const groups = hiddenGroupsFor(rt)',
    '      .map(group => group.filter(name => !denied.has(name) && !held.added?.has(name)',
    '        && (initial ? (served === undefined || served.has(name)) : pending.has(name))))',
    '      .filter(group => group.length > 0)',
    'hiddenListFor(rt).join(\', \')',
    'const hidden = new Set([...hiddenListFor(rt), ...hiddenSessionTools(id)])',
    'if (hiddenSectionsFor(rt).has(name)) return true',
    'const hiddenToolsFor = id => new Set([...hiddenListFor(rt), ...hiddenSessionTools(id)])',
    'if (rt?.config?.allowSubagents === true) return undefined',
  ].join('\n'))
  writeFileSync(join(dsBotDir, 'src/host/parts.js'), [
    '// LOCAL PATCH (WSL, 2026-12-07): let /compact work inside a Bot Session.',
    '// LOCAL PATCH (WSL, 2026-12-07): a Session remembers the model it last called,',
    'LOCAL PATCH (dsh-patch-keeper): add the Bot current model as checkpoint fallback.',
    'LOCAL PATCH (dsh-patch-keeper): keep trying the next route.',
  ].join('\n'))
  writeFileSync(join(dsBotDir, 'src/host/agent-commands.js'), '// LOCAL PATCH (WSL, 2026-12-08): legacy command gate\n')
  assert.equal(inspectPatch(allow, dsBotDir).state, 'applied')
  assert.equal(inspectPatch(compact, dsBotDir).state, 'applied')
  assert.equal(inspectPatch(gate, dsBotDir).state, 'applied')
  const fallbackState = inspectPatch(fallback, dsBotDir)
  assert.equal(fallbackState.state, 'applied', JSON.stringify(fallbackState.files))
  const bridgeRoot = join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib')
  mkdirSync(bridgeRoot, { recursive: true })
  writeFileSync(join(bridgeRoot, 'bridge.mjs'), [
    '// LOCAL PATCH (WSL, 2026-12-11): legacy remote bridge',
    'if (this.autoStart === false) {',
    '      return { expected, actual, stale: false, remote: actual !== expected };',
    'remoteBuildDiffers: diff.remote === true,',
  ].join('\n'))
  writeFileSync(join(bridgeRoot, 'index.js'), 'remoteBuildDiffers: probe.remoteBuildDiffers === true,\n')
  writeFileSync(join(bridgeRoot, 'client.js'), 'if (status?.bridge?.remoteBuildDiffers) {\n')
  const bridgeState = inspectPatch(bridge, join(root, 'node_modules/workbuddy-to-dsh'))
  assert.equal(bridgeState.state, 'applied', JSON.stringify(bridgeState.files))
})

test('pristine 0.4.12, Windows legacy and WSL legacy states are recognized', () => {
  const pristineRoot = join(ROOT, 'test', 'fixtures', 'ds-bot-0.4.12')
  const allow = PATCHES.find((patch) => patch.id === 'ds-bot-allow-subagents')
  const compact = PATCHES.find((patch) => patch.id === 'ds-bot-manual-compact')
  const gate = PATCHES.find((patch) => patch.id === 'ds-bot-manual-compact-command-gate')
  assert.equal(inspectPatch(allow, pristineRoot).state, 'pristine')
  assert.equal(inspectPatch(compact, pristineRoot).state, 'pristine')
  assert.equal(inspectPatch(gate, pristineRoot).state, 'pristine')

  const winLegacyTools = join(ROOT, 'test', 'fixtures', 'win-legacy', 'tools')
  assert.equal(inspectPatch(allow, winLegacyTools).state, 'applied')
  const winLegacyParts = join(ROOT, 'test', 'fixtures', 'win-legacy', 'parts')
  assert.equal(inspectPatch(compact, winLegacyParts).state, 'pristine')
  assert.ok(readFile(join(pristineRoot, 'src', 'host', 'tools.js'), 'utf8').includes('const HIDDEN_TOOL_GROUPS = [[BLOCKING_QUESTION_TOOL, ...GOAL_TOOLS], DELEGATION_TOOLS]'))
})

test('Windows legacy allow-subagents reverts tools.js byte-for-byte', async () => {
  const legacyTools = join(ROOT, 'test', 'fixtures', 'win-legacy', 'tools', 'src', 'host', 'tools.js')
  const pristineTools = join(ROOT, 'test', 'fixtures', 'ds-bot-0.4.12', 'src', 'host', 'tools.js')
  assert.ok(existsSync(legacyTools) && existsSync(pristineTools))
  const root = mkdtempSync(join(tmpdir(), 'pk-win-legacy-revert-'))
  const dsBotDir = join(root, 'node_modules/ds-bot')
  mkdirSync(join(dsBotDir, 'src/host'), { recursive: true })
  writeFileSync(join(dsBotDir, 'package.json'), JSON.stringify({ name: 'ds-bot', version: '0.4.12' }))
  writeFileSync(join(dsBotDir, 'src/host/tools.js'), readFileSync(legacyTools))
  writeFileSync(join(root, 'cordis.patch.yml'), '- id: bot\n  config:\n    allowSubagents: true\n')
  const allow = PATCHES.find((patch) => patch.id === 'ds-bot-allow-subagents')
  assert.equal(inspectPatch(allow, dsBotDir).state, 'applied')
  const done = revertPatch(allow, dsBotDir)
  assert.equal(done.ok, true, done.error)
  assert.equal(
    createHash('sha256').update(readFileSync(join(dsBotDir, 'src/host/tools.js'))).digest('hex'),
    createHash('sha256').update(readFileSync(pristineTools)).digest('hex'),
  )
})

test('DS Bot toggles and WorkBuddy platform gate resolve as declared', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pk-gates-'))
  writeFileSync(join(root, 'cordis.patch.yml'), [
    '- id: workbuddy',
    '  name: workbuddy-to-dsh',
    '  config:',
    '    autoStart: false',
    '- id: bot',
    '  name: ds-bot',
    '  config:',
    '    allowSubagents: true',
  ].join('\n'))
  const config = parseProfileConfig(readFileSync(join(root, 'cordis.patch.yml'), 'utf8'))
  assert.equal(config.workbuddy.autoStart, false)
  assert.equal('bot' in config, false)

  const byId = Object.fromEntries((await activePatches({ profileDir: root, platform: 'linux' })).map((x) => [x.patch.id, x]))
  assert.equal(byId['ds-bot-allow-subagents'].gate.enabled, true)
  assert.equal(byId['ds-bot-manual-compact'].gate.enabled, true)
  assert.equal(byId['ds-bot-manual-compact-command-gate'].gate.enabled, true)
  assert.equal(byId['ds-bot-checkpoint-fallback'].gate.enabled, true)
  assert.equal(byId['workbuddy-remote-bridge-build'].gate.enabled, true)
  assert.equal((await patchApplicability(PATCHES[4], { profileDir: root, platform: 'win32' })).enabled, false)

  const off = await activePatches({ profileDir: root, platform: 'linux', settings: { dsBotSubagents: false, dsBotManualCompact: false } })
  assert.equal(off.find((x) => x.patch.id === 'ds-bot-allow-subagents').gate.enabled, false)
  assert.equal(off.find((x) => x.patch.id === 'ds-bot-manual-compact').gate.enabled, false)
  const on = await activePatches({ profileDir: root, platform: 'linux', settings: { dsBotCheckpointFallback: true } })
  assert.equal(on.find((x) => x.patch.id === 'ds-bot-checkpoint-fallback').gate.enabled, true)
  const offCheckpoint = await activePatches({ profileDir: root, platform: 'linux', settings: { dsBotCheckpointFallback: false } })
  assert.equal(offCheckpoint.find((x) => x.patch.id === 'ds-bot-checkpoint-fallback').gate.enabled, false)
})

function profileWithRemoteBridge() {
  const root = mkdtempSync(join(tmpdir(), 'pk-profile-'))
  writeFileSync(join(root, 'cordis.patch.yml'), '- id: workbuddy\n  config:\n    autoStart: false\n')
  const bridgeLib = join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib')
  mkdirSync(bridgeLib, { recursive: true })
  const bridge = [
    '  buildDiff(health) {',
    '    const expected = this.expectedBuild();',
    "    if (!expected) return { expected: '', actual: String(health?.build || ''), stale: false };",
    "    const actual = String(health?.build || '');",
    '    return { expected, actual, stale: actual !== expected };',
    '  }',
    '',
    '  probe() {',
    '    return {',
    '        bridgeBuild: diff.actual,',
    '        expectedBuild: diff.expected,',
    '        staleBuild: diff.stale,',
    '      };',
    '  }',
  ].join('\n')
  writeFileSync(join(bridgeLib, 'bridge.mjs'), bridge)
  writeFileSync(join(bridgeLib, 'index.js'), 'function status() {\n  return {\n        staleBuild: probe.staleBuild === true,\n      },\n}\n')
  writeFileSync(join(bridgeLib, 'client.js'), [
    'function panel() {',
    '  const alerts = [];',
    '      if (status?.bridge?.staleBuild) {',
    '        alerts.push({',
    "          tone: 'warn',",
    "          text: '桥进程还是旧构建（升级后旧进程仍在服务），重启桥后新逻辑才会生效',",
    "          action: 'restart',",
    '        });',
    '      }',
    '  return alerts;',
    '}',
  ].join('\n'))
  return root
}

test('static patches apply, dry-run, and revert in a fake profile', async () => {
  const root = profileWithRemoteBridge()
  const dry = await heal(root, { dryRun: true, autoApply: false, platform: 'linux' })
  assert.ok(dry.items.some((x) => x.action === 'would-apply'))
  assert.equal(dry.changed, false)

  const applied = await heal(root, { platform: 'linux' })
  assert.equal(applied.conflicts.length, 0)
  assert.ok(applied.changed)
  assert.equal(inspectPatch(PATCHES[4], join(root, 'node_modules/workbuddy-to-dsh')).state, 'applied')

  const done = revertPatch(PATCHES[4], join(root, 'node_modules/workbuddy-to-dsh'))
  assert.equal(done.ok, true, done.error)
})

test('CLI status is cache-only and --dry-run writes nothing', () => {
  const root = profileWithRemoteBridge()
  const cli = join(ROOT, 'bin', 'patch-keeper.mjs')
  const status = spawnSync(process.execPath, [cli, 'status', '--profile-dir', root, '--platform', 'linux'], { encoding: 'utf8' })
  assert.equal(status.status, 0, status.stderr)
  assert.match(status.stdout, /would-apply/)

  const dry = spawnSync(process.execPath, [cli, 'apply', '--profile-dir', root, '--dry-run', '--platform', 'linux'], { encoding: 'utf8' })
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /APPLICABLE/)
  assert.equal(readFileSync(join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib/bridge.mjs'), 'utf8').includes('this.autoStart === false'), false)
})
