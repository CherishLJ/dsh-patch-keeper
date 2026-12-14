/** Shared path and profile resolution for the Host plugin and CLI. */
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function profileDirFromEnv() {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR
  return join(dshHome(), 'profiles', process.env.DSH_PROFILE || 'web')
}

/** Profile context is injected by the host; env vars are a CLI fallback. */
export function resolveProfileDir(ctx, exec) {
  let service
  try { service = typeof ctx?.get === 'function' ? ctx.get('profileContext') : undefined } catch {}
  if (service?.dir || service?.profileDir) return String(service.dir || service.profileDir)
  if (exec?.profileDir) return String(exec.profileDir)
  return profileDirFromEnv()
}

export function packageDir(pkg, root) {
  return join(root, 'node_modules', pkg)
}

export function statePath(profileDir) {
  return join(profileDir, '.dsh-patch-keeper-state.json')
}
