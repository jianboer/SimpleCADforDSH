import { groupAssets, type Asset } from '../../shared/assets.ts'
import { cadBase as base } from '../../shared/commands.ts'
export { base }
export const download = (file:Asset) => base + '/download?path=' + encodeURIComponent(file.path)
export async function request(path:string, init?: RequestInit) {
  const response = await fetch(base + path, {cache:'no-store', ...init})
  const result = await response.json()
  if (!response.ok || result.ok === false) throw Error(result.error || '操作失败')
  return result
}
export async function list() {
  return groupAssets((await request('/tree')).tree)
}
export function remove(file:Asset) {
  return request('/delete?path=' + encodeURIComponent(file.path), {method:'POST'})
}
export async function upload(file:File, overwrite=false) {
  const name = file.name.replace(/\.(glb|step|stp)$/i,'').trim()
  if (!name || name === file.name || /[\\/]/.test(name)) throw Error('请选择 STEP、STP 或 GLB 文件')
  const kind = /\.glb$/i.test(file.name) ? 'glb' : 'step'
  const query = new URLSearchParams({name,kind,...(overwrite ? {overwrite:'1'} : {})})
  await request('/import?' + query, {method:'POST', body:file})
  return name
}

export function removeModel(name:string) {
  return request('/delete-model?name='+encodeURIComponent(name), {
    method:'POST', headers:{'Content-Type':'application/json'}
  })
}
