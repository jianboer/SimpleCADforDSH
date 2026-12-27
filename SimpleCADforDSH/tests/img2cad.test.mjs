import test from 'node:test'
import assert from 'node:assert/strict'
import {isAbsolute} from 'node:path'
import {imageToCadTool} from '../server/agent/image-to-cad.js'

test('image-to-CAD forwards one warm-worker iteration and exposes visual review paths',async()=>{
  let job
  const tool=imageToCadTool(process.cwd(),async value=>{job=value;return {ok:true,images:['models/plate.view_iso.png']}})
  const result=await tool.execute({name:'plate',source:'source',dimension_basis:'estimated'})
  assert.equal(job.cmd,'img2cad')
  assert.equal(job.overwrite,false)
  assert.equal(job.expect_size,undefined)
  assert.ok(isAbsolute(result.review_images[0].path))
  assert.equal(result.visual_review,'pending')
  assert.match(result.open,/plate/)
  await assert.rejects(tool.execute({name:'../escape',source:'source',dimension_basis:'estimated'}))
  await assert.rejects(tool.execute({name:'plate',source:'source',dimension_basis:'specified'}))
})
