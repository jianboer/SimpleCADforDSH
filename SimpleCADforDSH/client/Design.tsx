import * as React from 'react'
import { request } from './api.ts'

type Profile = 'rectangle' | 'circle'
type Command = Profile | 'extrude' | 'hole'
const commands: [Command,string,string][] = [
  ['rectangle','矩形','M3 5h18v14H3z'],
  ['circle','圆','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0'],
  ['extrude','拉伸','M3 10l9-5 9 5v8l-9 5-9-5zM3 10l9 5 9-5M12 15v8M12 10V1m-3 3 3-3 3 3'],
  ['hole','中心通孔','M3 8a9 5 0 1 0 18 0 9 5 0 1 0-18 0M3 8v8a9 5 0 0 0 18 0V8M8 8a4 2 0 1 0 8 0 4 2 0 1 0-8 0']
]

export function Design({created}:{created:(name:string)=>void}) {
  const [profile,setProfile] = React.useState<Profile>('rectangle')
  const [active,setActive] = React.useState(false)
  const [bore,setBore] = React.useState(false)
  const [busy,setBusy] = React.useState(false)
  const [error,setError] = React.useState('')
  const [name,setName] = React.useState('')
  const [dims,setDims] = React.useState({length:80,width:50,height:8,hole:12})
  const circle = profile==='circle'
  const width = circle ? dims.length : dims.width
  const scale = Math.min(260/Math.max(1,dims.length),155/Math.max(1,width))
  const x = dims.length*scale, y = width*scale
  function start(id:Command) {
    setActive(true)
    setError('')
    if (id==='circle'||id==='rectangle') setProfile(id)
    if (id==='hole') setBore(true)
    requestAnimationFrame(()=>document.getElementById('cad-'+(id==='extrude'?'height':id==='hole'?'hole':'length'))?.focus())
  }
  async function submit(e:React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const part = await request('/design',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...dims,name:name.trim(),profile,hole:bore ? dims.hole : 0})})
      setActive(false)
      setName('')
      created(part.name)
    } catch(e) { setError(e instanceof Error ? e.message : String(e)) }
    finally {setBusy(false)}
  }
  function field(key:keyof typeof dims,label:string) {
    return <label>{label}<input id={'cad-'+key} type="number" min="0.1" max="10000" step="any" required
      value={dims[key] || ''} onChange={e=>setDims({...dims,[key]:Number(e.target.value)})}/></label>
  }
  return <>
    <div className="sc-tools" role="toolbar" aria-label="新建零件">
      {commands.map(([id,label,path],i)=><React.Fragment key={id}>
        {i%2===0 && <small>{i===0?'绘图':'设计'}</small>}
        <button disabled={busy} aria-pressed={active && (id===profile || (id==='hole' && bore))} onClick={()=>start(id)}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d={path}/></svg>{label}
        </button>
      </React.Fragment>)}
    </div>
    {active && <form className="sc-design" onSubmit={submit}>
      <div className="sc-sketch">
        <svg viewBox="-180 -125 360 250" aria-label="XY 平面草图">
          <g stroke="currentColor" opacity=".3" strokeDasharray="5 4"><path d="M-170 0H170M0 -110V110"/></g>
          <g stroke="currentColor" strokeWidth="1.5" fill="currentColor" fillOpacity=".075">
            {circle?<circle r={x/2}/>:<rect x={-x/2} y={-y/2} width={x} height={y}/>}
            {bore && <circle r={Math.min(160,dims.hole*scale/2)} fill="var(--sc-bg)" fillOpacity="1"/>}
          </g>
          <g fill="currentColor" textAnchor="middle" fontSize="12">
            <text y={-y/2-12}>{circle?'Ø ':''}{dims.length}</text>
            {!circle && <text x={x/2+20} y="4">{width}</text>}
            {bore && <text y={y/2+22}>Ø {dims.hole} 通孔</text>}
          </g>
        </svg>
      </div>
      <fieldset disabled={busy}>
        <strong>新建零件 · XY 平面</strong>
        <label>名称<input required maxLength={64} placeholder="输入零件名" value={name} onChange={e=>setName(e.target.value)}/></label>
        {field('length',circle?'直径':'长度')}{!circle && field('width','宽度')}
        {field('height','拉伸高度')}
        <label>中心通孔<input type="checkbox" checked={bore} onChange={e=>setBore(e.target.checked)}/></label>
        {bore && field('hole','孔径')}
        <small>尺寸单位 mm · 沿 Z 轴对称拉伸</small>
        {error && <div role="alert">{error}</div>}
        <div><button type="button" onClick={()=>setActive(false)}>取消</button>
          <button type="submit">{busy?'建模中…':'生成实体'}</button></div>
      </fieldset>
    </form>}
  </>
}
