import test from 'node:test'
import assert from 'node:assert/strict'
import {appendCadReference,cadReferenceSource} from '../client/api/reference-input.ts'

test('append CAD chips through scoped DSH input events, without replacing the draft',async()=>{
  const calls=[]
  const scope={bail(...args){calls.push(args);return true}}
  const ctx={sessions:{binding:id=>id==='A'?{ctx:scope}:undefined}}
  const state={draft:'已有草稿@existing',draftRev:7,phase:'plain',occurrences:[{length:9}]}
  assert.equal(appendCadReference(ctx,'A',state,'CAD reference data','面 #37'),true)
  assert.equal(calls[0][0],scope)
  assert.equal(calls[0][1],'slash/input-insert-reference')
  assert.deepEqual(calls[0][2].span,{start:5,end:5,draftRev:7})
  assert.equal(calls[0][2].reference.source,'simplecadfordsh')
  assert.equal(await cadReferenceSource.codec.serialize(calls[0][2].reference.ref),'CAD reference data')
  assert.equal(appendCadReference(ctx,'missing',state,'data','face'),false)
  assert.equal(appendCadReference(ctx,'A',{...state,phase:'submitting'},'data','face'),false)
  assert.equal(calls.length,1)
})
