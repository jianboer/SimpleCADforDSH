import { displacement, renderProperties } from './measure.js'
import { bodyPreview } from './body-preview.js'
import { updateReferenceSelection,vertexReference } from './reference-selection.js'
import { createNavigation } from './navigation.js'
import { createWorldAxes } from './world-axes.js'
import { CAD_LOOK, isDefaultGlbMaterial } from './appearance.js'
import { operandFields, availableBodies, FEATURE_LABELS, FEATURE_FIELDS, defaultFeatureParams, formParams, editorParams, featureSummary, normalizeEdges } from './features.js'
import { nearestEdge } from './selection.js'
import { fitDistance, triangleArea, faceKeyFromTriangle } from './geometry.js'
import { PARAM_ORDER, PARAM_LABELS, normalizeCatalog, dimensionRows } from './catalog.js'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const FEATURES = {
  length: { id: 'length', title: '长度', hint: 'X 方向外形尺寸' },
  width: { id: 'width', title: '宽度', hint: 'Y 方向外形尺寸' },
  height: { id: 'height', title: '厚度', hint: 'Z 方向外形尺寸' },
  hole: { id: 'hole_d', title: '中心孔直径', hint: '通孔直径' },
}
const query = new URLSearchParams(location.search)
const darkTheme = document.documentElement.dataset.theme === 'dark'
const look = darkTheme ? CAD_LOOK.dark : CAD_LOOK.light
const wireColor = darkTheme ? 0xd8d8d8 : look.edge
const base = location.pathname.startsWith('/simplecadfordsh') ? '/simplecadfordsh' : ''
if (query.get('bare') === '1') {
  // Move the edit inspector out of the hidden sheet into a floating card in the viewport.
  const floatBox = document.getElementById('floating-edit')
  const empty = document.getElementById('inspector-empty')
  const edit = document.getElementById('inspector-edit')
  if (floatBox && empty && edit) {
    empty.textContent = '点选面来改尺寸。'
    floatBox.appendChild(empty)
    floatBox.appendChild(edit)
    floatBox.hidden = false
  }
}

// Make the right inspection panel (sheet) resizable by dragging its left edge.
const sheetEl = document.getElementById('sheet')
const sheetGrip = document.getElementById('sheet-grip')
if (sheetEl && sheetGrip) {
  const KEY = 'simplecadfordsh:sheet-width'
  const MIN = 220
  const MAX = 680
  let saved = NaN
  try { saved = Number(localStorage.getItem(KEY)) } catch {}
  if (Number.isFinite(saved) && saved >= MIN && saved <= MAX) {
    sheetEl.style.setProperty('--ec-sheet-w', `${Math.round(saved)}px`)
  }
  const readWidth = () => parseFloat(getComputedStyle(sheetEl).width) || 248
  let dragging = false
  let startX = 0
  let startW = 0
  const onDown = (event) => {
    dragging = true
    startX = event.clientX
    startW = readWidth()
    sheetGrip.dataset.dragging = 'true'
    sheetGrip.setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const onMove = (event) => {
    if (!dragging) return
    const next = Math.min(MAX, Math.max(MIN, Math.round(startW - (event.clientX - startX))))
    sheetEl.style.setProperty('--ec-sheet-w', `${next}px`)
  }
  const onUp = (event) => {
    if (!dragging) return
    dragging = false
    sheetGrip.dataset.dragging = 'false'
    try { sheetGrip.releasePointerCapture(event.pointerId) } catch {}
    const next = parseInt(sheetEl.style.getPropertyValue('--ec-sheet-w'), 10) || readWidth()
    try { localStorage.setItem(KEY, String(Math.round(next))) } catch {}
  }
  sheetGrip.addEventListener('pointerdown', onDown)
  sheetGrip.addEventListener('pointermove', onMove)
  sheetGrip.addEventListener('pointerup', onUp)
  sheetGrip.addEventListener('pointercancel', onUp)
}

let name = query.get('name') || ''
let lastStamp = 0
let partsCatalog = []
let fileTree = []
const expandedDirs = new Set([''])

const partsSelect = document.getElementById('parts')
const fileTreeEl = document.getElementById('file-tree')
const crumbName = document.getElementById('crumb-name')
const view = document.getElementById('view')
const status = document.getElementById('status')
const inspectorEmpty = document.getElementById('inspector-empty')
const inspectorEdit = document.getElementById('inspector-edit')
const applyBtn = document.getElementById('apply')
const statusbar = document.getElementById('statusbar')
const dims = document.getElementById('dims')
const paramList = document.getElementById('param-list')
const artifactsEl = document.getElementById('artifacts')
const batchFieldsEl = document.getElementById('batch-fields')
const featureFormEl = document.getElementById('feature-form')
const featureErrorEl = document.getElementById('feature-error')
const featureToolsEl = document.getElementById('feature-tools')
const booleanMenuButton = document.getElementById('boolean-menu-button')
const booleanMenu = document.getElementById('boolean-menu')
const undoBtn = document.getElementById('undo')
const redoBtn = document.getElementById('redo')

let savedParams = {}
let allParams = {}
let baseline = { length: 1, width: 1, height: 1 }
let selected = null
let featureSel = null
let modelRoot = null
let highlight = null
let hoverMesh = null
let gridHelper = null
let faceClusters = []
let triToFace = null
let meshTriangleOffset = null
let edgeLineSegments = []
let showEdges = false
let outlined = false
let distanceStart, distanceLine

function clearDistance() {
  distanceStart = null
  if (!distanceLine) return
  distanceLine.removeFromParent()
  distanceLine.geometry.dispose()
  distanceLine.material.dispose()
  distanceLine = null
}

function measureVertex(point) {
  if (!distanceStart) {
    clearDistance()
    distanceStart = point
    setStatus('请选择第二个顶点','')
    return
  }
  const {distance,delta} = displacement(distanceStart,point)
  const points = [distanceStart,point].map(p=>modelRoot.localToWorld(new THREE.Vector3(...p)))
  distanceLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({color:0x649cff,transparent:true,depthTest:false}))
  distanceLine.renderOrder = 1001
  scene.add(distanceLine)
  distanceStart = null
  setStatus('距离 '+distance.toFixed(3)+' mm　ΔXYZ ('+delta.map(v=>v.toFixed(3)).join(', ')+') mm','')
}
let pickMode = 'face'
let vertexMarker, pinnedVertex
let selectedBody = null
let bodyOverlay, bodyHover

function clearBodyHover(){
  if(bodyHover){
    bodyHover.removeFromParent()
    bodyHover.children[0]?.material.dispose()
    bodyHover=null
  }
  delete view.dataset.hoverBody
}

function makeBodyOverlay(key,opacity){
  const group=new THREE.Group()
  const material=new THREE.MeshBasicMaterial({
    color:0x609aff,transparent:true,opacity,side:THREE.DoubleSide,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,depthWrite:false
  })
  for(const face of faceClusters){
    if((faceTopology?.faces?.[face.id]?.body||'@main')!==key||!face.geometry)continue
    const mesh=new THREE.Mesh(face.geometry,material)
    mesh.raycast=()=>{}
    group.add(mesh)
  }
  group.renderOrder=10
  scene.add(group)
  return group
}

function showBody(key) {
  if (bodyOverlay) {
    bodyOverlay.removeFromParent()
    bodyOverlay.children[0]?.material.dispose()
    bodyOverlay = null
  }
  selectedBody = key
  clearBodyHover()
  if(key)view.dataset.selectedBody=key
  else delete view.dataset.selectedBody
  if (!key || !scene) return
  bodyOverlay=makeBodyOverlay(key,.32)

}

function setPickMode(mode) {
  referenceSelection=[]
  renderReferenceSelection()
  pickMode = mode
  showBody(null)
  clearDistance()
  clearSelect()
  if (mode==='distance') setStatus('请选择第一个顶点','')
  hoverEdgeId = null
  selectedEdges.clear()
  pinnedVertex = null
  if (vertexMarker) vertexMarker.visible = false
  document.querySelectorAll('[data-pick]').forEach(btn=>{
    btn.dataset.active = String(btn.dataset.pick === mode)
  })
  updateEdgeHighlight()
}

function pickVertex(x,y) {
  if (!modelRoot || !renderer) return null
  const rect = renderer.domElement.getBoundingClientRect()
  let best = null, distance = 12
  const candidates=(faceTopology?.vertices||[]).map(v=>v.point)
  for(const point of candidates){
    const screen=projectPoint(point,rect)
    if(!screen)continue
    const d=Math.hypot(x-screen[0],y-screen[1])
    if(d<distance){best=point;distance=d}
  }
  if (!vertexMarker) {
    vertexMarker = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
      new THREE.PointsMaterial({size:9,sizeAttenuation:false,depthTest:false,color:0x609aff}))
    vertexMarker.renderOrder = 1000
    scene.add(vertexMarker)
  }
  vertexMarker.visible = Boolean(best)
  if (best) modelRoot.localToWorld(vertexMarker.position.fromArray(best))
  return best
}
let showGrid = false
let envelope = null
let faceTopology = null
let facePickGroup = null
let referenceSelection=[]
let referenceOverlay
let referenceMenu
function clearReferenceOverlay(){
  if(!referenceOverlay)return
  referenceOverlay.removeFromParent()
  referenceOverlay.traverse(obj=>{
    obj.material?.dispose()
    if(obj.userData.ownedGeometry)obj.geometry.dispose()
  })
  referenceOverlay=null
}
function renderReferenceSelection(){
  const button=document.getElementById('quote-selection')
  button.disabled=!referenceSelection.length
  button.textContent=referenceSelection.length?'添加到对话 ('+referenceSelection.length+')':'添加到对话'
  clearReferenceOverlay()
  if(!scene||!modelRoot)return
  referenceOverlay=new THREE.Group()
  for(const entry of referenceSelection){
    if(entry.kind==='face'||entry.kind==='body'){
      const faces=faceClusters.filter(f=>entry.kind==='face'?f.id===entry.id:(faceTopology?.faces?.[f.id]?.body||'@main')===entry.id)
      for(const face of faces){
        if(!face.geometry)continue
        const m=new THREE.Mesh(face.geometry,new THREE.MeshBasicMaterial({color:0x609aff,transparent:true,opacity:.22,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}))
        m.raycast=()=>{}
        referenceOverlay.add(m)
      }
    }else if(entry.kind==='edge'){
      const edge=faceTopology?.edges?.find(e=>e.id===entry.id)
      if(!edge)continue
      const points=edge.points.map(p=>modelRoot.localToWorld(new THREE.Vector3(...p)))
      const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),new THREE.LineBasicMaterial({color:0x609aff,depthTest:false,transparent:true}))
      line.userData.ownedGeometry=true;line.raycast=()=>{};referenceOverlay.add(line)
    }else if(entry.kind==='vertex'){
      const v=faceTopology?.vertices?.find(v=>v.id===entry.id)
      if(!v)continue
      const point=modelRoot.localToWorld(new THREE.Vector3(...v.point))
      const mark=new THREE.Points(new THREE.BufferGeometry().setFromPoints([point]),new THREE.PointsMaterial({color:0x609aff,size:8,sizeAttenuation:false,depthTest:false}))
      mark.userData.ownedGeometry=true;mark.raycast=()=>{};referenceOverlay.add(mark)
    }
  }
  scene.add(referenceOverlay)
}
function chooseReference(entry,event){
  referenceSelection=updateReferenceSelection(referenceSelection,entry,Boolean(event?.ctrlKey||event?.metaKey||event?.shiftKey))
  renderReferenceSelection()
}
function sendReference(whole=false){
  const selection=whole?[{kind:'document',id:name}]:referenceSelection
  if(!name||!selection.length){setStatus('请先选择几何对象','error');return}
  window.parent.postMessage({type:'simplecad:reference',payload:{source:'model',name,revision:documentRevision,selection}},location.origin)
  referenceMenu?.remove()
}
function openReferenceMenu(event){
  event.preventDefault()
  referenceMenu?.remove()
  const menu=document.createElement('div')
  menu.className='cad-reference-menu'
  menu.style.left=Math.max(0,Math.min(event.clientX,innerWidth-205))+'px'
  menu.style.top=Math.max(0,Math.min(event.clientY,innerHeight-100))+'px'
  const selectedButton=document.createElement('button')
  selectedButton.textContent='添加所选对象到对话'+(referenceSelection.length?' ('+referenceSelection.length+')':'')
  selectedButton.disabled=!referenceSelection.length
  selectedButton.onclick=()=>sendReference()
  const docButton=document.createElement('button')
  docButton.textContent='引用整个文档';docButton.disabled=!name
  docButton.onclick=()=>sendReference(true)
  menu.append(selectedButton,docButton)
  document.body.append(menu);referenceMenu=menu
}
document.addEventListener('pointerdown',event=>{
  if(referenceMenu&&!referenceMenu.contains(event.target)){referenceMenu.remove();referenceMenu=null}
})
document.addEventListener('keydown',event=>{if(event.key==='Escape')referenceMenu?.remove()})
let documentRevision
let featureModel = null
let hasFeatureModel = false
let canUndo = false
let canRedo = false
let activeFeature = null
let selectedEdges = new Set()
let edgeHighlight = null
let hoverEdgeId = null
let featureAbort = null
let featureBusy = false
let camera, controls, renderer, scene
const ortho = new THREE.OrthographicCamera()
let orthographic = false
// OrbitControls keeps the camera pose. Match the frustum at the orbit target
// so toggling projection preserves the working scale, pan and view direction.
function projectionCamera() {
  if (!orthographic) return camera
  const half = camera.position.distanceTo(controls.target)*Math.tan(camera.fov*Math.PI/360)/camera.zoom
  ortho.position.copy(camera.position)
  ortho.quaternion.copy(camera.quaternion)
  ortho.top=half
  ortho.bottom=-half
  ortho.right=half*camera.aspect
  ortho.left=-ortho.right
  ortho.near=camera.near
  ortho.far=camera.far
  ortho.updateProjectionMatrix()
  ortho.updateMatrixWorld()
  return ortho
}
let partCenter = new THREE.Vector3()
let viewDistance = 100
let loadingToken = 0
const raycaster = new THREE.Raycaster()
const pointer = new THREE.Vector2()
const down = { x: 0, y: 0, at: 0 }

const tabs = document.querySelectorAll('[data-panel]')
function showPanel(key) {
  for (const tab of tabs) {
    const active = tab.dataset.panel === key
    tab.setAttribute('aria-pressed', String(active))
    document.getElementById('panel-' + tab.dataset.panel).hidden = !active
  }
}
for (const tab of tabs) tab.addEventListener('click', () => showPanel(tab.dataset.panel))

function setStatus(text, kind) {
  statusbar.textContent = text || '就绪'
  statusbar.dataset.kind = kind || ''
}

function setLoading(text) {
  status.hidden = false
  status.textContent = text || '加载中…'
}

function clearLoading() {
  status.hidden = true
}

function dimText() {
  const L = allParams.length, W = allParams.width, H = allParams.height, D = allParams.hole_d
  if (!L || !W || !H) return '—'
  return D ? `${L} × ${W} × ${H} · ⌀${D} mm` : `${L} × ${W} × ${H} mm`
}

function fileIcon(node) {
  if (node.kind === 'dir') return '▸'
  if (/\.(step|stp)$/i.test(node.name)) return 'S'
  if (/\.glb$/i.test(node.name)) return 'G'
  if (node.name.endsWith('.step.py')) return 'Py'
  if (/\.(ir|brief)\.json$/i.test(node.name)) return '{}'
  return '·'
}

function renderTreeNodes(nodes, depth = 0) {
  return nodes.map((node) => {
    if (node.kind === 'dir') {
      const open = expandedDirs.has(node.path)
      return `<div class="tree-node">
        <div class="tree-row" style="padding-left:${6 + depth * 8}px">
          <button type="button" class="tree-toggle" data-dir="${node.path}" aria-label="展开">${open ? '▾' : '▸'}</button>
          <span class="tree-icon">📁</span>
          <span class="tree-label" data-kind="dir">${node.name}</span>
        </div>
        ${open ? `<div class="tree-children">${renderTreeNodes(node.children || [], depth + 1)}</div>` : ''}
      </div>`
    }
    const active = node.preview && node.stem === name ? ' data-active="true"' : ''
    const preview = node.preview ? ` data-stem="${node.stem}"` : ''
    return `<div class="tree-node">
      <button type="button" class="tree-row" style="padding-left:${24 + depth * 8}px"${active}${preview} data-path="${node.path}">
        <span class="tree-icon">${fileIcon(node)}</span>
        <span class="tree-label" data-kind="file">${node.name}</span>
      </button>
    </div>`
  }).join('')
}

function renderFileTree() {
  if (!fileTree.length) {
    fileTreeEl.innerHTML = '<div class="tree-empty">models/ 为空。生成零件后会出现在这里。</div>'
    return
  }
  fileTreeEl.innerHTML = renderTreeNodes(fileTree)
}

function syncChrome() {
  crumbName.textContent = name || '—'
  dims.textContent = dimText()
  document.getElementById('drawing-label').textContent = document.body.classList.contains('embed') ? '' : name
  document.title = 'SimpleCADforDSH · ' + (name || '—')
  if (partsSelect && partsSelect.value !== name) partsSelect.value = name
  renderFileTree()
}

async function fetchCatalog() {
  const res = await fetch(base + '/parts', { cache: 'no-store' })
  if (!res.ok) return { names: [], parts: [] }
  return normalizeCatalog(await res.json())
}

async function fetchTree() {
  const res = await fetch(base + '/tree', { cache: 'no-store' })
  if (!res.ok) return []
  const data = await res.json()
  return Array.isArray(data.tree) ? data.tree : []
}
function renderParamList() {
  paramList.closest('details').hidden=false
  paramList.innerHTML = dimensionRows(allParams).map(({ feature, label, value }) =>
    `<button type="button" class="param-row" data-active="${featureSel === feature}" data-feature="${feature}"><span class="param-label">${label}</span><span class="param-value">${value}</span></button>`
  ).join('')
}

function renderArtifacts() {
  // 产物只显示该零件实际存在的文件（优先 STEP B-rep，其次 GLB），隐藏源码/IR。
  const row = partsCatalog.find((item) => item.name === name)
  const stem = encodeURIComponent(name)
  if (row && row.hasStep) {
    artifactsEl.innerHTML = `<a href="${base}/models/${stem}.step" download>STEP · models/${esc(name)}.step</a>`
  } else if (row && row.hasGlb) {
    artifactsEl.innerHTML = `<a href="${base}/models/${stem}.glb" download>GLB · models/${esc(name)}.glb</a>`
  } else {
    artifactsEl.innerHTML = '<div class="info-empty">无产物。</div>'
  }
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

async function fetchJson(url) {
  try { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) return null; return await r.json() } catch { return null }
}

async function renderIssues() {
  const box = document.getElementById('issues')
  const badge = document.getElementById('issues-badge')
  if (!box) return
  const checkNames = { overall_dimension: '外形尺寸', single_body: '单一实体', body_count:'实体数量', watertight: '实体闭合' }
  const qa = await fetchJson(base + '/models/' + name + '.qa.json')
  const items = []
  let issues = 0
  if (qa && Array.isArray(qa.checks)) {
    for (const c of qa.checks) {
      const ok = !c || c.pass !== false
      if (!ok) issues += 1
      const got = c.got_mm ? (Array.isArray(c.got_mm) ? c.got_mm.join('×') : c.got_mm) : ''
      items.push(`<div class="issue-row" data-kind="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✕'} ${esc(checkNames[c.id] || c.id || c.kind || '检查')}${got ? ' · ' + esc(got) + ' mm' : ''}</div>`)
    }
  } else {
    items.push('<div class="info-empty">尚无检查记录。</div>')
  }
  // CAD vs reference-image similarity (advisory; never blocks geometry QA).
  const sim = await fetchJson(base + '/models/' + name + '.similarity.json')
  if (sim && sim.present) {
    const simOk = sim.pass !== false
    const frag = String(sim.note || '').indexOf('fragmented') !== -1
    const kind = frag ? 'warn' : (simOk ? 'ok' : 'bad')
    items.push(`<div class="issue-row" data-kind="${kind}">${simOk ? '✓' : '✕'} 图像相似度 · ${Number(sim.score).toFixed(2)} (${esc(sim.grade)} · ${esc(sim.best_view)} 视图)${frag ? ' · 参考图为工程图/多视图' : ''}</div>`)
  } else if (sim) {
    items.push('<div class="issue-row" data-kind="muted">— 图像相似度 · 未提供参考图</div>')
  }
  if (faceTopology && Array.isArray(faceTopology.faces) && faceTopology.faces.length) {
    items.push(`<div class="issue-row" data-kind="ok">✓ 逐面拓扑已生成（${faceTopology.faces.length} 个面可精确选中）</div>`)
  } else {
    items.push('<div class="issue-row" data-kind="warn">缺少 STEP 拓扑数据，曲面和边的选取精度有限。</div>')
  }
  document.querySelector('[data-panel=verify]').textContent = issues ? '检查 (' + issues + ')' : qa?.pass ? '检查 ✓' : '检查'
  box.innerHTML = items.join('')
  if (badge) {
    if (issues > 0) { badge.textContent = String(issues); badge.dataset.kind = 'warn' }
    else if (qa && qa.pass) { badge.textContent = '✓'; badge.dataset.kind = 'ok' }
    else { badge.textContent = ''; badge.dataset.kind = '' }
  }
}

function renderBodies() {
  const panel = document.getElementById('body-list')
  const bodies = availableBodies(featureModel)
  panel.hidden = !bodies.length
  if (panel.hidden) return
  panel.querySelector('summary').textContent = '实体 ('+(bodies.length+1)+')'
  const rows = document.getElementById('body-rows')
  rows.innerHTML = '<div class="body-row" data-body-reference="@main"><strong>主体</strong><span>基体</span></div>'
  for (const [id,label] of bodies) {
    const row = document.createElement('div')
    row.className = 'body-row'
    row.dataset.bodyReference=id
    row.innerHTML = '<button type="button">'+esc(label)+'</button><button type="button">移动</button><button type="button">布尔…</button>'
    row.firstElementChild.onclick = (event)=>{
      chooseReference({kind:'body',id},event)
      const feature=featureModel.find(f=>f.id===id.split(':')[0])
      if(feature)openFeatureForm(feature.type,feature)
    }
    row.children[1].onclick = ()=>openFeatureForm('move',null,{target:id})
    row.lastElementChild.onclick = ()=>openFeatureForm('boolean',null,{tool:id})
    rows.append(row)
  }
}

const featureIcons = {
  sketch:'M3 12l9-9 3 3-9 9H3zM10 5l3 3M2 3h5M2 6v3',
  pad:'M2 6l7-4 7 4-7 4zM2 6v7l7 4 7-4V6M9 10v7',
  move:'M1 9h16M9 1v16M4 6L1 9l3 3m10-6 3 3-3 3M6 4l3-3 3 3M6 14l3 3 3-3',
  fillet:'M2 16V9a7 7 0 0 1 7-7h7M5 16V9a4 4 0 0 1 4-4h7',
  chamfer:'M2 16V9l7-7h7M5 16v-6l5-5h6',
  mirror:'M9 1v16M2 4l4 4v6H2zM16 4l-4 4v6h4z',
  rotate:'M3 7a6 6 0 1 1 0 5M2 3v5h5',
  hole:'M16 9a7 7 0 1 1-14 0 7 7 0 1 1 14 0M12 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  boolean:'M2 2h9v9H2zM7 7h9v9H7z',
  linear:'M2 3h5v5H2zM11 3h5v5h-5zM2 11h5v5H2zM11 11h5v5h-5z'
}

async function renderTree() {
  renderBodies()
  const box = document.getElementById('tree')
  if (!box) return
  if (featureModel && featureModel.length) {
    document.querySelector('#feature-tree summary').textContent='特征树 ('+featureModel.length+')'
    const html = featureModel.map((feature) => {
        const active = activeFeature?.id === feature.id ? ' tree-active' : ''
        const label = feature.name || FEATURE_LABELS[feature.type] || feature.type
        const summary = featureSummary(feature)
        return `<button type="button" class="tree-item tree-leaf feature-leaf${active}" data-feature-id="${esc(feature.id)}" title="${esc(label+' · '+summary)}">`
          + `<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${featureIcons[feature.type]||featureIcons.pad}"/></svg>`
          + `<span class="feature-type">${esc(label)}</span><span class="feature-meta">${esc(summary)}</span></button>`
      }).join('')
    box.innerHTML = html
    return
  }
  document.querySelector('#feature-tree summary').textContent='几何拓扑'
  const ir = await fetchJson(base + '/models/' + name + '.ir.json')
  let html = ''
  const faces = (faceTopology && Array.isArray(faceTopology.faces) && faceTopology.faces.length) ? faceTopology.faces : []
  // cad-viewer-style entity tree: part name (root) -> its B-rep faces (#id · type),
  // clicking a face row selects + highlights that face.
  html += `<div class="tree-item tree-root">${esc(name || ir?.name || '零件')}${faces.length ? ` <span class="tree-count">${faces.length} 面</span>` : ''}</div>`
  if (faces.length) {
    html += faces.map((fc) => {
      const active = selected === fc.id ? ' tree-active' : ''
      return `<div class="tree-item tree-leaf${active}" data-face="${fc.id}">#${fc.id} · ${esc(fc.type)}</div>`
    }).join('')
  } else if (ir && (ir.features || []).length) {
    html += (ir.features || []).map((f) => `<div class="tree-item tree-leaf">${esc(f.text || f.id || 'feature')}</div>`).join('')
  } else {
    html += '<div class="info-empty">无面数据。</div>'
  }
  box.innerHTML = html
}

async function renderMetadata() {
  const box = document.getElementById('metadata')
  if (!box) return
  const ir = await fetchJson(base + '/models/' + name + '.ir.json')
  if (!ir) { box.innerHTML = '<div class="info-empty">暂无元数据。</div>'; return }
  const env = ir.envelope && ir.envelope.size_mm ? ir.envelope.size_mm.join(' × ') : '—'
  const step = (ir.trace && ir.trace.step) || '—'
  box.innerHTML =
    `<div class="info-row"><span>名称</span><span class="info-val">${esc(ir.name)}</span></div>`
    + `<div class="info-row"><span>尺寸</span><span class="info-val">${esc(env)} mm</span></div>`
    + `<div class="info-row"><span>单位</span><span class="info-val">${esc(ir.units || 'mm')}</span></div>`
    + `<div class="info-row"><span>来源</span><span class="info-val">${esc(step)}</span></div>`
    + (ir.intent ? `<div class="info-row"><span>意图</span><span class="info-val">${esc(ir.intent)}</span></div>` : '')
}

async function renderAdvice() {
  const box = document.getElementById('advice')
  if (!box) return
  const advice = await fetchJson(base + '/models/' + name + '.advice.json')
  if (!advice) { box.innerHTML = '<div class="info-empty">生成零件后自动生成 AI 建议。</div>'; return }
  const sug = Array.isArray(advice.suggestions) ? advice.suggestions : []
  if (!sug.length) { box.innerHTML = '<div class="info-empty">暂无建议。</div>'; return }
  const ok = String(advice.summary || '') === 'GEOMETRY OK'
  const head = `<div class="issue-row" data-kind="${ok ? 'ok' : 'warn'}">${ok ? '✓' : '⚠'} ${esc(advice.mode || 'AI')} 建议 · ${esc(advice.summary || '')}</div>`
  box.innerHTML = head + sug.map((s) => `<div class="advice-item">• ${esc(s)}</div>`).join('')
}

function featureLabel(feature) {
  return FEATURE_LABELS[feature?.type] || feature?.type || ''
}

function syncFeatureControls() {
  if (undoBtn) undoBtn.disabled = featureBusy || !canUndo
  if (redoBtn) redoBtn.disabled = featureBusy || !canRedo
  if (booleanMenuButton) booleanMenuButton.disabled = featureBusy || !hasFeatureModel
  if (featureBusy || !hasFeatureModel) closeBooleanMenu()
  if (featureToolsEl) {
    for (const button of featureToolsEl.querySelectorAll('[data-add-feature]')) {
      button.disabled = featureBusy || !hasFeatureModel
    }
  }
  postFeatureState()
}

function postFeatureState() {
  if (window.parent === window) return
  try {
    window.parent.postMessage({
      type: 'simplecad:feature-state', name,
      hasModel: hasFeatureModel,
      canUndo,
      canRedo,
      busy: featureBusy,
    }, location.origin)
  } catch {}
}

function closeBooleanMenu() {
  if (!booleanMenu || !booleanMenuButton) return
  booleanMenu.hidden = true
  booleanMenuButton.setAttribute('aria-expanded', 'false')
}

function toggleBooleanMenu() {
  if (!booleanMenu || !booleanMenuButton || booleanMenuButton.disabled) return
  const open = booleanMenu.hidden
  booleanMenu.hidden = !open
  booleanMenuButton.setAttribute('aria-expanded', String(open))
}

function showFeatureError(message) {
  if (!featureErrorEl) return
  featureErrorEl.hidden = !message
  featureErrorEl.textContent = message || ''
}

function featureFormState() {
  const state = activeFeature?.type === 'primitive' ? {shape: activeFeature.form.shape} : {}
  if(activeFeature?.form.profile_ref)Object.assign(state,{profile_ref:activeFeature.form.profile_ref})
  if(activeFeature?.form.sketched) Object.assign(state,activeFeature.form)
  if(activeFeature?.form.shape==='polygon')Object.assign(state,{shape:'polygon',vertices:activeFeature.form.vertices})
  if (!featureFormEl) return state
  for (const input of featureFormEl.querySelectorAll('[data-field]')) {
    const key = input.dataset.field
    if (input.type === 'checkbox') state[key] = input.checked
    else if (input.type === 'number') state[key] = input.value === '' ? '' : Number(input.dataset.raw ?? input.value)
    else state[key] = input.value
  }
  if (activeFeature && (activeFeature.type === 'fillet' || activeFeature.type === 'chamfer')) {
    state.edges = normalizeEdges(state.edges)
  }
  return state
}

let previewBody
function updateBodyPreview() {
  if (previewBody) {
    previewBody.removeFromParent()
    previewBody.traverse(obj=>{ obj.geometry.dispose(); obj.material.dispose() })
    previewBody = null
  }
  if (!scene || !activeFeature) return
  const {type,form} = activeFeature
  const modified = featureModel?.some(f=>f.params?.target===form.tool)
  const params = type==='body' ? form : type==='boolean' && form.tool && !modified
    ? featureModel?.find(f=>f.id===form.tool)?.params : null
  if (!params || params.profile_ref || params.sketched || Object.values(params).includes('')) return
  previewBody = bodyPreview(params)
  scene.add(previewBody)
}

function renderFeatureForm() {
  updateBodyPreview()
  if (!featureFormEl) return
  showFeatureError('')
  document.querySelector('[data-panel=design]').textContent=activeFeature?'任务':'模型'
  if (!activeFeature || !activeFeature.type) {
    featureFormEl.innerHTML = `<div class="info-empty">${hasFeatureModel ? '选择特征，或从上方新建特征。' : '该零件不是特征模型，无法编辑特征树。'}</div>`
    updateEdgeHighlight()
    return
  }
  const { type, id, form } = activeFeature
  let fields = FEATURE_FIELDS[type].filter(field => !field.when || field.when(form))
  fields = operandFields(featureModel,type,id,form,fields)
  const rows = fields.map((field) => {
    const value = form[field.key]
    const inputId = `feature-${field.key}`
    if (field.type === 'select') {
      const options = field.options.map(([val, label]) =>
        `<option value="${esc(val)}" ${String(value) === val ? 'selected' : ''}>${esc(label)}</option>`).join('')
      return `<label for="${inputId}">${esc(field.label)}<select id="${inputId}" data-field="${esc(field.key)}">${options}</select></label>`
    }
    if (field.type === 'checkbox') {
      return `<label class="feature-check"><input id="${inputId}" type="checkbox" data-field="${esc(field.key)}" ${value ? 'checked' : ''}>${esc(field.label)}</label>`
    }
    if (field.type === 'edges') {
      const list = Array.isArray(value) ? value : []
      return `<label for="${inputId}">${esc(field.label)}<input id="${inputId}" type="text" data-field="edges" value="${esc(list.join(', '))}" placeholder="点选边或输入编号"></label>`
        + '<small class="feature-hint">在三维视图中点选边加入列表</small>'
    }
    const raw = value == null ? '' : String(value)
    const shown = raw === '' ? '' : String(Number(Number(raw).toFixed(4)) || Number(raw))
    return `<label for="${inputId}">${esc(field.label)}<input id="${inputId}" type="number" step="any" required data-field="${esc(field.key)}" data-raw="${esc(raw)}" title="${esc(raw)}" value="${esc(shown)}"></label>`
  }).join('')
  const title = type === 'boolean' ? '布尔运算' : type === 'body' ? (id?'编辑实体':'添加实体')+' · mm' : `${id ? '编辑' : '新建'}${featureLabel(activeFeature)}`
  featureFormEl.innerHTML = `<form id="feature-editor" class="feature-form">`
    + `<div class="feature-form-title">${esc(title)}</div>`
    + (type==='body' ? `<label>名称<input id="body-name" type="text" maxlength="48" placeholder="自动命名" value="${esc(activeFeature.name)}"></label>` : '')
    + (activeFeature.pickStep ? '<small class="feature-hint">'+(activeFeature.pickStep==='target'?'点选目标实体':'点选工具实体')+'</small>' : '')
    + rows
    + `<div class="row feature-actions"><button type="submit" class="primary">${id ? '更新' : '添加'}</button>`
    + (id ? '<button type="button" class="ghost" data-feature-action="remove">删除</button>' : '')
    + '<button type="button" class="ghost" data-feature-action="cancel">取消</button></div></form>'
  updateEdgeHighlight()
}

function openFeatureForm(type, feature = null, defaults = {}) {
  if (featureBusy) return
  if (feature) {
    const form = formParams(feature.type, feature.params || {})
    if (type === 'boolean') form.tool ??= ''
    activeFeature = { type: feature.type, id: feature.id, name:feature.name, form }
    selectedEdges = new Set(Array.isArray(form.edges) ? form.edges : [])
  } else {
    const base = { ...defaultFeatureParams(type), ...defaults }
    if(type==='shell'){
      if(pickMode!=='face')setPickMode('face')
      if(selected!=null && (faceTopology?.faces?.[selected]?.body||'@main')===(base.target||'@main'))base.face=selected
    }
    if (selectedBody && ['move','rotate','scale','mirror','boolean','linear','polar','fillet','chamfer','shell'].includes(type) && !defaults.tool) {
      base.target ??= selectedBody==='@main' ? '' : selectedBody
    }
    if(type==='boolean' && !defaults.tool && availableBodies(featureModel).length){
      const preselected=selectedBody
      setPickMode('body')
      base.tool=''
      activeFeature={type,form:formParams(type,base),pickStep:preselected?'tool':'target'}
    }
    if(!activeFeature || activeFeature.type!==type || !activeFeature.pickStep)
      activeFeature = { type, form: formParams(type, base) }
    const useEdges = type === 'fillet' || type === 'chamfer'
    if (!useEdges || pickMode !== 'edge') selectedEdges.clear()
    if (useEdges) activeFeature.form.edges = [...selectedEdges]
  }
  if (edgePickMode() && pickMode !== 'edge') {
    const edges = new Set(selectedEdges)
    setPickMode('edge')
    selectedEdges = edges
  }
  hoverEdgeId = null
  showPanel('design')
  sheetEl.scrollTop=0
  featureFormEl.closest('details').open = true
  renderFeatureForm()
  featureFormEl.scrollIntoView({block:'nearest'})
  renderTree()
  setStatus(feature ? `编辑${featureLabel(feature)}` : `新建${FEATURE_LABELS[type] || type}`, '')
}

function edgePickMode() {
  return Boolean(activeFeature && (activeFeature.type === 'fillet' || activeFeature.type === 'chamfer'))
}

function updateEdgeHighlight() {
  if (!scene) return
  if (!edgeHighlight) {
    edgeHighlight = new THREE.Group()
    edgeHighlight.name = 'edge-highlight'
    scene.add(edgeHighlight)
  }
  for (const child of [...edgeHighlight.children]) {
    edgeHighlight.remove(child)
    child.geometry?.dispose?.()
    child.material?.dispose?.()
  }
  if (!modelRoot || !faceTopology || !Array.isArray(faceTopology.edges)) return
  modelRoot.updateMatrixWorld(true)
  for (const edge of faceTopology.edges) {
    const id = edge.id
    const isSelected = selectedEdges.has(id)
    const isHover = hoverEdgeId === id && !isSelected
    if (!isSelected && !isHover) continue
    const points = (edge.points || [])
      .map((point) => modelRoot.localToWorld(new THREE.Vector3(point[0], point[1], point[2])))
    if (points.length < 2) continue
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: isSelected ? 0xf59e0b : 0x60a5fa, depthTest: false, transparent: true, opacity: 0.95 }),
    )
    line.renderOrder = 999
    line.raycast = () => {}
    edgeHighlight.add(line)
  }
}

function projectPoint(point, rect) {
  if (!modelRoot || !camera) return null
  const vector = new THREE.Vector3(point[0], point[1], point[2])
  modelRoot.localToWorld(vector)
  vector.project(orthographic ? ortho : camera)
  if (vector.z > 1) return null
  return [rect.left + ((vector.x + 1) / 2) * rect.width, rect.top + ((1 - vector.y) / 2) * rect.height]
}

function pickEdgeAt(clientX, clientY) {
  if (!modelRoot || !camera || !renderer || !faceTopology || !Array.isArray(faceTopology.edges)) return null
  const rect = renderer.domElement.getBoundingClientRect()
  return nearestEdge(faceTopology.edges, (point) => projectPoint(point, rect), clientX, clientY, 12)
}

function toggleSelectedEdge(edgeId) {
  if(edgePickMode()){
    const edge=faceTopology.edges.find(e=>e.id===edgeId)
    const owner=activeFeature.form.target||'@main'
    if(edge?.body && edge.body!==owner){
      showFeatureError('请选择目标实体上的边，或先切换目标实体')
      return
    }
  }
  if (selectedEdges.has(edgeId)) selectedEdges.delete(edgeId)
  else selectedEdges.add(edgeId)
  if (edgePickMode()) activeFeature.form = { ...(activeFeature.form || {}), edges: [...selectedEdges].sort((a, b) => a - b) }
  if (edgePickMode()) renderFeatureForm()
  else updateEdgeHighlight()
  const edges = (faceTopology?.edges||[]).filter(e=>selectedEdges.has(e.id))
  const length = edges.reduce((sum,e)=>sum+e.length,0)
  const radius = edges.length===1 && edges[0].radius
  const size = radius ? '　R '+radius+'　Ø '+(radius*2)+' mm' : ''
  setStatus(edges.length ? `已选 ${edges.length} 条边　总长 ${length.toFixed(3)} mm${size}` : '未选边','')
}

async function postModel(path, body) {
  if(path.startsWith('/model/') && documentRevision!==undefined)body={...body,revision:documentRevision}
  const controller = new AbortController()
  featureAbort = controller
  const started = Date.now()
  const progress = () => setStatus(`正在处理特征… ${Math.round((Date.now() - started) / 1000)}s（按 Esc 取消）`, '')
  progress()
  const timer = setInterval(progress, 1000)
  try {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body),
    })
    const data = await res.json()
    if (!res.ok || data.ok === false) throw new Error(data.error || '操作失败')
    return data
  } finally {
    clearInterval(timer)
    if (featureAbort === controller) featureAbort = null
  }
}

async function refreshAfterModelChange(data) {
  if (data && data.updatedAt) lastStamp = Number(data.updatedAt) || lastStamp
  const token = ++loadingToken
  await loadParams(token)
  if (token !== loadingToken) return
  await loadGlb(token, undefined, true)
  if (token !== loadingToken) return
  renderFaceInfo()
  syncChrome()
}

async function submitFeatureForm() {
  if (!activeFeature || featureBusy) return
  if(activeFeature.pickStep){showFeatureError('请先完成目标和工具实体的点选');return}
  const form = featureFormState()
  const type = activeFeature.type
  const feature = { type, params: editorParams(type, form) }
  if(!activeFeature.id && ['fillet','chamfer'].includes(type)){
    const owner=form.target||'@main'
    const edges=normalizeEdges(form.edges).map(id=>faceTopology?.edges?.find(e=>e.id===id))
    if(edges.some(edge=>!edge||(edge.body||'@main')!==owner)){
      showFeatureError('所选边不属于目标实体，请重新选择');return
    }
    feature.params.edges=edges.map(edge=>edge.localIndex??edge.id)
  }
  if(!activeFeature.id && type==='shell'){
    const face=faceTopology?.faces?.find(f=>f.id===Number(form.face))
    if(!face||(face.body||'@main')!==(form.target||'@main')){
      showFeatureError('请选择目标实体上的开口面');return
    }
    feature.params.face=face.localIndex??face.id
  }
  if (type==='body') feature.name = activeFeature.name?.trim() || ''
  if (activeFeature.id) feature.id = activeFeature.id
  const action = activeFeature.id ? 'update' : 'add'
  featureBusy = true
  syncFeatureControls()
  showFeatureError('')
  let failure = ''
  try {
    const data = await postModel('/model/feature', { name, action, feature, feature_id: activeFeature.id })
    activeFeature = null
    selectedEdges.clear()
    hoverEdgeId = null
    await refreshAfterModelChange(data)
    setStatus(action === 'update' ? '特征已更新' : '特征已添加', 'ok')
  } catch (err) {
    if (err?.name === 'AbortError') setStatus('已取消特征操作', '')
    else { failure = err.message || String(err); setStatus(failure, 'error') }
  } finally {
    featureBusy = false
    syncFeatureControls()
    renderFeatureForm()
    if (failure) showFeatureError(failure)
    renderTree()
  }
}

async function removeActiveFeature() {
  if (!activeFeature?.id || featureBusy) return
  if (!confirm(`删除特征「${featureLabel(activeFeature)}」？可使用撤销恢复。`)) return
  featureBusy = true
  syncFeatureControls()
  let failure = ''
  try {
    const data = await postModel('/model/feature', { name, action: 'remove', feature_id: activeFeature.id })
    activeFeature = null
    selectedEdges.clear()
    hoverEdgeId = null
    await refreshAfterModelChange(data)
    setStatus('特征已删除', 'ok')
  } catch (err) {
    if (err?.name === 'AbortError') setStatus('已取消删除', '')
    else { failure = err.message || String(err); setStatus(failure, 'error') }
  } finally {
    featureBusy = false
    syncFeatureControls()
    renderFeatureForm()
    if (failure) showFeatureError(failure)
    renderTree()
  }
}

async function historyAction(action) {
  if (featureBusy || !hasFeatureModel) return
  if (action!=='recompute' && (action === 'undo' ? !canUndo : !canRedo)) return
  featureBusy = true
  syncFeatureControls()
  let failure = ''
  setStatus(action==='recompute'?'正在重新计算…':action === 'undo' ? '正在撤销…' : '正在重做…', '')
  try {
    const data = await postModel('/model/' + action, { name })
    activeFeature = null
    selectedEdges.clear()
    hoverEdgeId = null
    await refreshAfterModelChange(data)
    setStatus(action==='recompute'?'模型已重新计算':action === 'undo' ? '已撤销' : '已重做', 'ok')
  } catch (err) {
    if (err?.name === 'AbortError') setStatus('已取消操作', '')
    else { failure = err.message || String(err); setStatus(failure, 'error') }
  } finally {
    featureBusy = false
    syncFeatureControls()
    renderFeatureForm()
    if (failure) showFeatureError(failure)
    renderTree()
  }
}

async function resolveInitialPart() {
  const [catalog, latestRes] = await Promise.all([
    fetchCatalog(),
    fetch(base + '/latest', { cache: 'no-store' }),
  ])
  partsCatalog = normalizeCatalog(catalog).parts
  const names = normalizeCatalog(catalog).names
  const latest = latestRes.ok ? await latestRes.json() : {}
  if(query.get('blank')==='1') return {name:'',stamp:Number(latest.updatedAt)||0}
  const urlName = query.get('name') || ''
  if (urlName && names.includes(urlName)) {
    return { name: urlName, stamp: Number(latest.updatedAt) || 0 }
  }
  if (latest.name && names.includes(latest.name)) {
    return { name: latest.name, stamp: Number(latest.updatedAt) || 0 }
  }
  const ready = partsCatalog.filter((row) => row.hasGlb || row.hasScript || row.hasStep)
  const preferred = ready.find((row) => row.hasScript) || ready[0]
  if (preferred) return { name: preferred.name, stamp: 0 }
  return { name: urlName || names[0] || '', stamp: 0 }
}

function modelUrl(relPath) {
  return base + '/models/' + String(relPath || '').split('/').map(encodeURIComponent).join('/')
}

async function ensureGlb() {
  const row = partsCatalog.find((item) => item.name === name)
  const glbPath = row?.glbPath || `${name}.glb`
  const probe = await fetch(modelUrl(glbPath), { method: 'HEAD', cache: 'no-store' })
  // A viewable GLB is a few KB; a tiny file is a broken export. Only trust
  // it when it is large enough to hold a real mesh.
  if (probe.ok && Number(probe.headers.get('content-length') || 0) >= 1024) return glbPath
  if (!row || (!row.hasScript && !row.hasStep)) return null
  setLoading('正在从 STEP 生成预览…')
  const res = await fetch(base + '/ensure-glb?name=' + encodeURIComponent(name), { cache: 'no-store' })
  const data = res.ok ? await res.json() : {}
  if (data.ok !== false && data.artifacts && data.artifacts.glb) {
    return data.artifacts.glb.replace(/^models\//, '')
  }
  return null
}

function computeEnvelope() {
  const L = allParams.length || baseline.length
  const W = allParams.width || baseline.width
  const H = allParams.height || baseline.height
  const c = partCenter.clone()
  return {
    min: new THREE.Vector3(c.x - L / 2, c.y - W / 2, c.z - H / 2),
    max: new THREE.Vector3(c.x + L / 2, c.y + W / 2, c.z + H / 2),
    half: new THREE.Vector3(L / 2, W / 2, H / 2),
  }
}

function rebuildFaceClusters() {
  faceClusters = []
  triToFace = null
  meshTriangleOffset = null
  if (!modelRoot || !scene) return
  scene.updateMatrixWorld(true)
  envelope = computeEnvelope()
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3()
  const n = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3()
  const mid = new THREE.Vector3()
  const ranges = (faceTopology && Array.isArray(faceTopology.ranges) && faceTopology.ranges.length)
    ? faceTopology.ranges : null
  const meshes = []
  modelRoot.traverse((obj) => { if (obj.isMesh) meshes.push(obj) })
  const offsets = new Map()
  const triFaceArr = []
  const recs = []
  let triOffset = 0
  // Authoritative triangle->face map from the topology sidecar (cad-viewer style):
  // each triangle in the GLB belongs to the face whose [start,start+count) covers
  // it. This is correct regardless of how GLTFLoader groups the meshes. If no
  // sidecar, fall back to one face per mesh.
  const faceCount = ranges ? ranges.length : meshes.length
  for (let i = 0; i < faceCount; i += 1) recs.push({ id: i, normal: new THREE.Vector3(), area: 0, centroid: new THREE.Vector3(), count: 0, positions: [] })
  let rangeCursor = 0
  meshes.forEach((obj) => {
    const geom = obj.geometry
    const pos = geom.attributes.position
    if (!pos) return
    const index = geom.index
    const triCount = Math.floor((index ? index.count : pos.count) / 3)
    offsets.set(obj.uuid, triOffset)
    for (let t = 0; t < triCount; t += 1) {
      const g = triOffset + t
      let fid
      if (ranges) {
        while (rangeCursor < ranges.length && g >= ranges[rangeCursor].start + ranges[rangeCursor].count) rangeCursor += 1
        fid = rangeCursor < ranges.length ? ranges[rangeCursor].id : 0
      } else {
        fid = meshes.indexOf(obj)
      }
      const i = t * 3
      const ia = index ? index.getX(i) : i
      const ib = index ? index.getX(i + 1) : i + 1
      const ic = index ? index.getX(i + 2) : i + 2
      va.fromBufferAttribute(pos, ia).applyMatrix4(obj.matrixWorld)
      vb.fromBufferAttribute(pos, ib).applyMatrix4(obj.matrixWorld)
      vc.fromBufferAttribute(pos, ic).applyMatrix4(obj.matrixWorld)
      ab.subVectors(vb, va)
      ac.subVectors(vc, va)
      n.crossVectors(ab, ac).normalize()
      mid.addVectors(va, vb).add(vc).multiplyScalar(1 / 3)
      const rec = recs[fid] || recs[0]
      rec.area += triangleArea(va, vb, vc)
      rec.centroid.add(mid)
      rec.normal.add(n)
      rec.count += 1
      rec.positions.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z)
      triFaceArr[g] = fid
    }
    triOffset += triCount
  })
  meshTriangleOffset = offsets
  triToFace = Int32Array.from(triFaceArr)
  recs.forEach((rec) => {
    rec.normal = rec.normal.lengthSq() ? rec.normal.clone().normalize() : new THREE.Vector3(0, 0, 1)
    rec.centroid = rec.centroid.clone().divideScalar(Math.max(1, rec.count))
  })
  faceClusters = recs
  for (const rec of faceClusters) rec.geometry = faceGeometry(rec.id)
  rebuildFacePickGroup()
  applyDisplayState()
}

function removeMesh(meshRef) {
  if (meshRef) scene.remove(meshRef)
}

// cad-viewer-style dedicated face-pick surface: one invisible mesh per B-rep
// face (opacity 0), each carrying userData.faceId. Picking raycasts THIS group
// so it never depends on how GLTFLoader grouped the model's meshes.
function rebuildFacePickGroup() {
  if (!scene) return
  if (facePickGroup) {
    scene.remove(facePickGroup)
    for (const c of facePickGroup.children) c.geometry && c.geometry.dispose && c.geometry.dispose()
  }
  facePickGroup = new THREE.Group()
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })
  for (const rec of faceClusters) {
    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(rec.positions, 3))
    const m = new THREE.Mesh(geom, mat)
    m.userData.faceId = rec.id
    m.frustumCulled = false
    facePickGroup.add(m)
  }
  scene.add(facePickGroup)
}

function faceGeometry(faceId) {
  const rec = faceClusters[faceId]
  if (!rec) return null
  // Prefer the geometry cached in rebuildFaceClusters; fall back to building it.
  if (rec.geometry) return rec.geometry
  if (!rec.positions.length) return null
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(rec.positions.slice(), 3))
  geom.computeVertexNormals()
  rec.geometry = geom
  return geom
}

function showFace(meshRef, faceId, color, opacity) {
  if (meshRef) { scene.remove(meshRef); meshRef.material.dispose() }
  if (faceId === null || faceId === undefined) return null
  const geom = faceGeometry(faceId)
  if (!geom) return null
  const mesh = new THREE.Mesh(
    geom,
    new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthTest: true, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }),
  )
  mesh.raycast = () => {}
  scene.add(mesh)
  return mesh
}

function faceInfo(faceId) {
  const rec = faceClusters[faceId]
  if (!rec) return null
  const nrm = rec.normal
  const ax = Math.abs(nrm.x), ay = Math.abs(nrm.y), az = Math.abs(nrm.z)
  let axis = '斜'
  if (ax >= ay && ax >= az) axis = (nrm.x >= 0 ? '+X' : '-X')
  else if (ay >= ax && ay >= az) axis = (nrm.y >= 0 ? '+Y' : '-Y')
  else if (az >= ax && az >= ay) axis = (nrm.z >= 0 ? '+Z' : '-Z')
  return {
    id: faceId,
    area: rec.area,
    centroid: [rec.centroid.x, rec.centroid.y, rec.centroid.z],
    normal: [rec.normal.x, rec.normal.y, rec.normal.z],
    axis,
    count: rec.count,
  }
}

function renderFaceInfo() {
  const box = document.getElementById('face-info')
  if (!box) return
  box.closest('details').hidden = selected === null || !faceClusters[selected]
  if (selected === null || !faceClusters[selected]) {
    box.innerHTML = '<div class="info-empty">未选择</div>'
    return
  }
  const info = faceInfo(selected)
  const f = (v) => Number(v).toFixed(2)
  const topo = (faceTopology && faceTopology.faces && faceTopology.faces[selected]) ? faceTopology.faces[selected] : null
  const typeRow = topo
    ? '<div class="info-row"><span>类型</span><span class="info-val">' + esc(topo.type) + '</span></div>'
    : ''
  box.innerHTML =
    '<div class="info-row"><span>面 #' + info.id + '</span><span class="info-val">' + info.axis + '</span></div>'
    + typeRow
    + '<div class="info-row"><span>面积</span><span class="info-val">' + f(topo?.area ?? info.area) + ' mm²</span></div>'
    + '<details><summary>详细数据</summary>'
    + '<div class="info-row"><span>法向</span><span class="info-val">(' + (topo?.normal ?? info.normal).map(f).join(', ') + ')</span></div>'
    + '<div class="info-row"><span>质心</span><span class="info-val">(' + (topo?.centroid ?? info.centroid).map(f).join(', ') + ')</span></div>'
    + '<div class="info-row"><span>三角形</span><span class="info-val">' + info.count + '</span></div></details>'
}

function selectFace(faceId) {
  if (faceId === null || faceId === undefined || !faceClusters[faceId]) {
    clearSelect()
    return
  }
  selected = faceId
  highlight = showFace(highlight, faceId, 0x2563eb, 0.32)
  renderFaceInfo()
  renderTree()
  if(activeFeature?.type==='shell'){
    if((faceTopology?.faces?.[faceId]?.body||'@main')!==(activeFeature.form.target||'@main')){
      showFeatureError('请选择目标实体的开口面')
      return
    }
    activeFeature.form.face=faceId
    renderFeatureForm()
  }else if(!activeFeature) selectFaceFeatureLink(faceId)
  setStatus('已选中面 #' + faceId, 'ok')
}

// Field factory: one number input per editable param, so a single Edit card
// exposes every adjustable dimension (length/width/height/hole_d) at once.
// `featureSel` uses the FEATURES key ('length'/'width'/'height'/'hole') so it
// stays consistent with renderParamList; here we convert each PARAM_ORDER key
// to that same key for highlighting.
function featureKey(key) {
  return key === 'hole_d' ? 'hole' : key
}

function renderBatchFields(focus) {
  const rows = []
  for (const key of PARAM_ORDER) {
    const spec = FEATURES[featureKey(key)]
    if (!spec || allParams[spec.id] == null) continue
    const active = featureSel === featureKey(key) ? ' data-active="true"' : ''
    const shown = Number(allParams[spec.id])
    rows.push(`<div class="batch-row"${active} data-param="${featureKey(key)}">`
      + `<label>${PARAM_LABELS[key] || spec.title}</label>`
      + `<input aria-label="${spec.title} (mm)" form="form" required type="number" min="0.1" step="any" value="${shown}" data-param="${featureKey(key)}" />`
      + `</div>`)
  }
  batchFieldsEl.innerHTML = rows.join('')
  if (focus) {
    const el = batchFieldsEl.querySelector(`input[data-param="${focus}"]`)
    if (el) { el.focus(); el.select() }
  }
}

function selectParam(feature) {
  showPanel('design')
  featureSel = feature
  renderParamList()
  const spec = FEATURES[feature]
  const anyParam = PARAM_ORDER.some((key) => FEATURES[featureKey(key)] && allParams[FEATURES[featureKey(key)].id] != null)
  if (!anyParam) {
    inspectorEmpty.hidden = false
    paramList.hidden = true
    inspectorEdit.hidden = true
    inspectorEmpty.textContent = '此零件没有可编辑尺寸'
    return
  }
  inspectorEmpty.hidden = true
  paramList.hidden = true
  inspectorEdit.hidden = false
  const section = inspectorEdit.closest('details')
  if (section) section.open = true
  renderBatchFields(spec && allParams[spec.id] != null ? feature : null)
  if (section && matchMedia('(max-width: 510px)').matches) section.scrollIntoView({ block: 'start' })
  setStatus(spec ? '编辑 ' + spec.title : '编辑参数', '')
}

function clearSelect() {
  if (!inspectorEdit.hidden) {
    allParams = {...savedParams}
    updateModelScale()
    if (modelRoot) applyPreviewScale()
    syncChrome()
  }
  selected = null
  featureSel = null
  if (highlight) { scene.remove(highlight); highlight = null }
  if (hoverMesh) { scene.remove(hoverMesh); hoverMesh = null }
  inspectorEmpty.hidden = true
  paramList.hidden = false
  inspectorEdit.hidden = true
  renderParamList()
  renderFaceInfo()
  setStatus('就绪', '')
  renderTree()
}

function selectFaceFeatureLink(faceId) {
  const info = faceInfo(faceId)
  if (!info) return
  const map = { '+X': 'length', '-X': 'length', '+Y': 'width', '-Y': 'width', '+Z': 'height', '-Z': 'height' }
  const feature = map[info.axis]
  if (feature && FEATURES[feature]) selectParam(feature)
}

function buildEdgeLines() {
  for (const line of edgeLineSegments) {
    line.removeFromParent()
    line.geometry.dispose()
    line.material.dispose()
  }
  edgeLineSegments = []
  if (!modelRoot) return
  const segments = []
  for (const {points} of faceTopology?.edges || []) {
    for (let i=1;i<points.length;i++) segments.push(...points[i-1],...points[i])
  }
  if (segments.length && !faceTopology.edges.some(e=>e.type !== 'LINE' && e.points.length === 5)) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(segments,3))
    const lines = new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:wireColor}))
    lines.raycast = () => {}
    modelRoot.add(lines)
    edgeLineSegments.push(lines)
    return
  }
  // Edges are parented under their source mesh so they inherit the model's
  // transform (scale/rotate) — no need to rebuild them on a param live-preview.
  modelRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(obj.geometry, 30),
      new THREE.LineBasicMaterial({ color: wireColor, transparent: true, opacity: 0.8 }),
    )
    edges.visible = showEdges
    edges.raycast = () => {}
    obj.add(edges)
    edgeLineSegments.push(edges)
  })
}

function applyDisplayState() {
  modelRoot?.traverse(obj=>{
    if (obj.isMesh) obj.layers.set(showEdges ? 1 : 0)
  })
  for (const line of edgeLineSegments) {
    line.visible = showEdges || outlined
    line.material.color.set(outlined ? 0x272e36 : wireColor)
  }
  if (gridHelper) gridHelper.visible = showGrid
}

function syncDisplayToggles() {
  document.getElementById('render-style').value=showEdges?'wire':outlined?'edges':'solid'
  document.getElementById('toggle-grid').dataset.active=String(showGrid)

}

function toggleEdges(wire,withOutline=false) {
  outlined = withOutline
  showEdges = wire
  applyDisplayState()
  syncDisplayToggles()
}

function toggleGrid() {
  showGrid = !showGrid
  applyDisplayState()
  syncDisplayToggles()
}

function updateModelScale() {
  if (!modelRoot) return
  const sx = (allParams.length || baseline.length) / baseline.length
  const sy = (allParams.width || baseline.width) / baseline.width
  const sz = (allParams.height || baseline.height) / baseline.height
  modelRoot.scale.set(sx, sy, sz)
}

function applyPreviewScale() {
  updateModelScale()
  rebuildFaceClusters()
}

// Fired once per model load: apply the size scale, then rebuild the face
// clusters and (cheaply) the display state. Nothing else needs a full rebuild.
function syncModelAndClusters() {
  updateModelScale()
  rebuildFaceClusters()
}

function pickAt(clientX, clientY) {
  if (!camera || !facePickGroup || !facePickGroup.children.length) return null
  const rect = renderer.domElement.getBoundingClientRect()
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
  raycaster.setFromCamera(pointer, projectionCamera())
  const hits = raycaster.intersectObjects(facePickGroup.children, false)
  if (!hits.length) return null
  const fid = hits[0].object.userData.faceId
  return Number.isFinite(fid) ? fid : null
}

function pick(event) {
  return pickAt(event.clientX, event.clientY)
}

function alignGrid(object) {
  const box = new THREE.Box3().setFromObject(object)
  const size = box.getSize(new THREE.Vector3())
  const span = Math.max(size.x, size.y, size.z) * 2.5 || 100
  const center = box.getCenter(new THREE.Vector3())
  if (gridHelper) scene.remove(gridHelper)
  gridHelper = new THREE.GridHelper(span, Math.min(40, Math.max(10, Math.round(span / 10))), 0xc4c9d0, 0xdce0e5)
  gridHelper.position.set(center.x, box.min.y - 0.02, center.z)
  scene.add(gridHelper)
}

function fitCamera(object) {
  const box = new THREE.Box3().setFromObject(object)
  const size = box.getSize(new THREE.Vector3()).length()
  partCenter = box.getCenter(new THREE.Vector3())
  viewDistance = fitDistance(size, camera.fov, camera.aspect)
  controls.target.copy(partCenter)
  camera.position.copy(partCenter).add(new THREE.Vector3(viewDistance, viewDistance * 0.75, viewDistance))
  camera.near = Math.max(size / 200, 0.01)
  camera.far = size * 30
  camera.updateProjectionMatrix()
  alignGrid(object)
}

function resetView() {
  if (!modelRoot) return
  camera.up.set(0,1,0)
  fitCamera(modelRoot)
  const direction = new THREE.Vector3(1,1,1).normalize()
  camera.position.copy(partCenter).addScaledVector(direction,viewDistance)
  controls.update()
}

function ensureScene() {
  if (scene) return
  scene = new THREE.Scene()
  scene.background = null
  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000)
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setClearColor(0, 0)
  view.insertBefore(renderer.domElement, status)
  renderer.domElement.style.touchAction = 'none'
  renderer.domElement.style.userSelect = 'none'
  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.1
  controls.enableRotate = true
  controls.enablePan = true
  controls.enableZoom = true
  controls.rotateSpeed = 1
  controls.panSpeed = 1.35
  controls.zoomSpeed = 1
  if ('zoomToCursor' in controls) controls.zoomToCursor = true
  controls.minPolarAngle = 0
  controls.maxPolarAngle = Math.PI
  // FreeCAD-style rig: the key light rides with the camera (headlight), so the
  // side facing the user is always lit; a sky/ground fill keeps grazing faces
  // readable instead of black. Lights are camera children, hence the scene.add.
  scene.add(new THREE.HemisphereLight(look.sky, look.ground, 1.5))
  const headlight = new THREE.DirectionalLight(0xffffff, 2.4)
  headlight.position.set(0.35, 0.55, 1)
  headlight.target.position.set(0, 0, -1)
  camera.add(headlight, headlight.target)
  const fill = new THREE.DirectionalLight(0xdbe6f5, 0.55)
  fill.position.set(-0.6, -0.35, 0.8)
  fill.target.position.set(0, 0, -1)
  camera.add(fill, fill.target)
  scene.add(camera)
  function resize() {
    const w = view.clientWidth, h = view.clientHeight
    if (!w || !h) return
    const ratio = fitDistance(1, camera.fov, w / h) / fitDistance(1, camera.fov, camera.aspect)
    camera.aspect = w / h
    if (modelRoot) {
      viewDistance *= ratio
      camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target)
    }
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
  }
  resize()
  new ResizeObserver(resize).observe(view)
  renderer.domElement.addEventListener('pointerdown', (event) => {
    down.x = event.clientX
    down.y = event.clientY
    down.at = Date.now()
  })
  let hoverRaf = 0
  let lastHoverX = 0
  let lastHoverY = 0
  renderer.domElement.addEventListener('pointerleave',()=>{
    clearBodyHover()
    hoverMesh=showFace(hoverMesh,null)
  })
  renderer.domElement.addEventListener('pointermove', (event) => {
    lastHoverX = event.clientX
    lastHoverY = event.clientY
    if (hoverRaf) return
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0
      if (pickMode === 'vertex' || pickMode === 'distance') {
        if (!pinnedVertex) pickVertex(lastHoverX,lastHoverY)
        return
      }
      if (pickMode === 'edge') {
        hoverMesh = showFace(hoverMesh, null)
        const edgeId = pickEdgeAt(lastHoverX, lastHoverY)
        if (edgeId !== hoverEdgeId) {
          hoverEdgeId = edgeId
          updateEdgeHighlight()
        }
        renderer.domElement.style.cursor = (edgeId !== null) ? 'pointer' : ''
        return
      }
      if (hoverEdgeId !== null) {
        hoverEdgeId = null
        updateEdgeHighlight()
      }
      const fid = pickAt(lastHoverX, lastHoverY)
      if(pickMode==='body'){
        hoverMesh=showFace(hoverMesh,null)
        const key=fid===null?null:faceTopology?.faces?.[fid]?.body||'@main'
        if(view.dataset.hoverBody!==key){
          clearBodyHover()
          if(key&&key!==selectedBody){
            bodyHover=makeBodyOverlay(key,.16)
            view.dataset.hoverBody=key
          }
        }
        renderer.domElement.style.cursor=key?'pointer':''
        return
      }
      clearBodyHover()
      hoverMesh = showFace(hoverMesh, fid !== null && fid !== selected ? fid : null, 0x60a5fa, 0.16)
      renderer.domElement.style.cursor = (fid !== null) ? 'pointer' : ''
    })
  })
  renderer.domElement.addEventListener('contextmenu',event=>{
    event.preventDefault()
    if(Math.hypot(event.clientX-down.x,event.clientY-down.y)>5)return
    if(!referenceSelection.length){
      if(pickMode==='edge'){
        const id=pickEdgeAt(event.clientX,event.clientY)
        if(id!==null)chooseReference({kind:'edge',id})
      }else if(pickMode==='vertex'){
        const entry=vertexReference(faceTopology,pickVertex(event.clientX,event.clientY))
        if(entry)chooseReference(entry)
      }else{
        const id=pickAt(event.clientX,event.clientY)
        if(id!==null)chooseReference(pickMode==='body'?{kind:'body',id:faceTopology?.faces?.[id]?.body||'@main'}:{kind:'face',id})
      }
    }
    openReferenceMenu(event)
  })
  renderer.domElement.addEventListener('pointerup', (event) => {
    if(event.button!==0)return
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return
    if (Date.now() - down.at > 500) return
    if (pickMode === 'distance') {
      const point = pickVertex(event.clientX,event.clientY)
      if (point) measureVertex(point)
      return
    }
    if (pickMode === 'vertex') {
      const point = pickVertex(event.clientX,event.clientY)
      pinnedVertex = point
      chooseReference(vertexReference(faceTopology,point),event)
      if (point) {
        setStatus('顶点  ('+point.join(', ')+') mm','')
        if (activeFeature?.type === 'hole') {
          Object.assign(activeFeature.form,{x:point[0],y:point[1]})
          renderFeatureForm()
        }
      }
      return
    }
    if (pickMode === 'edge') {
      const edgeId = pickEdgeAt(event.clientX, event.clientY)
      if (edgeId !== null) {
        toggleSelectedEdge(edgeId)
        chooseReference({kind:'edge',id:edgeId},event)
      }else chooseReference(null,event)
      return
    }
    const fid = pick(event)
    if (pickMode === 'body') {
      clearSelect()
      const key = fid===null ? null : faceTopology?.faces?.[fid]?.body || '@main'
      chooseReference(key?{kind:'body',id:key}:null,event)
      if(key && activeFeature?.type==='boolean' && activeFeature.pickStep){
        const form=activeFeature.form
        if(activeFeature.pickStep==='target'){
          form.target=key==='@main'?'':key
          activeFeature.pickStep='tool'
        }else{
          const target=form.target||'@main'
          if(target===key){setStatus('工具与目标不能为同一实体','error');return}
          form.tool=key
          delete activeFeature.pickStep
        }
        showBody(key);renderFeatureForm()
        return
      }
      showBody(key)
      const label = key==='@main' ? '主体' : availableBodies(featureModel).find(([id])=>id===key)?.[1]
      setStatus(key ? '已选 '+(label||key) : '未选实体','')
      const target = featureFormEl.querySelector('[data-field="target"]')
      if (target && key) {
        const value = key==='@main' ? '' : key
        if ([...target.options].some(option=>option.value===value)) {
          target.value = value
          target.dispatchEvent(new Event('change',{bubbles:true}))
        }
      }
      return
    }
    chooseReference(fid===null?null:{kind:'face',id:fid},event)
    if (fid === null) { clearSelect(); return }
    selectFace(fid)
  })
  const updateNavigation = createNavigation(view,camera,controls,resetView)
  const worldAxes = createWorldAxes(view, THREE)
  function tick() {
    controls.update()
    renderer.render(scene, projectionCamera())
    updateNavigation()
    worldAxes.update(camera)
    requestAnimationFrame(tick)
  }
  tick()
}

async function loadGlb(token, glbPath, keepView = false) {
  ensureScene()
  if (highlight) { scene.remove(highlight); highlight = null }
  if (hoverMesh) { scene.remove(hoverMesh); hoverMesh = null }
  let gltf
  let path = glbPath || partsCatalog.find((item) => item.name === name)?.glbPath || `${name}.glb`
  try {
    gltf = await new GLTFLoader().loadAsync(modelUrl(path) + '?t=' + Date.now())
  } catch (err) {
    // A broken or absent GLB: ask the host to rebuild it, then retry once.
    const regenerated = await ensureGlb()
    if (token !== loadingToken || !regenerated) return false
    path = regenerated
    gltf = await new GLTFLoader().loadAsync(modelUrl(path) + '?t=' + Date.now())
  }
  if (token !== loadingToken) return false
  if (modelRoot) scene.remove(modelRoot)
  modelRoot = gltf.scene
  // Geometry-only GLBs (our preview exports) carry no material; give them the
  // matte CAD look instead of GLTFLoader's black metallic default. Explicit
  // materials on imported GLBs are kept as-is.
  const cadMat = new THREE.MeshStandardMaterial({ color: look.part, metalness: 0, roughness: 0.8 })
  modelRoot.traverse(obj => {
    if (!obj.isMesh) return
    if (!obj.geometry.attributes.normal) obj.geometry.computeVertexNormals()
    obj.material = Array.isArray(obj.material)
      ? obj.material.map(mat => isDefaultGlbMaterial(mat) ? cadMat : mat)
      : isDefaultGlbMaterial(obj.material) ? cadMat : obj.material
  })
  scene.add(modelRoot)
  if (!keepView) resetView()
  selected = null
  featureSel = null
  hoverEdgeId = null
  buildEdgeLines()
  applyDisplayState()
  syncModelAndClusters()
  syncDisplayToggles()
  updateEdgeHighlight()
  renderFaceInfo()
  return true
}

async function loadParams(token) {
  const row = partsCatalog.find(item => item.name === name)
  const [data, topology, modelInfo] = await Promise.all([
    row?.hasStep && !row.hasScript && !row.hasIr
      ? {} : fetchJson(base + '/params?name=' + encodeURIComponent(name)),
    fetchJson(modelUrl(name + '.topology.json')),
    fetchJson(base + '/model?name=' + encodeURIComponent(name)),
  ])
  if (token !== loadingToken) return
  showBody(null)
  faceTopology = topology
  renderProperties(topology?.facts)
  clearDistance()
  hasFeatureModel = Boolean(modelInfo?.editable ?? modelInfo?.hasModel)
  referenceSelection=[]
  renderReferenceSelection()
  referenceMenu?.remove()
  documentRevision=modelInfo?.revision
  featureModel = hasFeatureModel && Array.isArray(modelInfo.features) ? modelInfo.features : null
  canUndo = Boolean(modelInfo?.canUndo)
  canRedo = Boolean(modelInfo?.canRedo)
  allParams = data?.values || {}
  savedParams = {...allParams}
  if (allParams.length && allParams.width && allParams.height) {
    baseline = { length: allParams.length, width: allParams.width, height: allParams.height }
  }
  renderParamList()
  renderArtifacts()
  syncFeatureControls()
  renderFeatureForm()
  updateEdgeHighlight()
  syncChrome()
  await Promise.all([renderIssues(), renderTree(), renderMetadata(), renderAdvice()])
}

async function showPart(next, stamp) {
  if (!next || next === name && stamp === lastStamp && modelRoot) return
  // A regenerated GLB for the already-open part should not steal the view
  // the user just chose or reached with OrbitControls.
  const keepView = next === name && Boolean(modelRoot)
  const token = ++loadingToken
  name = next
  if (stamp) lastStamp = stamp
  const url = new URL(location.href)
  url.searchParams.set('name', name)
  history.replaceState(null, '', url)
  clearSelect()
  activeFeature = null
  setPickMode("face")
  featureModel = null
  hasFeatureModel = false
  canUndo = false
  canRedo = false
  syncFeatureControls()
  renderFeatureForm()
  syncChrome()
  setLoading('加载中…')
  setStatus(`打开 ${name}`, '')
  try {
    const glbPath = await ensureGlb()
    if (token !== loadingToken) return
    if (!glbPath) {
      setLoading('暂无可用预览。请在对话中重新生成或导出零件。')
      setStatus('预览不可用', 'error')
      return
    }
    await loadParams(token)
    if (token !== loadingToken) return
    await loadGlb(token, glbPath, keepView)
    if (token !== loadingToken) return
    clearLoading()
    setStatus(`已加载 ${name}`, 'ok')
  } catch (err) {
    if (token !== loadingToken) return
    setLoading(err.message || String(err))
    setStatus('加载失败', 'error')
  }
}

async function fillPartsSelect(names) {
  const list = names || []
  if (name && !list.includes(name)) list.unshift(name)
  const key = list.join('|')
  if (partsSelect.dataset.key === key) return
  partsSelect.dataset.key = key
  partsSelect.replaceChildren(...list.map(item => new Option(item, item)))
  partsSelect.value = name
}

async function pollLatest() {
  try {
    const [latestRes, catalog, tree] = await Promise.all([
      fetch(base + '/latest', { cache: 'no-store' }),
      fetchCatalog(),
      fetchTree(),
    ])
    const normalized = normalizeCatalog(catalog)
    partsCatalog = normalized.parts
    fileTree = tree
    await fillPartsSelect(normalized.names)
    renderFileTree()
    const latest = latestRes.ok ? await latestRes.json() : {}
    const stamp = Number(latest.updatedAt) || 0
    if (latest.name && stamp && stamp !== lastStamp && normalized.names.includes(latest.name)) {
      await showPart(latest.name, stamp)
    }
  } catch (err) {}
}

fileTreeEl.addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-dir]')
  if (toggle) {
    const dir = toggle.dataset.dir
    if (expandedDirs.has(dir)) expandedDirs.delete(dir)
    else expandedDirs.add(dir)
    renderFileTree()
    return
  }
  const file = event.target.closest('[data-stem]')
  if (!file) return
  showPart(file.dataset.stem, lastStamp)
})

paramList.addEventListener('click', (event) => {
  const row = event.target.closest('[data-feature]')
  if (!row) return
  selectParam(row.dataset.feature)
})

document.getElementById('quote-selection').addEventListener('click',()=>sendReference())
document.getElementById('sheet').addEventListener('contextmenu',event=>{
  const feature=event.target.closest('[data-feature-id]')
  const body=event.target.closest('[data-body-reference]')
  const face=event.target.closest('[data-face]')
  if(!feature&&!body&&!face)return
  const entry=feature?{kind:'feature',id:feature.dataset.featureId}:body?{kind:'body',id:body.dataset.bodyReference}:{kind:'face',id:Number(face.dataset.face)}
  if(!referenceSelection.some(e=>e.kind===entry.kind&&e.id===entry.id))chooseReference(entry,event)
  openReferenceMenu(event)
})
const treeBox = document.getElementById('tree')
if (treeBox) treeBox.addEventListener('click', (event) => {
  const featureRow = event.target.closest('[data-feature-id]')
  if (featureRow) {
    const feature = (featureModel || []).find((item) => item.id === featureRow.dataset.featureId)
    if (feature) {
      chooseReference({kind:'feature',id:feature.id},event)
      if (feature.type === 'base') {
        setStatus('基体来自原模型，可通过尺寸面板修改参数', '')
        return
      }
      openFeatureForm(feature.type, feature)
    }
    return
  }
  const row = event.target.closest('[data-face]')
  if (!row) return
  const fid = Number(row.dataset.face)
  if (Number.isFinite(fid)) {chooseReference({kind:'face',id:fid},event);selectFace(fid)}
})

let scaleTimer = 0
// Every number input in the batch card drives a cheap live-preview scale; the
// expensive face-cluster rebuild is deferred until the user pauses typing.
batchFieldsEl.addEventListener('input', (event) => {
  const input = event.target.closest('input[data-param]')
  if (!input) return
  const param = input.dataset.param
  const spec = FEATURES[param]
  if (!spec) return
  const next = Number(input.value)
  if (!Number.isFinite(next)) return
  allParams[spec.id] = next
  updateModelScale()
  if (scaleTimer) clearTimeout(scaleTimer)
  scaleTimer = setTimeout(applyPreviewScale, 200)
  syncChrome()
})

document.getElementById('render-style').addEventListener('change',event=>{
  const style=event.target.value
  toggleEdges(style==='wire',style==='edges')
})
const projectionToggle=document.getElementById('projection')
projectionToggle.addEventListener('click',()=>{
  orthographic=!orthographic
  projectionToggle.textContent=orthographic?'正交':'透视'
  projectionToggle.setAttribute('aria-pressed',String(orthographic))
  if(controls) controls.zoomToCursor=!orthographic
})
document.querySelectorAll('[data-pick]').forEach(btn=>btn.addEventListener('click',()=>{
  if (edgePickMode() && btn.dataset.pick !== 'edge') {
    activeFeature = null
    renderFeatureForm()
  }
  if (btn.dataset.pick !== pickMode || pickMode==='distance') setPickMode(btn.dataset.pick)
}))
const gridToggle = document.getElementById('toggle-grid')
if (gridToggle) gridToggle.addEventListener('click', toggleGrid)

if (featureToolsEl) {
  featureToolsEl.addEventListener('click', (event) => {
    const button = event.target.closest('[data-add-feature]')
    if (!button) return
    const type = button.dataset.addFeature
    const operation = button.dataset.booleanOperation
    closeBooleanMenu()
    openFeatureForm(type, null, operation ? { operation } : {})
  })
}
if (booleanMenuButton) {
  booleanMenuButton.addEventListener('click', (event) => {
    event.stopPropagation()
    toggleBooleanMenu()
  })
}
document.addEventListener('click', (event) => {
  if (!booleanMenu || booleanMenu.hidden) return
  if (event.target.closest('.toolbar-menu')) return
  closeBooleanMenu()
})
if (undoBtn) undoBtn.addEventListener('click', () => historyAction('undo'))
if (redoBtn) redoBtn.addEventListener('click', () => historyAction('redo'))
if (featureFormEl) {
  featureFormEl.addEventListener('change', (event) => {
    const field = event.target?.dataset?.field
    if (!field || !activeFeature) return
    const form = {...defaultFeatureParams(activeFeature.type),...featureFormState()}
    if (field==='target' && activeFeature.type==='boolean' &&
        (form.tool===form.target || (!form.target && form.tool==='@main'))) {
      form.tool = form.target ? '@main' : availableBodies(featureModel,activeFeature.id).at(-1)?.[0] || ''
    }
    activeFeature.form = form
    if (field==='target') showBody(form.target || '@main')
    selectedEdges = new Set(Array.isArray(activeFeature.form.edges) ? activeFeature.form.edges : [])
    if (event.target.tagName === 'SELECT' || event.target.type === 'checkbox') renderFeatureForm()
    else updateEdgeHighlight()
  })
  featureFormEl.addEventListener('focusin', ({target})=>{
    if (target.dataset.raw !== undefined) {
      target.value = target.dataset.raw
      target.select()
    }
  })
  featureFormEl.addEventListener('focusout', ({target})=>{
    if (target.type!=='number' || !target.value) return
    target.dataset.raw = target.title = target.value
    target.value = String(Number(Number(target.value).toFixed(4)) || Number(target.value))
  })
  featureFormEl.addEventListener('input', (event) => {
    if (event.target.type==='number') delete event.target.dataset.raw
    if (event.target.id==='body-name' && activeFeature) activeFeature.name = event.target.value
    if (!event.target?.dataset?.field || !activeFeature) return
    activeFeature.form = featureFormState()
    if (event.target.tagName !== 'SELECT') updateBodyPreview()
    if (event.target.dataset.field === 'edges') {
      selectedEdges = new Set(Array.isArray(activeFeature.form.edges) ? activeFeature.form.edges : [])
      updateEdgeHighlight()
    }
  })
  featureFormEl.addEventListener('click', (event) => {
    const action = event.target?.closest?.('[data-feature-action]')?.dataset.featureAction
    if (!action) return
    if (action === 'cancel') {
      activeFeature = null
      selectedEdges.clear()
      hoverEdgeId = null
      renderFeatureForm()
      renderTree()
      setStatus('就绪', '')
      return
    }
    if (action === 'remove') removeActiveFeature()
  })
  featureFormEl.addEventListener('submit', (event) => {
    event.preventDefault()
    submitFeatureForm()
  })
}
window.addEventListener('message', (event) => {
  if (event.origin !== location.origin) return
  const data = event.data
  if (!data || typeof data !== 'object') return
  if (data.type === 'simplecad:feature') {
    if (featureBusy) return
    if (!hasFeatureModel) {
      setStatus('该零件不是特征模型，无法编辑特征', 'error')
      return
    }
    const type = String(data.featureType || '')
    if (!FEATURE_LABELS[type]) return
    if (type === 'body') {
      openFeatureForm(type,null,{...data.dimensions,shape:data.operation})
      return
    }
    openFeatureForm(type, null, data.operation ? { operation: String(data.operation) } : {})
  } else if (data.type === 'simplecad:history') {
    historyAction(['redo','recompute'].includes(data.action)?data.action:'undo')
  }
})
window.addEventListener('keydown', (event) => {
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){
    event.preventDefault()
    window.parent.postMessage({type:'simplecad:save',as:event.shiftKey},location.origin)
    return
  }
  if (event.key === 'Escape' && !featureAbort && !activeFeature && pickMode !== 'face') {
    setPickMode('face')
    return
  }
  if (event.key === 'Escape' && booleanMenu && !booleanMenu.hidden) {
    closeBooleanMenu()
    return
  }
  if (event.key === 'Escape' && featureAbort) {
    featureAbort.abort()
    return
  }
  if(event.key==='Escape' && activeFeature){
    featureFormEl.querySelector('[data-feature-action="cancel"]')?.click()
    return
  }
  const tag = document.activeElement?.tagName
  if(!event.ctrlKey && !event.metaKey && !event.altKey && !['INPUT','TEXTAREA','SELECT'].includes(tag)){
    if(event.key.toLowerCase()==='f') resetView()
    if(event.key.toLowerCase()==='o') projectionToggle.click()
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
  const key = event.key.toLowerCase()
  if (key === 'z' && !event.shiftKey) {
    event.preventDefault()
    historyAction('undo')
  } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
    event.preventDefault()
    historyAction('redo')
  }
})

let applyAbort = null
let applyTimer = 0
document.getElementById('clear').addEventListener('click', () => {
  if (applyAbort) { applyAbort.abort(); return }
  clearSelect()
})
document.getElementById('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  // Read every editable field in the batch card into the params payload.
  let touched = false
  batchFieldsEl.querySelectorAll('input[data-param]').forEach((input) => {
    const param = input.dataset.param
    const spec = FEATURES[param]
    if (!spec) return
    const next = Number(input.value)
    if (!Number.isFinite(next)) return
    allParams[spec.id] = next
    touched = true
  })
  if (!touched || applyAbort) return
  applyBtn.disabled = true
  const controller = new AbortController()
  applyAbort = controller
  const started = Date.now()
  const progress = () => setStatus(`正在重建几何… ${Math.round((Date.now() - started) / 1000)}s（点「取消」中止）`, '')
  progress()
  applyTimer = setInterval(progress, 1000)
  try {
    const res = await fetch(base + '/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ name, params: allParams }),
    })
    const data = await res.json()
    if (!res.ok || data.ok === false) throw new Error(data.error || '重建失败')
    if (data.params && data.params.values) allParams = data.params.values
    savedParams = {...allParams}
    if (allParams.length && allParams.width && allParams.height) {
      baseline = { length: allParams.length, width: allParams.width, height: allParams.height }
    }
    const catalog = await fetchCatalog()
    partsCatalog = normalizeCatalog(catalog).parts
    fileTree = await fetchTree()
    await refreshAfterModelChange(data)
    renderParamList()
    renderBatchFields(featureSel && FEATURES[featureSel] && allParams[FEATURES[featureSel].id] != null ? featureSel : null)
    setStatus('参数已更新', 'ok')
  } catch (err) {
    if (err?.name === 'AbortError') {
      clearSelect()
      setStatus('已取消重建', '')
      return
    }
    setStatus(err.message || String(err), 'error')
  } finally {
    clearInterval(applyTimer)
    applyAbort = null
    applyBtn.disabled = false
  }
})

partsSelect.addEventListener('change', () => { showPart(partsSelect.value, lastStamp) })

const [initial, tree] = await Promise.all([resolveInitialPart(), fetchTree()])
fileTree = tree
for (const node of fileTree) {
  if (node.kind === 'dir') expandedDirs.add(node.path)
}
partsCatalog = partsCatalog.length ? partsCatalog : normalizeCatalog(await fetchCatalog()).parts
await fillPartsSelect(partsCatalog.map((row) => row.name))
lastStamp = initial.stamp || 0
renderFileTree()
if (initial.name) await showPart(initial.name, lastStamp)
else if(query.get('blank')==='1'){
  ensureScene()
  camera.position.set(100,100,100)
  controls.update()
  clearLoading()
  document.getElementById('tree').textContent='空白零件'
  document.getElementById('param-list').closest('details').hidden=true
  renderFaceInfo()
  setStatus('就绪','')
}else setLoading('暂无零件。在对话中描述零件和尺寸，生成后将在这里显示。')
setInterval(pollLatest, 2500)
