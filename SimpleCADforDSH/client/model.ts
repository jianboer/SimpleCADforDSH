export const labels: Record<string,string> = {
  design:'草图拉伸', brief:'设计规格', gen:'生成零件', inspect:'几何检查', qa:'质量检查', measure:'尺寸测量',
  export:'导出文件', preview:'打开模型', params:'读取尺寸', apply:'重建模型',
  snapshot:'生成视图', similarity:'比对参考图', advice:'设计建议', img2cad:'图片建模',
  feature:'编辑特征', undo:'撤销操作', redo:'重做操作'
}
export type Block = {
  kind?: string, isError?: boolean, argsRaw?: string, call?: { argsRaw?: string },
  content?: {type: string, text?: string}[]
}
function json(value?: string) {
  try { return JSON.parse(value || '{}') ?? {} } catch { return {} }
}
export function parseResult(tool: string, block?: Block) {
  const key = tool.replace(/^simplecadfordsh_/, '')
  const data = json(block?.content?.filter(c => c.type === 'text').map(c => c.text).join('\n'))
  const args = json(block?.call?.argsRaw || block?.argsRaw)
  const name = String(data.name || args.name || '')
  const state = !block?.kind ? 'running' : block.isError || data.ok === false ? 'error' : 'done'
  return {
    name, state, title: labels[key] || key,
    open: state === 'done' && ['design','gen','img2cad','apply','preview','feature','undo','redo'].includes(key) ? name : '',
    size: Array.isArray(data.facts?.size_mm) ? data.facts.size_mm.join(' × ') + ' mm' : '',
    pass: data.qa?.pass, error: String(data.error || '')
  }
}
export type Asset = {kind:'file', path:string, stem:string, name:string,displayName?:string,category?:string}
type Entry = Asset | {kind:'dir', children:Entry[]}
export function groupAssets(entries: Entry[]) {
  const rows = new Map<string, {id:string, name:string, folder:string, files:Asset[],displayName?:string,category?:string}>()
  function visit(entry: Entry) {
    if (entry.kind === 'dir') return entry.children.forEach(visit)
    const folder = entry.path.slice(0, entry.path.lastIndexOf('/') + 1)
    const id = folder + entry.stem
    const row = rows.get(id) ?? {id, name:entry.stem, folder, files:[] as Asset[]}
    row.files.push(entry)
    if(entry.displayName)row.displayName=entry.displayName
    if(entry.category)row.category=entry.category
    rows.set(id, row)
  }
  entries.forEach(visit)
  return [...rows.values()]
}
export function clampWidth(width:number, available:number, sidebar=0) {
  const room = available - sidebar
  if (room < 700) return available
  const chat = Math.min(410, Math.max(320, room * 0.36))
  return Math.min(room - Math.round(chat), Math.max(380, width))
}
