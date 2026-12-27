import type { Point } from './alignment.ts'

function cross(a:Point,b:Point,c:Point) {
  return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
}

function intersects(a:Point,b:Point,c:Point,d:Point) {
  for(const i of [0,1]){
    if(Math.max(a[i],b[i])<Math.min(c[i],d[i])||Math.max(c[i],d[i])<Math.min(a[i],b[i]))return false
  }
  return cross(a,b,c)*cross(a,b,d)<=0 && cross(c,d,a)*cross(c,d,b)<=0
}

export function polygonError(points:Point[]) {
  const n=points.length-1
  if(n<3||points[0][0]!==points[n][0]||points[0][1]!==points[n][1])return '请先闭合折线'
  if(n>1024)return '轮廓最多支持 1024 条边'
  let area=0
  for(let i=0;i<n;i++){
    const a=points[i], b=points[i+1], c=points[(i+2)%n]
    if(a[0]===b[0]&&a[1]===b[1])return '存在重合顶点'
    if(cross(a,b,c)===0&&(a[0]-b[0])*(c[0]-b[0])+(a[1]-b[1])*(c[1]-b[1])>0)return '存在重叠边'
    area+=a[0]*b[1]-b[0]*a[1]
    for(let j=i+2;j<n;j++){
      if(i===0&&j===n-1)continue
      if(intersects(a,b,points[j],points[j+1]))return '轮廓自交，请调整折线'
    }
  }
  return area===0?'轮廓面积为零':''
}
