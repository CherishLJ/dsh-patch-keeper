/** Windows maintenance tools are plain source files, not imported at runtime. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

test('win32 maintenance tools exist and are not imported by the Host entry', () => {
  const entry = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.equal(entry.includes('platform/win32/tools'), false)
  assert.match(readFileSync(new URL('../platform/win32/tools/desktop-web-url.mjs', import.meta.url), 'utf8'), /webserver\/entry-url/)
  assert.match(readFileSync(new URL('../platform/win32/tools/manage-compat.mjs', import.meta.url), 'utf8'), /compatibility\.json/)
  assert.ok(ROOT)
})
