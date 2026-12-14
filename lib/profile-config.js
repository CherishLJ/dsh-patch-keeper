/** Read only `workbuddy.autoStart` from the profile's DSH config. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

function unquote(value) {
  const text = String(value).trim()
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1)
  }
  return text
}

/** Parse only top-level `- id:` rows with an indented `config:` block. */
export function parseProfileConfig(text) {
  let autoStart
  let workbuddy = false
  for (const raw of String(text).split(/\r?\n/)) {
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const item = /^-\s+id:\s*(.+?)\s*$/.exec(raw)
    if (item) {
      workbuddy = unquote(item[1]) === 'workbuddy'
      continue
    }
    if (/^[^\s-]/.test(raw)) {
      workbuddy = false
      continue
    }
    if (!workbuddy) continue
    const keyValue = /^\s+(?:[A-Za-z_][\w.-]*:\s*)?(autoStart):\s*(.*?)\s*$/.exec(raw)
    if (!keyValue) continue
    const value = unquote(keyValue[2])
    if (value === 'true') autoStart = true
    else if (value === 'false') autoStart = false
  }
  return autoStart === undefined ? {} : { workbuddy: { autoStart } }
}

export async function readProfileConfig(profileDir) {
  try {
    return parseProfileConfig(await readFile(join(profileDir, 'cordis.patch.yml'), 'utf8'))
  } catch {
    return {}
  }
}
