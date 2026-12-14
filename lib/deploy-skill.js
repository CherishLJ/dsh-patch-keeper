/** Version-gated skill deployment, gated to the current platform. */
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { homedir } from 'node:os'

export const SKILL_BY_PLATFORM = {
  win32: { source: 'skills/restart-desktop', target: '.agents/skills/restart-desktop' },
  linux: { source: 'skills/restart-dsh-wsl', target: '.agents/skills/restart-dsh-wsl' },
}

function compareVersions(a, b) {
  const aa = String(a).trim().split(/[^0-9]+/).filter(Boolean).map(Number)
  const bb = String(b).trim().split(/[^0-9]+/).filter(Boolean).map(Number)
  for (let i = 0; i < Math.max(aa.length, bb.length); i += 1) {
    const d = (aa[i] ?? 0) - (bb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

async function readVersion(dir) {
  try { return (await readFile(join(dir, 'VERSION'), 'utf8')).trim() } catch { return '' }
}

async function listFiles(root) {
  const out = []
  const walk = async (dir) => {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) out.push(full)
    }
  }
  await walk(root)
  return out
}

export async function deployRestartSkill({
  pluginRoot,
  targetRoot = homedir(),
  platform = process.platform,
  dryRun = false,
} = {}) {
  const spec = SKILL_BY_PLATFORM[platform]
  if (!spec) return { action: 'unsupported-platform', from: '', to: '', files: 0 }
  const from = join(pluginRoot, spec.source)
  const to = join(targetRoot, spec.target)
  try { if (!(await stat(from)).isDirectory()) throw new Error('not a directory') }
  catch { return { action: 'source-missing', from, to, files: 0 } }

  const sourceVersion = await readVersion(from)
  const targetVersion = await readVersion(to)
  // Only a strictly newer VERSION overwrites an existing versioned target. An
  // unversioned target is preserved: it may contain user edits we cannot compare.
  if (!sourceVersion) {
    return { action: 'up-to-date', from, to, files: 0 }
  }
  if (targetVersion && compareVersions(sourceVersion, targetVersion) <= 0) {
    return { action: 'up-to-date', from, to, files: 0 }
  }
  if (!targetVersion && existsSync(join(to, 'SKILL.md'))) {
    return { action: 'up-to-date', from, to, files: 0 }
  }
  const files = await listFiles(from)
  if (dryRun) return { action: targetVersion ? 'would-update' : 'would-install', from, to, files: files.length }
  for (const file of files) {
    const dest = join(to, relative(from, file))
    await mkdir(dirname(dest), { recursive: true })
    await copyFile(file, dest)
  }
  await writeFile(join(to, 'VERSION'), `${sourceVersion}\n`, 'utf8')
  return { action: targetVersion ? 'updated' : 'installed', from, to, files: files.length }
}
