import type { Corner } from './sketch-geometry.ts'
import type { Point } from './alignment.ts'
import type { Tool } from './entities.ts'

export const relations = {
  horizontal:'水平', vertical:'垂直', parallel:'平行', perpendicular:'垂直于',
  equal:'等长 / 等径', concentric:'同心', coincident:'首尾重合'
}
export type Relation=keyof typeof relations
type Link={kind:Relation,source:number,sign:number}
export type Item={tool:Tool,points:Point[],corner?:Corner,sides?:number,links?:Link[]}

function vector(item:Item):Point {
  const [[x,y],[u,v]]=item.points
  return [u-x,v-y]
}

function direction(kind:Relation,source?:Item):Point {
  if(kind==='horizontal')return [1,0]
  if(kind==='vertical')return [0,1]
  const [x,y]=vector(source!)
  return kind==='perpendicular'?[-y,x]:[x,y]
}

function group(kind:Relation){
  if(kind==='equal')return 'size'
  if(kind==='coincident'||kind==='concentric')return 'origin'
  return 'direction'
}

// Each degree of freedom has one driver. Traverse dependencies before followers.
export function solve(items:Item[]):Item[]{
  const result=items.slice()
  const state=new Uint8Array(items.length)
  function visit(i:number){
    if(state[i]===2)return result[i]
    if(state[i]===1)throw Error('约束形成循环')
    state[i]=1
    const item=items[i]
    if(item.links?.length){
      let origin=item.points[0], axis=vector(item), length=Math.hypot(...axis)
      for(const {kind,source,sign} of item.links){
        const ref=source<0?undefined:visit(source)
        if(kind==='equal')length=Math.hypot(...vector(ref!))
        else if(kind==='concentric')origin=ref!.points[0]
        else if(kind==='coincident')origin=ref!.points[1]
        else{
          const [a,b]=direction(kind,ref)
          axis=[a*sign,b*sign]
        }
      }
      const magnitude=Math.hypot(...axis)
      if(!magnitude||!length)throw Error('约束导致零长度')
      const point:Point=[origin[0]+axis[0]/magnitude*length,origin[1]+axis[1]/magnitude*length]
      result[i]={...item,points:[origin,point]}
    }
    state[i]=2
    return result[i]
  }
  items.forEach((_,i)=>visit(i))
  return result
}

export function constrain(items:Item[],index:number,source:number,kind:Relation){
  const target=items[index], ref=items[source]
  const line=target.tool==='line'
  if(kind==='horizontal'||kind==='vertical')source=-1
  else if(!ref||ref.tool!==target.tool||source===index)throw Error('请选择另一条同类图形')
  if(!line&&target.tool!=='circle')throw Error('请选择直线或圆')
  if((line&&kind==='concentric')||(!line&&!['equal','concentric'].includes(kind)))throw Error('约束与图形不匹配')
  let sign=1
  if(group(kind)==='direction'){
    const [x,y]=vector(target), [a,b]=direction(kind,ref)
    if(x*a+y*b<0)sign=-1
  }
  const links=(target.links||[]).filter(link=>group(link.kind)!==group(kind))
  const next=items.slice()
  next[index]={...target,links:[...links,{kind,source,sign}]}
  return solve(next)
}

export function withoutItem(items:Item[],index:number){
  return items.filter((_,i)=>i!==index).map(item=>({...item,
    links:item.links?.filter(l=>l.source!==index).map(l=>({...l,source:l.source>index?l.source-1:l.source}))
  }))
}
