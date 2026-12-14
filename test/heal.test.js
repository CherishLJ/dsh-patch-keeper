/** Fail-closed self-heal and retirement behavior. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { heal } from '../lib/heal.js'
import { inspectPatch } from '../lib/patch.js'
import { readState, writeState } from '../lib/state.js'
import { statePath } from '../lib/paths.js'
import { PATCHES } from '../lib/patches.js'

const bridge = PATCHES.find((patch) => patch.id === 'workbuddy-remote-bridge-build')

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pk-heal-'))
  writeFileSync(join(root, 'cordis.patch.yml'), '- id: workbuddy\n  config:\n    autoStart: false\n')
  const lib = join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib')
  mkdirSync(lib, { recursive: true })
  writeFileSync(join(lib, 'bridge.mjs'), [
    '  buildDiff(health) {',
    '    const expected = this.expectedBuild();',
    "    if (!expected) return { expected: '', actual: String(health?.build || ''), stale: false };",
    "    const actual = String(health?.build || '');",
    '    return { expected, actual, stale: actual !== expected };',
    '  }',
    '',
    '  probe() { return {',
    '        bridgeBuild: diff.actual,',
    '        expectedBuild: diff.expected,',
    '        staleBuild: diff.stale,',
    '      };',
    '  }',
    '',
  ].join('\n'))
  writeFileSync(join(lib, 'index.js'), 'function status() {\n  return {\n        staleBuild: probe.staleBuild === true,\n      },\n}\n')
  writeFileSync(join(lib, 'client.js'), [
    'function panel(){const alerts=[];',
    '      if (status?.bridge?.staleBuild) {',
    '        alerts.push({',
    "          tone: 'warn',",
    "          text: '桥进程还是旧构建（升级后旧进程仍在服务），重启桥后新逻辑才会生效',",
    "          action: 'restart',",
    '        });',
    '      }',
    '  return alerts;',
    '}\n',
  ].join('\n'))
  return root
}

test('heal applies then is idempotent', async () => {
  const root = fixture()
  const first = await heal(root, { platform: 'linux' })
  // The fake profile only installs workbuddy; other static patches are legitimately absent.
  const bridgeItem = first.items.find((x) => x.id === bridge.id)
  assert.equal(bridgeItem?.action, 'applied')
  assert.deepEqual(first.conflicts, [])
  assert.ok(first.changed)
  assert.equal(inspectPatch(bridge, join(root, 'node_modules/workbuddy-to-dsh')).state, 'applied')
  const second = await heal(root, { platform: 'linux' })
  assert.equal(second.items.find((x) => x.id === bridge.id).action, 'noop')
})

test('conflicting anchor is refused without writing', async () => {
  const root = fixture()
  const path = join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib/bridge.mjs')
  writeFileSync(path, readFileSync(path, 'utf8').replace('const expected = this.expectedBuild();', 'const expected = 42;'))
  const result = await heal(root, { platform: 'linux' })
  const item = result.items.find((x) => x.id === bridge.id)
  assert.equal(item.action, 'conflict')
  assert.equal(result.changed, false)
  assert.equal(readFileSync(path, 'utf8').includes('const expected = 42;'), true)
})

test('retired patch is restored to pristine', async () => {
  const root = fixture()
  await heal(root, { platform: 'linux' })
  // Retire through a safe explicit step: writeState stores only checked/retired.
  const current = await readState(root, statePath(root))
  current.retired[bridge.id] = { reason: 'test' }
  await writeState(statePath(root), current)
  const result = await heal(root, { platform: 'linux' })
  assert.equal(result.items.find((x) => x.id === bridge.id).action, 'retired-reverted')
  assert.equal(inspectPatch(bridge, join(root, 'node_modules/workbuddy-to-dsh')).state, 'pristine')
})

test('checkpoint switch keeps legacy text when on and reverts it when off', async () => {
  const patch = PATCHES.find((item) => item.id === 'ds-bot-checkpoint-fallback')
  const root = mkdtempSync(join(tmpdir(), 'pk-checkpoint-'))
  const host = join(root, 'node_modules/ds-bot/src/host')
  mkdirSync(host, { recursive: true })
  const legacy = `${patch.edits.map((edit) => edit.legacyVariants[0].find).join('\n')}\n`
  const file = join(host, 'parts.js')
  writeFileSync(file, legacy)
  const dsBot = join(root, 'node_modules/ds-bot')
  assert.equal(inspectPatch(patch, dsBot).state, 'applied')
  const kept = await heal(root, {
    platform: 'linux',
    settings: { dsBotSubagents: false, dsBotManualCompact: false },
  })
  assert.equal(kept.items.find((item) => item.id === patch.id).action, 'noop')
  assert.equal(readFileSync(file, 'utf8'), legacy)
  const removed = await heal(root, {
    platform: 'linux',
    settings: { dsBotSubagents: false, dsBotManualCompact: false, dsBotCheckpointFallback: false },
  })
  const item = removed.items.find((entry) => entry.id === patch.id)
  assert.equal(item.action, 'reverted', item.detail)
  const text = readFileSync(file, 'utf8')
  assert.equal(text.includes('LOCAL PATCH (WSL, 2026-12-07)'), false)
  for (const edit of patch.edits) assert.equal(text.includes(edit.find), true)
  assert.equal(inspectPatch(patch, dsBot).state, 'pristine')
})
