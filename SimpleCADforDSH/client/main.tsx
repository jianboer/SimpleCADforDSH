import { activateReferenceSession } from './api/references.ts'
import { ReferenceBridge } from './api/ReferenceBridge.tsx'
import { appendCadReference,cadReferenceSource,type ReferenceContext,type InputSnapshot } from './api/reference-input.ts'
import { Workspace } from './workbench/Workspace.tsx'
import { Mark } from './components/Mark.tsx'
import { open, toggleWorkspace } from './api/events.ts'
import * as React from 'react'
import { labels, parseResult, type Block } from './workbench/model.ts'

declare const CAD_CSS: string
function Launcher({wide,sessionId}: {wide?:boolean,sessionId?:string}) {
  React.useEffect(()=>activateReferenceSession(sessionId),[sessionId])
  const sidebar = wide !== undefined
  return <button type="button" className="sc-launch" data-wide={wide} ref={button => {
      if (button && wide) button.classList.toggle("sc-classic", !getComputedStyle(button).getPropertyValue("--dsh-sidebar-row-padding"))
    }}
    aria-label="CAD 工作台" onClick={()=>{activateReferenceSession(sessionId);toggleWorkspace()}}>
    <Mark/>{(!sidebar || wide) && <span>CAD</span>}
  </button>
}
function Result({block,toolName}:{block?:Block,toolName:string}) {
  const result = parseResult(toolName,block)
  const previous = React.useRef(result.state)
  React.useEffect(()=>{
    if (previous.current === 'running' && result.open) open(result.open)
    previous.current = result.state
  },[result.state,result.open])
  return <div className="sc-result" data-state={result.state}>
    <Mark/><b>{result.title}</b>{result.name} {result.size}
    {result.state === 'running' ? '处理中…' : result.state === 'error' ? result.error || '执行失败' :
      result.pass != null ? (result.pass ? '检查通过' : '检查未通过') : '完成'}
    {result.name && <button onClick={()=>open(result.name)}>查看模型</button>}
  </div>
}

type Context = ReferenceContext & {
  inputTriggers:{registerSource(source:typeof cadReferenceSource):()=>void}
  effect(fn:()=>()=>void):void
  slots:{inject(slot:string,fn:()=>unknown):void, register(options:Record<string,unknown>,component:React.ComponentType<any>):unknown}
}
export const inject = ['slots','sessions','inputTriggers']
export function apply(ctx:Context) {
  const style=document.createElement('style')
  style.textContent=CAD_CSS
  document.head.append(style)
  ctx.effect(()=>()=>style.remove())
  const slot=(name:string,config:Record<string,unknown>,component:React.ComponentType<any>)=>
    ctx.slots.inject(name,()=>ctx.slots.register({name,...config},component))
  for(const key of Object.keys(labels)) slot('tool.call.toolview',{key:'simplecadfordsh_'+key},Result)
  ctx.effect(()=>ctx.inputTriggers.registerSource(cadReferenceSource))
  slot('conversation.input.dock',{id:'simplecadfordsh-reference-bridge',inject:(sessionId:string)=>({
    appendReference:(input:InputSnapshot,text:string,label:string)=>appendCadReference(ctx,sessionId,input,text,label)
  })},ReferenceBridge)
  slot('shell.overlay',{id:'simplecadfordsh-pane'},Workspace)
  for (const name of ['sidebar.footer.action','conversation.session.header.actions'])
    slot(name,{id:'simplecadfordsh-open',order:40,label:'SimpleCAD'},Launcher)
}
