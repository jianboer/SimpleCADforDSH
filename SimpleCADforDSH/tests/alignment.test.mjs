import test from 'node:test'
import assert from 'node:assert/strict'
import { alignPoint } from '../client/sketch/alignment.ts'

test('automatic alignment projects onto the closest signed axis',()=>{
  const start=[20,30]
  assert.deepEqual(alignPoint(start,[-80,34]).point,[-80,30])
  assert.deepEqual(alignPoint(start,[23,-70]).point,[20,-70])
  assert.equal(alignPoint(start,[40,50]).axis,null)
  assert.equal(alignPoint(start,start).axis,null)
})
test('Shift forces orthogonal; Alt takes precedence; large deviations stay free',()=>{
  assert.deepEqual(alignPoint([0,0],[6,9],true).point,[0,9])
  assert.deepEqual(alignPoint([0,0],[100,2],true,true).point,[100,2])
  assert.equal(alignPoint([0,0],[180,12],false,false,5).axis,null)
})
import { snapPoint } from '../client/sketch/alignment.ts'
test('snap to geometry, respect orthogonal lock and Alt',()=>{
  const refs=[[20,1],[30,0]]
  assert.deepEqual(snapPoint([0,0],[21,1],false,false,5,refs),[20,1])
  assert.deepEqual(snapPoint([0,0],[21,1],true,false,5,refs),[21,0])
  assert.deepEqual(snapPoint([0,0],[21,1],false,true,5,refs),[21,1])
})
import { polygonError } from '../client/sketch/polygon.ts'
test('closed concave outlines and invalid profiles',()=>{
  assert.equal(polygonError([[0,0],[4,0],[4,1],[1,1],[1,4],[0,4],[0,0]]),'')
  assert.ok(polygonError([[0,0],[4,0],[0,4]]))
  assert.ok(polygonError([[0,0],[4,4],[0,4],[4,0],[0,0]]))
  assert.ok(polygonError([[0,0],[2,0],[4,0],[0,0]]))
})
import { constrain, solve, withoutItem } from '../client/sketch/constraints.ts'
test('dependent sketch geometry follows edits, rejects cycles and cleans references',()=>{
  const line=(x,y)=>({tool:'line',points:[[0,0],[x,y]]})
  let items=constrain([line(8,0),line(0,5)],1,0,'perpendicular')
  items=solve([line(0,8),items[1]])
  assert.deepEqual(items[1].points[1],[-5,0])
  assert.throws(()=>constrain(items,0,1,'parallel'))
  assert.equal(withoutItem(items,0)[0].links.length,0)
})
test('concentric and equal radius can be combined',()=>{
  const items=[{tool:'circle',points:[[5,7],[9,7]]},{tool:'circle',points:[[0,0],[2,0]]}]
  const result=constrain(constrain(items,1,0,'concentric'),1,0,'equal')
  assert.deepEqual(result[1].points,items[0].points)
})
test('starting points snap to reference extensions while Alt disables them',()=>{
  assert.deepEqual(snapPoint(undefined,[22,60],false,false,3,[[20,10]]),[20,60])
  assert.deepEqual(snapPoint(undefined,[22,60],false,true,3,[[20,10]]),[22,60])
})
import { cornerPath, rectanglePoints, regularPolygon, arcPath } from '../client/sketch/sketch-geometry.ts'
test('sketch fillets retain exact arcs, chamfers are straight and oversized corners fail',()=>{
  const p=rectanglePoints([[0,0],[80,50]])
  assert.match(cornerPath(p,{mode:'fillet',size:2}),/A2,2/)
  assert.doesNotMatch(cornerPath(p,{mode:'chamfer',size:2}),/A/)
  assert.throws(()=>cornerPath(p,{mode:'fillet',size:26}))
  assert.equal(regularPolygon([0,0],[5,0],8).length,9)
  assert.match(arcPath([[1,0],[0,1],[-1,0]]),/A1,1/)
  assert.throws(()=>arcPath([[0,0],[1,0],[2,0]]))
})
