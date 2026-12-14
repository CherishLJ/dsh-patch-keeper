/**
 * Exact-string patch engine with marker-based state, fail-closed conflicts,
 * atomic writes that break pnpm hard links, and literal `$` replacement.
 */
import {
  chmodSync, existsSync, readFileSync, renameSync,
  statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

export function occurrences(text, sub) {
  if (!sub) return 0
  let n = 0
  let i = text.indexOf(sub)
  while (i !== -1) {
    n++
    i = text.indexOf(sub, i + sub.length)
  }
  return n
}

/** Marker is authoritative; `find` is only accepted when the marker is absent. */
export function editState(text, edit) {
  if (occurrences(text, edit.marker) === 1) return 'applied'
  if (occurrences(text, edit.find) === 1) return 'pristine'
  return 'conflict'
}

function filesOf(patch) {
  const seen = []
  for (const e of patch.edits) if (!seen.includes(e.file)) seen.push(e.file)
  return seen
}

function loadTexts(patch, targetDir) {
  const texts = new Map()
  for (const file of filesOf(patch)) {
    const path = join(targetDir, file)
    if (!existsSync(path)) return { error: `missing file ${file} under ${targetDir}` }
    texts.set(file, readFileSync(path, 'utf8'))
  }
  return { texts }
}

export function rollup(states) {
  if (states.length === 0) return 'empty'
  if (states.every((s) => s === 'applied')) return 'applied'
  if (states.every((s) => s === 'pristine')) return 'missing'
  if (states.some((s) => s === 'conflict')) return 'conflict'
  return 'partial'
}

export function inspectPatch(patch, targetDir) {
  const loaded = loadTexts(patch, targetDir)
  if (loaded.error) return { id: patch.id, state: 'unavailable', error: loaded.error, files: [] }
  const files = filesOf(patch).map((file) => ({
    file,
    edits: patch.edits
      .filter((e) => e.file === file)
      .map((e) => ({ name: e.name ?? '', state: editState(loaded.texts.get(file), e) })),
  }))
  const states = files.flatMap((f) => f.edits.map((e) => e.state))
  return { id: patch.id, state: rollup(states), files }
}

/** Write a sibling temp file, unlink the target, then rename: break hard links. */
export function writeAtomic(path, text) {
  const mode = statSync(path).mode
  const tmp = `${path}.patchkeeper-tmp-${process.pid}-${Date.now()}`
  try {
    writeFileSync(tmp, text)
    try { chmodSync(tmp, mode) } catch {}
    unlinkSync(path)
    renameSync(tmp, path)
  } catch (error) {
    try { unlinkSync(tmp) } catch {}
    throw error
  }
}

export function applyPatch(patch, targetDir, options = {}) {
  const loaded = loadTexts(patch, targetDir)
  if (loaded.error) return { ok: false, id: patch.id, state: 'unavailable', changed: [], error: loaded.error }

  const next = new Map(loaded.texts)
  const conflicts = []
  for (const edit of patch.edits) {
    const text = next.get(edit.file)
    const state = editState(text, edit)
    if (state === 'applied') continue
    if (state === 'conflict') {
      conflicts.push(`${edit.file}: ${edit.name ?? '(unnamed edit)'}`)
      continue
    }
    // Function replacement preserves literal `$&` / `$1` in edit.replace.
    next.set(edit.file, text.replace(edit.find, () => edit.replace))
  }
  if (conflicts.length > 0) {
    return {
      ok: false,
      id: patch.id,
      state: 'conflict',
      changed: [],
      error: `refused, anchor changed: ${conflicts.join('; ')}`,
    }
  }

  const changed = []
  for (const [file, text] of next) {
    if (text === loaded.texts.get(file)) continue
    const path = join(targetDir, file)
    writeAtomic(path, text)
    changed.push(file)
  }
  const after = inspectPatch(patch, targetDir)
  return {
    ok: after.state === 'applied',
    id: patch.id,
    state: after.state,
    changed,
    ...(after.state === 'applied' ? {} : { error: `verify failed: ${after.state}` }),
  }
}

export function revertPatch(patch, targetDir) {
  const loaded = loadTexts(patch, targetDir)
  if (loaded.error) return { ok: false, id: patch.id, state: 'unavailable', changed: [], error: loaded.error }

  const next = new Map(loaded.texts)
  const conflicts = []
  for (const edit of [...patch.edits].reverse()) {
    const text = next.get(edit.file)
    const state = editState(text, edit)
    if (state === 'pristine') continue
    if (state === 'conflict') {
      conflicts.push(`${edit.file}: ${edit.name ?? '(unnamed edit)'}`)
      continue
    }
    next.set(edit.file, text.replace(edit.replace, () => edit.find))
  }
  if (conflicts.length > 0) {
    return { ok: false, id: patch.id, state: 'conflict', changed: [], error: `refused, patched text not found: ${conflicts.join('; ')}` }
  }

  const changed = []
  for (const [file, text] of next) {
    if (text === loaded.texts.get(file)) continue
    writeAtomic(join(targetDir, file), text)
    changed.push(file)
  }
  return { ok: true, id: patch.id, state: 'missing', changed }
}
