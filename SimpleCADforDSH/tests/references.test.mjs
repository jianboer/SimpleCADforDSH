import {modelFile} from '../server/services/model-paths.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,rmSync,unlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createReference,resolveReference,referenceRevision} from '../server/agent/references.js'
import {updateReferenceSelection,vertexReference} from '../client/viewport/reference-selection.js'

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'cad-ref-'))
  const paths={projectRoot:root,modelsDir:join(root,'models')}
  mkdirSync(paths.modelsDir)
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const file=(suffix,value)=>writeFileSync(modelFile(paths.modelsDir,'plate'+suffix),typeof value==='string'?value:JSON.stringify(value))
  file('.step','step')
  file('.model.json',{features:[{id:'f1',type:'pad',name:'拉伸',params:{height:5}}]})
  file('.topology.json',{facts:{volume_mm3:10},faces:[{id:0,body:'@main',area:10,normal:[0,0,1]}],
    edges:[{id:0,body:'@main',length:5}],vertices:[{id:0,body:'@main',point:[1,2,3]}]})
  return {paths,file}
}
test('captures authoritative face, edge, vertex, body, feature and document in one quote',t=>{
  const {paths}=fixture(t)
  const revision=referenceRevision(paths.modelsDir,'plate')
  const selection=[{kind:'face',id:0},{kind:'edge',id:0},{kind:'vertex',id:0},{kind:'body',id:'@main'},{kind:'feature',id:'f1'},{kind:'document',id:'plate'}]
  const created=createReference(paths,{name:'plate',sessionId:'chat-A',revision,selection})
  const resolved=resolveReference(paths,created,'chat-A')
  assert.equal(resolved.valid,true)
  assert.equal(existsSync(join(paths.projectRoot,'.cad-references')),false)
  assert.equal(resolveReference(paths,JSON.parse(JSON.stringify(created))).valid,true)
  assert.equal(resolved.entities.length,6)
  assert.deepEqual(resolved.entities[2].geometry.point,[1,2,3])
  assert.throws(()=>resolveReference(paths,created,'chat-B'),/会话/)
})
test('immutable snapshots become stale after changes or deletion, without rebinding',t=>{
  const {paths,file}=fixture(t)
  const revision=referenceRevision(paths.modelsDir,'plate')
  const args={name:'plate',sessionId:'chat',revision,selection:[{kind:'face',id:0}]}
  const ref=createReference(paths,args)
  file('.step','different geometry')
  const result=resolveReference(paths,ref)
  assert.equal(result.valid,false)
  assert.equal(resolveReference(paths,{...ref,valid:true,editable:true}).valid,false)
  assert.equal(result.editable,false)
  assert.equal(result.entities[0].geometry.area,10)
  assert.throws(()=>createReference(paths,args),/重新选择/)
  unlinkSync(modelFile(paths.modelsDir,'plate.step'))
  assert.equal(resolveReference(paths,ref).status,'stale')
})
test('reject invalid IDs, paths, empty selection and nonexistent geometry',t=>{
  const {paths}=fixture(t)
  const args={name:'plate',sessionId:'chat',revision:referenceRevision(paths.modelsDir,'plate')}
  for(const selection of [[],[{kind:'face',id:100}],[{kind:'vertex',id:-1}],[{kind:'body',id:'missing'}]]){
    assert.throws(()=>createReference(paths,{...args,selection}))
  }
  assert.throws(()=>createReference(paths,{...args,name:'../plate',selection:[{kind:'face',id:0}]}))
  assert.throws(()=>resolveReference(paths,'../plate'))
})
test('unsaved and dirty sketches remain explicit read-only snapshots, saved sketches can be checked',t=>{
  const {paths,file}=fixture(t)
  const items=[{tool:'circle',points:[[0,0],[5,0]]}]
  const args={source:'sketch',name:'plate',items,sessionId:'chat',selection:[{kind:'sketch',id:0}]}
  const draft=createReference(paths,args)
  assert.equal(resolveReference(paths,draft).status,'snapshot_only')
  assert.equal(resolveReference(paths,draft).editable,false)
  file('.sketch.json',{items})
  const saved=createReference(paths,args)
  assert.equal(resolveReference(paths,saved).editable,true)
  file('.sketch.json',{items:[...items,{tool:'point',points:[[5,6]]}]})
  assert.equal(resolveReference(paths,saved).status,'stale')
  assert.equal(resolveReference(paths,draft).status,'snapshot_only')
  assert.throws(()=>createReference(paths,{...args,items:[{tool:'line',points:[[NaN,2]]}]}))
})
test('same-size rewrites with unchanged timestamps invalidate geometry references',t=>{
  const {paths,file}=fixture(t)
  const ref=createReference(paths,{name:'plate',sessionId:'chat',revision:referenceRevision(paths.modelsDir,'plate'),selection:[{kind:'face',id:0}]})
  file('.step','STEP')
  assert.equal(resolveReference(paths,ref).valid,false)
})
test('multi-select toggles consistently and exact vertex IDs are used',()=>{
  const a={kind:'face',id:1},b={kind:'edge',id:2}
  assert.deepEqual(updateReferenceSelection([a],b,true),[a,b])
  assert.deepEqual(updateReferenceSelection([a,b],a,true),[b])
  assert.deepEqual(updateReferenceSelection([a],null),[])
  assert.deepEqual(vertexReference({vertices:[{id:7,point:[1,2,3]}]},[1,2,3]),{kind:'vertex',id:7})
  assert.equal(vertexReference({},[1,2,3]),null)
})

