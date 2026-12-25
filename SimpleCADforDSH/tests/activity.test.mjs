import test from 'node:test'
import assert from 'node:assert/strict'
import { createActivity } from '../host/activity.js'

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
