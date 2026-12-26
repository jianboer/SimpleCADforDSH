import * as React from 'react'
import {request} from './api.ts'
import {referenceEvent,referenceSession, type ReferenceRequest} from './references.ts'

type QuoteSummary={label:string,title:string,body:string,detail?:string}
export type ComposerActions={insertQuote:(text:string,summary?:QuoteSummary)=>boolean}
export function ReferenceBridge({sessionId,inputActions}:{
  sessionId?:string,inputActions?:ComposerActions
}){
  React.useEffect(()=>{
    if(!sessionId||!inputActions)return
    let live=true
    let pending=false
    const onRequest=async (event:Event)=>{
      const detail=(event as CustomEvent<{
        payload:ReferenceRequest,claim:()=>boolean,resolve:(value:string)=>void,reject:(error:Error)=>void
      }>).detail
      if(referenceSession()&&referenceSession()!==sessionId)return
      if(!detail.claim())return
      if(pending){detail.reject(Error('正在添加引用，请稍候'));return}
      pending=true
      try{
        const ref=await request('/references',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...detail.payload,sessionId})})
        if(!live)throw Error('对话已切换，请在目标对话重新添加引用')
        const text=[
          'CAD 几何引用 '+ref.id,
          '文档 '+ref.name+'；对象 '+ref.summary,
          '状态 '+(ref.snapshotOnly?'未保存草图，只读快照':'已保存文档，使用前必须校验版本'),
          '请先调用 simplecadfordsh_resolve_reference，id='+ref.id+'，sessionId='+sessionId+'。检查 valid、editable、revision，失效时请用户重新选择，不能猜测对象编号。'
        ].join('\n')
        if(!inputActions.insertQuote(text,{label:'CAD',title:ref.summary,
          body:ref.summary,detail:ref.snapshotOnly?'未保存草图快照':'几何引用 · 使用前校验版本'}))
          throw Error('当前输入框暂不可编辑，请稍后重新添加引用')
        detail.resolve('已添加到当前对话，尚未发送')
      }catch(error){detail.reject(error instanceof Error?error:Error(String(error)))}finally{pending=false}
    }
    window.addEventListener(referenceEvent,onRequest)
    return ()=>{live=false;window.removeEventListener(referenceEvent,onRequest)}
  },[sessionId,inputActions])
  return null
}

