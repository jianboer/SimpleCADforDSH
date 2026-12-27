import test from 'node:test'
import assert from 'node:assert/strict'
import { FEATURE_LABELS, defaultFeatureParams, formParams, buildFeatureParams, featureSummary, normalizeEdges } from '../client/viewport/features.js'

test('feature form params round-trip for hole, sketch and fillet', () => {
  const through = formParams('hole', { diameter: 10, depth: 'through', x: 0, y: 0 })
  assert.equal(through.through, true)
  assert.deepEqual(buildFeatureParams('hole', through), { diameter: 10, depth: 'through', x: 0, y: 0 })
  const blind = formParams('hole', { diameter: 8, depth: 5, x: 1, y: 2 })
  assert.equal(blind.through, false)
  assert.equal(blind.depth, 5)
  assert.equal(buildFeatureParams('hole', blind).depth, 5)
  assert.deepEqual(buildFeatureParams('sketch', { profile: 'circle', diameter: 20, plane: 'XZ', offset: 3 }), { profile: 'circle', diameter: 20, plane: 'XZ', offset: 3 })
  assert.deepEqual(buildFeatureParams('sketch', { profile: 'rectangle', length: 10, width: 20, plane: 'XY', offset: 0 }), { profile: 'rectangle', length: 10, width: 20, plane: 'XY', offset: 0 })
  assert.deepEqual(buildFeatureParams('fillet', { radius: 2, edges: '0, 2,0' }), { radius: 2, edges: [0, 2] })
  assert.equal(formParams('hole', defaultFeatureParams('hole')).through, true)
})

test('feature summaries and defaults cover every type', () => {
  for (const type of Object.keys(FEATURE_LABELS)) {
    const params = formParams(type, defaultFeatureParams(type))
    const built = buildFeatureParams(type, params)
    assert.equal(typeof built, 'object')
    assert.ok(featureSummary({ type, params: built }).length > 0)
  }
  assert.equal(featureSummary({ type: 'sketch', params: { profile: 'rectangle', length: 100, width: 80, plane: 'XY' } }), '矩形 100×80 · XY')
  assert.equal(featureSummary({ type: 'hole', params: { diameter: 10, depth: 'through' } }), '⌀10 通孔')
  assert.equal(featureSummary({ type: 'base', params: { params: { length: 100, width: 100, height: 14 } } }), '原模型 100×100×14')
  assert.deepEqual(normalizeEdges('1, 2 2'), [1, 2])
})
