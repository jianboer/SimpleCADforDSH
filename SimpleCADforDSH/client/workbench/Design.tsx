import * as React from 'react'
import { request } from '../api/api.ts'
import { SolidForm, solids, type Solid } from '../components/SolidForm.tsx'
import { Sketch, tools, type Profile, type Operation, type Tool } from '../sketch/Sketch.tsx'

export type FeatureState = { name:string, hasModel:boolean, canUndo:boolean, canRedo:boolean, busy:boolean }
const groups = {
  设计: {sketch:'草图',pad:'拉伸',hole:'孔',shell:'抽壳',fillet:'圆角',chamfer:'倒角'},
  布尔: {union:'并集',subtract:'差集',intersect:'交集'},
  阵列: {linear:'线性阵列',polar:'圆周阵列'},
  变换: {move:'移动',rotate:'旋转',scale:'缩放',mirror:'镜像'}
}

export function Design({created,feature,onFeature,onUndo,onRedo,header,onBlank,onSave}:{
  header?:(menu:React.ReactNode)=>React.ReactNode, onBlank?:()=>void, onSave?:(as:boolean)=>void,
  created:(name:string)=>void, feature:FeatureState,
  onFeature:(type:string,operation?:string,dimensions?:Record<string,number>)=>void, onUndo:()=>void, onRedo:()=>void
}) {
  React.useEffect(()=>{
    function save(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
        e.preventDefault()
        if(flat)historyRef.current?.save(e.shiftKey)
        else onSave?.(e.shiftKey)
      }
    }
    window.addEventListener('keydown',save)
    return ()=>window.removeEventListener('keydown',save)
  })
  const [menu,open] = React.useState('')
  const historyRef=React.useRef<{undo:()=>void,redo:()=>void,run:(command:string)=>void,save:(as:boolean)=>void}|null>(null)
  const [sketchHistory,setSketchHistory]=React.useState({canUndo:false,canRedo:false})
  const [openSketch,setOpenSketch]=React.useState('')
  React.useEffect(()=>{
    function open(e:Event){setOpenSketch((e as CustomEvent<string>).detail);resetDraft();setFlat(true)}
    window.addEventListener('simplecad:open-sketch',open)
    return ()=>window.removeEventListener('simplecad:open-sketch',open)
  },[])
  const [draft,resetDraft]=React.useReducer(n=>n+1,0)
  const [flat,setFlat] = React.useState(false)
  const [tool,setTool] = React.useState<Tool>('line')

  const [solid,setSolid] = React.useState<Solid|null>(null)
  const [busy,setBusy] = React.useState(false)
  const locked = feature.busy || busy
  React.useEffect(()=>{
    function outside(e:MouseEvent) {
      if (!(e.target as Element).closest('.sc-menu-wrap')) open('')
    }
    function escape(e:KeyboardEvent) { if(e.key==='Escape') open('') }
    document.addEventListener('mousedown',outside)
    document.addEventListener('keydown',escape)
    return ()=>{document.removeEventListener('mousedown',outside);document.removeEventListener('keydown',escape)}
  },[])
  function dropdown(label:string, items:Record<string,string>, run:(id:string)=>void, disabled=false) {
    return <div className="sc-menu-wrap" key={label}>
      <button disabled={locked||disabled} aria-haspopup="menu" aria-expanded={menu===label}
        onClick={()=>open(menu===label?'':label)}>{label}<span className="sc-caret">▾</span></button>
      {menu===label && <div className="sc-menu" role="menu">
        {Object.entries(items).map(([id,title])=><button role="menuitem" key={id} onClick={()=>{open('');run(id)}}>{title}</button>)}
      </div>}
    </div>
  }
  async function extrude(p:Profile,op:Operation,name:string){
    const origin={x:p.x,y:p.y,z:0}
    const diameter=(p.radius||0)*2
    const params=p.kind==='ellipse'
      ? {shape:'ellipse',length:p.length,width:p.width}
      : p.kind==='polygon'
      ? {shape:'polygon',vertices:p.vertices}
      : p.kind==='rectangle'
      ? {shape:'box',length:p.length,width:p.width}
      : {shape:'cylinder',diameter,axis:'Z'}
    const existing=feature.hasModel && feature.name
    const {cut,...settings}=op
    const sketch={...origin,...params,...settings,corner:p.corner,sketched:true}
    const body=existing
      ? {name,action:'add',feature:{type:cut?'pocket':'body',params:sketch}}
      : {name,sketch}
    setBusy(true)
    try {
      await request(existing?'/model/feature':'/design',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      created(name)
      setFlat(false)
    } finally {setBusy(false)}
  }
  return <>
    {header?.(<>{dropdown('新建',{empty:'空白零件',...solids},id=>{
      setFlat(false)
      if(id==='empty'){setSolid(null);setOpenSketch('');resetDraft();onBlank?.()}
      else setSolid(id as Solid)
    })}{dropdown('保存',{save:'保存当前修改　Ctrl+S',as:'另存为…'},id=>{
      if(flat)historyRef.current?.save(id==='as')
      else onSave?.(id==='as')
    })}</>)}
    <div className="sc-tools sc-commands" role="toolbar" aria-label="建模">
      <div className="sc-mode">
      {['2D','3D'].map(mode=><button key={mode} disabled={locked} aria-pressed={flat===(mode==='2D')}
        onClick={()=>{setFlat(mode==='2D');setSolid(null)}}>{mode}</button>)}
      </div>
      {flat ? <>
        {dropdown('绘图',tools,id=>setTool(id as Tool))}
        {dropdown('编辑',{fillet:'圆角',chamfer:'倒角',offset:'偏移',copy:'复制'},id=>historyRef.current?.run(id))}
        {dropdown('分析',{discretize:'离散',project:'投影',extrema:'求极值'},id=>historyRef.current?.run(id))}
        <span className="sc-mode-title">{tools[tool]}</span>
      </> : <>
        {dropdown('绘图',solids,id=>{
          if(!feature.hasModel){setSolid(id as Solid);return}
          setSolid(null)
          onFeature('body',id==='rectangle'?'box':id==='circle'?'cylinder':id)
        })}

        {Object.entries(groups).map(([label,items])=>dropdown(label,items,id=>{
          setSolid(null)
          if(label==='布尔') onFeature('boolean',id)
          else onFeature(id)
        },!feature.hasModel))}
      </>}
        <div className="sc-history-buttons"><button title="撤销" aria-label="撤销" disabled={locked||!!solid||!(flat?sketchHistory.canUndo:feature.canUndo)} onClick={()=>flat?historyRef.current?.undo():onUndo()}>↶</button>
        <button title="重做" aria-label="重做" disabled={locked||!!solid||!(flat?sketchHistory.canRedo:feature.canRedo)} onClick={()=>flat?historyRef.current?.redo():onRedo()}>↷</button></div>
    </div>
    <Sketch historyRef={historyRef} onHistory={setSketchHistory} openSketch={openSketch} key={draft} visible={flat} tool={tool} setTool={setTool} busy={locked}
      documentName={feature.hasModel?feature.name:''} extrude={extrude}/>
    {solid && <SolidForm key={solid} kind={solid} busy={busy} setBusy={setBusy} close={()=>setSolid(null)}
      created={name=>{setSolid(null);created(name)}}/>}
  </>
}
