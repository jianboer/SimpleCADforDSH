import type { Item } from './constraints.ts'
import type { Point } from './alignment.ts'
import type { Corner } from './sketch-geometry.ts'

export const tools={select:'选择',point:'点',line:'直线',polyline:'折线',rectangle:'矩形',circle:'圆',ellipse:'椭圆',arc:'圆弧',polygon:'正多边形',spline:'样条曲线'}
export type Tool=keyof typeof tools
export type Operation={cut:boolean,height:number,direction:string,through:boolean,revolve?:string,angle?:number}
export type Profile = {kind:'rectangle'|'circle'|'polygon'|'ellipse',vertices?:Point[],x:number,y:number,length?:number,width?:number,radius?:number,corner?:Corner}

export function references({tool,points}:Item):Point[] {
  const [x,y]=points[0], [u,v]=points.at(-1)!
  if(tool==='circle'||tool==='ellipse')return [[x,y]]
  if(tool==='rectangle')return [[x,y],[u,v],[x,v],[u,y],[(x+u)/2,(y+v)/2]]
  if(tool==='line'||tool==='polyline'){
    const midpoints=points.slice(1).map(([a,b],i):Point=>[(points[i][0]+a)/2,(points[i][1]+b)/2])
    return [...midpoints,...points]
  }
  return points
}

export function profile(item?:Item):Profile|null {
  if(!item || item.points.length<2)return null
  if(item.tool==='polyline'){
    const vertices=item.points.slice(0,-1).map(([x,y]):Point=>[x,-y])
    return {kind:'polygon',x:0,y:0,vertices,corner:item.corner}
  }
  const [[x,y],[u,v]]=item.points
  if(item.tool==='rectangle' && x!==u && y!==v)
    return {kind:'rectangle',x:Math.min(x,u),y:-Math.max(y,v),length:Math.abs(u-x),width:Math.abs(v-y),corner:item.corner}
  if(item.tool==='ellipse'&&x!==u&&y!==v)
    return {kind:'ellipse',x,y:-y,length:2*Math.abs(u-x),width:2*Math.abs(v-y)}
  if(item.tool==='circle' && (x!==u||y!==v))
    return {kind:'circle',x,y:-y,radius:Math.hypot(u-x,v-y)}
  return null
}

