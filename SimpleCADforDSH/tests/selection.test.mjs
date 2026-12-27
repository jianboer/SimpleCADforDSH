import test from 'node:test'
import assert from 'node:assert/strict'
import { pointToSegmentDistance, nearestEdge } from '../client/viewport/selection.js'

test('nearest edge picks the closest projected polyline', () => {
  const edges = [
    { id: 1, points: [[0, 0, 0], [10, 0, 0]] },
    { id: 5, points: [[0, 10, 0], [0, 20, 0]] },
  ]
  const project = ([x, y]) => [x, y]
  assert.equal(nearestEdge(edges, project, 5, 2, 4), 1)
  assert.equal(nearestEdge(edges, project, 1, 15, 4), 5)
  assert.equal(nearestEdge(edges, project, 50, 50, 4), null)
  assert.equal(nearestEdge([{ id: 9, points: [[1, 1, 0], [2, 2, 0]] }], () => null, 1, 1, 4), null)
})

test('point to segment distance clamps to endpoints', () => {
  assert.equal(pointToSegmentDistance(0, 0, 1, 0, 5, 0), 1)
  assert.equal(pointToSegmentDistance(3, 4, 0, 0, 5, 0), 4)
})
