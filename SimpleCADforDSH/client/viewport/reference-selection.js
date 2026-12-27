export function updateReferenceSelection(current,entry,additive=false){
  if(!entry)return additive?current:[]
  const key=e=>e.kind+':'+e.id
  if(!additive)return [entry]
  const exists=current.some(e=>key(e)===key(entry))
  return exists?current.filter(e=>key(e)!==key(entry)):[...current,entry].slice(-100)
}
export function vertexReference(topology,point){
  if(!point)return null
  const v=(topology?.vertices||[]).find(v=>v.point.every((x,i)=>Math.abs(x-point[i])<1e-7))
  return v?{kind:'vertex',id:v.id}:null
}

