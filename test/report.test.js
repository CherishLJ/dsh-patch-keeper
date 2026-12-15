import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { buildReport, formatReport } from '../lib/report.js'
import { PATCHES } from '../lib/patches.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pk-report-'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: 'profile',
    dependencies: { 'ds-bot': '0.4.12' },
    dsh: { profile: { bundles: ['ds-bot', '@deepseek-ai/dsh-base'] } },
  }))
  const pkg = join(root, 'node_modules/ds-bot')
  mkdirSync(join(pkg, 'src/host'), { recursive: true })
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'ds-bot', version: '0.4.12' }))
  return root
}

test('buildReport is read-only and lists bundles, deps and patch states', async () => {
  const root = fixture()
  const report = await buildReport(root, { platform: 'linux' })
  assert.equal(report.package.bundleCount, 2)
  assert.equal(report.package.depCount, 1)
  assert.equal(report.package.deps[0].installed, '0.4.12')
  assert.equal(report.patches.length, PATCHES.length)
  // nothing written into the profile
  const { readdirSync } = await import('node:fs')
  assert.equal(readdirSync(root).includes('.dsh-patch-keeper-state.json'), false)
  const text = formatReport(report)
  assert.match(text, /bundles 2 · deps 1/)
  assert.match(text, /ds-bot 0\.4\.12/)
  assert.match(text, /patches \d+/)
})