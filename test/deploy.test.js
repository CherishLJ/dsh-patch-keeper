/** Version-gated restart skill deployment for supported platforms. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { deployRestartSkill } from '../lib/deploy-skill.js'

function fixture(platform) {
  const pluginRoot = mkdtempSync(join(tmpdir(), 'pk-skill-'))
  const skill = platform === 'win32' ? 'restart-desktop' : 'restart-dsh-wsl'
  mkdirSync(join(pluginRoot, 'skills', skill, 'scripts'), { recursive: true })
  writeFileSync(join(pluginRoot, 'skills', skill, 'VERSION'), '3.0.0\n')
  writeFileSync(join(pluginRoot, 'skills', skill, 'SKILL.md'), 'skill\n')
  writeFileSync(join(pluginRoot, 'skills', skill, 'scripts', 'run'), 'run\n')
  return { pluginRoot, targetRoot: mkdtempSync(join(tmpdir(), 'pk-home-')), platform, skill }
}

test('deploys once, then skips an equal version', async () => {
  const f = fixture('linux')
  const first = await deployRestartSkill({ ...f })
  assert.equal(first.action, 'installed')
  assert.equal(first.files, 3)
  assert.equal(readFileSync(join(f.targetRoot, '.agents/skills', f.skill, 'VERSION'), 'utf8').trim(), '3.0.0')
  const second = await deployRestartSkill({ ...f })
  assert.equal(second.action, 'up-to-date')
})

test('dry run does not write; unsupported platform is a no-op', async () => {
  const f = fixture('win32')
  const dry = await deployRestartSkill({ ...f, dryRun: true })
  assert.equal(dry.action, 'would-install')
  assert.equal(existsSyncSafe(join(f.targetRoot, '.agents')), false)
  const unsupported = await deployRestartSkill({ ...f, platform: 'darwin' })
  assert.equal(unsupported.action, 'unsupported-platform')
})

test('a target without VERSION is never overwritten', async () => {
  const f = fixture('linux')
  const target = join(f.targetRoot, '.agents/skills', f.skill)
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'SKILL.md'), 'user-edited\n')
  const result = await deployRestartSkill({ ...f })
  assert.equal(result.action, 'up-to-date')
  assert.equal(readFileSync(join(target, 'SKILL.md'), 'utf8'), 'user-edited\n')
})

function existsSyncSafe(path) {
  try { readFileSync(path); return true } catch { return false }
}
