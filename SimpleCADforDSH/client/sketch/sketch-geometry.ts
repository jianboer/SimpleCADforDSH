import type { Point } from './alignment.ts'
export type Corner={mode:'fillet'|'chamfer',size:number}
export function cornerPath(points:Point[],corner:Corner):string{
  const vertices=points.slice(0,-1),n=vertices.length
  if(n<3||corner.size<=0)throw Error('请输入大于零的尺寸')
  const cross=(a:Point,b:Point)=>a[0]*b[1]-a[1]*b[0]
  const area=vertices.reduce((s,a,i)=>s+cross(a,vertices[(i+1)%n]),0)
  const corners=vertices.map((p,i)=>{
    const prev=vertices[(i+n-1)%n],next=vertices[(i+1)%n]
    const a:Point=[prev[0]-p[0],prev[1]-p[1]],b:Point=[next[0]-p[0],next[1]-p[1]]
    const la=Math.hypot(...a),lb=Math.hypot(...b)
    if(cross(a,b)*area>=0)throw Error('当前圆角倒角支持凸轮廓，请去除凹角或重合边')
    const angle=Math.acos(Math.max(-1,Math.min(1,(a[0]*b[0]+a[1]*b[1])/la/lb)))
    const distance=corner.mode==='fillet'?corner.size/Math.tan(angle/2):corner.size
    return {la,lb,distance,
      start:[p[0]+a[0]/la*distance,p[1]+a[1]/la*distance],
      end:[p[0]+b[0]/lb*distance,p[1]+b[1]/lb*distance]}
  })
  if(corners.some((c,i)=>c.distance+corners[(i+1)%n].distance>=c.lb-1e-7))throw Error('圆角或倒角尺寸过大')
  return 'M'+corners.at(-1)!.end.join(',')+corners.map(c=>'L'+c.start.join(',')+
    (corner.mode==='fillet'?'A'+corner.size+','+corner.size+' 0 0 '+(area>0?1:0)+' ':'L')+c.end.join(',')).join('')+'Z'
}
export function rectanglePoints(points:Point[]):Point[]{
  const [[x,y],[u,v]]=points
  return [[x,y],[u,y],[u,v],[x,v],[x,y]]
}
export function regularPolygon(center:Point,rim:Point,count:number):Point[]{
  if(!Number.isInteger(count)||count<3||count>64)throw Error('边数范围 3–64')
  const r=Math.hypot(rim[0]-center[0],rim[1]-center[1]),angle=Math.atan2(rim[1]-center[1],rim[0]-center[0])
  const points=Array.from({length:count},(_,i):Point=>[center[0]+r*Math.cos(angle+i*2*Math.PI/count),center[1]+r*Math.sin(angle+i*2*Math.PI/count)])
  return [...points,points[0]]
}
export function arcPath(points:Point[]):string{
  const [a,b,c]=points
  if(!c)return 'M'+a+'L'+(b||a)
  const d=2*(a[0]*(b[1]-c[1])+b[0]*(c[1]-a[1])+c[0]*(a[1]-b[1]))
  if(Math.abs(d)<1e-8)throw Error('圆弧三点不能共线')
  const sq=(p:Point)=>p[0]**2+p[1]**2
  const x=(sq(a)*(b[1]-c[1])+sq(b)*(c[1]-a[1])+sq(c)*(a[1]-b[1]))/d
  const y=(sq(a)*(c[0]-b[0])+sq(b)*(a[0]-c[0])+sq(c)*(b[0]-a[0]))/d
  const angles=points.map(p=>Math.atan2(p[1]-y,p[0]-x))
  const wrap=(v:number)=>(v+2*Math.PI)%(2*Math.PI)
  const sweep=wrap(angles[1]-angles[0])<wrap(angles[2]-angles[0])
  const span=sweep?wrap(angles[2]-angles[0]):wrap(angles[0]-angles[2])
  const r=Math.hypot(a[0]-x,a[1]-y)
  return 'M'+a+'A'+r+','+r+' 0 '+(span>Math.PI?1:0)+' '+(sweep?1:0)+' '+c
}
