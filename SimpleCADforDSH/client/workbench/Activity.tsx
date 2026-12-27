import * as React from 'react'
import { labels } from './model.ts'
import { base } from '../api/api.ts'

type Task = {id:string|number, tool:string, name:string, state:'running'|'done'|'error', time:number, pass?:boolean}
export function Activity({select,name}:{select:(name:string)=>void,name?:string}) {
  const [tasks,setTasks] = React.useState<Task[]>([])
  const [offline,setOffline] = React.useState(false)
  React.useEffect(()=>{
    const controller = new AbortController()
    async function read() {
      try {
        const result = await fetch(base+'/activity'+(name?'?name='+encodeURIComponent(name):''),{signal:controller.signal,cache:'no-store'})
        if(!result.ok) throw Error()
        setTasks(await result.json())
        setOffline(false)
      } catch { if(!controller.signal.aborted) setOffline(true) }
    }
    read()
    const timer = setInterval(read,2000)
    return ()=>{controller.abort();clearInterval(timer)}
  },[name])
  return <nav aria-label="Agent 操作记录">
    <b>Agent 操作记录</b>
    {offline ? <p>暂时无法读取记录。</p> : !tasks.length && <p>在左侧对话中提交设计要求，工具执行记录会显示在这里。</p>}
    {tasks.map(t=><section key={t.id}>
      <small>{new Date(t.time).toLocaleTimeString()} · {labels[t.tool.replace('simplecadfordsh_','')]}</small>
      <div><button disabled={!t.name || t.state!=='done'} onClick={()=>select(t.name)}>{t.name}</button>
        <span data-state={t.state}>{t.state==='running'?'执行中':t.state==='error'?'失败':t.pass===false?'未通过检查':t.pass?'检查通过':'完成'}</span></div>
    </section>)}
  </nav>
}
