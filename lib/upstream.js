/** ds-bot upstream version awareness with persistent cache support. */
import { readFile, access, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'

const pristineCache = new Map()

export async function installedVersion(profileDir, plugin) {
  try {
    const parsed = JSON.parse(await readFile(join(profileDir, 'node_modules', plugin, 'package.json'), 'utf8'))
    return typeof parsed.version === 'string' ? parsed.version : ''
  } catch {
    return ''
  }
}

async function exists(path) {
  try { await access(path); return true } catch { return false }
}

export function upstreamSupportOf(source) {
  const patched = source.includes('LOCAL PATCH (WSL')
    || source.includes('LOCAL PATCH: `allowSubagents: true`')
  if (patched) return { supportsSwitch: false, stillHides: true, patched: true }

  const supportsSwitch = source.includes('allowSubagents')
  const branchesOnConfig = /config\s*\??\.\s*allowSubagents/.test(source)
  const stillHides = source.includes('DELEGATION_TOOLS')
    && !branchesOnConfig
    && /HIDDEN_TOOL_GROUPS\s*=\s*\[[^\]]*DELEGATION_TOOLS/.test(source)
  return { supportsSwitch, stillHides, patched: false }
}

export async function upstreamSupport(toolsPath) {
  try { return upstreamSupportOf(await readFile(toolsPath, 'utf8')) }
  catch { return { supportsSwitch: false, stillHides: false, patched: false } }
}

function run(cmd, args, { cwd, timeout = 30000, stdio = ['ignore', 'pipe', 'pipe'] } = {}) {
  return new Promise((resolve) => {
    let child
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      try { child?.kill() } catch {}
      finish({ code: null, stdout, stderr, error: new Error(`timeout after ${timeout}ms`) })
    }, timeout)
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true, stdio })
    } catch (error) {
      finish({ code: null, stdout, stderr, error })
      return
    }
    child.stdout?.on('data', (d) => { stdout += d })
    child.stderr?.on('data', (d) => { stderr += d })
    child.on('error', (error) => finish({ code: null, stdout, stderr, error }))
    child.on('close', (code) => finish({ code, stdout, stderr, error: null }))
  })
}

/** Fetch pristine upstream tools.js; cached per plugin@version for this process. */
export async function fetchPristineTools(plugin, version) {
  const key = `${plugin}@${version}`
  if (pristineCache.has(key)) return pristineCache.get(key)
  let temp = ''
  try {
    temp = await mkdtemp(join(tmpdir(), 'patch-keeper-pristine-'))
    const packed = await run('npm', ['pack', key, '--ignore-scripts', '--silent'], { cwd: temp, timeout: 30000 })
    if (packed.code !== 0) return null
    const tgz = packed.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).pop()
    if (!tgz) return null
    const extracted = await run('tar', ['-xzf', join(temp, tgz), '-C', temp], { cwd: temp, timeout: 15000, stdio: 'ignore' })
    if (extracted.code !== 0) return null
    const source = await readFile(join(temp, 'package', 'src', 'host', 'tools.js'), 'utf8')
    pristineCache.set(key, source)
    return source
  } catch {
    return null
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

/** Assess whether the local ds-bot patch is still needed for the installed version. */
export async function assessUpstream({ profileDir, plugin, file, previous = null }) {
  const installed = await installedVersion(profileDir, plugin)
  if (!installed) {
    return { state: 'unknown', installed: '', previous: previous?.version ?? '', reason: `插件 ${plugin} 不在 profile 里。`, cached: false }
  }

  const path = join(profileDir, 'node_modules', plugin, file)
  if (!(await exists(path))) {
    return { state: 'unknown', installed, previous: previous?.version ?? '', reason: `补丁目标文件不存在：${file}`, cached: false }
  }

  let source = ''
  try { source = await readFile(path, 'utf8') } catch {}
  const fileSha256 = createHash('sha256').update(source).digest('hex')
  if (previous?.version === installed && previous.fileSha256 === fileSha256
      && ['ok', 'obsolete', 'unknown'].includes(previous.verdict)) {
    return {
      state: previous.verdict,
      installed,
      previous: previous.version,
      reason: previous.reason ?? '沿用上次版本检查结果。',
      cached: true,
      cache: previous,
    }
  }

  let support = upstreamSupportOf(source)
  let pristineUsed = false
  if (support.patched) {
    const pristine = await fetchPristineTools(plugin, installed)
    if (pristine !== null) {
      support = upstreamSupportOf(pristine)
      pristineUsed = true
    }
  }

  let state = 'ok'
  let reason = '上游尚未自己实现该功能，本地补丁继续保留。'
  if (support.patched && !pristineUsed) {
    state = 'unknown'
    reason = '磁盘文件含本地补丁，且无法取得上游 pristine；按仍需补丁处理。'
  } else if (support.supportsSwitch && !support.stillHides) {
    state = 'obsolete'
    reason = '上游已支持 allowSubagents 且不再无条件屏蔽委托工具，本地补丁可退役。'
  } else if (support.supportsSwitch) {
    reason = '上游已认 allowSubagents，但仍保留屏蔽逻辑，本地补丁继续保留。'
  }

  const cache = {
    version: installed,
    verdict: state,
    reason,
    checkedAt: new Date().toISOString(),
    fileSha256,
  }
  return {
    state,
    installed,
    previous: previous?.version ?? '',
    versionChanged: Boolean(previous?.version && previous.version !== installed),
    reason,
    cached: false,
    cache,
  }
}