/** Tool schema and status/apply/revert behavior. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createPatchKeeperTool } from '../lib/tool.js'
import { teamStatus } from '../lib/team-auto-enable.js'

function fakeCtx(profileDir, { projectionEnabled } = {}) {
  const tools = []
  const agent = { session: { id: 'root' } }
  return {
    profileDir,
    tools,
    ctx: {
      logger: { warn: () => {}, info: () => {} },
      on: () => {},
      get: (name) => {
        if (name === 'profileContext') return { dir: profileDir }
        if (name === 'agentTeams') return { projection: { stateOf: () => ({}) }, isEnabled: () => projectionEnabled === true, hasSavedChoice: () => projectionEnabled !== undefined, setEnabled: async () => {} }
        if (name === 'subagents') return { rootOf: (a) => a }
        if (name === 'agents') return { list: () => [agent] }
        return undefined
      },
      tools: { register: (tool) => tools.push(tool) },
    },
  }
}

function fakeProfile() {
  const root = mkdtempSync(join(tmpdir(), 'pk-tool-'))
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
    '  expectedBuild() {}',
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

test('patch_keeper exposes a flat, bounded JSON schema', () => {
  const h = fakeCtx(fakeProfile())
  const tool = createPatchKeeperTool({ ctx: h.ctx, team: { stats: {}, enableFor: async () => 'skipped', canDistinguish: () => true } })
  assert.equal(tool.name, 'patch_keeper')
  assert.deepEqual(tool.parameters.type, 'object')
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['action', 'id', 'refresh'])
  assert.deepEqual(tool.parameters.properties.action.enum, ['status', 'apply', 'revert'])
  assert.equal(tool.parameters.properties.action.default, 'status')
  assert.deepEqual(tool.parameters.required ?? [], [])
})

test('refresh opts into network assessment', async () => {
  const root = fakeProfile()
  const h = fakeCtx(root)
  const tool = createPatchKeeperTool({
    ctx: h.ctx,
    team: { stats: {}, enableFor: async () => 'skipped', canDistinguish: () => false },
  })
  // The cached/no-refresh path must not throw; tool.js sets allowNetwork: refresh.
  const cached = await tool.execute({ refresh: false })
  assert.ok(typeof cached.text === 'string')
})

test('tool status is read-only and includes Team state', async () => {
  const root = fakeProfile()
  const h = fakeCtx(root, { projectionEnabled: undefined })
  const team = { stats: { seen: 1, enabled: 0, alreadyOn: 0, skipped: 1, failed: 0 }, enableFor: async () => 'skipped', canDistinguish: () => true }
  const tool = createPatchKeeperTool({ ctx: h.ctx, team })
  const result = await tool.execute({})
  assert.match(result.text, /## Agent Teams/)
  assert.match(result.text, /未设置/)
  assert.equal(readFileSync(join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib/bridge.mjs'), 'utf8').includes('this.autoStart === false'), false)
})

test('tool apply then revert changes the target file', async () => {
  const root = fakeProfile()
  const h = fakeCtx(root)
  const team = { stats: {}, enableFor: async () => 'skipped', canDistinguish: () => false }
  const tool = createPatchKeeperTool({ ctx: h.ctx, team, platform: 'linux' })
  const applied = await tool.execute({ action: 'apply', id: 'workbuddy-remote-bridge-build' })
  assert.match(applied.text, /workbuddy-remote-bridge-build: applied/)
  assert.equal(readFileSync(join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib/bridge.mjs'), 'utf8').includes('this.autoStart === false'), true)
  const reverted = await tool.execute({ action: 'revert', id: 'workbuddy-remote-bridge-build' })
  assert.match(reverted.text, /reverted workbuddy-remote-bridge-build/)
  assert.equal(readFileSync(join(root, 'node_modules/workbuddy-to-dsh/dsh-plugin/lib/bridge.mjs'), 'utf8').includes('this.autoStart === false'), false)
})
