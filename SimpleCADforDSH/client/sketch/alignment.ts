export type Point = [number,number]
const slope = Math.tan(5 * Math.PI / 180)

// Project in sketch coordinates. The caller converts the pixel tolerance to mm.
export function alignPoint(start:Point|undefined, point:Point, force=false, free=false, tolerance=Infinity):
  {point:Point,axis:'horizontal'|'vertical'|null} {
  const unchanged = {point,axis:null}
  if (!start || free) return unchanged
  const dx=Math.abs(point[0]-start[0]), dy=Math.abs(point[1]-start[1])
  const major=Math.max(dx,dy), minor=Math.min(dx,dy)
  if (!major || (!force && (minor>major*slope || minor>tolerance))) return unchanged
  return dx>=dy ? {point:[point[0],start[1]],axis:'horizontal'}
                : {point:[start[0],point[1]],axis:'vertical'}
}

export function snapPoint(start:Point|undefined, point:Point, force:boolean, free:boolean,
  tolerance:number, references:Point[]):Point {
  if(free)return point
  const aligned=alignPoint(start,point,force,false,tolerance)
  let best=aligned.point, distance=tolerance
  for(const ref of references){
    if(start && ref[0]===start[0] && ref[1]===start[1])continue
    if(force && start && (aligned.axis==='horizontal'?ref[1]!==start[1]:ref[0]!==start[0]))continue
    const d=Math.hypot(ref[0]-point[0],ref[1]-point[1])
    if(d<=distance){best=ref;distance=d}
  }
  if(!start && best===aligned.point){
    let x=point[0],y=point[1],dx=tolerance,dy=tolerance
    for(const ref of references){
      const a=Math.abs(ref[0]-point[0]),b=Math.abs(ref[1]-point[1])
      if(a<dx){x=ref[0];dx=a}
      if(b<dy){y=ref[1];dy=b}
    }
    return [x,y]
  }
  return best
}
