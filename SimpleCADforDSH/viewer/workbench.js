import { createNavigation } from './navigation.js'
import { createWorldAxes } from './world-axes.js'
import { CAD_LOOK, isDefaultGlbMaterial } from './appearance.js'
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
let showGrid = false
let envelope = null
let faceTopology = null
let facePickGroup = null
let camera, controls, renderer, scene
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
  document.getElementById('drawing-label').textContent = [name, dimText()].filter(t => t && t !== '—').join('   /   ')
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
  const checkNames = { overall_dimension: '外形尺寸', single_body: '单一实体', watertight: '实体闭合' }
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

async function renderTree() {
  const box = document.getElementById('tree')
  if (!box) return
  let html = ''
  const faces = (faceTopology && Array.isArray(faceTopology.faces) && faceTopology.faces.length) ? faceTopology.faces : []
  const ir = await fetchJson(base + '/models/' + name + '.ir.json')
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

async function resolveInitialPart() {
  const [catalog, latestRes] = await Promise.all([
    fetchCatalog(),
    fetch(base + '/latest', { cache: 'no-store' }),
  ])
  partsCatalog = normalizeCatalog(catalog).parts
  const names = normalizeCatalog(catalog).names
  const latest = latestRes.ok ? await latestRes.json() : {}
  const urlName = query.get('name') || ''
  if (urlName && names.includes(urlName)) {
    return { name: urlName, stamp: Number(latest.updatedAt) || 0 }
  }
  if (latest.name && names.includes(latest.name)) {
    return { name: latest.name, stamp: Number(latest.updatedAt) || 0 }
  }
  for (let i = names.length - 1; i >= 0; i -= 1) {
    const row = partsCatalog.find((item) => item.name === names[i])
    if (row && (row.hasGlb || row.hasScript || row.hasStep)) {
      return { name: names[i], stamp: 0 }
    }
  }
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
  if (meshRef) scene.remove(meshRef)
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
    + '<div class="info-row"><span>面积</span><span class="info-val">' + f(info.area) + ' mm²</span></div>'
    + '<details><summary>详细数据</summary>'
    + '<div class="info-row"><span>法向</span><span class="info-val">(' + info.normal.map(f).join(', ') + ')</span></div>'
    + '<div class="info-row"><span>质心</span><span class="info-val">(' + info.centroid.map(f).join(', ') + ')</span></div>'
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
  selectFaceFeatureLink(faceId)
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
  for (const line of edgeLineSegments) { if (line.parent) line.parent.remove(line) }
  edgeLineSegments = []
  if (!modelRoot) return
  // Edges are parented under their source mesh so they inherit the model's
  // transform (scale/rotate) — no need to rebuild them on a param live-preview.
  modelRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(obj.geometry, 30),
      new THREE.LineBasicMaterial({ color: look.edge, transparent: true, opacity: 0.8 }),
    )
    edges.visible = showEdges
    edges.raycast = () => {}
    obj.add(edges)
    edgeLineSegments.push(edges)
  })
}

function applyDisplayState() {
  for (const line of edgeLineSegments) line.visible = showEdges
  if (gridHelper) gridHelper.visible = showGrid
}

function syncDisplayToggles() {
  const edgeBtn = document.getElementById('toggle-edges')
  const gridBtn = document.getElementById('toggle-grid')
  if (edgeBtn) {
    edgeBtn.dataset.active = String(showEdges)
    const val = edgeBtn.querySelector('.param-value')
    if (val) val.textContent = showEdges ? '开' : '关'
  }
  if (gridBtn) {
    gridBtn.dataset.active = String(showGrid)
    const val = gridBtn.querySelector('.param-value')
    if (val) val.textContent = showGrid ? '开' : '关'
  }
}

function toggleEdges() {
  showEdges = !showEdges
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
  raycaster.setFromCamera(pointer, camera)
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
  scene.background = new THREE.Color((darkTheme ? 0x171717 : 0xf5f5f5))
  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000)
  renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setClearColor((darkTheme ? 0x171717 : 0xf5f5f5), 1)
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
  renderer.domElement.addEventListener('pointermove', (event) => {
    lastHoverX = event.clientX
    lastHoverY = event.clientY
    if (hoverRaf) return
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0
      const fid = pickAt(lastHoverX, lastHoverY)
      hoverMesh = showFace(hoverMesh, fid !== null && fid !== selected ? fid : null, 0x60a5fa, 0.16)
      renderer.domElement.style.cursor = (fid !== null) ? 'pointer' : ''
    })
  })
  renderer.domElement.addEventListener('pointerup', (event) => {
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return
    if (Date.now() - down.at > 500) return
    const fid = pick(event)
    if (fid === null) { clearSelect(); return }
    selectFace(fid)
  })
  const updateNavigation = createNavigation(view,camera,controls,resetView)
  const worldAxes = createWorldAxes(view, THREE)
  function tick() {
    controls.update()
    renderer.render(scene, camera)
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
  buildEdgeLines()
  syncModelAndClusters()
  syncDisplayToggles()
  renderFaceInfo()
  return true
}

async function loadParams(token) {
  const row = partsCatalog.find(item => item.name === name)
  const [data, topology] = await Promise.all([
    row?.hasStep && !row.hasScript && !row.hasIr
      ? {} : fetchJson(base + '/params?name=' + encodeURIComponent(name)),
    fetchJson(modelUrl(name + '.topology.json')),
  ])
  if (token !== loadingToken) return
  faceTopology = topology
  allParams = data?.values || {}
  savedParams = {...allParams}
  if (allParams.length && allParams.width && allParams.height) {
    baseline = { length: allParams.length, width: allParams.width, height: allParams.height }
  }
  renderParamList()
  renderArtifacts()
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
    partsCatalog = normalizeCatalog(catalog).parts
    fileTree = tree
    await fillPartsSelect(normalizeCatalog(catalog).names)
    renderFileTree()
    const latest = latestRes.ok ? await latestRes.json() : {}
    const stamp = Number(latest.updatedAt) || 0
    if (latest.name && stamp && stamp !== lastStamp) {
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

const treeBox = document.getElementById('tree')
if (treeBox) treeBox.addEventListener('click', (event) => {
  const row = event.target.closest('[data-face]')
  if (!row) return
  const fid = Number(row.dataset.face)
  if (Number.isFinite(fid)) selectFace(fid)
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

const edgeToggle = document.getElementById('toggle-edges')
if (edgeToggle) edgeToggle.addEventListener('click', toggleEdges)
const gridToggle = document.getElementById('toggle-grid')
if (gridToggle) gridToggle.addEventListener('click', toggleGrid)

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
    lastStamp = Number(data.updatedAt) || lastStamp
    if (data.params && data.params.values) allParams = data.params.values
    savedParams = {...allParams}
    if (allParams.length && allParams.width && allParams.height) {
      baseline = { length: allParams.length, width: allParams.width, height: allParams.height }
    }
    const catalog = await fetchCatalog()
    partsCatalog = normalizeCatalog(catalog).parts
    fileTree = await fetchTree()
    await loadGlb(++loadingToken, undefined, true)
    renderParamList()
    renderBatchFields(featureSel && FEATURES[featureSel] && allParams[FEATURES[featureSel].id] != null ? featureSel : null)
    renderFaceInfo()
    syncChrome()
    await Promise.all([renderIssues(), renderTree(), renderMetadata(), renderAdvice()])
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
else setLoading('暂无零件。在对话中描述零件和尺寸，生成后将在这里显示。')
setInterval(pollLatest, 2500)
