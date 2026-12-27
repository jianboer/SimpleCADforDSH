import * as React from 'react'
import type { Item } from './constraints.ts'
import { arcPath, cornerPath, rectanglePoints, regularPolygon } from './sketch-geometry.ts'

export function geometry({tool,points,corner,sides=6}:Item){
  if(corner){
    try{return <path d={cornerPath(tool==='rectangle'?rectanglePoints(points):points,corner)}/>}catch{}
  }
  if(tool==='polygon'){
    const rim=points.at(-1)!
    return <polyline points={regularPolygon(points[0],rim,sides).map(p=>p.join(',')).join(' ')}/>
  }
  if(tool==='arc'){
    try{return <path d={arcPath(points)}/>}catch{return null}
  }
  const [x,y]=points[0], [u,v]=points.at(-1)!
  const a=Math.abs(u-x), b=Math.abs(v-y)
  switch(tool){
    case 'select':return null
    case 'point':return <circle cx={x} cy={y} r={1.5} fill="currentColor"/>
    case 'polyline':return <polyline points={points.map(p=>p.join(',')).join(' ')}/>
    case 'line':return <line x1={x} y1={y} x2={u} y2={v}/>
    case 'rectangle':return <rect x={Math.min(x,u)} y={Math.min(y,v)} width={a} height={b}/>
    case 'circle':return <circle cx={x} cy={y} r={Math.hypot(a,b)}/>
    case 'ellipse':return <ellipse cx={x} cy={y} rx={a} ry={b}/>
    case 'spline':{
      let d='M'+points[0]
      for(let i=1;i<points.length;i++){
        const p=points[i-1], q=points[i], prev=points[i-2]||p, next=points[i+1]||q
        d+=' C'+p.map((n,j)=>n+(q[j]-prev[j])/6)+' '+q.map((n,j)=>n-(next[j]-p[j])/6)+' '+q
      }
      return <path d={d}/>
    }
  }
}

