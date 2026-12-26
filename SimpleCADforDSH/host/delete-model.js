import { readdirSync, readFileSync, unlinkSync, existsSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

const generated = new Set([
  '.sketch.json','.step','.stp','.stl','.step.py','.glb','.ir.json','.brief.json','.qa.json',
  '.similarity.json','.advice.json','.topology.json','.model.json','.history.json','.catalog.json','.ref.png',
  ...['front','top','right','iso'].map(view => '.view_'+view+'.png')
])

export function deleteModel(dir, name) {
  if (!name || /[\\/:]|^\.+$/.test(name)) throw Error('无效零件名')
  const root=dir
  const folder=join(root,name)
  if(existsSync(folder))dir=folder
  const files = readdirSync(dir,{withFileTypes:true}).filter(entry=>entry.isFile()).map(entry=>entry.name)
  const targets = files.filter(file=>file.startsWith(name) && generated.has(file.slice(name.length).toLowerCase()))
  if (!targets.length) throw Error('未找到零件')
  if (files.includes('.'+name+'.base.step')) targets.push('.'+name+'.base.step')
  const latest = '.simplecadfordsh-latest.json'
  if (files.includes(latest) && JSON.parse(readFileSync(join(dir,latest),'utf8')).name === name) targets.push(latest)
  for (const file of targets) unlinkSync(join(dir,file))
  if(dir!==root){
    for(const file of ['agent.jsonl',name+'.ref.png'])if(existsSync(join(dir,file)))unlinkSync(join(dir,file))
    if(!readdirSync(dir).length)rmdirSync(dir)
    const marker=join(root,latest)
    if(existsSync(marker)&&JSON.parse(readFileSync(marker,'utf8')).name===name)unlinkSync(marker)
  }
  return {ok:true,removed:targets.length}
}
