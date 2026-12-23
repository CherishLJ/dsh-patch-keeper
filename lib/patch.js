/**
 * Exact-string patch engine with marker-based state, fail-closed conflicts,
 * atomic writes that break pnpm hard links, and literal `$` replacement.
 */
import {
  chmodSync, existsSync, readFileSync, renameSync,
  statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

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
  const markers = [edit.marker, ...(Array.isArray(edit.legacyMarkers) ? edit.legacyMarkers : [])]
    .filter((marker) => typeof marker === 'string' && marker !== '')
  if (markers.some((marker) => occurrences(text, marker) === 1)) return 'applied'
  if (occurrences(text, edit.find) === 1) return 'pristine'
  for (const variant of Array.isArray(edit.legacyVariants) ? edit.legacyVariants : []) {
    if (variant?.find && occurrences(text, variant.find) === 1) return 'pristine'
  }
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
  if (states.every((s) => s === 'pristine')) return 'pristine'
  if (states.some((s) => s === 'conflict')) return 'conflict'
  return 'partial'
}

/** Edits marked `optional: true` may target a call site that only exists in newer releases. */
function resolvedEditState(text, edit) {
  const state = editState(text, edit)
  return state === 'conflict' && edit.optional === true ? 'absent' : state
}

export function inspectPatch(patch, targetDir) {
  const loaded = loadTexts(patch, targetDir)
  if (loaded.error) return { id: patch.id, state: 'unavailable', error: loaded.error, files: [] }
  const files = filesOf(patch).map((file) => ({
    file,
    edits: patch.edits
      .filter((e) => e.file === file)
      .map((e) => ({ name: e.name ?? '', state: resolvedEditState(loaded.texts.get(file), e) })),
  }))
  const states = files.flatMap((f) => f.edits.map((e) => e.state)).filter((s) => s !== 'absent')
  return { id: patch.id, state: states.length > 0 ? rollup(states) : 'pristine', files }
}

/** Write a sibling temp file, unlink the target, then rename: break hard links. */
export function writeAtomic(path, text) {
  return commitWrites([{ path, text }])
}

function uniqueTmp(path) {
  return `${path}.patchkeeper-tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function prepareWrite(entry) {
  const existed = existsSync(entry.path)
  const original = existed ? readFileSync(entry.path) : Buffer.from('')
  const mode = existed ? statSync(entry.path).mode : 0o666
  const tmp = uniqueTmp(entry.path)
  writeFileSync(tmp, entry.text)
  try { chmodSync(tmp, mode) } catch {}
  return { ...entry, original, mode, existed, tmp }
}

function restoreWrite(entry) {
  try {
    if (entry.existed) writeFileSync(entry.path, entry.original)
    else unlinkSync(entry.path)
    chmodSync(entry.path, entry.mode)
  } catch {}
  try { unlinkSync(entry.tmp) } catch {}
}

/** Prewrite all temp files, then commit with restore-on-failure. */
export function commitWrites(entries) {
  const prepared = []
  try {
    for (const entry of entries) prepared.push(prepareWrite(entry))
    for (const entry of prepared) {
      try {
        try {
          renameSync(entry.tmp, entry.path)
        } catch {
          // rename-over-existing can fail on Windows/UNC; original bytes and mode
          // are captured, so removing the target is safe and still rollback-able.
          if (entry.existed) unlinkSync(entry.path)
          renameSync(entry.tmp, entry.path)
        }
      } catch {
        restoreWrite(entry)
        throw new Error(`atomic write failed for ${entry.path}`)
      }
    }
  } catch (error) {
    for (const entry of prepared) restoreWrite(entry)
    throw error
  } finally {
    for (const entry of prepared) {
      try { unlinkSync(entry.tmp) } catch {}
    }
  }
}

export function applyPatch(patch, targetDir, options = {}) {
  const loaded = loadTexts(patch, targetDir)
  if (loaded.error) return { ok: false, id: patch.id, state: 'unavailable', changed: [], error: loaded.error }

  const next = new Map(loaded.texts)
  const conflicts = []
  for (const edit of patch.edits) {
    const text = next.get(edit.file)
    const state = resolvedEditState(text, edit)
    if (state === 'absent' || state === 'applied') continue
    if (state === 'conflict') {
      conflicts.push(`${edit.file}: ${edit.name ?? '(unnamed edit)'}`)
      continue
    }
    // Function replacement preserves literal `$&` / `$1` in edit.replace.
    if (occurrences(text, edit.find) === 1) {
      next.set(edit.file, text.replace(edit.find, () => edit.replace))
      continue
    }
    const variant = (Array.isArray(edit.legacyVariants) ? edit.legacyVariants : [])
      .find((item) => item?.find && occurrences(text, item.find) === 1)
    next.set(edit.file, text.replace(variant.find, () => edit.replace))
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

  const writes = []
  for (const [file, text] of next) {
    if (text === loaded.texts.get(file)) continue
    const path = join(targetDir, file)
    writes.push({ path, text, before: loaded.texts.get(file) })
  }
  try {
    if (applyWriteFailureForTest() >= 0) throw new Error('injected write failure')
    commitWrites(writes)
  } catch (error) {
    rollbackWrites(writes)
    return { ok: false, id: patch.id, state: 'conflict', changed: [], error: `write failed and was rolled back: ${error?.message ?? error}` }
  }
  const changed = changedPaths(targetDir, writes)
  const after = inspectPatch(patch, targetDir)
  return {
    ok: after.state === 'applied',
    id: patch.id,
    state: after.state,
    changed,
    ...(after.state === 'applied' ? {} : { error: `verify failed: ${after.state}` }),
  }
}

function applyWriteFailureForTest() {
  return typeof globalThis.__dshPatchKeeperFailWriteAfter === 'number'
    ? globalThis.__dshPatchKeeperFailWriteAfter
    : -1
}

function changedPaths(targetDir, writes) {
  return writes.map((entry) => relative(targetDir, entry.path).split(sep).join('/'))
}

function legacyAppliedText(text, edit) {
  for (const variant of Array.isArray(edit.legacyVariants) ? edit.legacyVariants : []) {
    if (variant?.find && occurrences(text, variant.find) === 1) {
      return text.replace(variant.find, () => variant.replace)
    }
  }
  return text
}

function rollbackWrites(writes) {
  for (const entry of writes) {
    try {
      if (readFileSync(entry.path, 'utf8') !== entry.before) writeAtomic(entry.path, entry.before)
    } catch {}
  }
}

export function revertPatch(patch, targetDir) {
  const loaded = loadTexts(patch, targetDir)
  if (loaded.error) return { ok: false, id: patch.id, state: 'unavailable', changed: [], error: loaded.error }

  const next = new Map(loaded.texts)
  const conflicts = []
  for (const edit of [...patch.edits].reverse()) {
    const text = next.get(edit.file)
    const state = resolvedEditState(text, edit)
    if (state === 'absent' || state === 'pristine') continue
    if (state === 'conflict') {
      conflicts.push(`${edit.file}: ${edit.name ?? '(unnamed edit)'}`)
      continue
    }
    const normalized = legacyAppliedText(text, edit)
    next.set(edit.file, normalized.replace(edit.replace, () => edit.find))
  }
  if (conflicts.length > 0) {
    return { ok: false, id: patch.id, state: 'conflict', changed: [], error: `refused, patched text not found: ${conflicts.join('; ')}` }
  }

  const writes = []
  for (const [file, text] of next) {
    if (text === loaded.texts.get(file)) continue
    writes.push({ path: join(targetDir, file), text, before: loaded.texts.get(file) })
  }
  try {
    if (applyWriteFailureForTest() >= 0) throw new Error('injected write failure')
    commitWrites(writes)
  } catch (error) {
    rollbackWrites(writes)
    return { ok: false, id: patch.id, state: 'conflict', changed: [], error: `revert write failed and was rolled back: ${error?.message ?? error}` }
  }
  return { ok: true, id: patch.id, state: 'missing', changed: changedPaths(targetDir, writes) }
}
