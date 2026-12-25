import { readdirSync } from 'node:fs'

export function designJob({name,profile,length,width,height,hole=0}) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_-]{1,64}$/u.test(name)) throw Error('零件名只能包含文字、数字、下划线和短横线')
  if (!['rectangle','circle'].includes(profile)) throw Error('请选择轮廓')
  if (profile === 'circle') width = length
  if (![length,width,height].every(n=>Number.isFinite(n) && n>=0.1 && n<=10000)) throw Error('尺寸范围为 0.1–10000 mm')
  if (!Number.isFinite(hole) || hole<0 || hole>=Math.min(length,width)) throw Error('孔径必须小于轮廓的最小尺寸')
  const params = {length,width,height,...(hole ? {hole_d:hole} : {})}
  const shape = profile==='rectangle'
    ? 'Box(PARAMS["length"], PARAMS["width"], PARAMS["height"])'
    : 'extrude(Ellipse(PARAMS["length"]/2, PARAMS["width"]/2), amount=PARAMS["height"]/2, both=True)'
  const cut = hole ? ' - Cylinder(PARAMS["hole_d"]/2, PARAMS["height"]*2)' : ''
  const source = 'from build123d import *\nPARAMS = '+JSON.stringify(params)+'\n\ndef gen_step():\n    return '+shape+cut+'\n'
  return {cmd:'gen',name,source,expect_size:[length,width,height]}
}

export function designTool(modelsDir,worker) {
  const pending = new Set()
  return {
    name:'simplecadfordsh_design',
    description:'Create a new editable solid by extruding a rectangle or circle with optional concentric through hole. Dimensions in mm. For circle length is diameter. Use apply for edits.',
    parameters:{type:'object',additionalProperties:false,required:['name','profile','length','height'],properties:{
      name:{type:'string'},profile:{type:'string',enum:['rectangle','circle']},length:{type:'number'},width:{type:'number'},height:{type:'number'},hole:{type:'number'}
    }},
    timeoutMs:180000,
    async execute(args, exec) {
      const job = designJob(args)
      const key = job.name.toLowerCase()
      if (pending.has(key) || readdirSync(modelsDir).some(f=>f.toLowerCase().startsWith(key+'.'))) throw Error('零件名已存在，请换一个名称')
      pending.add(key)
      try { return {...await worker(job, { signal: exec?.signal }),name:job.name} }
      finally { pending.delete(key) }
    }
  }
}
