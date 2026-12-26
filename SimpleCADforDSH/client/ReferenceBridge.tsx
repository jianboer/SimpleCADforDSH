import * as React from 'react'
import {request} from './api.ts'
import {referenceEvent,referenceSession, type ReferenceRequest} from './references.ts'
import type {InputSnapshot} from './reference-input.ts'

export function ReferenceBridge({sessionId,useInput,appendReference}:{
  sessionId?:string,
  useInput:<T>(select:(state:InputSnapshot)=>T)=>T,
  appendReference:(input:InputSnapshot,text:string,label:string)=>boolean
}){
  const input=useInput(state=>state)
  const latest=React.useRef(input)
  const inserted=React.useRef(new Map<string,{text:string,draftRev:number}>())
  latest.current=input
  React.useEffect(()=>{
    for(const [key,value] of inserted.current){
      if(input.draftRev!==value.draftRev&&!input.occurrences.some(item=>item.source==='simplecadfordsh'&&item.ref===value.text))
        inserted.current.delete(key)
    }
  },[input])
  React.useEffect(()=>{
    if(!sessionId||!appendReference)return
    let live=true
    let pending=false
    const onRequest=async (event:Event)=>{
      const detail=(event as CustomEvent<{
        payload:ReferenceRequest,claim:()=>boolean,resolve:(value:string)=>void,reject:(error:Error)=>void
      }>).detail
      if(referenceSession()&&referenceSession()!==sessionId)return
      if(!detail.claim())return
      if(pending){detail.reject(Error('正在添加引用，请稍候'));return}
      const payload=detail.payload
      const key=JSON.stringify([sessionId,payload.source,payload.name,payload.revision,
        payload.selection.map(item=>item.kind+':'+item.id).sort(),payload.items])
      const previous=inserted.current.get(key)
      if(previous&&(latest.current.draftRev===previous.draftRev||latest.current.occurrences.some(
        item=>item.source==='simplecadfordsh'&&item.ref===previous.text))){
        detail.resolve('该对象已在当前对话草稿中')
        return
      }
      pending=true
      try{
        const ref=await request('/references',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...detail.payload,sessionId})})
        if(!live)throw Error('对话已切换，请在目标对话重新添加引用')
        const text=[
          'CAD 几何引用 '+ref.id,
          '文档 '+ref.name+'；对象 '+ref.summary,
          '状态 '+(ref.snapshotOnly?'未保存草图，只读快照':'已保存文档，使用前必须校验版本'),
          '请调用 simplecadfordsh_resolve_reference，reference 为下方完整快照。检查 valid、editable、revision；修改特征时把该快照作为 reference 参数传入。失效时重新选择，不能猜测对象编号。',
          JSON.stringify(ref)
        ].join('\n')
        const draftRev=latest.current.draftRev
        if(!appendReference(latest.current,text,ref.summary))
          throw Error('当前输入框暂不可编辑，请稍后重新添加引用')
        inserted.current.set(key,{text,draftRev})
        detail.resolve('已添加到当前对话，尚未发送')
      }catch(error){detail.reject(error instanceof Error?error:Error(String(error)))}finally{pending=false}
    }
    window.addEventListener(referenceEvent,onRequest)
    return ()=>{live=false;window.removeEventListener(referenceEvent,onRequest)}
  },[sessionId,appendReference])
  return null
}

