import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'

export function safeJoin(root, rel) {
  const target = normalize(join(root, rel))
  const base = normalize(root)
  if (target !== base && !target.startsWith(base + sep)) return null
  return existsSync(target) ? target : null
}

// Resolve a path for reading a workspace file: absolute paths are used as-is,
// relative paths anchor to the workspace root.
export function resolveBrowsePath(root, raw) {
  if (!raw) return normalize(root)
  const file = safeJoin(root, raw.startsWith(root + sep) ? raw.slice(root.length + 1) : raw)
  if (!file) throw Error('File must be inside the CAD workspace')
  return file
}

// Files the model tree may expose via delete/download. Matches the workspace
// 3D tree so right-click actions are limited to real CAD assets, not arbitrary
// workspace files.
export function isPreviewable3d(filePath) {
  const lower = String(filePath).toLowerCase()
  return lower.endsWith('.glb') || lower.endsWith('.step') || lower.endsWith('.stp') || lower.endsWith('.step.py')
}

export function stemFromFile(fileName) {
  if (fileName.endsWith('.sketch.json')) return fileName.slice(0,-12)
  if (fileName.endsWith('.step.py')) return fileName.slice(0, -'.step.py'.length)
  if (!/\.(?:ir\.json|brief\.json|glb|step|stp|stl)$/i.test(fileName)) return ''
  return fileName.replace(/\.(ir|brief)\.json$/i, '').replace(/\.(glb|step|stp|stl)$/i, '')
}

function scanModelFiles(modelsDir, relDir, byName) {
  if (!existsSync(modelsDir)) return
  for (const entry of readdirSync(modelsDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name.startsWith('__import_')) continue
    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (entry.name === '__pycache__' || entry.name === '_pycache_' || entry.name.startsWith('__')) continue
      scanModelFiles(join(modelsDir, entry.name), relPath, byName)
      continue
    }
    const stem = stemFromFile(entry.name)
    if (!stem) continue
    const row = byName.get(stem) || {
      name: stem,
      hasScript: false,
      hasStep: false,
      hasGlb: false,
      hasIr: false,
    }
    if (entry.name.endsWith('.step.py')) row.hasScript = true
    if (/\.(step|stp)$/i.test(entry.name)) row.hasStep = true
    if (/\.glb$/i.test(entry.name)) {
      row.hasGlb = true
      row.glbPath = relPath
    }
    if (entry.name.endsWith('.ir.json')) row.hasIr = true
    byName.set(stem, row)
  }
}

export function listParts(modelsDir) {
  if (!existsSync(modelsDir)) return { names: [], parts: [] }
  const byName = new Map()
  scanModelFiles(modelsDir, '', byName)
  const parts = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
  return { names: parts.map((p) => p.name), parts }
}

// Workspace subdirectories to skip when auto-scanning for 3D parts: reference
// projects, dependency/vendor trees, and build caches. A part under one of
// these is not a user CAD model.
const WORKSPACE_SKIP_DIRS = new Set([
  'node_modules', '.git', '.cursor', '.dsh',
  '__pycache__', '_pycache_', '__cadgen__', '_cadgen_', 'vendor', 'benchmark',
  'scripts', 'website', 'deepseek-harness', 'text-to-cad', 'Multi-Agent-CAD', 'cad-viewer',
])

// Auto-discover the workspace's 3D files (STEP/STP/GLB) as a nested folder tree.
// Each part's STEP and GLB appear as separate rows so the step is visible; only
// temp/cache files (leading "__") and non-3D files are omitted.
export function buildWorkspace3dTree(root) {
  const items = []
  const walk = (dir, relDir) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (WORKSPACE_SKIP_DIRS.has(entry.name)) continue
        walk(join(dir, entry.name), rel)
      } else {
        const ext = extname(entry.name).toLowerCase()
        if (ext !== '.glb' && ext !== '.step' && ext !== '.stp' && !entry.name.endsWith('.sketch.json')) continue
        if (/^__/.test(entry.name)) continue
        const stem = stemFromFile(entry.name)
        if (!stem) continue
        items.push({ name: entry.name, rel, abs: join(dir, entry.name), stem, ext })
      }
    }
  }
  walk(root, '')

  const dirs = new Map([['', { kind: 'dir', name: '', path: '', children: [] }]])
  for (const item of items.sort((a, b) => a.rel.localeCompare(b.rel))) {
    const dirPart = item.rel.includes('/') ? item.rel.slice(0, item.rel.lastIndexOf('/')) : ''
    let cur = dirs.get('')
    let curPath = ''
    for (const seg of (dirPart ? dirPart.split('/') : [])) {
      curPath = curPath ? `${curPath}/${seg}` : seg
      let node = dirs.get(curPath)
      if (!node) {
        node = { kind: 'dir', name: seg, path: curPath, children: [] }
        dirs.set(curPath, node)
        cur.children.push(node)
      }
      cur = node
    }
    let metadata={}
    try{metadata=JSON.parse(readFileSync(join(root,dirPart,item.stem+'.catalog.json'),'utf8'))}catch{}
    cur.children.push({ kind: 'file', name: item.name, path: item.rel, rel: item.rel, abs: item.abs, stem: item.stem, ext: item.ext, preview: true,
      ...(metadata.original_name?{displayName:metadata.original_name.replace(/\.(step|stp)$/i,''),category:metadata.category_zh}: {}) })
  }
  const sortNodes = (nodes) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const n of nodes) if (n.kind === 'dir') sortNodes(n.children)
  }
  sortNodes(dirs.get('').children)
  return dirs.get('').children
}
