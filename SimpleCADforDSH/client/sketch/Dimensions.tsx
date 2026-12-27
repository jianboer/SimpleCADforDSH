import * as React from 'react'
import type { Point } from './alignment.ts'
import type { Tool } from './Sketch.tsx'

type Props={tool:Tool,start:Point,end:Point,accept:(p:Point)=>void,cancel:()=>void}

export function Dimensions({tool,start,end,accept,cancel}:Props){
  const [x,y]=start, dx=end[0]-x, dy=y-end[1]
  const linear=tool==='line'||tool==='polyline'
  const radius=Math.hypot(dx,dy)
  function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    const a=Number(fields.get('a')), b=Number(fields.get('b'))
    if(linear){
      const radians=b*Math.PI/180
      const exact=(n:number)=>Math.abs(n)<1e-12?0:n
      accept([x+a*exact(Math.cos(radians)),y-a*exact(Math.sin(radians))])
    }else if(tool==='circle')accept([x+a/2,y])
    else {
      const scale=tool==='ellipse'?0.5:1
      accept([x+(dx<0?-1:1)*a*scale,y-(dy<0?-1:1)*b*scale])
    }
  }
  function field(name:string,label:string,value:number,angle=false){
    return <label>{label}<input name={name} autoFocus={name==='a'} onFocus={e=>e.target.select()}
      type="number" required min={angle?-360:0.001} max={angle?360:10000} step="any"
      defaultValue={value}/>{angle?'°':'mm'}</label>
  }
  const scale=tool==='ellipse'?2:1
  return <form className="sc-extrude" onSubmit={submit} onKeyDown={e=>{if(e.key==='Escape')cancel()}}>
    {linear?<>{field('a','长度',radius||10)}{field('b','角度',Math.atan2(dy,dx)*180/Math.PI,true)}</>:
      tool==='circle'?field('a','直径',radius*2||20):
      <>{field('a','宽度',Math.abs(dx)*scale||20)}{field('b','高度',Math.abs(dy)*scale||10)}</>}
    <button type="submit">确定</button><button type="button" onClick={cancel}>取消</button>
  </form>
}
