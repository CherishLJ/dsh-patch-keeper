/** Minimal persistent state: upstream check cache and retired patch ids. */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { statePath } from './paths.js'

export function emptyState() {
  return { checked: {}, retired: {} }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function readState(profileDir, stateFile) {
  const file = stateFile || statePath(profileDir)
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return emptyState()
    return {
      checked: isRecord(parsed.checked) ? parsed.checked : {},
      retired: isRecord(parsed.retired) ? parsed.retired : {},
    }
  } catch {
    return emptyState()
  }
}

export async function writeState(stateFile, state) {
  await mkdir(dirname(stateFile), { recursive: true })
  const tmp = `${stateFile}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, `${JSON.stringify({ checked: state.checked ?? {}, retired: state.retired ?? {} }, null, 2)}\n`, 'utf8')
  try {
    await rename(tmp, stateFile)
  } catch {
    await rm(stateFile, { force: true }).catch(() => {})
    await rename(tmp, stateFile)
  }
}

/** One-time, non-destructive migration from the old local-patches state file. */
export async function migrateOldState(profileDir, stateFile) {
  const legacy = join(profileDir, '.local-patches-state.json')
  let old
  try { old = JSON.parse(await readFile(legacy, 'utf8')) } catch { return false }
  if (!old || typeof old !== 'object') return false
  const migrated = {
    checked: isRecord(old.checked) ? old.checked : {},
    retired: isRecord(old.retired) ? old.retired : {},
  }
  if (Object.keys(migrated.checked).length === 0 && Object.keys(migrated.retired).length === 0) return false
  await writeState(stateFile, migrated)
  return true
}
