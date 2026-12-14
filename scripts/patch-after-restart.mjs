#!/usr/bin/env node
/** Wrapper for the real patcher CLI used by the restart skill. */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const result = spawnSync(process.execPath, [join(root, 'bin', 'patch-keeper.mjs'), 'apply', ...process.argv.slice(2)], {
  stdio: 'inherit',
})
process.exit(result.status ?? 1)
