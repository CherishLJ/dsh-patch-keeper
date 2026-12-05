/** Tests for version-aware self-heal and WSL restart handoff. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { selfHeal } from '../lib/heal.js'
import { inspectPatch } from '../lib/patch.js'
import { consumeRestartHandoff } from '../lib/restart-handoff.js'

function profileFixture() {
  const root = mkdtempSync(join(tmpdir(), 'patchkeeper-heal-'))
  mkdirSync(join(root, 'node_modules/ds-bot/src/host'), { recursive: true })
  writeFileSync(join(root, 'node_modules/ds-bot/package.json'), JSON.stringify({ name: 'ds-bot', version: '9.9.9' }))
  writeFileSync(join(root, 'node_modules/ds-bot/src/host/tools.js'), 'const A = 1\n')
  writeFileSync(join(root, 'node_modules/ds-bot/src/host/groups.js'), 'const G = 1\n')
  return root
}

const subPatch = {
  id: 'ds-bot-allow-subagents',
  title: 'subagents',
  package: 'ds-bot',
  enabled: true,
  edits: [{ file: 'src/host/tools.js', name: 'flag', old: 'const A = 1', new: 'const A = 2' }],
}
const idlePatch = {
  id: 'ds-bot-idle-ack',
  title: 'idle',
  package: 'ds-bot',
  enabled: false,
  retired: true,
  retireReason: 'retired by test',
  edits: [{ file: 'src/host/groups.js', name: 'idle', old: 'const G = 1', new: 'const G = 2' }],
}

test('selfHeal applies active patch and is idempotent', async () => {
  const root = profileFixture()
  const first = await selfHeal(root, [subPatch], { autoApply: true })
  assert.equal(first.changed, true)
  assert.equal(first.items[0].action, 'applied')
  assert.equal(inspectPatch(subPatch, join(root, 'node_modules/ds-bot')).state, 'applied')
  const second = await selfHeal(root, [subPatch], { autoApply: true })
  assert.equal(second.changed, false)
  assert.equal(second.items[0].action, 'noop')
})

test('retired patch is restored to upstream', async () => {
  const root = profileFixture()
  writeFileSync(join(root, 'node_modules/ds-bot/src/host/groups.js'), 'const G = 2\n')
  const result = await selfHeal(root, [idlePatch], { autoApply: true })
  assert.equal(result.changed, true)
  assert.equal(result.items[0].action, 'retired-reverted')
  assert.equal(readFileSync(join(root, 'node_modules/ds-bot/src/host/groups.js'), 'utf8'), 'const G = 1\n')
})

test('conflict is refused without writing', async () => {
  const root = profileFixture()
  writeFileSync(join(root, 'node_modules/ds-bot/src/host/tools.js'), 'const A = 7\n')
  const result = await selfHeal(root, [subPatch], { autoApply: true })
  assert.equal(result.changed, false)
  assert.equal(result.items[0].action, 'conflict')
  assert.equal(readFileSync(join(root, 'node_modules/ds-bot/src/host/tools.js'), 'utf8'), 'const A = 7\n')
})

test('restart handoff targets the issuing WSL session exactly once', async () => {
  const root = mkdtempSync(join(tmpdir(), 'patchkeeper-handoff-'))
  const file = join(root, 'pending.json')
  writeFileSync(file, JSON.stringify({ version: 1, profileDir: '/home/jie/.dsh/profiles/web', sessionId: 'session-wsl', prompt: 'continue' }))
  const calls = []
  const ctx = { get: (name) => name === 'sessionController' ? { prompt: async (request) => { calls.push(request); return { accepted: true } } } : undefined }
  const result = await consumeRestartHandoff(ctx, '/home/jie/.dsh/profiles/web', { file, receiptFile: join(root, 'receipt.json') })
  assert.equal(result.state, 'delivered')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 'session-wsl')
  assert.equal(calls[0].mode, 'queue')
  assert.equal(existsSync(file), false)
})