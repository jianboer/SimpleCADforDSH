import * as React from 'react'
import { quoteGeometry } from './references.ts'
import { request } from './api.ts'
import { cornerPath, rectanglePoints, regularPolygon, arcPath, type Corner } from './sketch-geometry.ts'
import { Dimensions } from './Dimensions.tsx'
import { polygonError } from './polygon.ts'

export const tools={select:'选择',point:'点',line:'直线',polyline:'折线',rectangle:'矩形',circle:'圆',ellipse:'椭圆',arc:'圆弧',polygon:'正多边形',spline:'样条曲线'}
export type Tool=keyof typeof tools
export type Operation={cut:boolean,height:number,direction:string,through:boolean,revolve?:string,angle?:number}
export type Profile = {kind:'rectangle'|'circle'|'polygon'|'ellipse',vertices?:Point[],x:number,y:number,length?:number,width?:number,radius?:number,corner?:Corner}
import { snapPoint, type Point } from './alignment.ts'
import { constrain, relations, solve, withoutItem, type Item, type Relation } from './constraints.ts'

function references({tool,points}:Item):Point[] {
  const [x,y]=points[0], [u,v]=points.at(-1)!
  if(tool==='circle'||tool==='ellipse')return [[x,y]]
  if(tool==='rectangle')return [[x,y],[u,v],[x,v],[u,y],[(x+u)/2,(y+v)/2]]
  if(tool==='line'||tool==='polyline'){
    const midpoints=points.slice(1).map(([a,b],i):Point=>[(points[i][0]+a)/2,(points[i][1]+b)/2])
    return [...midpoints,...points]
  }
  return points
}

function geometry({tool,points,corner,sides=6}:Item){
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

function profile(item?:Item):Profile|null {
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

export function Sketch({visible,tool,setTool,extrude,busy,documentName,historyRef,onHistory,openSketch}:{
  historyRef:React.RefObject<{undo:()=>void,redo:()=>void,run:(command:string)=>void,save:(as:boolean)=>void}|null>,
  onHistory:(state:{canUndo:boolean,canRedo:boolean})=>void,openSketch:string,
  visible:boolean,tool:Tool,setTool:(t:Tool)=>void,busy:boolean,documentName:string,
  extrude:(p:Profile,op:Operation,name:string)=>Promise<void>
}){
  const [referenceIds,setReferenceIds]=React.useState<number[]>([])
  const [referenceMenu,setReferenceMenu]=React.useState<{x:number,y:number}|null>(null)
  const [referenceNotice,setReferenceNotice]=React.useState('')
  const [referencing,setReferencing]=React.useState(false)
  function pickReferenceIndex(index:number|null,additive=false){
    setReferenceIds(old=>index===null?[]:additive?(old.includes(index)?old.filter(i=>i!==index):[...old,index].slice(-100)):[index])
  }
  async function addToChat(whole=false){
    if(referencing)return
    setReferencing(true);setReferenceNotice('');setReferenceMenu(null)
    try{
      const ids=referenceIds.length?referenceIds:selected!==null?[selected]:[]
      if(!whole&&!ids.length)throw Error('请先选择草图图元')
      const message=await quoteGeometry({source:'sketch',name:savedName||documentName,
        selection:whole?[{kind:'document',id:'sketch'}]:ids.map(id=>({kind:'sketch',id})),items})
      setReferenceNotice(message)
    }catch(err){setReferenceNotice(err instanceof Error?err.message:String(err))}
    finally{setReferencing(false)}
  }
  React.useEffect(()=>{
    const close=()=>setReferenceMenu(null)
    window.addEventListener('pointerdown',close)
    return ()=>window.removeEventListener('pointerdown',close)
  },[])
  const [sides,setSides]=React.useState(6)
  const [projection,setProjection]=React.useState<{source:number,target:number|null}|null>(null)
  function projectTo(index:number){
    if(!projection)return
    const source=items[projection.source],target=items[index]
    if(index===projection.source){setEditError('请选择另一条目标直线');return}
    if(target?.tool!=='line'){setEditError('目标需要是一条直线');return}
    const [a,b]=target.points,dx=b[0]-a[0],dy=b[1]-a[1],d=dx*dx+dy*dy
    if(d<1e-12){setEditError('目标直线长度为零');return}
    let points=source.points
    if(!['point','line','polyline'].includes(source.tool)){
      const node=drawing.current?.querySelector<SVGGeometryElement>('[data-sketch-index="'+projection.source+'"] > *')
      if(!node)return
      const len=node.getTotalLength()
      points=Array.from({length:1025},(_,i):Point=>{
        const p=node.getPointAtLength(len*i/1024);return [p.x,p.y]
      })
    }
    const values=points.map(p=>((p[0]-a[0])*dx+(p[1]-a[1])*dy)/d)
    const lo=Math.min(...values),hi=Math.max(...values)
    const at=(t:number):Point=>[a[0]+dx*t,a[1]+dy*t]
    const result:Item=hi-lo<1e-9?{tool:'point',points:[at(lo)]}:{tool:'line',points:[at(lo),at(hi)]}
    save([...items,result]);setProjection(null);setEditAction('')
  }
  const [editAction,setEditAction]=React.useState('')
  const [extrema,setExtrema]=React.useState<{minX:number,maxX:number,minY:number,maxY:number}|null>(null)
  const [editError,setEditError]=React.useState('')
  function modify(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!chosen||selected===null){setEditError('请先绘制或选择图形');return}
    const data=new FormData(e.currentTarget),size=Number(data.get('size'))
    try{
      let next:Item={...chosen,links:[]}
      if(['discretize','project','extrema'].includes(editAction)){
        const node=drawing.current?.querySelector<SVGGeometryElement>('[data-sketch-index="'+selected+'"] > *')
        if(!node || typeof node.getTotalLength!=='function')throw Error('请选择线或轮廓')
        const length=node.getTotalLength()
        if(chosen.tool==='point'&&editAction==='discretize')throw Error('点不能进行曲线离散')
        if(!length&&chosen.tool!=='point')throw Error('图形长度为零')
        if(editAction==='discretize'){
          const count=Number(data.get('count'))
          if(!Number.isInteger(count)||count<2||count>1024)throw Error('分段数需在 2–1024 之间')
          const points=Array.from({length:count+1},(_,i):Point=>{
            const p=node.getPointAtLength(length*i/count);return [p.x,p.y]
          })
          save([...items,{tool:'polyline',points}])
        }else if(editAction==='project'){
          const axis=data.get('axis')
          const origin=Number(data.get('origin'))
          if(!Number.isFinite(origin))throw Error('投影位置无效')
          if(chosen.tool==='point'){
            const [x,y]=chosen.points[0]
            save([...items,{tool:'point',points:[axis==='X'?[x,-origin]:[origin,y]]}])
          }else{
            const box=node.getBBox()
            const points:Point[]=axis==='X'?[[box.x,-origin],[box.x+box.width,-origin]]:[[origin,box.y],[origin,box.y+box.height]]
            const collapsed=Math.hypot(points[0][0]-points[1][0],points[0][1]-points[1][1])<1e-9
            save([...items,collapsed?{tool:'point',points:[points[0]]}:{tool:'line',points}])
          }
        }else{
          if(chosen.tool==='point'){
            const [x,y]=chosen.points[0]
            setExtrema({minX:x,maxX:x,minY:-y,maxY:-y})
          }else{
            const box=node.getBBox()
            setExtrema({minX:box.x,maxX:box.x+box.width,minY:-box.y-box.height,maxY:-box.y})
          }
        }
        setEditAction('');return
      }
      if(editAction==='fillet'||editAction==='chamfer'){
        if(chosen.tool!=='rectangle'&&(chosen.tool!=='polyline'||polygonError(chosen.points)))throw Error('请选择矩形或闭合凸折线')
        const corner:Corner={mode:editAction,size}
        cornerPath(chosen.tool==='rectangle'?rectanglePoints(chosen.points):chosen.points,corner)
        next.corner=corner
      }else if(editAction==='copy'){
        const dx=Number(data.get('x')),dy=-Number(data.get('y'))
        next={...next,points:next.points.map(([x,y])=>[x+dx,y+dy])}
        save([...items,next]);setEditAction('');return
      }else if(chosen.tool==='circle'){
        const [c,r]=chosen.points,old=Math.hypot(r[0]-c[0],r[1]-c[1])
        if(old+size<=0)throw Error('偏移后半径必须大于零')
        next.points=[c,[c[0]+(r[0]-c[0])*(old+size)/old,c[1]+(r[1]-c[1])*(old+size)/old]]
      }else if(chosen.tool==='rectangle'){
        const [[x,y],[u,v]]=chosen.points
        next.points=[[Math.min(x,u)-size,Math.min(y,v)-size],[Math.max(x,u)+size,Math.max(y,v)+size]]
        if(Math.abs(u-x)+2*size<=0||Math.abs(v-y)+2*size<=0)throw Error('偏移尺寸过大')
        if(next.corner)cornerPath(rectanglePoints(next.points),next.corner)
      }
      else throw Error('偏移当前支持圆和矩形')
      save(solve(items.map((item,i)=>i===selected?next:item)));setEditAction('')
    }catch(err){setEditError(err instanceof Error?err.message:String(err))}
  }
  const [saveOpen,setSaveOpen]=React.useState(false)
  const [saving,setSaving]=React.useState(false)
  const [savedName,setSavedName]=React.useState('')
  React.useEffect(()=>{
    if(!openSketch)return
    let live=true
    request('/sketch?name='+encodeURIComponent(openSketch)).then(data=>{
      if(!live)return
      commit(data.items);archive([]);remember([]);stage([]);select(null);setSavedName(data.name)
      const f=data.frame
      setFrame(f&&['x','y','w','h'].every(k=>Number.isFinite(f[k]))&&f.w>0&&f.h>0
        ?f:{x:-200,y:-150,w:400,h:300})
    }).catch(e=>report(e.message))
    return ()=>{live=false}
  },[openSketch])
  const [dimension,dimensionAt]=React.useState<Point|null>(null)
  const canvas=React.useRef<SVGSVGElement>(null)
  const [frame,setFrame]=React.useState({x:-200,y:-150,w:400,h:300})
  const space=React.useRef(false)
  const pan=React.useRef<{x:number,y:number,scale:number,frame:typeof frame,moved:boolean,button:number}|null>(null)
  React.useEffect(()=>{
    const svg=canvas.current
    if(!visible||!svg)return
    function wheel(e:WheelEvent){
      e.preventDefault()
      const matrix=svg!.getScreenCTM()
      if(!matrix)return
      const anchor=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())
      setFrame(old=>{
        const factor=Math.exp(Math.max(-1,Math.min(1,e.deltaY*.001)))
        const w=Math.min(20000,Math.max(4,old.w*factor)),ratio=w/old.w
        return {x:anchor.x+(old.x-anchor.x)*ratio,y:anchor.y+(old.y-anchor.y)*ratio,w,h:old.h*ratio}
      })
    }
    svg.addEventListener('wheel',wheel,{passive:false})
    return ()=>svg.removeEventListener('wheel',wheel)
  },[visible])
  React.useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.code!=='Space'||(e.target instanceof Element&&e.target.closest('input,select,textarea')))return
      e.preventDefault()
      space.current=e.type==='keydown'
      if(canvas.current)canvas.current.style.cursor=space.current?'grab':'crosshair'
    }
    function blur(){space.current=false;pan.current=null}
    if(!visible)return
    window.addEventListener('keydown',key)
    window.addEventListener('keyup',key)
    window.addEventListener('blur',blur)
    return ()=>{blur();window.removeEventListener('keydown',key);window.removeEventListener('keyup',key);window.removeEventListener('blur',blur)}
  },[visible])
  const [editing,edit]=React.useState(false)
  const [operation,choose]=React.useState('pad')
  const rotating=operation==='revolve'||operation==='groove'
  const cut=operation==='cut'||operation==='groove'||operation==='through'
  const [error,report]=React.useState('')
  React.useEffect(()=>{edit(false);setEditAction('');report('')},[visible,tool,documentName])
  const [items,commit]=React.useState<Item[]>([])
  const [past,archive]=React.useState<Item[][]>([])
  const [future,remember]=React.useState<Item[][]>([])
  React.useEffect(()=>{
    setExtrema(null);setEditAction('');setEditError('');setProjection(null)
    setReferenceIds([]);setReferenceMenu(null);setReferenceNotice('')
    edit(false);dimensionAt(null);setSaveOpen(false)
  },[items,visible,tool])
  const [selected,select]=React.useState<number|null>(null)
  const chosen=selected==null?undefined:items[selected]
  const [relation,link]=React.useState<Relation|null>(null)
  const [constraintError,warn]=React.useState('')
  function applyRelation(kind:Relation,source:number){
    if(selected===null)return
    try{
      save(constrain(items,selected,source,kind))
      select(selected)
    }catch(err){warn(err instanceof Error?err.message:String(err))}
    link(null)
  }
  function pickRelation(value:string){
    if(!value||selected===null||!chosen){link(null);return}
    warn('')
    if(value==='release'){
      save(items.map((item,i)=>i===selected?{...item,links:[]}:item))
    }else if(value==='horizontal'||value==='vertical')applyRelation(value,-1)
    else link(value as Relation)
  }
  React.useEffect(()=>{link(null);warn('');setExtrema(null)},[selected,tool])
  function save(next:Item[]){
    archive([...past.slice(-99),items])
    commit(next)
    remember([])
    select(null)
  }
  function undo(){
    if(pending.length){stage(pending.slice(0,-1));return}
    const previous=past.at(-1)
    if(previous){remember([...future,items]);commit(previous);archive(past.slice(0,-1));select(null)}
  }
  function redo(){
    const next=future.at(-1)
    if(next&&!pending.length){archive([...past,items]);commit(next);remember(future.slice(0,-1));select(null)}
  }
  async function persist(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault()
    const name=String(new FormData(e.currentTarget).get('name')).trim()
    if(!name)return
    await writeSketch(name)
  }
  async function writeSketch(name:string){
    setSaving(true)
    try{
      if(name!==savedName){
        try{
          await request('/sketch?name='+encodeURIComponent(name))
          if(!confirm('覆盖已有草图「'+name+'」？'))return
        }catch{}
      }
      await request('/sketch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,items,frame})})
      setSavedName(name);setSaveOpen(false)
      window.dispatchEvent(new Event('simplecad:sketch-saved'))
    }catch(err){report(err instanceof Error?err.message:String(err))}
    finally{setSaving(false)}
  }
  function removeSelection(){
    if(selected!==null)save(withoutItem(items,selected))
  }
  const [pending,stage]=React.useState<Point[]>([])
  React.useImperativeHandle(historyRef,()=>({undo,redo,run:(command:string)=>{
    const index=selected??items.length-1
    if(index<0){setEditError('请先绘制或选择图形');setEditAction(command);return}
    select(index);stage([]);dimensionAt(null);edit(false);setSaveOpen(false)
    setProjection(command==='project'?{source:index,target:null}:null)
    setEditError('')
    setEditAction(command)
  },save:(as:boolean)=>{
    if(!items.length||saving)return
    if(as||!savedName){report('');setSaveOpen(true)}
    else void writeSketch(savedName)
  }}))
  React.useEffect(()=>onHistory({canUndo:!!pending.length||!!past.length,canRedo:!pending.length&&!!future.length}),[pending.length,past.length,future.length,onHistory])
  const [pointer,move]=React.useState({point:[0,0] as Point,shift:false,alt:false,tolerance:0})
  const multi=tool==='polyline'||tool==='spline'
  const anchor=tool==='line'||multi?pending.at(-1):undefined
  const refs=React.useMemo(()=>[[0,0] as Point,...items.flatMap(references)],[items])
  const targets=tool==='polyline'&&pending.length>=3?[...refs,pending[0]]:refs
  const cursor=snapPoint(anchor,pointer.point,pointer.shift,pointer.alt,pointer.tolerance,targets)
  function modifiers(e:React.KeyboardEvent) {
    if(e.key==='Shift'||e.key==='Alt'){
      e.preventDefault()
      move(old=>({...old,shift:e.shiftKey,alt:e.altKey}))
    }
  }
  const drawing=React.useRef<SVGGElement>(null)
  React.useEffect(()=>{stage([]);dimensionAt(null);select(null)},[visible,tool])
  const canDimension=chosen?['rectangle','circle','ellipse','line'].includes(chosen.tool):pending.length>0&&['rectangle','circle','ellipse','line','polyline'].includes(tool)
  function beginDimension(){dimensionAt(chosen?.points.at(-1)??cursor)}
  function closeDimensions(p?:Point){
    dimensionAt(null)
    if(p){
      if(chosen)save(solve(items.map((item,i)=>i===selected?{...item,points:[item.points[0],p]}:item)))
      else if(tool==='polyline')stage([...pending,p])
      else finish([...pending,p])
    }
    canvas.current?.focus()
  }
  function finishPolygon(points:Point[]){
    save([...items,{tool:'polyline',points:regularPolygon(points[0],points[1],sides)}])
    stage([])
  }
  function finish(points:Point[]){
    if(points.length>=2||(tool==='point'&&points.length===1)) save([...items,{tool,points}])
    stage([])
  }
  function position(e:React.PointerEvent<SVGSVGElement>) {
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse())
    const point:Point=[p.x,p.y]
    const tolerance=12/Math.abs(e.currentTarget.getScreenCTM()!.a)
    move({point,tolerance,shift:e.shiftKey,alt:e.altKey})
    return snapPoint(anchor,point,e.shiftKey,e.altKey,tolerance,targets)
  }
  const current=chosen??items.at(-1)
  const last=profile(current)
  const invalid=React.useMemo(()=>current?.tool==='polyline'?polygonError(current.points):'',[current])
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!last||busy||invalid)return
    const data=new FormData(e.currentTarget)
    try {
      const op:Operation={cut,height:Number(data.get('height')||1),direction:String(data.get('direction')||'positive'),through:operation==='through'}
      if(rotating){op.revolve=String(data.get('axis'));op.angle=Number(data.get('angle'))}
      await extrude(last,op,documentName||String(data.get('name')).trim())
      edit(false)
    } catch(err){report(err instanceof Error?err.message:String(err))}
  }
  if(!visible)return null
  return <div className="sc-draft" onKeyDown={e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
      e.preventDefault();return
    }
    if(saveOpen||editing||dimension||!(e.ctrlKey||e.metaKey)||e.target instanceof HTMLInputElement)return
    const key=e.key.toLowerCase()
    if(key==='z'||key==='y'){
      e.preventDefault()
      if(key==='y'||e.shiftKey)redo()
      else undo()
    }
  }}>
    <svg ref={canvas} viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`} aria-label="XY 绘图平面" tabIndex={0}
      onPointerMove={e=>{
        if(pan.current){
          const drag=pan.current
          if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>4)drag.moved=true
          if(!drag.moved)return
          setFrame({...drag.frame,x:drag.frame.x-(e.clientX-drag.x)/drag.scale,y:drag.frame.y-(e.clientY-drag.y)/drag.scale})
        }else if(!dimension)position(e)
      }}
      onPointerUp={e=>{
        const drag=pan.current
        if(!drag)return
        pan.current=null
        e.currentTarget.releasePointerCapture(e.pointerId)
        if(drag.button===2&&!drag.moved){
          if(dimension){closeDimensions();return}
          if(editing){if(!busy)edit(false);return}
          if(multi&&pending.length>=2)finish(pending)
          else if(!pending.length)setReferenceMenu({x:Math.max(0,Math.min(e.clientX,innerWidth-210)),y:Math.max(0,Math.min(e.clientY,innerHeight-105))})
          else stage([])
        }
      }}
      onAuxClick={e=>e.preventDefault()} onPointerCancel={()=>{pan.current=null}} onKeyUp={modifiers}
      onKeyDown={e=>{
        modifiers(e)
        if(editing||dimension)return
        if(e.key==='Tab'&&canDimension&&!e.shiftKey){e.preventDefault();beginDimension()}
        if(e.key==='Delete')removeSelection()
        if(e.key==='Escape'){stage([]);select(null);setProjection(null);setEditAction('');setReferenceIds([]);setReferenceMenu(null)}
        if(tool==='polyline'&&e.key.toLowerCase()==='c'&&!e.ctrlKey&&!e.metaKey&&pending.length>=3)
          finish([...pending,pending[0]])
        if(e.key==='Enter'&&multi&&pending.length>=2)finish(pending)
        if(e.key==='Backspace'&&pending.length){e.preventDefault();stage(pending.slice(0,-1))}
      }}
      onContextMenu={e=>e.preventDefault()}
      onPointerDown={e=>{
        if(e.button===1||e.button===2||(e.button===0&&space.current)){
          if(e.button===2&&!pending.length&&!editing&&!dimension){
            const id=(e.target as Element).closest('[data-sketch-index]')?.getAttribute('data-sketch-index')
            if(id!=null){
              const index=Number(id)
              if(!referenceIds.includes(index)){select(index);pickReferenceIndex(index,e.ctrlKey||e.metaKey||e.shiftKey)}
            }
          }
          e.preventDefault()
          pan.current={x:e.clientX,y:e.clientY,scale:e.currentTarget.getScreenCTM()!.a,frame,moved:false,button:e.button}
          e.currentTarget.setPointerCapture(e.pointerId)
          return
        }
        if(e.button!==0||editing||dimension)return
        e.currentTarget.focus()
        if(projection){
          const id=(e.target as Element).closest('[data-sketch-index]')?.getAttribute('data-sketch-index')
          if(id!=null)projectTo(Number(id))
          else setEditError('请点选目标直线')
          return
        }
        if(tool==='select'){
          const id=(e.target as Element).closest('[data-sketch-index]')?.getAttribute('data-sketch-index')
          if(relation&&id!=null)applyRelation(relation,Number(id))
          else{
            select(id==null?null:Number(id))
            pickReferenceIndex(id==null?null:Number(id),e.ctrlKey||e.metaKey||e.shiftKey)
          }
          return
        }
        const p=position(e)
        if(Math.abs(p[0])>10000||Math.abs(p[1])>10000)return
        if(anchor&&p[0]===anchor[0]&&p[1]===anchor[1])return
        const points=[...pending,p]
        if(pending.length){
          const [x,y]=pending[0]
          if((tool==='rectangle'||tool==='ellipse')&&(x===p[0]||y===p[1]))return
          if(tool==='circle'&&x===p[0]&&y===p[1])return
        }
        const closed=tool==='polyline'&&pending.length>=3&&p[0]===pending[0][0]&&p[1]===pending[0][1]
        if(tool==='arc'){
          if(points.length<3){stage(points);return}
          try{arcPath(points)}catch{return}
        }
        if(tool==='polygon'&&points.length===2){finishPolygon(points);return}
        if(tool==='point'||tool==='arc'||closed||(!multi&&pending.length))finish(points)
        else stage(points)
      }}>
      <defs><pattern id="sc-grid" width={10**Math.floor(Math.log10(frame.w/40))} height={10**Math.floor(Math.log10(frame.w/40))} patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r={frame.w/800} fill="currentColor" opacity=".25"/></pattern></defs>
      <rect x={frame.x-frame.w} y={frame.y-frame.h} width={frame.w*3} height={frame.h*3} fill="url(#sc-grid)"/>
      <path d={`M${frame.x-frame.w} 0h${frame.w*3}M0 ${frame.y-frame.h}v${frame.h*3}`} stroke="currentColor" opacity=".25"/>
      <g ref={drawing} stroke="currentColor" strokeWidth=".8" fill="none">
        {items.map((item,i)=><g key={i} data-sketch-index={i}>{geometry(item)}</g>)}
      </g>
      {(tool==='select'||projection)&&<g fill="none" stroke="transparent" strokeWidth="6" style={{cursor:'pointer'}}>
        {items.map((item,i)=><g key={i} data-sketch-index={i}>{geometry(item)}</g>)}
      </g>}
      {referenceIds.filter(i=>i!==selected).map(i=>items[i]&&<g key={i} fill="none" strokeWidth="1.5" stroke="#6599e3" pointerEvents="none">{geometry(items[i])}</g>)}
      {chosen&&<g fill="none" strokeWidth="1.5" stroke="#6599e3" pointerEvents="none">{geometry(chosen)}</g>}
      {!!pending.length&&<g stroke="currentColor" fill="none" strokeWidth=".8" opacity=".75">{geometry({tool,points:[...pending,cursor],sides})}</g>}
      {!pointer.alt&&targets.some(p=>p[0]===cursor[0]&&p[1]===cursor[1])&&<rect
        x={cursor[0]-frame.w/150} y={cursor[1]-frame.w/150} width={frame.w/75} height={frame.w/75}
        fill="none" stroke="currentColor" strokeWidth={frame.w/700} pointerEvents="none"/>}
    </svg>
    {referenceMenu&&<div className="sc-reference-menu" style={{left:referenceMenu.x,top:referenceMenu.y}} onPointerDown={e=>e.stopPropagation()}>
      <button disabled={!referenceIds.length||referencing} onClick={()=>void addToChat()}>添加所选图元到对话 ({referenceIds.length})</button>
      <button disabled={!items.length||referencing} onClick={()=>void addToChat(true)}>引用整个草图</button>
    </div>}
    <aside className="sc-sketch-panel" aria-label="草图属性">
    <div className="sc-sketch-heading">{(editing&&last)||(dimension&&canDimension)||editAction||saveOpen?'任务':'草图 · XY'}</div>
    {projection?<div className="sc-extrude">
      <strong>投影</strong><span>已选择源对象，请在画布上点选目标直线</span>
      {editError&&<span role="alert">{editError}</span>}
      <button onClick={()=>{setProjection(null);setEditAction('')}}>取消</button>
    </div>:editAction?<form className="sc-extrude" onSubmit={modify} onKeyDown={e=>{if(e.key==='Escape')setEditAction('')}}>
      <strong>{{fillet:'圆角',chamfer:'倒角',offset:'偏移',copy:'复制',discretize:'等弧长离散',project:'正交投影',extrema:'XY 方向极值'}[editAction]}</strong>
      {editAction==='discretize'?<label>分段数<input name="count" type="number" min="2" max="1024" defaultValue="32" required/></label>:
      editAction==='project'?<><label>投影到<select name="axis"><option value="X">水平线</option><option value="Y">垂直线</option></select></label>
      <label>坐标<input name="origin" type="number" step="any" defaultValue="0" required/></label></>:editAction==='extrema'?null:
      editAction==='copy'?<><label>X 位移<input name="x" type="number" step="any" defaultValue="10" required/></label>
      <label>Y 位移<input name="y" type="number" step="any" defaultValue="0" required/></label></>:
      <label>尺寸 mm<input autoFocus name="size" type="number" min={editAction==='offset'?-10000:0.001} step="any" defaultValue="2" required/></label>}
      {editError&&<span role="alert">{editError}</span>}
      <button type="submit">确定</button><button type="button" onClick={()=>setEditAction('')}>取消</button>
    </form>:saveOpen?<form className="sc-extrude" onSubmit={persist}>
      <strong>保存到图纸库</strong><label>名称<input autoFocus required name="name" defaultValue={savedName||documentName} maxLength={64}/></label>
      <button type="submit" disabled={saving}>保存</button><button type="button" disabled={saving} onClick={()=>setSaveOpen(false)}>取消</button>
      {error&&<span role="alert">{error}</span>}
    </form>:dimension&&canDimension?<Dimensions start={chosen?.points[0]??pending.at(-1)!} end={dimension} tool={chosen?.tool??tool}
      accept={closeDimensions} cancel={()=>closeDimensions()}/>:editing && last ? <form className="sc-extrude" onSubmit={submit}
      onKeyDown={e=>{if(e.key==='Escape'&&!busy)edit(false)}}>
      <select aria-label="成型方式" value={operation} disabled={busy} onChange={e=>{choose(e.target.value);report('')}}>
        <option value="pad">拉伸实体</option>
        <option value="revolve">旋转成型</option>
        {documentName&&<><option value="cut">切除主体</option><option value="through">贯穿切除</option><option value="groove">旋转切除</option></>}
      </select>
      {invalid&&<span role="alert">{invalid}</span>}
      {invalid&&tool==='polyline'&&<button type="button" onClick={()=>{
        const path=items.at(-1)!.points
        const [x,y]=path[0], [u,v]=path.at(-1)!
        edit(false)
        save(items.slice(0,-1))
        stage(x===u&&y===v?path.slice(0,-1):path)
      }}>继续编辑</button>}
      {!documentName&&<label>零件名<input required name="name" maxLength={64} disabled={busy}/></label>}
      {rotating?<><select aria-label="旋转轴" name="axis" disabled={busy}><option value="X">世界 X 轴</option><option value="Y">世界 Y 轴</option></select>
        <label>角度<input name="angle" type="number" min="0.01" max="360" step="any" defaultValue="360" required disabled={busy}/>°</label></>:operation!=='through'&&<>
      <select aria-label="拉伸方向" name="direction" disabled={busy}><option value="positive">+Z</option><option value="negative">−Z</option><option value="centered">对称</option></select>
      <label>高度<input autoFocus onFocus={e=>e.target.select()} type="number" name="height" min="0.1" max="10000" step="any" defaultValue="20" required disabled={busy}/>mm</label></>}
      <button type="submit" disabled={busy||!!invalid}>{busy?'生成中…':'确定'}</button>
      <button type="button" disabled={busy} onClick={()=>edit(false)}>取消</button>
      {error&&<span role="alert">{error}</span>}
    </form> : <div className="sc-tools"><span className="sc-coordinates">X {cursor[0].toFixed(2)}　Y {(-cursor[1]).toFixed(2)} mm</span>
      {tool==='polygon'&&<label>边数<input type="number" min="3" max="64" step="1" value={sides} onChange={e=>{
        const n=e.target.valueAsNumber;if(Number.isInteger(n)&&n>=3&&n<=64)setSides(n)
      }}/></label>}
      <button disabled={!referenceIds.length||referencing} onClick={()=>void addToChat()}>添加到对话{referenceIds.length?' ('+referenceIds.length+')':''}</button>
      {referenceNotice&&<small role="status">{referenceNotice}</small>}
      {canDimension&&<button title="Tab" onClick={beginDimension}>尺寸</button>}
      {chosen&&['line','circle'].includes(chosen.tool)&&<select className="sc-constraint" aria-label="几何约束" value={relation??''} onChange={e=>pickRelation(e.target.value)}>
        <option value="">{chosen.links?.length?chosen.links.map(l=>relations[l.kind]).join(' · '):'约束'}</option>
        {Object.entries(relations).filter(([k])=>chosen.tool==='line'?k!=='concentric':['equal','concentric'].includes(k))
          .map(([k,label])=><option value={k} key={k}>{label}{k!=='horizontal'&&k!=='vertical'?'…':''}</option>)}
        {!!chosen.links?.length&&<option value="release">解除约束</option>}
      </select>}
      {relation&&<small>选择参考{chosen?.tool==='circle'?'圆':'线'}</small>}
      {constraintError&&<small role="alert">{constraintError}</small>}
      {extrema&&<div className="sc-extrema">{Object.entries(extrema).map(([key,value])=><div key={key}>{({minX:'X 最小',maxX:'X 最大',minY:'Y 最小',maxY:'Y 最大'})[key]} <b>{value.toFixed(4)} mm</b></div>)}</div>}
      {chosen&&<>
        {(chosen.tool==='rectangle'||(chosen.tool==='polyline'&&!polygonError(chosen.points)))&&<>
          <button onClick={()=>{setEditError('');setEditAction('fillet')}}>圆角</button>
          <button onClick={()=>{setEditError('');setEditAction('chamfer')}}>倒角</button>
        </>}
        {['circle','rectangle'].includes(chosen.tool)&&<button onClick={()=>{setEditError('');setEditAction('offset')}}>偏移</button>}
        {chosen.corner&&<button onClick={()=>save(items.map((item,i)=>i===selected?{...item,corner:undefined}:item))}>移除圆角／倒角</button>}
        <button onClick={()=>{setEditError('');setEditAction('copy')}}>复制</button>
        <button onClick={removeSelection}>删除</button>
      </>}


      {last&&!pending.length&&<button disabled={busy} onClick={()=>{report('');choose('pad');edit(true)}}>{chosen?'轮廓成型':'拉伸末个轮廓'}</button>}

    </div>}

    </aside>
  </div>
}
