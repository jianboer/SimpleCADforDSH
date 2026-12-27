import test from 'node:test'
import assert from 'node:assert/strict'
import { parseResult, groupAssets, clampWidth } from '../client/workbench/model.ts'

test('only successful geometry calls auto-open the named part', () => {
  const block = {kind:'result',content:[{type:'text',text:'{"name":"plate","ok":true}'}]}
  assert.equal(parseResult('simplecadfordsh_gen',block).open, 'plate')
  assert.equal(parseResult('simplecadfordsh_qa',block).open, '')
  assert.equal(parseResult('simplecadfordsh_apply',{...block,isError:true}).open, '')
  assert.equal(parseResult('simplecadfordsh_preview',{argsRaw:'{"name":"plate"}'}).state, 'running')
})
test('group STEP and GLB without merging same names from different folders', () => {
  const file = path => ({kind:'file',stem:'plate',path,name:path.split('/').pop()})
  const result = groupAssets([{kind:'dir',children:[file('models/plate.glb'),file('models/plate.step'),file('other/plate.step')]}])
  assert.deepEqual(result.map(x => x.files.length), [2,1])
  assert.ok(clampWidth(900,1024) <= 704)
  assert.equal(clampWidth(900,420),420)
})

test('reserve the navigation column and chat before sizing CAD', () => {
  assert.equal(clampWidth(940,1440,280),750)
  assert.equal(clampWidth(940,1024,280),424)
  assert.equal(clampWidth(940,680,0),680)
})
