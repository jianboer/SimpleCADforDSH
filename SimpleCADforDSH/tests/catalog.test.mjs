import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeCatalog, dimensionRows } from '../client/viewport/catalog.js'

test('legacy catalogs and full asset records', () => {
  assert.deepEqual(normalizeCatalog(null), {names: [], parts: []})
  assert.equal(normalizeCatalog({names:['plate']}).parts[0].hasGlb, false)
  const parts = [{name:'gear', hasStep:true}]
  assert.deepEqual(normalizeCatalog({parts}).parts, parts)
})
test('preserve dimensions, optional bore and selection keys', () => {
  const rows = dimensionRows({length:0,width:12,height:3.5})
  assert.deepEqual(rows.map(r => r.value), ['0.00','12.00','3.50'])
  assert.equal(dimensionRows({})[0].value, '—')
  assert.deepEqual(dimensionRows({hole_d:8}).at(-1), {feature:'hole',label:'中心孔',value:'8.0'})
})
import { fitDistance, triangleArea } from '../client/viewport/geometry.js'

test('fit the bounding sphere in portrait and landscape views', () => {
  const wide = fitDistance(100, 45, 1.8)
  const narrow = fitDistance(100, 45, 0.6)
  assert.ok(narrow > wide)
  assert.ok(wide * Math.sin(Math.PI / 8) > 50)
  assert.ok(narrow * Math.sin(Math.atan(0.6 * Math.tan(Math.PI / 8))) > 50)
  assert.equal(triangleArea({x:0,y:0,z:0},{x:3,y:0,z:0},{x:0,y:4,z:0}), 6)
})
