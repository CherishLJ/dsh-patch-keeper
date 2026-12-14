/** Shared self-heal over static patches with a minimal on-disk state. */
import { applyPatch, inspectPatch, revertPatch } from './patch.js'
import { activePatches } from './patches.js'
import { migrateOldState, readState, writeState } from './state.js'
import { packageDir, statePath } from './paths.js'
import { assessUpstream } from './upstream.js'

function item(id, title, plugin) {
  return { id, title, plugin }
}

export async function heal(profileDir, {
  dryRun = false,
  autoApply = true,
  id,
  settings = {},
  platform = process.platform,
  refresh = false,
  allowNetwork = false,
} = {}) {
  const file = statePath(profileDir)
  let state = await readState(profileDir, file)
  if (!dryRun) {
    if (await migrateOldState(profileDir, file)) state = await readState(profileDir, file)
  }

  const items = []
  const conflicts = []
  let changed = false
  let wouldChange = false
  let stateChanged = false

  for (const { patch, gate } of await activePatches({ profileDir, settings, platform })) {
    if (id !== undefined && id !== patch.id) continue
    const entry = item(patch.id, patch.title, patch.package)
    entry.gate = gate

    if (!gate.enabled) {
      const target = packageDir(patch.package, profileDir)
      const before = inspectPatch(patch, target)
      entry.state = before.state
      if (before.state === 'applied' || before.state === 'partial') {
        if (dryRun || !autoApply) {
          entry.action = 'would-revert'
          entry.detail = `${gate.reason}；磁盘上仍是补丁版。`
          wouldChange = true
        } else {
          const done = revertPatch(patch, target)
          if (done.ok) {
            entry.action = 'reverted'
            entry.state = done.state
            entry.detail = `${gate.reason}；已撤掉磁盘上的补丁。`
            changed = true
          } else {
            entry.action = 'conflict'
            entry.detail = `开关关闭但还原失败：${done.error ?? done.state}`
            conflicts.push(patch.id)
          }
        }
      } else {
        entry.action = 'skipped'
        entry.detail = gate.reason
      }
      items.push(entry)
      continue
    }

    if (state.retired[patch.id]) {
      const target = packageDir(patch.package, profileDir)
      const before = inspectPatch(patch, target)
      if (before.state === 'applied' || before.state === 'partial') {
        if (dryRun || !autoApply) {
          entry.action = 'would-revert-retired'
          entry.detail = state.retired[patch.id].reason || '已退役补丁仍在磁盘上。'
          wouldChange = true
        } else {
          const done = revertPatch(patch, target)
          if (done.ok) {
            entry.action = 'retired-reverted'
            entry.state = done.state
            entry.detail = '已还原退役补丁。'
            changed = true
          } else {
            entry.action = 'conflict'
            entry.detail = `退役补丁还原失败：${done.error ?? done.state}`
            conflicts.push(patch.id)
          }
        }
      } else {
        entry.action = 'retired-skip'
        entry.detail = state.retired[patch.id].reason || '已退役。'
      }
      items.push(entry)
      continue
    }

    if (patch.id === 'ds-bot-allow-subagents' && id === undefined) {
      let upstream
      try {
        upstream = await assessUpstream({
          profileDir,
          plugin: 'ds-bot',
          file: 'src/host/tools.js',
          previous: state.checked[patch.id] ?? null,
          refresh,
          allowNetwork,
        })
      } catch (error) {
        upstream = { state: 'unknown', installed: '', reason: `上游判定失败：${error?.message ?? error}`, cached: false }
      }
      entry.upstream = upstream
      if (upstream.cache) {
        const before = state.checked[patch.id]
        if (!before || JSON.stringify(before) !== JSON.stringify(upstream.cache)) {
          state.checked[patch.id] = upstream.cache
          stateChanged = true
        }
      }
      if (upstream.state === 'obsolete' && id === undefined) {
        if (dryRun || !autoApply) {
          entry.action = 'would-retire'
          entry.detail = upstream.reason
          wouldChange = true
        } else {
          const target = packageDir(patch.package, profileDir)
          const before = inspectPatch(patch, target)
          if (before.state === 'applied' || before.state === 'partial') {
            const done = revertPatch(patch, target)
            if (!done.ok) {
              entry.action = 'conflict'
              entry.detail = `上游已实现但还原失败：${done.error ?? done.state}`
              conflicts.push(patch.id)
              items.push(entry)
              continue
            }
            changed = true
          }
          state.retired[patch.id] = { reason: upstream.reason, retiredAt: new Date().toISOString() }
          stateChanged = true
          entry.action = 'retired'
          entry.detail = upstream.reason
        }
        items.push(entry)
        continue
      }
    }

    const target = packageDir(patch.package, profileDir)
    const before = inspectPatch(patch, target)
    entry.state = before.state
    if (before.state === 'applied') {
      entry.action = 'noop'
      entry.detail = '补丁已在位。'
    } else if (before.state === 'conflict') {
      entry.action = 'conflict'
      entry.detail = before.error || '锚点/标记异常，未写入。'
      conflicts.push(patch.id)
    } else if (before.state === 'unavailable') {
      entry.action = 'not-installed'
      entry.detail = before.error || '目标包或文件不存在。'
    } else if (before.state === 'pristine') {
      // A pristine patch is a normal apply target; only dry-run reports it as pending.
      if (dryRun || !autoApply) {
        entry.action = 'would-apply'
        entry.detail = '补丁目标处于上游原版，等待应用。'
        wouldChange = true
      } else {
        const done = applyPatch(patch, target)
        if (done.ok) {
          entry.action = 'applied'
          entry.state = done.state
          entry.detail = `已应用（${done.changed.join(', ') || 'no file changed'}）。`
          changed = true
        } else {
          entry.action = 'conflict'
          entry.detail = `应用失败：${done.error ?? done.state}`
          conflicts.push(patch.id)
        }
      }
    } else if (dryRun || !autoApply) {
      entry.action = 'would-apply'
      entry.detail = `补丁待应用（${before.state}）。`
      wouldChange = true
    } else {
      const done = applyPatch(patch, target)
      if (done.ok) {
        entry.action = 'applied'
        entry.state = done.state
        entry.detail = `已应用（${done.changed.join(', ') || 'no file changed'}）。`
        changed = true
      } else {
        entry.action = 'conflict'
        entry.detail = `应用失败：${done.error ?? done.state}`
        conflicts.push(patch.id)
      }
    }
    items.push(entry)
  }

  if (id !== undefined && items.length === 0) {
    return { items: [], conflicts: ['unknown patch id'], changed: false, wouldChange: false, restartRequired: false, stateChanged: false }
  }
  if (!dryRun && stateChanged) await writeState(file, state)
  return { items, changed, wouldChange, restartRequired: changed || wouldChange, conflicts, stateChanged: !dryRun && stateChanged }
}
