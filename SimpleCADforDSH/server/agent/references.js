import {artifactPath} from '../services/model-paths.js'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,readFileSync,statSync} from 'node:fs'
import {join} from 'node:path'

const label={face:'面',edge:'边',vertex:'顶点',body:'实体',feature:'特征',sketch:'草图图元',document:'文档'}
const validName=name=>typeof name==='string'&&/^[\p{L}\p{N}_-]{1,64}$/u.test(name)
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const stamp=file=>{if(!existsSync(file))return '-';const stat=statSync(file,{bigint:true});return stat.mtimeNs+':'+stat.size}
export function referenceRevision(dir,name,sketch=false){
  return sketch?stamp(artifactPath(dir,name+'.sketch.json')):
    ['.model.json','.step.py','.step','.glb','.topology.json'].map(ext=>stamp(artifactPath(dir,name+ext))).join('|')
}
function fingerprint(dir,name,sketch){
  const hash=createHash('sha256')
  for(const ext of sketch?['.sketch.json']:['.model.json','.step.py','.step','.glb','.topology.json']){
    hash.update(ext)
    const file=artifactPath(dir,name+ext)
    hash.update(existsSync(file)?readFileSync(file):'<missing>')
  }
  return hash.digest('hex')
}
function selections(value){
  if(!Array.isArray(value)||!value.length||value.length>100)throw Error('请选择 1–100 个对象')
  return [...new Map(value.map(s=>{
    if(!s||!label[s.kind])throw Error('引用对象类型无效')
    const id=s.id
    if(!['body','feature','document'].includes(s.kind)&&(!Number.isInteger(id)||id<0))throw Error('引用对象编号无效')
    if(['body','feature'].includes(s.kind)&&(typeof id!=='string'||id.length>128))throw Error('引用对象编号无效')
    return [s.kind+':'+id,{kind:s.kind,id}]
  })).values()]
}
function cleanSketch(items){
  const types=['point','line','polyline','rectangle','circle','ellipse','arc','spline']
  if(!Array.isArray(items)||items.length>10000)throw Error('草图数据无效')
  let count=0
  return items.map(item=>{
    if(!item||!types.includes(item.tool)||!Array.isArray(item.points)||!item.points.length)throw Error('草图图元无效')
    count+=item.points.length
    if(count>50000)throw Error('草图引用过大')
    const points=item.points.map(p=>{
      if(!Array.isArray(p)||p.length!==2||p.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>10000))throw Error('草图坐标无效')
      return [...p]
    })
    const result={tool:item.tool,points}
    if(item.corner){
      if(!['fillet','chamfer'].includes(item.corner.mode)||!Number.isFinite(item.corner.size)||item.corner.size<=0)throw Error('草图圆角参数无效')
      result.corner={mode:item.corner.mode,size:item.corner.size}
    }
    if(item.links)result.links=item.links // reference data only, never executed by this service
    return result
  })
}
export function createReference(paths,payload){
  const {modelsDir}=paths
  if(typeof payload.sessionId!=='string'||!payload.sessionId||payload.sessionId.length>256)throw Error('请先打开 DSH 对话')
  const selected=selections(payload.selection)
  const name=payload.name,source=payload.source==='sketch'?'sketch':'model'
  let revision,entities,snapshotOnly=false
  if(source==='model'){
    if(!validName(name))throw Error('请先打开模型')
    revision=referenceRevision(modelsDir,name)
    if(revision==='-|-|-|-|-')throw Error('模型已不存在')
    if(payload.revision!==revision)throw Error('模型已改变，请重新选择对象后引用')
    const topo=existsSync(artifactPath(modelsDir,name+'.topology.json'))?read(artifactPath(modelsDir,name+'.topology.json')):{}
    const model=existsSync(artifactPath(modelsDir,name+'.model.json'))?read(artifactPath(modelsDir,name+'.model.json')):{features:[]}
    entities=selected.map(s=>{
      let geometry
      if(s.kind==='document')geometry={facts:topo.facts,features:model.features}
      else if(s.kind==='feature')geometry=model.features.find(f=>f.id===s.id)
      else if(s.kind==='body'){
        const faces=(topo.faces||[]).filter(f=>(f.body||'@main')===s.id)
        if(faces.length)geometry={id:s.id,faceCount:faces.length,faces:faces.map(f=>({id:f.id,type:f.type,area:f.area,normal:f.normal,centroid:f.centroid}))}
      }else{
        const key={face:'faces',edge:'edges',vertex:'vertices'}[s.kind]
        geometry=key&&(topo[key]||[]).find(x=>x.id===s.id)
      }
      if(!geometry)throw Error('对象已失效或缺少拓扑数据，请重新计算模型后选择')
      return {...s,label:(model.features.find(f=>f.id===s.id)?.name||label[s.kind])+' #'+s.id,geometry}
    })
  }else{
    const items=cleanSketch(payload.items)
    const file=validName(name)?artifactPath(modelsDir,name+'.sketch.json'):null
    const saved=file&&existsSync(file)?read(file):null
    snapshotOnly=!saved||JSON.stringify(cleanSketch(saved.items))!==JSON.stringify(items)
    revision=snapshotOnly?'draft:'+randomUUID():referenceRevision(modelsDir,name,true)
    entities=selected.map(s=>{
      if(s.kind==='document')return {...s,label:'完整草图',geometry:{items}}
      if(s.kind!=='sketch'||!items[s.id])throw Error('草图对象已失效')
      return {...s,label:'草图图元 #'+s.id,geometry:items[s.id]}
    })
  }
  if(source==='model'&&referenceRevision(modelsDir,name)!==revision)throw Error('模型正在变化，请稍后重新引用')
  const contentHash=snapshotOnly?null:fingerprint(modelsDir,name,source==='sketch')
  const id=randomUUID(),snapshot={contentHash,id,sessionId:payload.sessionId,name:name||'未保存草图',source,revision,snapshotOnly,
    units:'mm',coordinateSystem:source==='sketch'?'XY sketch coordinates, Y down; world Y = -sketch Y':'CAD world XYZ',
    createdAt:new Date().toISOString(),entities}
  return {ok:true,...snapshot,count:entities.length,summary:snapshot.name+' · '+entities.map(e=>e.label).join('、')}
}
export function resolveReference(paths,reference,sessionId){
  if(!reference||typeof reference!=='object'||!['model','sketch'].includes(reference.source)||
    typeof reference.snapshotOnly!=='boolean'||
    (reference.snapshotOnly?typeof reference.name!=='string':!validName(reference.name))||typeof reference.revision!=='string'||
    !Array.isArray(reference.entities)||!reference.entities.length||reference.entities.length>100)
    throw Error('请提供消息中的完整几何快照；旧的仅 ID 引用需要重新选择')
  const snapshot=structuredClone(reference)
  if(sessionId&&snapshot.sessionId!==sessionId)throw Error('引用不属于当前会话')
  const valid=snapshot.snapshotOnly||referenceRevision(paths.modelsDir,snapshot.name,snapshot.source==='sketch')===snapshot.revision&&fingerprint(paths.modelsDir,snapshot.name,snapshot.source==='sketch')===snapshot.contentHash
  const hasEditableGeometry=snapshot.source==='sketch'||['.step','.step.py','.model.json'].some(ext=>existsSync(artifactPath(paths.modelsDir,snapshot.name+ext)))
  return {...snapshot,ok:true,valid,editable:valid&&!snapshot.snapshotOnly&&hasEditableGeometry,
    status:!valid?'stale':snapshot.snapshotOnly?'snapshot_only':'current',
    instruction:!valid?'文档已修改或删除。只能用此快照了解历史意图，修改前请用户重新选择引用。':
      snapshot.snapshotOnly?'此为未保存草图快照。可分析或据此新建；不得直接修改同名已保存文档。':
      '修改前使用此 revision 进行版本校验，并再次读取当前文档。'}
}

