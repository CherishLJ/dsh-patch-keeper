#!/usr/bin/env node
/** CLI over the exact same static patches and heal engine as the Host tool. */
import { heal } from '../lib/heal.js'
import { patchApplicability, PATCHES } from '../lib/patches.js'
import { profileDirFromEnv, packageDir } from '../lib/paths.js'
import { formatSummary } from '../lib/summary.js'
import { revertPatch } from '../lib/patch.js'
import { buildReport, formatReport } from '../lib/report.js'

const argv = process.argv.slice(2)
const command = argv[0] ?? 'status'
if (!['status', 'apply', 'revert', 'report'].includes(command)) {
  console.error('usage: patch-keeper.mjs status|apply|revert|report [--profile-dir DIR] [--id ID] [--refresh] [--dry-run] [--platform linux|win32]')
  process.exit(2)
}

let profileDir = profileDirFromEnv()
let id
let refresh = false
let dryRun = false
let platform = process.platform
for (let i = 1; i < argv.length; i++) {
  const flag = argv[i]
  if (flag === '--profile-dir' && argv[i + 1]) profileDir = argv[++i]
  else if (flag === '--id' && argv[i + 1]) id = argv[++i]
  else if (flag === '--refresh') refresh = true
  else if (flag === '--dry-run') dryRun = true
  else if (flag === '--platform' && argv[i + 1]) platform = argv[++i]
  else { console.error(`unknown argument: ${flag}`); process.exit(2) }
}

if (command === 'revert' && !id) {
  console.error('revert requires --id')
  process.exit(2)
}

if (command === 'report') {
  const report = await buildReport(profileDir, { platform })
  console.log(formatReport(report))
  process.exit(0)
}

if (command === 'status' || (command === 'apply' && dryRun)) {
  const summary = await heal(profileDir, { dryRun: true, autoApply: false, id, refresh, allowNetwork: refresh, platform })
  console.log(formatSummary(summary))
  console.log(summary.conflicts.length > 0 ? 'CONFLICT' : summary.wouldChange ? 'APPLICABLE' : 'APPLIED')
  process.exit(summary.conflicts.length > 0 ? 1 : 0)
}

if (command === 'apply') {
  const summary = await heal(profileDir, { id, refresh, allowNetwork: refresh, platform })
  console.log(formatSummary(summary))
  console.log(summary.restartRequired ? 'RESTART_REQUIRED' : 'NO_RESTART_REQUIRED')
  process.exit(summary.conflicts.length > 0 ? 1 : 0)
}

const patch = PATCHES.find((item) => item.id === id)
if (!patch) {
  console.error(`unknown patch id ${JSON.stringify(id)}`)
  process.exit(2)
}
const gate = await patchApplicability(patch, { profileDir })
if (!gate.enabled) {
  console.error(`refused ${id}: ${gate.reason}`)
  process.exit(2)
}
const done = revertPatch(patch, packageDir(patch.package, profileDir))
console.log(done.ok ? `REVERTED ${id} (${done.changed.join(', ') || 'no file changed'})` : `REFUSED ${id}: ${done.error ?? done.state}`)
process.exit(done.ok ? 0 : 1)
