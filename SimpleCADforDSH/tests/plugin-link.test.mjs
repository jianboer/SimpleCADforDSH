import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensurePluginLink } from '../plugin-link.mjs'

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sc-link-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const linkType = process.platform === 'win32' ? 'junction' : 'dir'

test('creates and reuses the plugin link, including drive-letter case differences', t => {
  const dir = tempDir(t)
  const plugin = join(dir, 'host')
  mkdirSync(plugin)
  mkdirSync(join(dir, 'node_modules'))
  const link = join(dir, 'node_modules', 'simplecadfordsh')
  ensurePluginLink(link, plugin)
  assert.ok(statSync(link).isDirectory())
  ensurePluginLink(link, plugin)
  if (process.platform === 'win32') {
    const upper = plugin.replace(/^[a-z]:/, c => c.toUpperCase())
    assert.doesNotThrow(() => ensurePluginLink(link, upper))
  }
})

test('replaces a stale link but refuses a real directory', t => {
  const dir = tempDir(t)
  const plugin = join(dir, 'host')
  const other = join(dir, 'other')
  mkdirSync(plugin)
  mkdirSync(other)
  const link = join(dir, 'link')
  symlinkSync(other, link, linkType)
  ensurePluginLink(link, plugin)
  assert.equal(realpathSync(link).toLowerCase(), realpathSync(plugin).toLowerCase())
  const real = join(dir, 'real')
  mkdirSync(real)
  assert.throws(() => ensurePluginLink(real, plugin), /non-link/)
})
