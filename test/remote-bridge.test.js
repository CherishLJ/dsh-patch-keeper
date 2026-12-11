
/** Test for the remote-bridge-build patch: a pure client must not report a stale bridge. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { applyPatch, inspectPatch, revertPatch } from '../lib/patch.js'

const BRIDGE_OLD = [
  '  buildDiff(health) {',
  "    const expected = this.expectedBuild();",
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
  "        staleBuild: probe.staleBuild === true,",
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

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'patchkeeper-remote-'))
  const lib = join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib')
  mkdirSync(lib, { recursive: true })
  writeFileSync(join(lib, 'bridge.mjs'), `class X {\n${BRIDGE_OLD}  async probe() {\n    return {\n${PROBE_OLD}    };\n  }\n}\n`)
  writeFileSync(join(lib, 'index.js'), `function status() {\n  return {\n${INDEX_OLD}  };\n}\n`)
  writeFileSync(join(lib, 'client.js'), `function panel() {\n  const alerts = [];\n${CLIENT_OLD}  return alerts;\n}\n`)
  return { root, target: join(root, 'node_modules/workbuddy-to-dsh') }
}

const patch = {
  id: 'workbuddy-remote-bridge-build',
  title: 'remote bridge build',
  package: 'workbuddy-to-dsh',
  enabled: true,
  edits: [
    { file: 'dsh-plugin/lib/bridge.mjs', name: 'buildDiff', old: BRIDGE_OLD, new: BRIDGE_OLD.replace('    return { expected, actual, stale: actual !== expected };', "    if (this.autoStart === false) {\n      return { expected, actual, stale: false, remote: actual !== expected };\n    }\n    return { expected, actual, stale: actual !== expected };") },
    { file: 'dsh-plugin/lib/bridge.mjs', name: 'probe', old: PROBE_OLD, new: PROBE_OLD.replace('        staleBuild: diff.stale,', '        staleBuild: diff.stale,\n        remoteBuildDiffers: diff.remote === true,') },
    { file: 'dsh-plugin/lib/index.js', name: 'index', old: INDEX_OLD, new: INDEX_OLD.replace("        staleBuild: probe.staleBuild === true,", "        staleBuild: probe.staleBuild === true,\n        remoteBuildDiffers: probe.remoteBuildDiffers === true,") },
    { file: 'dsh-plugin/lib/client.js', name: 'client', old: CLIENT_OLD, new: CLIENT_OLD + "      if (status?.bridge?.remoteBuildDiffers) {\n        alerts.push({ tone: 'info', text: 'remote bridge', action: null });\n      }\n" },
  ],
}

test('the remote bridge patch applies and reverts cleanly', () => {
  const { root, target } = fixture()
  const before = inspectPatch(patch, target)
  assert.equal(before.state, 'missing')

  const applied = applyPatch(patch, target, {})
  assert.equal(applied.ok, true, applied.error)
  assert.equal(inspectPatch(patch, target).state, 'applied')

  const bridge = readFileSync(join(target, 'dsh-plugin/lib/bridge.mjs'), 'utf8')
  assert.equal(bridge.includes('autoStart === false'), true)
  assert.equal(bridge.includes('remoteBuildDiffers: diff.remote === true'), true)

  const again = applyPatch(patch, target, {})
  assert.equal(again.ok, true)
  assert.equal(again.changed.length, 0)

  const reverted = revertPatch(patch, target, {})
  assert.equal(reverted.ok, true, reverted.error)
  assert.equal(inspectPatch(patch, target).state, 'missing')
})
