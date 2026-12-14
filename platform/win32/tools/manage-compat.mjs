/**
 * Apply or revoke versioned DSH compatibility exemptions.
 * The old pinned manifest was deliberately removed; callers must pass --manifest.
 */
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function assertRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be a JSON object`)
}

export function mergeCompatibility(existing, manifest, { revoke = false } = {}) {
  assertRecord(existing, 'compatibility.json')
  assertRecord(manifest, 'compatibility manifest')
  if (typeof manifest.runtime !== 'string' || manifest.runtime === '') throw new Error('compatibility manifest runtime must be a non-empty string')
  assertRecord(manifest.exemptions, 'compatibility manifest exemptions')
  const next = structuredClone(existing)
  for (const [key, versions] of Object.entries(manifest.exemptions)) {
    if (!Array.isArray(versions) || versions.some((version) => typeof version !== 'string' || version === '')) throw new Error(`compatibility manifest ${key} must list non-empty runtime versions`)
    const current = Array.isArray(next[key]) ? next[key].slice() : []
    if (revoke) {
      const kept = current.filter((version) => !versions.includes(version))
      if (kept.length > 0) next[key] = kept
      else delete next[key]
    } else {
      next[key] = [...new Set([...current, ...versions])]
    }
  }
  return next
}

export async function applyCompatibility({ profileDir, manifestPath, dryRun = false, revoke = false } = {}) {
  if (!profileDir) throw new Error('--profile-dir is required')
  if (!manifestPath) throw new Error('--manifest is required (the bundled manifest was removed)')
  const dir = resolve(profileDir)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const file = join(dir, 'compatibility.json')
  let before = {}
  try { before = JSON.parse(await readFile(file, 'utf8')) } catch (error) { if (error?.code !== 'ENOENT') throw error }
  const after = mergeCompatibility(before, manifest, { revoke })
  const changed = JSON.stringify(before) !== JSON.stringify(after)
  if (changed && !dryRun) {
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
    await writeFile(tmp, `${JSON.stringify(after, null, 2)}\n`, 'utf8')
    try { await rename(tmp, file) } catch (error) {
      if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(error?.code)) throw error
      await rm(file, { force: true }).catch(() => {})
      await rename(tmp, file)
    }
  }
  return { file, changed, dryRun, revoke, before, after }
}

async function main() {
  const args = process.argv.slice(2)
  let profileDir = ''
  let manifestPath = ''
  let dryRun = false
  let revoke = false
  let check = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--profile-dir') profileDir = args[++i] ?? ''
    else if (arg.startsWith('--profile-dir=')) profileDir = arg.slice('--profile-dir='.length)
    else if (arg === '--manifest') manifestPath = args[++i] ?? ''
    else if (arg.startsWith('--manifest=')) manifestPath = arg.slice('--manifest='.length)
    else if (arg === '--dry-run') dryRun = true
    else if (arg === '--revoke') revoke = true
    else if (arg === '--check') check = true
    else if (['--help', '-h'].includes(arg)) {
      process.stdout.write('Usage: node manage-compat.mjs --profile-dir <dir> --manifest <file> [--dry-run] [--revoke] [--check]\n')
      return
    } else throw new Error(`unknown argument: ${arg}`)
  }
  const result = await applyCompatibility({ profileDir, manifestPath, dryRun, revoke })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (check && result.changed) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`patch-keeper compat: ${error?.message ?? error}\n`)
    process.exitCode = 1
  })
}
