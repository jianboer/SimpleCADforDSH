import {appendFileSync,mkdirSync,readdirSync,readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

export function createActivity(modelsDir) {
  const events = []
  if(modelsDir&&existsSync(modelsDir))for(const entry of readdirSync(modelsDir,{withFileTypes:true})){
    if(!entry.isDirectory()||!/^[\p{L}\p{N}_-]{1,64}$/u.test(entry.name))continue
    const file=join(modelsDir,entry.name,'agent.jsonl')
    if(!existsSync(file))continue
    for(const line of readFileSync(file,'utf8').split('\n')){
      try{const item=JSON.parse(line);if(item.name===entry.name&&item.tool)events.push(item)}catch{}
    }
  }
  events.sort((a,b)=>b.time-a.time)
  events.length=Math.min(events.length,200)
  function track(tool) {
    return { ...tool, async execute(args, context) {
      const item = { id: randomUUID(), tool: tool.name, name: String(args.name || ''), state: 'running', time: Date.now() }
      events.unshift(item)
      events.length = Math.min(events.length, 200)
      try {
        const result = await tool.execute(args, context)
        item.state = result?.ok === false ? 'error' : 'done'
        item.pass = result?.qa?.pass
        if(result?.error)item.error=String(result.error).slice(0,1000)
        return result
      } catch (error) {
        item.state = 'error'
        item.error=String(error?.message||error).slice(0,1000)
        throw error
      } finally {
        item.duration = Date.now() - item.time
        if(modelsDir&&/^[\p{L}\p{N}_-]{1,64}$/u.test(item.name)){
          try{
            const folder=join(modelsDir,item.name)
            mkdirSync(folder,{recursive:true})
            appendFileSync(join(folder,'agent.jsonl'),JSON.stringify(item)+'\n','utf8')
          }catch(error){console.error('CAD history write failed:',error.message)}
        }
      }
    }}
  }
  function list(name){
    if(!name)return events
    if(!modelsDir||!/^[\p{L}\p{N}_-]{1,64}$/u.test(name))return []
    const file=join(modelsDir,name,'agent.jsonl')
    const saved=[]
    if(existsSync(file))for(const line of readFileSync(file,'utf8').split('\n')){
      try{const item=JSON.parse(line);if(item.name===name&&item.tool)saved.push(item)}catch{}
    }
    return [...events.filter(item=>item.name===name&&item.state==='running'),...saved.reverse()].slice(0,200)
  }
  return { track, events, list }
}
