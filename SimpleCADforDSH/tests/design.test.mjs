import test from 'node:test'
import assert from 'node:assert/strict'
import { designJob } from '../server/services/design.js'
const part = {name:'plate', profile:'rectangle', length:80, width:50, height:5, hole:12}
test('design commands produce editable feature models', () => {
  const job = designJob(part)
  assert.equal(job.cmd, 'model')
  assert.equal(job.action, 'create')
  assert.deepEqual(job.features.map(f=>f.type), ['sketch','pad','hole'])
  assert.equal(job.features[0].params.profile, 'rectangle')
  assert.equal(job.features[2].params.diameter, 12)
  assert.deepEqual(job.expect_size, [80,50,5])
  const circle = designJob({...part,profile:'circle'})
  assert.deepEqual(circle.features.map(f=>f.type), ['sketch','pad','hole'])
  assert.equal(circle.features[0].params.profile, 'circle')
  assert.equal(circle.features[0].params.diameter, 80)
  assert.deepEqual(circle.expect_size, [80,80,5])
  assert.equal(designJob({...part,hole:0}).features.length, 2)
})
test('reject invalid dimensions and file paths', () => {
  for (const changes of [{name:'../x'}, {height:0}, {hole:50}, {width:'50'}, {profile:'unknown'}])
    assert.throws(()=>designJob({...part,...changes}))
})
