import {mkdirSync} from 'node:fs'
import {join,basename} from 'node:path'

export function artifactOwner(file){
  if(typeof file!=='string'||basename(file)!==file)return null
  const base=/^\.(.+)\.base\.step$/.exec(file)
  const match=base||/^(.+)\.(?:step\.py|sketch\.json|model\.json|history\.json|topology\.json|qa\.json|ir\.json|brief\.json|similarity\.json|advice\.json|view_(?:iso|front|right|top)\.png|ref\.(?:png|jpg|jpeg|webp)|step|stp|stl|glb)$/.exec(file)
  return match&&/^[\p{L}\p{N}_-]{1,64}$/u.test(match[1])?match[1]:null
}
export function modelFile(root,file){
  const owner=artifactOwner(file)
  if(!owner)return join(root,file)
  const folder=join(root,owner)
  mkdirSync(folder,{recursive:true})
  return join(folder,file)
}
