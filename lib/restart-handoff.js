/** WSL restart handoff: resume the Session that issued the restart. */
import { readFile, rename, rm, writeFile, access, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export function handoffPath() {
  const home = process.env.DSH_HOME || join(process.env.HOME || '', '.dsh')
  return join(home, 'logs', 'restart-wsl', 'pending-continuation.json')
}

function receiptPath() {
  const home = process.env.DSH_HOME || join(process.env.HOME || '', '.dsh')
  return join(home, 'logs', 'restart-wsl', 'last-continuation.json')
}

async function exists(path) {
  try { await access(path); return true } catch { return false }
}

export async function consumeRestartHandoff(ctx, profileDir, { file = handoffPath(), receiptFile = receiptPath() } = {}) {
  if (!(await exists(file))) return { state: 'none' }
  let handoff
  try { handoff = JSON.parse(await readFile(file, 'utf8')) }
  catch { return { state: 'invalid', file } }
  if (handoff.version !== 1 || !handoff.sessionId || !handoff.prompt) return { state: 'invalid', file }

  const norm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')
  if (handoff.profileDir && norm(handoff.profileDir) !== norm(profileDir)) {
    return { state: 'other-profile', file }
  }

  const claimed = `${file}.processing-${process.pid}-${Date.now()}`
  try { await rename(file, claimed) } catch { return { state: 'claim-failed', file } }

  let sessionController
  for (const delay of [0, 250, 1000, 3000, 7000, 15000, 30000]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
    sessionController = typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined
    if (sessionController?.prompt) break
  }
  if (!sessionController?.prompt) {
    await rename(claimed, file).catch(() => {})
    return { state: 'waiting', file }
  }

  const requestId = randomUUID()
  try {
    await sessionController.prompt({
      requestId,
      sessionId: handoff.sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: handoff.prompt }],
    }, new AbortController().signal)
    const receipt = {
      deliveredAt: new Date().toISOString(),
      sessionId: handoff.sessionId,
      requestId,
      taskId: handoff.taskId ?? null,
      sourcePid: handoff.sourcePid ?? null,
    }
    await mkdir(dirname(receiptFile), { recursive: true })
    await writeFile(receiptFile, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8')
    await rm(claimed, { force: true }).catch(() => {})
    return { state: 'delivered', sessionId: handoff.sessionId, requestId, file: receiptFile }
  } catch (error) {
    const failed = `${file}.failed-${Date.now()}`
    await rename(claimed, failed).catch(() => {})
    return { state: 'failed', sessionId: handoff.sessionId, file: failed, error: error?.message ?? String(error) }
  }
}