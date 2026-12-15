/** Read-only profile state report. Never writes files. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readState } from './state.js'
import { statePath } from './paths.js'
import { patchApplicability, PATCHES } from './patches.js'
import { inspectPatch } from './patch.js'

export const REPORT_SCHEMA = 1

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

function readPackageJson(profileDir) {
  return readJson(join(profileDir, 'package.json'))
}

function readInstalledVersion(profileDir, name) {
  const pkg = readJson(join(profileDir, 'node_modules', name, 'package.json'))
  return typeof pkg?.version === 'string' ? pkg.version : null
}

function readConsentRecords(profileDir) {
  const state = readJson(join(profileDir, '..', '..', 'bot', 'state.json'))
  const plugins = state?.plugins
  if (!plugins || typeof plugins !== 'object') return { count: 0, keys: [] }
  const consent = plugins.consent
  if (!consent || typeof consent !== 'object') return { count: 0, keys: [] }
  const keys = Object.keys(consent)
  return { count: keys.length, keys }
}

async function summarizePatches(profileDir, platform, settings) {
  const rows = []
  for (const patch of PATCHES) {
    let gate
    try {
      gate = await patchApplicability(patch, { profileDir, settings, platform })
    } catch (error) {
      gate = { enabled: false, reason: String(error?.message ?? error) }
    }
    const target = join(profileDir, 'node_modules', patch.package)
    let inspected
    try { inspected = inspectPatch(patch, target) } catch { inspected = { state: 'unavailable' } }
    rows.push({
      id: patch.id,
      title: patch.title,
      package: patch.package,
      platforms: patch.platforms ?? null,
      gate: { enabled: gate.enabled, reason: gate.reason },
      state: inspected.state,
    })
  }
  return rows
}

/**
 * Collect a read-only snapshot of one profile. Does not write anything.
 * @param {string} profileDir
 * @param {{ platform?: string, settings?: object }} [options]
 */
export async function buildReport(profileDir, { platform = process.platform, settings = {} } = {}) {
  const pkg = readPackageJson(profileDir)
  const bundles = Array.isArray(pkg?.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : []
  const deps = pkg?.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
  const dependencyNames = Object.keys(deps).sort()
  const installed = {}
  for (const name of dependencyNames) installed[name] = readInstalledVersion(profileDir, name)
  const state = await readState(profileDir, statePath(profileDir))
  return {
    schema: REPORT_SCHEMA,
    profileDir,
    platform,
    generatedAt: new Date().toISOString(),
    package: {
      bundles,
      bundleCount: bundles.length,
      deps: dependencyNames.map((name) => ({ name, spec: deps[name], installed: installed[name] })),
      depCount: dependencyNames.length,
      bundlesWithoutDep: bundles.filter((name) => !dependencyNames.includes(name)),
    },
    patches: await summarizePatches(profileDir, platform, settings),
    state: {
      checked: Object.keys(state.checked ?? {}),
      retired: Object.keys(state.retired ?? {}),
      path: statePath(profileDir),
      present: existsSync(statePath(profileDir)),
    },
    consent: readConsentRecords(profileDir),
  }
}

/** Plain text form, one line per section. */
export function formatReport(report) {
  const lines = []
  lines.push(`profile ${report.profileDir} (${report.platform})`)
  lines.push(`bundles ${report.package.bundleCount} · deps ${report.package.depCount}`)
  for (const dep of report.package.deps) {
    lines.push(`  ${dep.name} ${dep.installed ?? 'MISSING'} (spec ${dep.spec})`)
  }
  if (report.package.bundlesWithoutDep.length > 0) {
    lines.push(`  bundles without dep: ${report.package.bundlesWithoutDep.join(', ')}`)
  }
  lines.push(`patches ${report.patches.length}`)
  for (const row of report.patches) {
    lines.push(`  ${row.id}: [${row.state}] gate=${row.gate.enabled ? 'on' : 'off'}${row.gate.enabled ? '' : ` (${row.gate.reason})`}`)
  }
  lines.push(`state: retired ${report.state.retired.length}, checked ${report.state.checked.length}, file=${report.state.present ? 'present' : 'absent'}`)
  lines.push(`consent records: ${report.consent.count}`)
  return lines.join('\n')
}