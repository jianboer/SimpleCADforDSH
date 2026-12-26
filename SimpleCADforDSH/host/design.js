import { readdirSync } from 'node:fs'

export function designJob(args) {
  const job = solidJob(args)
  if(args.sketch)return job
  if (!args.origin) return job
  const {x,y,z} = args.origin
  if (![x,y,z].every(Number.isFinite)) throw Error('坐标无效')
  const {profile,length,width,height,axis='Z'} = args
  const delta = {x,y,z}
  if (profile === 'rectangle') {
    delta.x += length/2
    delta.y += width/2
    delta.z += height/2
  } else if (profile === 'circle' || profile === 'cone') {
    if (!['X','Y','Z'].includes(axis)) throw Error('轴向无效')
    if (axis !== 'Z') {
      job.features.push({type:'rotate',params:axis==='X'?{axis:'Y',angle:90}:{axis:'X',angle:-90}})
      delete job.expect_size
    }
    delta[axis.toLowerCase()] += height/2
  }
  if (Object.values(delta).some(Boolean)) job.features.push({type:'move',params:delta})
  return job
}

function solidJob({name,sketch,profile,vertices,length,width,height,secondary=0,hole=0}) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_-]{1,64}$/u.test(name)) throw Error('零件名只能包含文字、数字、下划线和短横线')
  if (sketch) {
    return {cmd:'model',action:'create',name,features:[{id:'f1',type:'primitive',params:{...sketch,sketched:true}}]}
  }
  if (profile==='polygon') {
    return {cmd:'model',action:'create',name,features:[{id:'f1',type:'primitive',params:{shape:'polygon',vertices,height}}]}
  }
  if (['sphere','cone','torus'].includes(profile)) {
    const params = {shape:profile, diameter:length}
    if (profile === 'cone') Object.assign(params,{height,secondary})
    if (profile === 'torus') params.secondary = secondary
    return {cmd:'model',action:'create',name,features:[{id:'f1',type:'primitive',params}]}
  }
  if (!['rectangle','circle'].includes(profile)) throw Error('请选择轮廓')
  if (profile === 'circle') width = length
  if (![length,width,height].every(n=>Number.isFinite(n) && n>=0.1 && n<=10000)) throw Error('尺寸范围为 0.1–10000 mm')
  if (!Number.isFinite(hole) || hole<0 || hole>=Math.min(length,width)) throw Error('孔径必须小于轮廓的最小尺寸')
  const baseSketch = profile === 'rectangle'
    ? { id:'f1', type:'sketch', name:'草图1', params:{ profile:'rectangle', length, width, plane:'XY', offset:0 } }
    : { id:'f1', type:'sketch', name:'草图1', params:{ profile:'circle', diameter:length, plane:'XY', offset:0 } }
  const features = [
    baseSketch,
    { id:'f2', type:'pad', name:'拉伸1', params:{ height, direction:'centered' } },
    ...(hole ? [{ id:'f3', type:'hole', name:'孔1', params:{ diameter:hole, depth:'through', x:0, y:0 } }] : []),
  ]
  return { cmd:'model', action:'create', name, features, expect_size:[length,width,height] }
}

export function designTool(modelsDir,worker) {
  const pending = new Set()
  return {
    name:'simplecadfordsh_design',
    description:'Create a new editable solid from a sphere, cone, torus or rectangle/circle sketch with extrude and optional concentric through hole. Dimensions in mm. length is diameter for round solids. secondary is cone top diameter or torus tube diameter. Use apply/feature for edits.',
    parameters:{type:'object',additionalProperties:false,required:['name','profile','length','height'],properties:{
      name:{type:'string'},profile:{type:'string',enum:['rectangle','circle','sphere','cone','torus']},length:{type:'number'},origin:{type:'object',required:['x','y','z'],properties:{x:{type:'number'},y:{type:'number'},z:{type:'number'}}},
      axis:{type:'string',enum:['X','Y','Z']},secondary:{type:'number'},width:{type:'number'},height:{type:'number'},hole:{type:'number'}
    }},
    timeoutMs:180000,
    async execute(args, exec) {
      const job = designJob(args)
      const key = job.name.toLowerCase()
      if (pending.has(key) || readdirSync(modelsDir).some(f=>(f.toLowerCase()===key||f.toLowerCase().startsWith(key+'.')))) throw Error('零件名已存在，请换一个名称')
      pending.add(key)
      try { return {...await worker(job, { signal: exec?.signal }),name:job.name} }
      finally { pending.delete(key) }
    }
  }
}
