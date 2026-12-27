import test from 'node:test'
import assert from 'node:assert/strict'
import { createActivity } from '../server/agent/activity.js'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('per-model operation history survives restart and isolates models',async t=>{
  const root=mkdtempSync(join(tmpdir(),'cad-history-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const activity=createActivity(root)
  await activity.track({name:'gen',execute:async()=>({ok:true})}).execute({name:'plate',source:'not stored'})
  await assert.rejects(activity.track({name:'edit',execute:async()=>{throw Error('bad geometry')}}).execute({name:'plate'}))
  const restored=createActivity(root)
  assert.equal(restored.list('plate').length,2)
  assert.equal(restored.list('plate')[0].error,'bad geometry')
  assert.equal(restored.list('other').length,0)
  assert.ok(!readFileSync(join(root,'plate','agent.jsonl'),'utf8').includes('not stored'))
})

test('Agent history distinguishes execution and geometry checks without storing source', async () => {
  const {track,events} = createActivity()
  const tool = track({name:'gen',execute:async()=>({ok:true,qa:{pass:false}})})
  const pending = tool.execute({name:'plate',source:'private'})
  assert.equal(events[0].state,'running')
  await pending
  assert.equal(events[0].pass,false)
  assert.equal(events[0].state,'done')
  assert.ok(!JSON.stringify(events).includes('private'))
  await assert.rejects(track({name:'fail',execute:async()=>{throw Error()}}).execute({}))
  assert.equal(events[0].state,'error')
})
