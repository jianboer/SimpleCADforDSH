import { quoteGeometry } from '../api/references.ts'
import { Design } from './Design.tsx'
import { useTheme } from '../components/useTheme.ts'
import * as React from 'react'
import { Activity } from './Activity.tsx'
import { Mark } from '../components/Mark.tsx'
import { clampWidth } from './model.ts'
import { base, request, list, download, remove, removeModel, upload } from '../api/api.ts'
import { event, toggleEvent } from '../api/events.ts'
const widthKey = 'simplecadfordsh:pane-width'

export function Workspace() {
  const theme = useTheme()
  const [visible,show] = React.useState(false)
  const [rendered,setRendered]=React.useState(false)
  const [expanded,setExpanded]=React.useState(false)
  React.useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined
    let frame=0
    if(visible){
      setRendered(true)
      frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(()=>setExpanded(true))})
    }else{
      setExpanded(false)
      timer=setTimeout(()=>setRendered(false),220)
    }
    return ()=>{cancelAnimationFrame(frame);if(timer)clearTimeout(timer)}
  },[visible])
  const [part,select] = React.useState<string|null>('')
  const [revision,refresh] = React.useReducer(n=>n+1,0)
  const [rows,setRows] = React.useState<Awaited<ReturnType<typeof list>>>([])
  const [history,showHistory] = React.useState(false)
  const [library,toggle] = React.useState(false)
  const [filter,search] = React.useState('')
  const [notice,notify] = React.useState('')
  const [pending,setPending] = React.useState<'import' | 'delete' | null>(null)
  const busy = pending !== null
  const [width,setWidth] = React.useState(Number(localStorage.getItem(widthKey)) || 940)
  const [available,resize] = React.useState(window.innerWidth)
  const input = React.useRef<HTMLInputElement>(null)
  const iframeRef = React.useRef<HTMLIFrameElement>(null)
  const [menu,setMenu] = React.useState<{id:string,x:number,y:number}|null>(null)
  const menuRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(()=>{
    const el=menuRef.current
    if(!menu || !el) return
    el.showPopover()
    el.style.left=Math.max(4,Math.min(menu.x,window.innerWidth-el.offsetWidth-4))+'px'
    el.style.top=Math.max(4,Math.min(menu.y,window.innerHeight-el.offsetHeight-4))+'px'
    el.querySelector('button')?.focus({preventScroll:true})
    const close=()=>setMenu(null)
    const outside=(e:Event)=>{if(!e.composedPath().includes(el)) close()}
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape') close()}
    const docs=[document,iframeRef.current?.contentDocument]
    for(const doc of docs){
      doc?.addEventListener('pointerdown',outside,true)
      doc?.addEventListener('keydown',escape,true)
    }
    window.addEventListener('resize',close)
    window.addEventListener('blur',close)
    return ()=>{
      for(const doc of docs){
        doc?.removeEventListener('pointerdown',outside,true)
        doc?.removeEventListener('keydown',escape,true)
      }
      window.removeEventListener('resize',close)
      window.removeEventListener('blur',close)
    }
  },[menu])
  React.useEffect(()=>setMenu(null),[visible,library,revision,filter])
  const pane = React.useRef<HTMLElement>(null)
  const drag = React.useRef(0)
  const [sidebar,setSidebar] = React.useState(0)
  const [cadState,setCadState] = React.useState({name:'',hasModel:false,canUndo:false,canRedo:false,busy:false})
  React.useEffect(()=>{
    function onMessage(event:MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== iframeRef.current?.contentWindow) return
      const data = event.data
      if(data?.type==='simplecad:reference'){
        quoteGeometry(data.payload).then(notify).catch(e=>notify(e.message))
        return
      }
      if(data?.type==='simplecad:save'){
        window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,shiftKey:Boolean(data.as)}))
        return
      }
      if (!data || data.type !== 'simplecad:feature-state') return
      setCadState({name:data.name||'',hasModel:Boolean(data.hasModel),canUndo:Boolean(data.canUndo),canRedo:Boolean(data.canRedo),busy:Boolean(data.busy)})
    }
    window.addEventListener('message', onMessage)
    return ()=>window.removeEventListener('message', onMessage)
  },[])
  function sendFeature(type:string, operation?:string,dimensions?:Record<string,number>) {
    iframeRef.current?.contentWindow?.postMessage({type:'simplecad:feature',featureType:type,operation,dimensions}, window.location.origin)
  }
  function sendHistory(action:'undo'|'redo'|'recompute') {
    iframeRef.current?.contentWindow?.postMessage({type:'simplecad:history',action}, window.location.origin)
  }
  const actual = clampWidth(width, available, sidebar)
  React.useEffect(()=>{
    function activate(e:Event) {
      const name = (e as CustomEvent<string>).detail
      if (name) { select(name); refresh() }
      show(true)
    }
    const onResize = ()=>resize(window.innerWidth)
    const togglePane = () => show(current => !current)
    window.addEventListener(toggleEvent, togglePane)
    window.addEventListener(event,activate)
    window.addEventListener('resize',onResize)
    return () => {
      window.removeEventListener(toggleEvent, togglePane)
      window.removeEventListener(event, activate)
      window.removeEventListener('resize', onResize)
    }
  },[])
  React.useLayoutEffect(()=>{
    if (!rendered) return
    const frame = pane.current?.closest('[data-shell-overlay]')?.parentElement
    const left = frame?.querySelector<HTMLElement>(':scope > [class*="sidebarCol"]')
    const observer = new ResizeObserver(() => setSidebar(frame?.hasAttribute('data-sidebar-drawer') ? 0 : left?.offsetWidth || 0))
    if (left) observer.observe(left)
    frame?.classList.add('sc-layout')
    frame?.style.setProperty('--sc-width',visible && actual < available ? actual+'px' : '0px')
    return ()=>{observer.disconnect();frame?.classList.remove('sc-layout');frame?.style.removeProperty('--sc-width')}
  },[visible,rendered,actual,available])
  React.useEffect(()=>{
    if (!visible) return
    let live = true
    list().then(data=>{if(live) setRows(data)}).catch(e=>{if(live) notify(e.message)})
    return ()=>{live=false}
  },[visible,revision,library])
  async function task(action:()=>Promise<void>, operation:'import' | 'delete' = 'delete') {
    setPending(operation);notify('')
    try {await action();refresh()} catch(e){notify(String(e))} finally {setPending(null)}
  }
  React.useEffect(()=>{
    const saved=()=>list().then(setRows).catch(()=>{})
    window.addEventListener('simplecad:sketch-saved',saved)
    return ()=>window.removeEventListener('simplecad:sketch-saved',saved)
  },[])
  if (!rendered) return null
  return <aside className="sc-pane" ref={pane} data-open={expanded} aria-hidden={!visible} data-theme={theme} style={{width:actual}} aria-label="CAD 工作台">
    <div className="sc-drag" role="separator" aria-orientation="vertical" onPointerDown={e=>{
      drag.current=actual+e.clientX;e.currentTarget.setPointerCapture(e.pointerId)
    }} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clampWidth(drag.current-e.clientX,available,sidebar))}}
      onPointerUp={()=>localStorage.setItem(widthKey,String(actual))}/>
    <Design onSave={async as=>{
      const current=cadState.name||part
      if(!current){notify('请先创建或打开零件');return}
      const target=as?prompt('另存到零件库，输入名称',current+'-副本'):current
      if(!target)return
      try{
        await request('/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:current,target})})
        select(target);refresh();notify('已保存到零件库')
      }catch(e){notify(e instanceof Error?e.message:String(e))}
    }} onBlank={()=>{
      select(null);refresh();toggle(false);showHistory(false);notify('')
      setCadState({name:'',hasModel:false,canUndo:false,canRedo:false,busy:false})
    }} header={newMenu=><>
    <header className="sc-document"><Mark/><strong>SimpleCAD</strong>
      <span title={cadState.name||part||''}>{cadState.name||part||(part===null?'未命名':'工作区')}</span>
      <button aria-expanded={library} onClick={()=>{toggle(!library);showHistory(false)}}>零件库{rows.length ? ' '+rows.length : ''}</button>
      <button aria-expanded={history} onClick={()=>{showHistory(!history);toggle(false)}}>Agent</button>

      {newMenu}
      <input hidden type="file" accept=".step,.stp,.glb" ref={input} onChange={e=>{
        const file=e.target.files?.[0];e.target.value=''
        if (!file) return
        const stem=file.name.replace(/\.[^.]+$/,'')
        if(rows.some(r=>r.name===stem) && !confirm('覆盖同名模型 '+stem+'？')) return
        task(async()=>{select(await upload(file, true));toggle(false)}, 'import')
      }}/>
      <button disabled={busy} aria-busy={pending==='import'} onClick={()=>input.current?.click()}>
        {pending==='import' ? '导入中…' : '导入'}
      </button>
      <button onClick={()=>cadState.hasModel?sendHistory('recompute'):refresh()} title="重新计算模型" aria-label="刷新"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/></svg></button>
      <button onClick={()=>show(false)} aria-label="收起工作台" title="收起工作台"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m8 5 7 7-7 7"/></svg></button>
    </header>
    {notice && <div className="sc-notice" role="alert">{notice}<button aria-label="关闭提示" onClick={()=>notify('')}>×</button></div>}
    </>} created={name=>{select(name);refresh();toggle(false);showHistory(false)}}
      feature={cadState} onFeature={sendFeature} onUndo={()=>sendHistory('undo')} onRedo={()=>sendHistory('redo')}/>
    <div className="sc-content">
      {history && <Activity name={cadState.name||part||undefined} select={name=>{select(name);refresh()}}/>}
      {library && <nav aria-label="零件库" onScroll={e=>{if(e.target===e.currentTarget)setMenu(null)}}>
        <input placeholder="查找零件" value={filter} onChange={e=>search(e.target.value)}/>
        {!rows.length && <p>导入文件，或在对话中描述要创建的零件。</p>}
        {rows.filter(r=>r.id.toLowerCase().includes(filter.toLowerCase())).map(row=>
          <section className="sc-part-row" key={row.id} data-current={row.name===part}
            onContextMenu={e=>{
              e.preventDefault()
              e.stopPropagation()
              const rect=e.currentTarget.getBoundingClientRect()
              setMenu({id:row.id,x:e.clientX||rect.left,y:e.clientY||rect.bottom})
            }}>
            <button title={row.id} onClick={()=>{
              if(row.files.every(file=>file.name.endsWith('.sketch.json'))){
                window.dispatchEvent(new CustomEvent('simplecad:open-sketch',{detail:row.name}))
                toggle(false)
                return
              }
              select(row.name);refresh();if(actual<760)toggle(false)
            }}>{row.name}</button>
            {menu?.id===row.id && <div ref={menuRef} className="sc-part-menu" popover="manual"
              onContextMenu={e=>{e.preventDefault();e.stopPropagation()}} onClick={()=>setMenu(null)}>
              <button onClick={e=>e.currentTarget.parentElement?.previousElementSibling instanceof HTMLButtonElement && e.currentTarget.parentElement.previousElementSibling.click()}>打开</button>
              {row.files.some(file=>file.name.endsWith('.sketch.json'))&&<button onClick={()=>{
                window.dispatchEvent(new CustomEvent('simplecad:open-sketch',{detail:row.name}));toggle(false)
              }}>编辑草图</button>}
              {row.files.map(file=><a key={file.path} href={download(file)} download title={file.path}>下载 {file.name.endsWith('.sketch.json')?'草图 JSON':file.name.split('.').pop()?.toUpperCase()}</a>)}
              <button className="sc-part-delete" disabled={busy} aria-label={'删除零件 '+(row.name)} onClick={()=>{
                if(confirm('删除零件「'+(row.name)+'」及其相关文件？此操作无法撤销。'))
                  task(async()=>{
                    if(row.folder==='models/'||row.folder==='models/'+row.name+'/')await removeModel(row.name)
                    else await Promise.all(row.files.map(file=>remove(file)))
                    if(part===row.name)select('')
                  })
              }}>删除</button>
            </div>}
          </section>)}
      </nav>}
      <iframe ref={iframeRef} title="CAD 三维视图" key={revision} src={base+'/view?panel=1&embed=1&name='+encodeURIComponent(part??'')+(part===null?'&blank=1':'')+'&theme='+theme}/>
    </div>
  </aside>
}

