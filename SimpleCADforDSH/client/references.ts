export type GeometrySelection={kind:'face'|'edge'|'vertex'|'body'|'feature'|'sketch'|'document',id:string|number}
export type ReferenceRequest={name:string,source:'model'|'sketch',revision?:string,selection:GeometrySelection[],items?:unknown[]}
let activeSession=''
export function activateReferenceSession(id?:string){if(id)activeSession=id}
export function referenceSession(){return activeSession}
export const referenceEvent='simplecad:quote-request'
export async function quoteGeometry(payload:ReferenceRequest):Promise<string>{
  return new Promise((resolve,reject)=>{
    let claimed=false
    const request={payload,claim(){if(claimed)return false;claimed=true;return true},resolve,reject}
    window.dispatchEvent(new CustomEvent(referenceEvent,{detail:request}))
    if(!claimed)reject(Error('请先打开一个可输入的 DSH 对话，再添加引用'))
  })
}

