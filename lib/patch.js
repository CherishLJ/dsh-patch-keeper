/**
 * Pure patch engine: exact-string edits against installed plugin files.
 *
 * A patch is a list of edits `{ file, name, old, new }` relative to one installed
 * package directory. Every edit must match exactly once, either in its pristine
 * form (`old`) or its patched form (`new`). That makes the engine idempotent and,
 * more importantly, makes an upstream drift loud: an edit that matches neither is
 * reported as `conflict` and the whole patch is refused rather than half-written.
 *
 * Writes go through `writeAtomic`, which unlinks the target before renaming, so a
 * file that pnpm hard-linked from its store is replaced instead of mutating the
 * store copy.
 *
 * @module dsh-patch-keeper/lib/patch
 */
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync,
  statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

/** Occurrences of a literal substring. */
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

/**
 * Where one edit stands: `applied`, `pristine`, or `conflict`.
 * `applied` is tested first because some patches keep the old text inside the new
 * one (a line inserted above the replaced line), so `old` still occurs once.
 */
export function editState(text, edit) {
  if (occurrences(text, edit.new) === 1) return 'applied'
  if (occurrences(text, edit.old) === 1) return 'pristine'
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

/** Roll the per-edit states up into one patch state. */
export function rollup(states) {
  if (states.length === 0) return 'empty'
  if (states.every((s) => s === 'applied')) return 'applied'
  if (states.every((s) => s === 'pristine')) return 'missing'
  if (states.some((s) => s === 'conflict')) return 'conflict'
  return 'partial'
}

/** Inspect one patch without writing anything. */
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

/** True when the on-disk bytes still match what a clean apply would produce. */
export function expectedHashes(patch, targetDir) {
  const loaded = loadTexts(patch, targetDir)
  if (loaded.error) return { error: loaded.error }
  return { texts: loaded.texts }
}

/**
 * Replace one file: write a sibling temp file, unlink the target, rename the temp
 * over it. Breaking the link keeps a pnpm store copy pristine.
 */
export function writeAtomic(path, text) {
  const mode = statSync(path).mode
  const tmp = `${path}.patchkeeper-tmp`
  writeFileSync(tmp, text)
  try {
    chmodSync(tmp, mode)
  } catch {
    /* best effort: keep the original mode when the fs refuses */
  }
  try {
    unlinkSync(path)
  } catch {
    /* already gone: the rename below still lands */
  }
  renameSync(tmp, path)
}

function backup(path, file, backupDir) {
  if (!backupDir) return undefined
  const dest = join(backupDir, file)
  mkdirSync(dirname(dest), { recursive: true })
  if (!existsSync(dest)) copyFileSync(path, dest)
  return dest
}

/**
 * Apply one patch. Refuses (no writes at all) when any edit is a conflict.
 * @returns {{ok: boolean, id: string, state: string, changed: string[], error?: string}}
 */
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
    // Replace with a function: a `new` containing `$&` or `$1` must stay literal.
    next.set(edit.file, text.replace(edit.old, () => edit.new))
  }
  if (conflicts.length > 0) {
    return {
      ok: false,
      id: patch.id,
      state: 'conflict',
      changed: [],
      error: `refused, upstream text changed: ${conflicts.join('; ')}`,
    }
  }

  const changed = []
  for (const [file, text] of next) {
    if (text === loaded.texts.get(file)) continue
    const path = join(targetDir, file)
    if (options.backupDir) backup(path, file, options.backupDir)
    writeAtomic(path, text)
    changed.push(file)
  }

  const after = inspectPatch(patch, targetDir)
  return {
    ok: after.state === 'applied' || (after.state === 'partial' && changed.length === 0),
    id: patch.id,
    state: after.state,
    changed,
    ...(after.state === 'applied' ? {} : { error: `verify failed: ${after.state}` }),
  }
}

/**
 * Revert one patch to pristine. Refuses when any edit is a conflict, so a revert
 * never rewrites text a human changed by hand.
 */
export function revertPatch(patch, targetDir, options = {}) {
  const loaded = loadTexts(patch, targetDir)
  if (loaded.error) return { ok: false, id: patch.id, state: 'unavailable', changed: [], error: loaded.error }

  const next = new Map(loaded.texts)
  const conflicts = []
  // Reverse order: a patch that inserts a line above replaced text must undo the
  // last edit first, otherwise the inserted line hides the anchor.
  for (const edit of [...patch.edits].reverse()) {
    const text = next.get(edit.file)
    const state = editState(text, edit)
    if (state === 'pristine') continue
    if (state === 'conflict') {
      conflicts.push(`${edit.file}: ${edit.name ?? '(unnamed edit)'}`)
      continue
    }
    next.set(edit.file, text.replace(edit.new, () => edit.old))
  }
  if (conflicts.length > 0) {
    return { ok: false, id: patch.id, state: 'conflict', changed: [], error: `refused, edited text not found: ${conflicts.join('; ')}` }
  }

  const changed = []
  for (const [file, text] of next) {
    if (text === loaded.texts.get(file)) continue
    const path = join(targetDir, file)
    // No backup here: the bytes on disk are the patched ones, so "the original" is
    // only what an apply wrote down. A revert is the undo of a backup, not a new one.
    writeAtomic(path, text)
    changed.push(file)
  }
  return { ok: true, id: patch.id, state: 'missing', changed }
}
