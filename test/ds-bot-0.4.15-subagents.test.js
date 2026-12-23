import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { PATCHES } from '../lib/patches.js'
import { applyPatch, inspectPatch, revertPatch } from '../lib/patch.js'

const ROOT = new URL('..', import.meta.url).pathname
const allow = PATCHES.find((patch) => patch.id === 'ds-bot-allow-subagents')
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

function copyFixture(version) {
  const root = mkdtempSync(join(tmpdir(), `pk-subagents-${version}-`))
  const target = join(root, 'ds-bot')
  cpSync(join(ROOT, 'test', 'fixtures', `ds-bot-${version}`), target, { recursive: true })
  writeFileSync(join(root, 'cordis.patch.yml'), '- id: bot\n  config:\n    allowSubagents: true\n')
  return { root, target }
}

test('0.4.15 patches both filterAssembled and DSH 0.3.0 toolStep paths and reverts byte-for-byte', () => {
  const fixtureDir = join(ROOT, 'test', 'fixtures', 'ds-bot-0.4.15')
  const pristineText = readFileSync(join(fixtureDir, 'src', 'host', 'tools.js'), 'utf8')
  assert.equal(inspectPatch(allow, fixtureDir).state, 'pristine')

  const { target } = copyFixture('0.4.15')
  const done = applyPatch(allow, target)
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.equal(inspectPatch(allow, target).state, 'applied')

  const patched = readFileSync(join(target, 'src', 'host', 'tools.js'), 'utf8')
  assert.equal(patched.split('const hidden = new Set([...HIDDEN_TOOLS, ...hiddenSessionTools(id)])').length - 1, 0)
  assert.equal(patched.split('const hidden = new Set([...hiddenListFor(rt), ...hiddenSessionTools(id)])').length - 1, 1)
  assert.equal(patched.split('const hidden = new Set(hiddenListFor(rt).concat(hiddenSessionTools(id)))').length - 1, 1)

  const again = applyPatch(allow, target)
  assert.equal(again.ok, true)
  assert.equal(again.changed.length, 0)

  const reverted = revertPatch(allow, target)
  assert.equal(reverted.ok, true, JSON.stringify(reverted))
  assert.equal(sha256(readFileSync(join(target, 'src', 'host', 'tools.js'), 'utf8')), sha256(pristineText))
})

test('0.4.12 skips the optional toolStep edit and reverts byte-for-byte', () => {
  const fixtureDir = join(ROOT, 'test', 'fixtures', 'ds-bot-0.4.12')
  const pristineText = readFileSync(join(fixtureDir, 'src', 'host', 'tools.js'), 'utf8')
  const { target } = copyFixture('0.4.12')
  const done = applyPatch(allow, target)
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.equal(inspectPatch(allow, target).state, 'applied')

  const reverted = revertPatch(allow, target)
  assert.equal(reverted.ok, true, JSON.stringify(reverted))
  assert.equal(sha256(readFileSync(join(target, 'src', 'host', 'tools.js'), 'utf8')), sha256(pristineText))
})
