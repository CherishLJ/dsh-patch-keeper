/** Cached upstream assessment; network checks happen only on explicit refresh. */
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const memoryCache = new Map()

async function exists(path) {
  try { await access(path); return true } catch { return false }
}

export function upstreamSupportOf(source) {
  const patched = source.includes('LOCAL PATCH (WSL,')
    || source.includes('LOCAL PATCH (dsh-patch-keeper)')
    || source.includes('LOCAL PATCH: `allowSubagents: true`')
  if (patched) return { supportsSwitch: false, stillHides: true, patched: true }
  const supportsSwitch = source.includes('allowSubagents')
  const branchesOnConfig = /config\s*\??\.\s*allowSubagents/.test(source)
  const stillHides = source.includes('DELEGATION_TOOLS')
    && !branchesOnConfig
    && /HIDDEN_TOOL_GROUPS\s*=\s*\[[^\]]*DELEGATION_TOOLS/.test(source)
  return { supportsSwitch, stillHides, patched: false }
}

function run(cmd, args, cwd, timeout) {
  return new Promise((resolve) => {
    let child
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      try { child?.kill() } catch {}
      finish({ code: null, stdout, stderr })
    }, timeout)
    try { child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }
    catch { finish({ code: null, stdout, stderr }); return }
    child.stdout?.on('data', (d) => { stdout += d })
    child.stderr?.on('data', (d) => { stderr += d })
    child.on('error', () => finish({ code: null, stdout, stderr }))
    child.on('close', (code) => finish({ code, stdout, stderr }))
  })
}

/** `refresh: true` triggers this; status/apply-by-default never call the network. */
export async function fetchPristineTools(plugin, version) {
  const key = `${plugin}@${version}`
  if (memoryCache.has(key)) return memoryCache.get(key)
  let temp = ''
  try {
    temp = await mkdtemp(join(tmpdir(), 'dsh-patch-keeper-pristine-'))
    const packed = await run('npm', ['pack', key, '--ignore-scripts', '--silent'], temp, 30000)
    if (packed.code !== 0) return null
    const tgz = packed.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).pop()
    if (!tgz) return null
    const extracted = await run('tar', ['-xzf', join(temp, tgz), '-C', temp], temp, 15000)
    if (extracted.code !== 0) return null
    const source = await readFile(join(temp, 'package', 'src', 'host', 'tools.js'), 'utf8')
    memoryCache.set(key, source)
    return source
  } catch {
    return null
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

export async function assessUpstream({
  profileDir,
  plugin,
  file,
  previous = null,
  refresh = false,
  allowNetwork = false,
}) {
  let installed = ''
  try {
    installed = JSON.parse(await readFile(join(profileDir, 'node_modules', plugin, 'package.json'), 'utf8')).version || ''
  } catch {}
  if (!installed) {
    return { state: 'unknown', installed: '', reason: `插件 ${plugin} 未安装。`, cached: false }
  }

  const path = join(profileDir, 'node_modules', plugin, file)
  if (!(await exists(path))) {
    return { state: 'unknown', installed, reason: `目标文件不存在：${file}`, cached: false }
  }

  const source = await readFile(path, 'utf8')
  const fileSha256 = createHash('sha256').update(source).digest('hex')
  const cache = { version: installed, verdict: 'ok', reason: '上游尚未实现该开关；补丁继续保留。', checkedAt: new Date().toISOString(), fileSha256 }

  if (!refresh && previous?.version === installed && previous?.fileSha256 === fileSha256
      && ['ok', 'obsolete', 'unknown'].includes(previous.verdict)) {
    return { state: previous.verdict, installed, reason: previous.reason || '沿用缓存判定。', cached: true, cache: previous }
  }

  let support = upstreamSupportOf(source)
  let pristineUsed = false
  if (support.patched && refresh && allowNetwork) {
    const pristine = await fetchPristineTools(plugin, installed)
    if (pristine !== null) {
      support = upstreamSupportOf(pristine)
      pristineUsed = true
    }
  }

  if (support.patched && !pristineUsed) {
    cache.verdict = 'unknown'
    cache.reason = '磁盘文件含本地补丁；未联网取 pristine 时保守认为仍需补丁。'
  } else if (support.supportsSwitch && !support.stillHides) {
    cache.verdict = 'obsolete'
    cache.reason = '上游已实现 allowSubagents 且不再无条件屏蔽委托工具。'
  } else if (support.supportsSwitch) {
    cache.reason = '上游已认 allowSubagents，但仍保留额外屏蔽逻辑。'
  }
  return { state: cache.verdict, installed, reason: cache.reason, cached: false, cache }
}
