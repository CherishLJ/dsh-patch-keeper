/** Unified self-heal around the exact-string patch engine. */
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { applyPatch, inspectPatch, revertPatch } from './patch.js'
import { readState, writeState } from './state.js'
import { assessUpstream } from './upstream.js'

function dshHome(profileDir) {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  const parent = dirname(profileDir)
  if (basename(parent) === 'profiles') return dirname(parent)
  return join(profileDir, '.patch-keeper-home')
}

function backupDirFor(profileDir, patch) {
  const profile = process.env.DSH_PROFILE || basename(profileDir) || 'web'
  return join(dshHome(profileDir), 'patches', 'backups', profile, patch.package)
}

async function archiveRetired(profileDir, patch, reason) {
  const dir = join(dshHome(profileDir), 'patches', 'retired')
  await mkdir(dir, { recursive: true })
  const name = patch.id.replace(/[\\/]/g, '_')
  const file = join(dir, `${name}.json`)
  const snapshot = {
    id: patch.id,
    title: patch.title,
    retiredAt: new Date().toISOString(),
    reason,
    patch,
  }
  await writeFile(file, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
  return file
}

export async function selfHeal(profileDir, patches, { dryRun = false, autoApply = true } = {}) {
  const state = await readState(profileDir)
  const items = []
  const conflicts = []
  const retired = []
  let changed = false
  let wouldChange = false
  let stateChanged = false

  for (const patch of patches) {
    const entry = { id: patch.id, title: patch.title, plugin: patch.package }
    const targetDir = join(profileDir, 'node_modules', patch.package)
    const before = inspectPatch(patch, targetDir)
    entry.state = before.state

    const retiredByState = Boolean(state.retired[patch.id])
    const retiredByRegistry = patch.retired === true || patch.enabled === false
    if (retiredByState || retiredByRegistry) {
      const reason = state.retired[patch.id]?.reason || patch.retireReason || '补丁已在登记表中退役。'
      if (before.state === 'applied' || before.state === 'partial') {
        if (dryRun || !autoApply) {
          entry.action = 'would-revert-retired'
          entry.detail = `退役补丁仍在磁盘上，需还原（${reason}）`
          wouldChange = true
        } else {
          const done = revertPatch(patch, targetDir)
          if (done.ok) {
            entry.action = 'retired-reverted'
            entry.state = done.state
            entry.detail = `已还原退役补丁（${reason}）`
            changed = true
          } else {
            entry.action = 'conflict'
            entry.detail = `退役补丁还原失败：${done.error ?? done.state}`
            conflicts.push(patch.id)
          }
        }
      } else {
        entry.action = 'retired-skip'
        entry.detail = reason
      }
      if (!dryRun && !retiredByState) {
        const dest = await archiveRetired(profileDir, patch, reason)
        state.retired[patch.id] = { reason, retiredAt: new Date().toISOString(), dest }
        stateChanged = true
      }
      items.push(entry)
      retired.push(patch.id)
      continue
    }

    if (patch.id === 'ds-bot-allow-subagents' || patch.upstream?.assess === 'ds-bot') {
      let upstream
      try {
        upstream = await assessUpstream({
          profileDir,
          plugin: 'ds-bot',
          file: 'src/host/tools.js',
          previous: state.checked[patch.id] ?? null,
        })
      } catch (error) {
        upstream = { state: 'unknown', reason: `上游判定失败：${error?.message ?? error}` }
      }
      entry.upstream = upstream
      if (upstream.cache) {
        const previous = state.checked[patch.id]
        if (!previous || JSON.stringify(previous) !== JSON.stringify(upstream.cache)) {
          state.checked[patch.id] = upstream.cache
          stateChanged = true
        }
      }
      if (upstream.state === 'obsolete') {
        if (dryRun || !autoApply) {
          entry.action = 'would-retire'
          entry.detail = upstream.reason
          wouldChange = true
        } else {
          if (before.state === 'applied' || before.state === 'partial') {
            const done = revertPatch(patch, targetDir)
            if (!done.ok) {
              entry.action = 'conflict'
              entry.detail = `上游已实现但本地补丁还原失败：${done.error ?? done.state}`
              conflicts.push(patch.id)
              items.push(entry)
              retired.push(patch.id)
              continue
            }
            changed = true
          }
          const dest = await archiveRetired(profileDir, patch, upstream.reason)
          state.retired[patch.id] = { reason: upstream.reason, retiredAt: new Date().toISOString(), dest }
          stateChanged = true
          entry.action = 'retired'
          entry.detail = `${upstream.reason} 已归档到 ${dest}`
        }
        items.push(entry)
        retired.push(patch.id)
        continue
      }
    }

    if (before.state === 'applied') {
      entry.action = 'noop'
      entry.detail = '补丁已在位。'
    } else if (before.state === 'conflict') {
      entry.action = 'conflict'
      entry.detail = `锚点失效，未写入：${before.error ?? 'upstream text changed'}`
      conflicts.push(patch.id)
    } else if (before.state === 'unavailable') {
      entry.action = 'not-installed'
      entry.detail = before.error ?? '目标包或文件不存在。'
    } else if (dryRun || !autoApply) {
      entry.action = 'would-apply'
      entry.detail = `补丁待重放（${before.state}）。`
      wouldChange = true
    } else {
      const done = applyPatch(patch, targetDir, { backupDir: backupDirFor(profileDir, patch) })
      if (done.ok) {
        entry.action = 'applied'
        entry.state = done.state
        entry.detail = `已重放（${done.changed.join(', ') || 'no file changed'}）。`
        changed = true
      } else {
        entry.action = 'conflict'
        entry.detail = `应用失败：${done.error ?? done.state}`
        conflicts.push(patch.id)
      }
    }
    items.push(entry)
  }

  if (!dryRun && stateChanged) await writeState(profileDir, state)
  return {
    items,
    changed,
    wouldChange,
    restartRequired: changed || wouldChange,
    conflicts,
    retired,
    stateChanged: !dryRun && stateChanged,
  }
}