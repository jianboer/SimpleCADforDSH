import * as React from 'react'
import { request } from '../api/api.ts'

export const solids = {rectangle:'长方体',circle:'圆柱体',cone:'圆锥 / 圆台',sphere:'球体',torus:'圆环体'}
export type Solid = keyof typeof solids

export function SolidForm({kind,busy,setBusy,created,close}:{
  kind:Solid,busy:boolean,setBusy:(b:boolean)=>void,created:(s:string)=>void,close:()=>void
}) {
  const [error,report] = React.useState('')
  const [axis,setAxis] = React.useState('Z')
  const [dims,set] = React.useState({x:0,y:0,z:0,length:80,width:50,height:40,radius:25,top:0,tube:6,hole:0})
  const box = kind==='rectangle', cylinder = kind==='circle', cone = kind==='cone'
  const {x,y,z,radius,top,tube,length,width,height,hole} = dims
  function field(key:keyof typeof dims,title:string,min=0.1){
    return <label>{title}<input type="number" step="any" required min={min} max={10000}
      defaultValue={dims[key]} onChange={e=>set({...dims,[key]:Number(e.target.value)})}/></label>
  }
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault()
    const name=String(new FormData(e.currentTarget).get('name')).trim()
    setBusy(true)
    try {
      const part=await request('/design',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name,profile:kind,origin:{x,y,z},axis,length:box?length:radius*2,
          width,height,hole,secondary:kind==='torus'?tube*2:top*2})})
      created(part.name)
    } catch(err){ report(err instanceof Error?err.message:String(err)) }
    finally {setBusy(false)}
  }
  const r=Math.max(0,radius), t=cone?Math.max(0,top):r
  const w=box?length:2*Math.max(r,t), h=kind==='sphere'||kind==='torus'?2*r:height
  const scale=140/Math.max(1,w,h,width)
  return <form className="sc-design" onSubmit={submit}>
    <div className="sc-sketch">
      <svg viewBox="-125 -110 250 220" aria-label={solids[kind]+' 尺寸示意'}>
        <g transform={`scale(${scale})`} fill="none" stroke="currentColor" strokeWidth={1.3/scale}>
          {box ? <g transform={`translate(${-length/2-width/5} ${height/2+width/8})`}>
            <rect y={-height} width={Math.max(0,length)} height={Math.max(0,height)}/>
            <path d={`M0 ${-height}l${width*.4} ${-width*.25}h${length}v${height}l${-width*.4} ${width*.25}M${length} ${-height}l${width*.4} ${-width*.25}`}/>
          </g> : kind==='sphere' ? <><circle r={r}/><ellipse rx={r} ry={r*.3}/></> :
            kind==='torus' ? <g transform="scale(1 .65)"><circle r={Math.max(0,r+tube)}/><circle r={Math.max(0,r-tube)}/></g> :
            <><ellipse cy={height/2} rx={r} ry={r*.25}/><ellipse cy={-height/2} rx={t} ry={t*.25}/>
              <path d={`M${-r} ${height/2}L${-t} ${-height/2}M${r} ${height/2}L${t} ${-height/2}`}/></>}
        </g>
      </svg>
    </div>
    <fieldset disabled={busy}>
      <strong>{solids[kind]} · mm</strong>
      <label>名称<input name="name" required maxLength={64} autoFocus/></label>
      <small>{box?'起点':cylinder||cone?'底面中心':'中心'}</small>
      {field('x','X',-10000)}{field('y','Y',-10000)}{field('z','Z',-10000)}
      {box?<>{field('length','长度')}{field('width','宽度')}</>:field('radius',cone?'底半径':kind==='torus'?'主半径':'半径')}
      {cone&&field('top','顶半径',0)}
      {kind==='torus'&&field('tube','管半径')}
      {(box||cylinder||cone)&&field('height','高度')}
      {(cylinder||cone)&&<label>轴向<select value={axis} onChange={e=>setAxis(e.target.value)}>{['X','Y','Z'].map(a=><option key={a}>{a}</option>)}</select></label>}
      {(box||cylinder)&&field('hole','通孔直径',0)}
      {error&&<div role="alert">{error}</div>}
      <div><button type="button" onClick={close}>取消</button><button type="submit">{busy?'建模中…':'创建'}</button></div>
    </fieldset>
  </form>
}
