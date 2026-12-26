export type InputSnapshot={draft:string,draftRev:number,phase:string,occurrences:readonly {length:number,source?:string,ref?:string}[]}
type SessionScope={bail:(subject:SessionScope,event:string,payload:unknown)=>unknown}
export type ReferenceContext={sessions:{binding:(id:string)=>{ctx:SessionScope}|undefined}}

// DSH serializes this source when the user sends; inserting never submits.
export const cadReferenceSource={
  trigger:'@',name:'simplecadfordsh',showGroupTitle:false,
  candidates:async()=>[],onPick:()=>undefined,
  codec:{clipboardText:(ref:string)=>ref,serialize:async(ref:string)=>ref},
}

export function appendCadReference(ctx:ReferenceContext,sessionId:string,input:InputSnapshot,text:string,label:string){
  if(input.phase!=='plain')return false
  const scope=ctx.sessions.binding(sessionId)?.ctx
  if(!scope)return false
  // DSH trigger coordinates count each reference chip as one opaque character.
  const end=input.draft.length-input.occurrences.reduce((sum,ref)=>sum+ref.length-1,0)
  return scope.bail(scope,'slash/input-insert-reference',{
    reference:{source:cadReferenceSource.name,ref:text,label:'CAD · '+label,clipboardText:text},
    span:{start:end,end,draftRev:input.draftRev},
  })===true
}
