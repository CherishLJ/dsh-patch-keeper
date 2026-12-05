#!/usr/bin/env node
/** CLI over the same self-heal engine used by the Host plugin. */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { applyPatch, inspectPatch, revertPatch } from '../lib/patch.js'
import { defaultRegistryPath, defaultSeedPath, dshHome, loadRegistry, packageDir, profileDir } from '../lib/registry.js'
import { selfHeal } from '../lib/heal.js'

const argv = process.argv.slice(2)
const command = argv[0]
if (!['status', 'apply', 'revert', 'sync'].includes(command)) {
  console.error('usage: patch-keeper.mjs status|apply|revert|sync [--id ID] [--registry PATH] [--target NAME=DIR]...')
  process.exit(2)
}

let registryPath
let only
const overrides = new Map()
for (let i = 1; i < argv.length; i++) {
  const flag = argv[i]
  const value = argv[i + 1]
  if (flag === '--registry' && value) { registryPath = value; i++ }
  else if (flag === '--id' && value) { only = value; i++ }
  else if (flag === '--target' && value) {
    const [name, dir] = value.split('=')
    if (!name || !dir) { console.error('--target wants NAME=DIR'); process.exit(2) }
    overrides.set(name, dir)
    i++
  } else { console.error(`unknown argument: ${flag}`); process.exit(2) }
}

let registry
try { registry = loadRegistry({ path: registryPath || defaultRegistryPath() }) }
catch (error) { console.error(`patch-keeper: ${String(error?.message ?? error)}`); process.exit(2) }

const root = profileDir()
const targetOf = (patch) => overrides.get(patch.package) ?? packageDir(patch.package, root)
const enabled = registry.patches.filter((patch) => patch.enabled && patch.retired !== true && (!only || patch.id === only))

if (command === 'sync') {
  const seed = defaultSeedPath()
  if (!existsSync(seed)) { console.error(`patch-keeper: seed missing: ${seed}`); process.exit(2) }
  mkdirSync(dirname(registry.path), { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = `${registry.path}.bak-${stamp}`
  if (existsSync(registry.path)) copyFileSync(registry.path, backup)
  copyFileSync(seed, registry.path)
  console.log(`SYNCED ${registry.path} from ${seed}`)
  console.log(`BACKUP ${backup}`)
  process.exit(0)
}

if (command === 'status') {
  if (overrides.size === 0) {
    const summary = await selfHeal(root, registry.patches, { dryRun: true, autoApply: false })
    for (const item of summary.items) {
      const upstream = item.upstream ? ` · ds-bot ${item.upstream.installed || '?'}→${item.upstream.state}${item.upstream.cached ? '(cached)' : ''}` : ''
      console.log(`${item.action.toUpperCase().padEnd(24)} ${item.id} (${item.state})${upstream}${item.detail ? ` — ${item.detail}` : ''}`)
    }
    console.log(`registry ${registry.path}`)
    const pending = summary.conflicts.length > 0 || summary.items.some((item) =>
      ['would-apply', 'would-revert-retired', 'would-retire', 'not-installed'].includes(item.action))
    process.exit(pending ? 1 : 0)
  }
  let pending = 0
  for (const patch of registry.patches.filter((item) => item.enabled && item.retired !== true)) {
    const result = inspectPatch(patch, targetOf(patch))
    console.log(`${result.state === 'applied' ? 'APPLIED' : 'NOT APPLIED'} ${patch.id} (${result.state})`)
    if (result.state !== 'applied') pending++
  }
  console.log(`registry ${registry.path}`)
  process.exit(pending === 0 ? 0 : 1)
}

if (command === 'apply') {
  if (overrides.size === 0) {
    const summary = await selfHeal(root, registry.patches, { autoApply: true })
    for (const item of summary.items) {
      const upstream = item.upstream ? ` · ds-bot ${item.upstream.installed || '?'}→${item.upstream.state}${item.upstream.cached ? '(cached)' : ''}` : ''
      console.log(`${item.action.toUpperCase().padEnd(24)} ${item.id} (${item.state})${upstream}${item.detail ? ` — ${item.detail}` : ''}`)
    }
    console.log(summary.restartRequired ? 'RESTART_REQUIRED' : 'NO_RESTART_REQUIRED')
    process.exit(summary.conflicts.length > 0 || summary.items.some((item) => item.action === 'not-installed') ? 1 : 0)
  }
  let failed = 0
  for (const patch of enabled) {
    const before = inspectPatch(patch, targetOf(patch))
    if (before.state === 'applied') { console.log(`ALREADY APPLIED   ${patch.id}`); continue }
    if (before.state === 'conflict' || before.state === 'unavailable') {
      console.error(`REFUSED   ${patch.id}: ${before.error ?? before.state}`)
      failed++
      continue
    }
    const done = applyPatch(patch, targetOf(patch), { backupDir: join(dshHome(), 'patches', 'backups', process.env.DSH_PROFILE || 'web', patch.package) })
    if (done.ok) console.log(`APPLIED     ${patch.id} (${done.changed.join(', ')})`)
    else { console.error(`FAILED    ${patch.id}: ${done.error ?? done.state}`); failed++ }
  }
  process.exit(failed === 0 ? 0 : 1)
}

let failed = 0
let reverted = 0
for (const patch of enabled) {
  const before = inspectPatch(patch, targetOf(patch))
  if (before.state === 'missing') { console.log(`NOT APPLIED ${patch.id} (nothing to revert)`); continue }
  const done = revertPatch(patch, targetOf(patch))
  if (done.ok) { console.log(`REVERTED    ${patch.id} (${done.changed.join(', ') || 'no file changed'})`); reverted++ }
  else { console.error(`REFUSED    ${patch.id}: ${done.error ?? done.state}`); failed++ }
}
process.exit(failed === 0 && reverted > 0 ? 0 : 1)