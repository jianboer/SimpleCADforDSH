import { copyFileSync, existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { modelFile, artifactPath, documentExtensions as endings } from './model-paths.js'

export function saveModel(modelsDir, name, target) {
  const valid=v=>typeof v==='string' && /^[\p{L}\p{N}_-]{1,64}$/u.test(v)
  if(!valid(name)||!valid(target))throw Error('零件名无效')
  const files=endings.map(ext=>name+ext).filter(file=>existsSync(modelFile(modelsDir,file)))
  if(!files.some(file=>file===name+'.step'||file===name+'.glb'))throw Error('请先生成零件')
  if(target===name)return {ok:true,name}
  if(readdirSync(modelsDir).some(file=>file===target||file.startsWith(target+'.')))throw Error('同名零件已存在')
  const created=[]
  try{
    for(const file of files){
      const dest=modelFile(modelsDir,target+file.slice(name.length))
      if(file.endsWith('.json')||file.endsWith('.py')){
        let content=readFileSync(modelFile(modelsDir,file),'utf8')
        const rename=v=>{
          if(typeof v==='string'){
            if(v===name)return target
            for(const ext of endings){
              v=v.replaceAll(name+ext,target+ext)
            }
            return v.replaceAll('.'+name+'.base.step','.'+target+'.base.step')
          }
          if(Array.isArray(v))return v.map(rename)
          if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,rename(x)]))
          return v
        }
        content=file.endsWith('.json')?JSON.stringify(rename(JSON.parse(content)),null,2):rename(content)
        writeFileSync(dest,content,{flag:'wx'})
      }else copyFileSync(modelFile(modelsDir,file),dest,1)
      created.push(dest)
    }
    const base=artifactPath(modelsDir,'.'+name+'.base.step')
    if(existsSync(base)){
      const dest=modelFile(modelsDir,'.'+target+'.base.step')
      copyFileSync(base,dest,1);created.push(dest)
    }
  }catch(error){for(const file of created)unlinkSync(file);throw error}
  return {ok:true,name:target}
}
