// Pure helpers for the FreeCAD-style feature tree and editor forms.

const bodyNames = {box:'长方体',cylinder:'圆柱',cone:'圆锥 / 圆台',sphere:'球体',torus:'圆环'}
export function availableBodies(features, before) {
  const bodies = new Map()
  for (const f of features || []) {
    if (f.id === before) break
    if (['linear','polar'].includes(f.type)) {
      for(let i=1;i<f.params.count;i++) bodies.set(f.id+':'+i,'阵列 '+f.id+' · '+(i+1))
    }
    if (f.type === 'body') bodies.set(f.id, (f.name||(f.params.revolve?'旋转体':f.params.shape==='ellipse'?'椭圆拉伸':bodyNames[f.params.shape])||'折线拉伸')+' · '+f.id)
    if (f.type === 'boolean' && f.params.tool && !f.params.keep)
      bodies.delete(f.params.tool==='@main'?f.params.target:f.params.tool)
  }
  return [...bodies]
}

export function operandFields(features, type, id, form, fields) {
  if(form.profile_ref){
    fields=form.revolve?[{key:'angle',label:'角度 °',type:'number'}]:[
      {key:'height',label:'高度 mm',type:'number'},
      {key:'direction',label:'方向',type:'select',options:[['positive','+Z'],['negative','−Z'],['centered','对称']]}
    ]
    if(type==='pocket')fields.unshift({key:'through',label:'贯穿',type:'checkbox'})
  }
  if(form.sketched){
    const dims = ['x','y','z'].map(key=>({key,label:key.toUpperCase()+' 偏移',type:'number'}))
    if(form.shape==='cylinder') dims.push({key:'diameter',label:'直径',type:'number'})
    if(['box','ellipse'].includes(form.shape))dims.push({key:'length',label:'X 尺寸',type:'number'},{key:'width',label:'Y 尺寸',type:'number'})
    if(form.revolve) dims.push({key:'revolve',label:'旋转轴',type:'select',options:[['X','X'],['Y','Y']]},{key:'angle',label:'角度 °',type:'number'})
    else {
      if(type==='pocket')dims.push({key:'through',label:'贯穿',type:'checkbox'})
      if(!form.through)dims.push({key:'direction',label:'方向',type:'select',options:[['positive','+Z'],['negative','−Z'],['centered','对称']]},{key:'height',label:'高度',type:'number'})
    }
    if(form.corner)dims.push({key:'cornerSize',label:form.corner.mode==='fillet'?'草图圆角 R':'草图倒角',type:'number'})
    fields=dims
  }
  if (!form.sketched && form.shape==='polygon') return [
    ...['x','y','z'].map(key=>({key,label:key.toUpperCase()+' 偏移',type:'number'})),
    {key:'height',label:'拉伸高度',type:'number'}
  ]
  if (!['move','rotate','scale','mirror','boolean','linear','polar','pocket','fillet','chamfer','shell'].includes(type)) return fields
  const bodies = availableBodies(features,id)
  const targets = [['','主体'],...bodies]
  const target = {key:'target',label:'目标实体',type:'select',options:targets}
  if (type !== 'boolean') return bodies.length ? [target,...fields] : fields
  const options = bodies.filter(([key])=>key!==form.target)
  if (form.target) options.unshift(['@main','主体'])
  options.push(['','按尺寸构造'])
  const tool = {key:'tool',label:'工具体',type:'select',options}
  const extra = form.tool ? [{key:'keep',label:'保留工具体',type:'checkbox'}] : fields.slice(1)
  return [fields[0],target,tool,...extra]
}

export const FEATURE_LABELS = {
  linear:'线性阵列', polar:'圆周阵列', shell:'抽壳', pocket:'草图切除',
  profile:'草图轮廓',
  body:'实体',
  primitive:'基本体', move:'移动', rotate:'旋转', scale:'缩放', mirror:'镜像',
  base: '基体',
  sketch: '草图',
  pad: '拉伸',
  hole: '孔',
  boolean: '布尔',
  fillet: '圆角',
  chamfer: '倒角',
}

const axisField={key:'axis',label:'轴向',type:'select',options:['X','Y','Z'].map(k=>[k,k])}
const countField={key:'count',label:'总数量',type:'number'}
export const FEATURE_FIELDS = {
  profile:[],
  linear:[axisField,countField,{key:'pitch',label:'间距 mm',type:'number'}],
  polar:[axisField,countField,{key:'angle',label:'总角度 °',type:'number'},
    ...['x','y','z'].map(key=>({key,label:'轴心 '+key.toUpperCase(),type:'number'}))],
  shell:[{key:'face',label:'开口面 #',type:'number'},{key:'thickness',label:'壁厚 mm',type:'number'}],
  pocket:[],
  primitive: [
    {key:'diameter',label:'直径',type:'number'},
    {key:'secondary',label:'顶径',type:'number',when:p=>p.shape==='cone'},
    {key:'secondary',label:'管径',type:'number',when:p=>p.shape==='torus'},
    {key:'height',label:'高度',type:'number',when:p=>p.shape==='cone'},
  ],
  move: ['x','y','z'].map(key=>({key,label:key.toUpperCase()+' 位移',type:'number'})),
  rotate: [{key:'axis',label:'世界轴',type:'select',options:['X','Y','Z'].map(k=>[k,k])},
    {key:'angle',label:'角度 °',type:'number'}],
  scale: [{key:'factor',label:'原点等比缩放',type:'number'}],
  mirror: [{key:'plane',label:'镜像平面',type:'select',options:['XY','XZ','YZ'].map(k=>[k,k])}],
  base: [],
  sketch: [
    { key: 'profile', label: '轮廓', type: 'select', options: [['rectangle', '矩形'], ['circle', '圆']] },
    { key: 'length', label: '长度', type: 'number', when: p => p.profile === 'rectangle' },
    { key: 'width', label: '宽度', type: 'number', when: p => p.profile === 'rectangle' },
    { key: 'diameter', label: '直径', type: 'number', when: p => p.profile === 'circle' },
    { key: 'plane', label: '草图平面', type: 'select', options: [['XY', 'XY'], ['XZ', 'XZ'], ['YZ', 'YZ']] },
    { key: 'offset', label: '偏移', type: 'number' },
  ],
  pad: [
    { key: 'height', label: '拉伸高度', type: 'number' },
    { key: 'direction', label: '方向', type: 'select', options: [['centered', '对称'], ['positive', '正向'], ['negative', '反向']] },
  ],
  hole: [
    { key: 'diameter', label: '孔径', type: 'number' },
    { key: 'through', label: '通孔', type: 'checkbox' },
    { key: 'depth', label: '孔深', type: 'number', when: p => !p.through },
    { key: 'x', label: 'X 位置', type: 'number' },
    { key: 'y', label: 'Y 位置', type: 'number' },
  ],
  body: [
    {key:'shape',label:'基本体',type:'select',options:Object.entries(bodyNames)},
    ...['x','y','z'].map(key=>({key,label:key.toUpperCase(),type:'number'})),
    {key:'length',label:'长度',type:'number',when:p=>p.shape==='box'},
    {key:'width',label:'宽度',type:'number',when:p=>p.shape==='box'},
    {key:'diameter',label:'直径',type:'number',when:p=>p.shape!=='box'},
    {key:'secondary',label:'顶径',type:'number',when:p=>p.shape==='cone'},
    {key:'secondary',label:'管径',type:'number',when:p=>p.shape==='torus'},
    {key:'height',label:'高度',type:'number',when:p=>!['sphere','torus'].includes(p.shape)},
    {key:'axis',label:'轴向',type:'select',options:['X','Y','Z'].map(a=>[a,a]),when:p=>['cone','cylinder'].includes(p.shape)},
  ],
  boolean: [
    { key: 'operation', label: '运算', type: 'select', options: [['union', '并集'], ['subtract', '差集'], ['intersect', '交集']] },
    { key: 'shape', label: '工具体', type: 'select', options: [['box', '长方体'], ['cylinder', '圆柱']] },
    { key: 'length', label: '长', type: 'number', when: p => p.shape === 'box' },
    { key: 'width', label: '宽', type: 'number', when: p => p.shape === 'box' },
    { key: 'diameter', label: '直径', type: 'number', when: p => p.shape === 'cylinder' },
    { key: 'height', label: '高', type: 'number' },
    { key: 'x', label: 'X 偏移', type: 'number' },
    { key: 'y', label: 'Y 偏移', type: 'number' },
    { key: 'z', label: 'Z 偏移', type: 'number' },
  ],
  fillet: [
    { key: 'radius', label: '半径', type: 'number' },
    { key: 'edges', label: '边', type: 'edges' },
  ],
  chamfer: [
    { key: 'distance', label: '距离', type: 'number' },
    { key: 'edges', label: '边', type: 'edges' },
  ],
}

export function defaultFeatureParams(type) {
  switch (type) {
    case 'profile': return {sketched:true,shape:'box',length:20,width:10,height:1,x:0,y:0,z:0}
    case 'pocket': return {sketched:true,shape:'cylinder',height:5,diameter:10,direction:'positive',through:false,x:0,y:0,z:0}
    case 'linear': return {axis:'X',count:3,pitch:50}
    case 'polar': return {axis:'Z',count:6,angle:360,x:0,y:0,z:0}
    case 'shell': return {face:'',thickness:2}
    case 'move': return {x:0,y:0,z:0}
    case 'rotate': return {axis:'Z',angle:90}
    case 'scale': return {factor:1}
    case 'mirror': return {plane:'YZ'}
    case 'sketch': return { profile: 'rectangle', length: 80, width: 50, plane: 'XY', offset: 0 }
    case 'pad': return { height: 10, direction: 'centered' }
    case 'hole': return { diameter: 12, depth: 'through', x: 0, y: 0 }
    case 'body': return {shape:'box',length:40,width:30,height:20,diameter:20,secondary:6,x:0,y:0,z:0,axis:'Z'}
    case 'boolean': return { operation: 'union', shape: 'box', length: 20, width: 20, height: 20, diameter: 20, x: 0, y: 0, z: 0 }
    case 'fillet': return { radius: 2, edges: [] }
    case 'chamfer': return { distance: 1, edges: [] }
    default: return {}
  }
}

function positiveNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

// Normalize stored API params into form state (hole uses a `through` checkbox).
export function formParams(type, params = {}) {
  const merged = { ...defaultFeatureParams(type), ...params }
  if(params.corner)merged.cornerSize=params.corner.size
  if (type === 'hole') {
    const through = merged.depth === 'through'
    return {
      diameter: merged.diameter,
      through,
      depth: through ? 10 : merged.depth,
      x: merged.x ?? 0,
      y: merged.y ?? 0,
    }
  }
  if (type === 'fillet' || type === 'chamfer') {
    return { ...merged, edges: Array.isArray(merged.edges) ? [...merged.edges] : [] }
  }
  return merged
}

function cleanNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

// Convert form state back into validated-style API params.
export function buildFeatureParams(type, form = {}) {
  const base = { ...defaultFeatureParams(type), ...form }
  if(base.corner)base.corner={...base.corner,size:Number(base.cornerSize??base.corner.size)}
  delete base.cornerSize
  if (type === 'sketch') {
    if (base.profile === 'circle') {
      return { profile: 'circle', diameter: cleanNumber(base.diameter, 0), plane: base.plane || 'XY', offset: cleanNumber(base.offset, 0) }
    }
    return {
      profile: 'rectangle',
      length: cleanNumber(base.length, 0),
      width: cleanNumber(base.width, 0),
      plane: base.plane || 'XY',
      offset: cleanNumber(base.offset, 0),
    }
  }
  if (type === 'pad') {
    return { height: cleanNumber(base.height, 0), direction: base.direction || 'centered' }
  }
  if (type === 'hole') {
    return {
      diameter: cleanNumber(base.diameter, 0),
      depth: base.through ? 'through' : cleanNumber(base.depth, 0),
      x: cleanNumber(base.x, 0),
      y: cleanNumber(base.y, 0),
    }
  }
  const target = base.target ? {target:base.target} : {}
  if (type === 'boolean' && base.tool) return {...target,operation:base.operation,tool:base.tool,...(base.keep?{keep:true}:{})}
  if (type === 'boolean') {
    const params = {
      ...target, operation: base.operation || 'union',
      shape: base.shape || 'box',
      x: cleanNumber(base.x, 0),
      y: cleanNumber(base.y, 0),
      z: cleanNumber(base.z, 0),
      height: cleanNumber(base.height, 0),
    }
    if (params.shape === 'box') {
      params.length = cleanNumber(base.length, 0)
      params.width = cleanNumber(base.width, 0)
    } else {
      params.diameter = cleanNumber(base.diameter, 0)
    }
    return params
  }
  if (type === 'fillet') {
    return { radius: cleanNumber(base.radius, 0), edges: normalizeEdges(base.edges) }
  }
  if (type === 'chamfer') {
    return { distance: cleanNumber(base.distance, 0), edges: normalizeEdges(base.edges) }
  }
  return base
}

// A full editor submission must clear optional fields previously set on the feature.
// Agent updates may be partial, so the kernel still merges their individual keys.
export function editorParams(type, form) {
  const params = buildFeatureParams(type,form)
  if (type !== 'boolean') return params
  return {...params, target:form.target||'', tool:form.tool||'', keep:Boolean(form.tool && form.keep)}
}

export function normalizeEdges(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,\s，]+/)
  const out = []
  for (const item of list) {
    if (item === '' || item === null || item === undefined) continue
    const number = Number(item)
    if (Number.isInteger(number) && number >= 0 && !out.includes(number)) out.push(number)
  }
  return out
}

export function featureSummary(feature) {
  if (!feature || typeof feature !== 'object') return ''
  const p = feature.params || {}
  if(p.profile_ref)return p.profile_ref+' · '+(p.revolve?p.angle+'°':p.height+' mm')
  if(feature.type==='profile')return ({box:'矩形',ellipse:'椭圆',cylinder:'圆',polygon:'折线'})[p.shape]||'草图'
  if(p.sketched)return p.revolve ? '绕 '+p.revolve+' · '+p.angle+'°' : p.through?'贯穿':p.height+' mm'
  if(p.shape==='polygon')return '折线拉伸 · '+p.vertices.length+' 边 · '+p.height+' mm'
  switch (feature.type) {
    case 'primitive': return ({sphere:'球',cone:'圆锥 / 圆台',torus:'圆环'})[p.shape]+' Ø'+p.diameter
    case 'linear': return p.axis+' · '+p.count+' 件 · '+p.pitch+' mm'
    case 'polar': return p.axis+' · '+p.count+' 件 · '+p.angle+'°'
    case 'shell': return '面 #'+p.face+' · '+p.thickness+' mm'
    case 'move': return [p.x,p.y,p.z].join(', ')
    case 'rotate': return p.axis+' '+p.angle+'°'
    case 'scale': return '×'+p.factor
    case 'mirror': return p.plane
    case 'base': {
      const dims = p.params || {}
      if (dims.length && dims.width && dims.height) return `原模型 ${dims.length}×${dims.width}×${dims.height}`
      return '原模型'
    }
    case 'sketch':
      return p.profile === 'circle'
        ? `圆 ⌀${p.diameter} · ${p.plane || 'XY'}`
        : `矩形 ${p.length}×${p.width} · ${p.plane || 'XY'}`
    case 'pad':
      return `高度 ${p.height}`
    case 'hole':
      return p.depth === 'through' ? `⌀${p.diameter} 通孔` : `⌀${p.diameter} 深 ${p.depth}`
    case 'body': return bodyNames[p.shape]+' · '+feature.id
    case 'boolean': {
      const op = { union: '并集', subtract: '差集', intersect: '交集' }[p.operation] || p.operation
      if (p.tool) return op+' · '+(p.target||'主体')+' ← '+(p.tool==='@main'?'主体':p.tool)
      return p.shape === 'cylinder' ? `${op} 圆柱 ⌀${p.diameter}` : `${op} 长方体 ${p.length}×${p.width}×${p.height}`
    }
    case 'fillet': {
      const edges = Array.isArray(p.edges) ? p.edges.length : 0
      return `R${p.radius} · ${edges} 条边`
    }
    case 'chamfer': {
      const edges = Array.isArray(p.edges) ? p.edges.length : 0
      return `${p.distance} mm · ${edges} 条边`
    }
    default:
      return ''
  }
}

export function featureTitle(feature) {
  const label = FEATURE_LABELS[feature?.type] || feature?.type || ''
  return feature?.name ? `${feature.name}` : label
}

export function productNumber(value, fallback) {
  return positiveNumber(value, fallback)
}
