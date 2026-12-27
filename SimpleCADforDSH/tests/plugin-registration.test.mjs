import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {apply} from '../server/index.js'

test('all CAD tools declare the DSH output contract at plugin registration',t=>{
  const previous=process.env.SIMPLECADFORDSH_PYTHON
  process.env.SIMPLECADFORDSH_PYTHON=process.execPath
  const spawn=t.mock.method(childProcess,'spawn',()=>Object.assign(new EventEmitter(),{
    stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),exitCode:null,kill(){}
  }))
  syncBuiltinESMExports()
  t.after(()=>{spawn.mock.restore();syncBuiltinESMExports();if(previous===undefined)delete process.env.SIMPLECADFORDSH_PYTHON;else process.env.SIMPLECADFORDSH_PYTHON=previous})
  const registered=new Map()
  const skills=new Map()
  apply({effect(){},webServer:{},skills:{register(skill){skills.set(skill.name,skill)}},tools:{register(tool){
    assert.ok(tool.output?.schema,tool.name+' must declare output.schema')
    assert.equal(typeof tool.output.render,'function',tool.name+' must declare output.render')
    assert.ok(!registered.has(tool.name),'duplicate tool '+tool.name)
    registered.set(tool.name,tool)
  }}})
  assert.match(skills.get('image-to-cad')?.content||'',/simplecadfordsh_img2cad/)
  assert.match(skills.get('text-to-cad')?.content||'',/SimpleCADforDSH/)
  const reference=registered.get('simplecadfordsh_resolve_reference')
  for (const name of ['text-retrieval-cad','img-retrieval-cad']) {
    assert.match(skills.get(name)?.content || '', /simplecadfordsh_retrieve/)
  }
  assert.ok(registered.has('simplecadfordsh_retrieve'))
  assert.ok(reference)
  assert.ok(reference.output.schema.properties.entities)
  assert.deepEqual(reference.output.render({}, {ok:true}),[{type:'text',text:JSON.stringify({ok:true},null,2)}])
})
