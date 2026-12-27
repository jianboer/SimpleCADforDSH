import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,writeFileSync,readdirSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteModel } from '../server/services/delete-model.js'
test('remove only the exact generated model family and invalidate latest', t=>{
  const dir=mkdtempSync(join(tmpdir(),'sc-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  for(const suffix of ['.step','.step.py','.glb','.ir.json','.view_iso.png','.qa.json','.ref.png','.model.json','.history.json','2.step','.txt'])
    writeFileSync(join(dir,'盘'+suffix),'')
  writeFileSync(join(dir,'.simplecadfordsh-latest.json'),JSON.stringify({name:'盘'}))
  assert.throws(()=>deleteModel(dir,'../盘'))
  deleteModel(dir,'盘')
  assert.deepEqual(readdirSync(dir).sort(),['盘.ref.png','盘.txt','盘2.step'])
  assert.throws(()=>deleteModel(dir,'盘'))
})
