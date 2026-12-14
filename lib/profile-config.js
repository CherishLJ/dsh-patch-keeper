/** Read a small, deliberately bounded subset of a profile's DSH config. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

function unquote(value) {
  const text = String(value).trim()
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1)
  }
  return text
}

function scalar(value) {
  const text = unquote(value)
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null') return null
  if (text !== '' && Number.isFinite(Number(text))) return Number(text)
  return text
}

/** Parse only top-level `- id:` rows with an indented `config:` block. */
export function parseProfileConfig(text) {
  const out = {}
  let current = undefined
  let inConfig = false
  for (const raw of String(text).split(/\r?\n/)) {
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const item = /^-\s+id:\s*(.+?)\s*$/.exec(raw)
    if (item) {
      current = unquote(item[1])
      inConfig = false
      out[current] ??= {}
      continue
    }
    if (/^[^\s-]/.test(raw)) {
      current = undefined
      inConfig = false
      continue
    }
    if (!current) continue
    if (/^\s+config:\s*$/.test(raw)) {
      inConfig = true
      continue
    }
    if (!inConfig) continue
    const property = /^\s{4,}([A-Za-z_][\w.-]*):\s*(.*?)\s*$/.exec(raw)
    if (!property) continue
    const value = property[2]
    if (value !== '') {
      out[current][property[1]] = scalar(value)
      continue
    }
    const nested = /^\s{6,}([A-Za-z_][\w.-]*):\s*(.*?)\s*$/.exec(raw)
    if (nested) {
      out[current][property[1]] ??= {}
      out[current][property[1]][nested[1]] = scalar(nested[2])
    }
  }
  return out
}

export async function readProfileConfig(profileDir) {
  try {
    return parseProfileConfig(await readFile(join(profileDir, 'cordis.patch.yml'), 'utf8'))
  } catch {
    return {}
  }
}
