import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { runtimeHome } from '../runtime-home.mjs'

test('Harness uses the repository runtime and honors an explicit profile', () => {
  assert.equal(runtimeHome({}), resolve('.dsh-runtime'))
  const custom = resolve('custom-profile')
  assert.equal(runtimeHome({DSH_HOME:custom}), custom)
})
