import test from 'node:test'
import assert from 'node:assert/strict'
import { designJob } from '../server/services/design.js'
import { buildFeatureParams, formParams } from '../client/viewport/features.js'
test('primitive jobs preserve editable dimensions', () => {
  for (const profile of ['sphere','cone','torus']) {
    const job = designJob({name:'solid',profile,length:40,height:30,secondary:10})
    const f = job.features[0]
    assert.equal(f.type,'primitive')
    assert.deepEqual(buildFeatureParams(f.type,formParams(f.type,f.params)),f.params)
  }
})
test('transforms preserve signed values', () => {
  assert.deepEqual(buildFeatureParams('move',{x:-4,y:0,z:3}),{x:-4,y:0,z:3})
})
test('position by corner or axial base without changing legacy centered jobs', () => {
  const args = {name:'part',profile:'rectangle',length:40,width:30,height:20}
  assert.equal(designJob(args).features.length,2)
  const origin = {x:1,y:2,z:3}
  assert.deepEqual(designJob({...args,origin}).features.at(-1).params,{x:21,y:17,z:13})
  const cylinder = designJob({...args,origin,profile:'circle',axis:'Y'})
  assert.deepEqual(cylinder.features.slice(-2),[
    {type:'rotate',params:{axis:'X',angle:-90}},
    {type:'move',params:{x:1,y:12,z:3}}
  ])
})
import { availableBodies } from '../client/viewport/features.js'
test('a consumed tool is available when editing its boolean, not afterwards',()=>{
  const bodies=[{id:'f3',type:'body',params:{shape:'box'}},{id:'f4',type:'boolean',params:{tool:'f3'}}]
  assert.deepEqual(availableBodies(bodies),[])
  assert.equal(availableBodies(bodies,'f4')[0][0],'f3')
  assert.deepEqual(buildFeatureParams('boolean',{operation:'subtract',tool:'f3'}),{operation:'subtract',tool:'f3'})
})
import { operandFields } from '../client/viewport/features.js'
test('target and tool selectors exclude self and retain kept tools',()=>{
  const list=[{id:'f1',type:'body',params:{shape:'box'}},{id:'f2',type:'body',params:{shape:'sphere'}}]
  const form={operation:'subtract',target:'f1',tool:'f2',keep:true}
  const fields=operandFields(list,'boolean',null,form,[{key:'operation'}])
  assert.deepEqual(fields[2].options.map(row=>row[0]),['@main','f2',''])
  assert.deepEqual(buildFeatureParams('boolean',form),form)
  assert.equal(availableBodies([...list,{type:'boolean',params:form}]).length,2)
})
import { displacement, massGrams } from '../client/viewport/measure.js'
test('metric distance and density conversions',()=>{
  assert.deepEqual(displacement([1,1,1],[4,-3,13]),{delta:[3,-4,12],distance:13})
  assert.equal(massGrams(1000,7.85),7.85)
})
import { editorParams } from '../client/viewport/features.js'
test('editor explicitly clears keep and resets target and tool on update',()=>{
  const p=editorParams('boolean',{operation:'union',shape:'box',target:'',tool:'',keep:true})
  assert.equal(p.keep,false)
  assert.equal(p.target,'')
  assert.equal(p.tool,'')
  assert.equal(editorParams('boolean',{operation:'union',tool:'f3',keep:false}).keep,false)
})
test('pattern instances are addressable and consumed individually',()=>{
  const tree=[{type:'linear',id:'f3',params:{count:4}},{type:'boolean',id:'f4',params:{tool:'f3:2'}}]
  assert.deepEqual(availableBodies(tree).map(([id])=>id),['f3:1','f3:3'])
})
test('sketched solids preserve operation and placement',()=>{
  const sketch={shape:'ellipse',length:40,width:20,direction:'centered',height:6,x:2,y:3,z:0}
  const job=designJob({name:'oval',sketch})
  assert.deepEqual(job.features[0].params,{...sketch,sketched:true})
})
