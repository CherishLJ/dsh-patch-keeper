/** Behaviour tests for the v3 exact-string patch engine. */
import assert from 'node:assert/strict'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { applyPatch, editState, inspectPatch, occurrences, revertPatch, writeAtomic } from '../lib/patch.js'

const PRISTINE = 'const A = 1\nconst HIDDEN = [X, Y]\nconst Z = 3\n'
const PATCH = {
  id: 'demo',
  edits: [{ file: 'lib/a.js', name: 'flag', marker: 'const FLAG = true', find: 'const HIDDEN = [X, Y]', replace: 'const HIDDEN = [X]\nconst FLAG = true' }],
}

function fixture(text = PRISTINE) {
  const dir = mkdtempSync(join(tmpdir(), 'patchkeeper-v3-'))
  mkdirSync(join(dir, 'lib'), { recursive: true })
  writeFileSync(join(dir, 'lib/a.js'), text)
  return dir
}

test('marker state distinguishes pristine, applied and drift', () => {
  assert.equal(editState(PRISTINE, PATCH.edits[0]), 'pristine')
  assert.equal(editState(PRISTINE.replace(PATCH.edits[0].find, PATCH.edits[0].replace), PATCH.edits[0]), 'applied')
  assert.equal(editState(PRISTINE.replace(PATCH.edits[0].find, 'const HIDDEN = [Q]'), PATCH.edits[0]), 'conflict')
})

test('occurrences counts non-overlapping repeats', () => {
  assert.equal(occurrences('aaa', 'a'), 3)
  assert.equal(occurrences('aaaa', 'aa'), 2)
  assert.equal(occurrences('abc', 'z'), 0)
})

test('apply then apply again is a no-op', () => {
  const dir = fixture()
  const first = applyPatch(PATCH, dir)
  assert.equal(first.ok, true)
  assert.deepEqual(first.changed, ['lib/a.js'])
  const after = readFileSync(join(dir, 'lib/a.js'), 'utf8')
  assert.match(after, /FLAG = true/)
  const second = applyPatch(PATCH, dir)
  assert.equal(second.ok, true)
  assert.deepEqual(second.changed, [])
  assert.equal(readFileSync(join(dir, 'lib/a.js'), 'utf8'), after)
})

test('revert restores pristine bytes', () => {
  const dir = fixture()
  applyPatch(PATCH, dir)
  assert.equal(revertPatch(PATCH, dir).ok, true)
  assert.equal(readFileSync(join(dir, 'lib/a.js'), 'utf8'), PRISTINE)
})

test('drift is refused and nothing is written', () => {
  const drifted = PRISTINE.replace(PATCH.edits[0].find, 'const HIDDEN = [Q]')
  const dir = fixture(drifted)
  const done = applyPatch(PATCH, dir)
  assert.equal(done.ok, false)
  assert.equal(done.state, 'conflict')
  assert.deepEqual(done.changed, [])
  assert.equal(readFileSync(join(dir, 'lib/a.js'), 'utf8'), drifted)
})

test('a half-applied patch is completed, not duplicated', () => {
  const two = {
    id: 'two',
    edits: [
      { file: 'lib/a.js', name: 'one', marker: 'const A = 9', find: 'const A = 1', replace: 'const A = 9' },
      { file: 'lib/a.js', name: 'two', marker: 'const Z = 7', find: 'const Z = 3', replace: 'const Z = 7' },
    ],
  }
  const dir = fixture(PRISTINE.replace('const A = 1', 'const A = 9'))
  assert.equal(inspectPatch(two, dir).state, 'partial')
  assert.equal(applyPatch(two, dir).ok, true)
  assert.equal(readFileSync(join(dir, 'lib/a.js'), 'utf8'), 'const A = 9\nconst HIDDEN = [X, Y]\nconst Z = 7\n')
})

test('a $ sequence in replacement stays literal', () => {
  const dollar = { id: 'dollar', edits: [{ file: 'lib/a.js', name: 'literal', marker: 'const A = `$&$1`', find: 'const A = 1', replace: 'const A = `$&$1`' }] }
  const dir = fixture()
  applyPatch(dollar, dir)
  assert.equal(readFileSync(join(dir, 'lib/a.js'), 'utf8'), 'const A = `$&$1`\nconst HIDDEN = [X, Y]\nconst Z = 3\n')
})

test('writing breaks a hard link instead of mutating its twin', () => {
  const dir = fixture()
  const twin = join(dir, 'store-copy.js')
  linkSync(join(dir, 'lib/a.js'), twin)
  applyPatch(PATCH, dir)
  assert.match(readFileSync(join(dir, 'lib/a.js'), 'utf8'), /FLAG = true/)
  assert.equal(readFileSync(twin, 'utf8'), PRISTINE)
})

test('writeAtomic replaces the file and leaves no temp file', () => {
  const dir = fixture()
  const path = join(dir, 'lib/a.js')
  writeAtomic(path, 'hello\n')
  assert.equal(readFileSync(path, 'utf8'), 'hello\n')
  assert.deepEqual(readdirSync(join(dir, 'lib')), ['a.js'])
})

test('legacy markers keep already-patched edits applied and revert cleanly', () => {
  const legacy = {
    id: 'legacy',
    edits: [{
      file: 'lib/a.js',
      name: 'legacy marker',
      marker: 'const NEW = 1',
      legacyMarkers: ['const LEGACY = 1'],
      legacyVariants: [{ find: 'const LEGACY = 1', replace: 'const NEW = 1' }],
      find: 'const A = 1',
      replace: 'const NEW = 1',
    }],
  }
  const dir = fixture(PRISTINE.replace('const A = 1', 'const LEGACY = 1'))
  assert.equal(inspectPatch(legacy, dir).state, 'applied')
  assert.equal(applyPatch(legacy, dir).changed.length, 0)
  const done = revertPatch(legacy, dir)
  assert.equal(done.ok, true, done.error)
  assert.equal(readFileSync(join(dir, 'lib/a.js'), 'utf8'), PRISTINE)
})

test('a failed multi-file write rolls back every staged file', () => {
  const multi = {
    id: 'multi',
    edits: [
      { file: 'lib/a.js', name: 'a', marker: 'const A = 9', find: 'const A = 1', replace: 'const A = 9' },
      { file: 'lib/b.js', name: 'b', marker: 'const B = 9', find: 'const B = 1', replace: 'const B = 9' },
    ],
  }
  const dir = fixture()
  writeFileSync(join(dir, 'lib/b.js'), 'const B = 1\n')
  const before = [readFileSync(join(dir, 'lib/a.js'), 'utf8'), readFileSync(join(dir, 'lib/b.js'), 'utf8')]
  globalThis.__dshPatchKeeperFailWriteAfter = 0
  try {
    const done = applyPatch(multi, dir)
    assert.equal(done.ok, false)
    assert.match(done.error, /rolled back/)
  } finally {
    globalThis.__dshPatchKeeperFailWriteAfter = -1
  }
  assert.equal(readFileSync(join(dir, 'lib/a.js'), 'utf8'), before[0])
  assert.equal(readFileSync(join(dir, 'lib/b.js'), 'utf8'), before[1])
})
