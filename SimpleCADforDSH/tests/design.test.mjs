import test from 'node:test'
import assert from 'node:assert/strict'
import { designJob } from '../host/design.js'
const part = {name:'plate', profile:'rectangle', length:80, width:50, height:5, hole:12}
test('design commands produce editable geometry', () => {
  assert.match(designJob(part).source, /Cylinder/)
  assert.deepEqual(designJob({...part,profile:'circle'}).expect_size,[80,80,5])
})
test('reject invalid dimensions and file paths', () => {
  for (const changes of [{name:'../x'}, {height:0}, {hole:50}, {width:'50'}, {profile:'unknown'}])
    assert.throws(()=>designJob({...part,...changes}))
})
