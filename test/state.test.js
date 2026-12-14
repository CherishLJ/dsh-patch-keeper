/** Minimal state format and read-only legacy migration. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { migrateOldState, readState, writeState } from '../lib/state.js'
import { statePath } from '../lib/paths.js'

test('state file contains only checked and retired', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pk-state-'))
  const file = statePath(root)
  await writeState(file, { checked: { x: { version: '1' } }, retired: { y: { reason: 'old' } }, extra: 'drop me' })
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { checked: { x: { version: '1' } }, retired: { y: { reason: 'old' } } })
})

test('legacy local-patches state migrates without writing a backup', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pk-migrate-'))
  writeFileSync(join(root, '.local-patches-state.json'), JSON.stringify({ version: 1, checked: { a: 1 }, retired: { b: 2 }, bridge: { retired: true } }))
  const file = statePath(root)
  assert.equal(await migrateOldState(root, file), true)
  assert.deepEqual(await readState(root, file), { checked: { a: 1 }, retired: { b: 2 } })
  assert.equal((await import('node:fs')).readdirSync(root).filter((name) => name.includes('bak')).length, 0)
})
