import { Design } from './Design.tsx'
import { useTheme } from './useTheme.ts'
import * as React from 'react'
import { Activity } from './Activity.tsx'
import { Mark } from './Mark.tsx'
import { clampWidth } from './model.ts'
import { base, list, download, remove, removeModel, upload } from './api.ts'
import { event, toggleEvent } from './events.ts'
const widthKey = 'simplecadfordsh:pane-width'
export function Workspace() {
  const theme = useTheme()
  const [visible,show] = React.useState(false)
  const [part,select] = React.useState('')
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
  const pane = React.useRef<HTMLElement>(null)
  const drag = React.useRef(0)
  const [sidebar,setSidebar] = React.useState(0)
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
    if (!visible) return
    const frame = pane.current?.closest('[data-shell-overlay]')?.parentElement
    const left = frame?.querySelector<HTMLElement>(':scope > [class*="sidebarCol"]')
    const observer = new ResizeObserver(() => setSidebar(frame?.hasAttribute('data-sidebar-drawer') ? 0 : left?.offsetWidth || 0))
    if (left) observer.observe(left)
    frame?.classList.add('sc-layout')
    frame?.style.setProperty('--sc-width',actual < available ? actual+'px' : '0px')
    return ()=>{observer.disconnect();frame?.classList.remove('sc-layout');frame?.style.removeProperty('--sc-width')}
  },[visible,actual,available])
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
  if (!visible) return null
  return <aside className="sc-pane" ref={pane} data-theme={theme} style={{width:actual}} aria-label="CAD 工作台">
    <div className="sc-drag" role="separator" aria-orientation="vertical" onPointerDown={e=>{
      drag.current=actual+e.clientX;e.currentTarget.setPointerCapture(e.pointerId)
    }} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clampWidth(drag.current-e.clientX,available,sidebar))}}
      onPointerUp={()=>localStorage.setItem(widthKey,String(actual))}/>
    <header><Mark/><strong>SimpleCAD</strong>
      <button aria-expanded={library} onClick={()=>{toggle(!library);showHistory(false)}}>零件库 {rows.length}</button>
      <button aria-expanded={history} onClick={()=>{showHistory(!history);toggle(false)}}>Agent</button>
      <span>{part || '工作区'}</span>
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
      <button onClick={()=>refresh()} title="重新加载模型">刷新</button>
      <button onClick={()=>show(false)} aria-label="收起工作台">收起</button>
    </header>
    {notice && <div className="sc-notice" role="alert">{notice}<button aria-label="关闭提示" onClick={()=>notify('')}>×</button></div>}
    <Design created={name=>{select(name);refresh();toggle(false);showHistory(false)}}/>
    <div className="sc-content">
      {history && <Activity select={name=>{select(name);refresh()}}/>}
      {library && <nav aria-label="零件库">
        <input placeholder="查找零件" value={filter} onChange={e=>search(e.target.value)}/>
        {!rows.length && <p>导入文件，或在对话中描述要创建的零件。</p>}
        {rows.filter(r=>r.id.toLowerCase().includes(filter.toLowerCase())).map(row=>
          <section key={row.id} data-current={row.name===part}>
            <button title={row.id} onClick={()=>{select(row.name);refresh();if(actual<760)toggle(false)}}>{row.name}</button>
            <div className="sc-files">
              {row.files.map(file=><a key={file.path} href={download(file)} download title={file.path}>{file.name.split('.').pop()?.toUpperCase()} ↓</a>)}
              {row.folder==='models/' ? <button disabled={busy} aria-label={'删除零件 '+row.name} onClick={()=>{
                if(confirm('删除零件「'+row.name+'」及其建模脚本、导出文件、预览和检查记录？此操作无法撤销。'))
                  task(async()=>{await removeModel(row.name);if(part===row.name)select('')})
              }}>删除</button> : row.files.map(file=><button key={file.path} disabled={busy} onClick={()=>{
                if(confirm('删除 '+file.path+'？')) task(async()=>{await remove(file);if(part===row.name)select('')})
              }}>删除 {file.name.split('.').pop()}</button>)}
            </div>
          </section>)}
      </nav>}
      <iframe title="CAD 三维视图" key={revision} src={base+'/view?panel=1&embed=1&name='+encodeURIComponent(part)+'&theme='+theme}/>
    </div>
  </aside>
}

