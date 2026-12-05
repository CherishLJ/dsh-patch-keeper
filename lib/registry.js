/** Registry loading and validation for patch-keeper. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const dshHome = () => process.env.DSH_HOME || join(homedir(), '.dsh')
export const defaultRegistryPath = () => join(dshHome(), 'patches', 'registry.json')
export const defaultSeedPath = () => fileURLToPath(new URL('../patches/seed.json', import.meta.url))

export function profileDir() {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR
  const name = process.env.DSH_PROFILE || 'web'
  return join(dshHome(), 'profiles', name)
}

export function packageDir(pkg, root = profileDir()) {
  return join(root, 'node_modules', pkg)
}

function validatePatch(raw, index) {
  const where = `patches[${index}]`
  if (raw === null || typeof raw !== 'object') throw new Error(`${where}: expected an object`)
  const { id, package: pkg, edits } = raw
  if (typeof id !== 'string' || id.trim() === '') throw new Error(`${where}: "id" must be a non-empty string`)
  if (typeof pkg !== 'string' || pkg.trim() === '') throw new Error(`${id}: "package" must be a non-empty string`)
  if (!Array.isArray(edits) || edits.length === 0) throw new Error(`${id}: "edits" must be a non-empty array`)
  edits.forEach((edit, i) => {
    const at = `${id}.edits[${i}]`
    if (edit === null || typeof edit !== 'object') throw new Error(`${at}: expected an object`)
    for (const key of ['file', 'old', 'new']) {
      if (typeof edit[key] !== 'string') throw new Error(`${at}: "${key}" must be a string`)
    }
    if (edit.file.trim() === '') throw new Error(`${at}: "file" must not be empty`)
    if (edit.old === '') throw new Error(`${at}: "old" must not be empty`)
    if (edit.old === edit.new) throw new Error(`${at}: "old" and "new" are identical`)
    if (edit.file.includes('..')) throw new Error(`${at}: "file" must stay inside the package`)
  })
  return {
    id,
    package: pkg,
    title: typeof raw.title === 'string' ? raw.title : id,
    enabled: raw.enabled !== false,
    retired: raw.retired === true,
    retireReason: typeof raw.retireReason === 'string' ? raw.retireReason : '',
    note: typeof raw.note === 'string' ? raw.note : '',
    upstream: raw.upstream && typeof raw.upstream === 'object' ? raw.upstream : undefined,
    edits: edits.map((e) => ({
      file: e.file,
      name: typeof e.name === 'string' ? e.name : '',
      old: e.old,
      new: e.new,
    })),
  }
}

export function loadRegistry(options = {}) {
  const path = options.path || defaultRegistryPath()
  let seeded = false
  if (!existsSync(path)) {
    const seed = options.seedPath || defaultSeedPath()
    if (!existsSync(seed)) throw new Error(`patch registry ${path} is missing and no seed exists at ${seed}`)
    mkdirSync(dirname(path), { recursive: true })
    copyFileSync(seed, path)
    seeded = true
  }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`patch registry ${path} is not valid JSON: ${error.message}`)
  }
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.patches)) {
    throw new Error(`patch registry ${path} must look like {"version":1,"patches":[...]}`)
  }
  const seen = new Set()
  const patches = parsed.patches.map((raw, index) => {
    const patch = validatePatch(raw, index)
    if (seen.has(patch.id)) throw new Error(`duplicate patch id ${patch.id}`)
    seen.add(patch.id)
    return patch
  })
  return { path, seeded, patches }
}

export function saveRegistry(path, patches) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ version: 1, patches }, null, 2)}\n`)
}