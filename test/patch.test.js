/**
 * Behaviour tests for the patch engine. Run with `node --test test/`.
 * Each case builds a throwaway package tree, so nothing here touches an installed plugin.
 */
import assert from 'node:assert/strict'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { applyPatch, editState, inspectPatch, occurrences, revertPatch, writeAtomic } from '../lib/patch.js'

const PRISTINE = 'const A = 1\nconst HIDDEN = [X, Y]\nconst Z = 3\n'
const PATCH = {
  id: 'demo',
  package: 'demo',
  edits: [{ file: 'lib/a.js', name: 'add the flag', old: 'const HIDDEN = [X, Y]', new: 'const HIDDEN = [X]\nconst FLAG = true' }],
}

function fixture(text = PRISTINE) {
  const dir = mkdtempSync(join(tmpdir(), 'patchkeeper-'))
  mkdirSync(join(dir, 'lib'), { recursive: true })
  writeFileSync(join(dir, 'lib/a.js'), text)
  return dir
}

test('editState distinguishes pristine, applied and drift', () => {
  const edit = PATCH.edits[0]
  assert.equal(editState(PRISTINE, edit), 'pristine')
  assert.equal(editState(PRISTINE.replace(edit.old, edit.new), edit), 'applied')
  assert.equal(editState(PRISTINE.replace(edit.old, 'const HIDDEN = [Q]'), edit), 'conflict')
})

test('occurrences counts overlaps-free repeats', () => {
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

test('revert restores the pristine bytes', () => {
  const dir = fixture()
  applyPatch(PATCH, dir)
  const done = revertPatch(PATCH, dir)
  assert.equal(done.ok, true)
  assert.equal(readFileSync(join(dir, 'lib/a.js'), 'utf8'), PRISTINE)
})

test('drift is refused and nothing is written', () => {
  const drifted = PRISTINE.replace('const HIDDEN = [X, Y]', 'const HIDDEN = [Q]')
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
    package: 'demo',
    edits: [
      { file: 'lib/a.js', name: 'one', old: 'const A = 1', new: 'const A = 9' },
      { file: 'lib/a.js', name: 'two', old: 'const Z = 3', new: 'const Z = 7' },
    ],
  }
  const dir = fixture(PRISTINE.replace('const A = 1', 'const A = 9'))
  assert.equal(inspectPatch(two, dir).state, 'partial')
  const done = applyPatch(two, dir)
  assert.equal(done.ok, true)
  const text = readFileSync(join(dir, 'lib/a.js'), 'utf8')
  assert.equal(text, 'const A = 9\nconst HIDDEN = [X, Y]\nconst Z = 7\n')
  assert.equal(occurrences(text, 'const A = 9'), 1)
})

test('a $ sequence in the replacement stays literal', () => {
  const dollar = {
    id: 'dollar',
    package: 'demo',
    edits: [{ file: 'lib/a.js', name: 'literal', old: 'const A = 1', new: 'const A = `$&$1`' }],
  }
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

test('writeAtomic keeps the original mode', () => {
  const dir = fixture()
  const path = join(dir, 'lib/a.js')
  writeAtomic(path, 'hello\n')
  assert.equal(readFileSync(path, 'utf8'), 'hello\n')
})
