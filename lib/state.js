/** Persistent state for patch-keeper: version cache, retired patches, restart receipts. */
import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export function statePath(profileDir) {
  return join(profileDir, '.dsh-patch-keeper-state.json')
}

export function emptyState() {
  return { version: 1, checked: {}, retired: {}, restart: {} }
}

export async function readState(profileDir) {
  try {
    const parsed = JSON.parse(await readFile(statePath(profileDir), 'utf8'))
    if (!parsed || parsed.version !== 1) return emptyState()
    return {
      ...emptyState(),
      ...parsed,
      checked: parsed.checked ?? {},
      retired: parsed.retired ?? {},
      restart: parsed.restart ?? {},
    }
  } catch {
    return emptyState()
  }
}

export async function writeState(profileDir, state) {
  const file = statePath(profileDir)
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  try {
    await rename(tmp, file)
  } catch {
    await rm(file, { force: true }).catch(() => {})
    await rename(tmp, file)
  }
}