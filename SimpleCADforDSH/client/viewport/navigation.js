import { Vector3, Quaternion } from 'three'

const faces = ['LEFT','RIGHT','BOTTOM','TOP','BACK','FRONT']
const vector = (i,sign) => new Vector3().setComponent(i,sign)

// Truncate each edge of a unit cube. Each vertex belongs to a face, two
// bevels and a corner. Grouping by outward normal yields 26 pick targets.
function surfaces() {
  const groups = new Map()
  for (const x of [-1,1]) for (const y of [-1,1]) for (const z of [-1,1]) {
    const signs = [x,y,z]
    for (let i=0;i<3;i++) {
      const vertex = new Vector3(x,y,z).multiplyScalar(.71).setComponent(i,signs[i])
      for (let mask=1;mask<8;mask++) {
        if (!(mask & (1<<i))) continue
        const n = new Vector3(...signs.map((s,k)=>mask & (1<<k) ? s : 0))
        const key = n.toArray().join(',')
        if (!groups.has(key)) groups.set(key,{normal:n.normalize(),points:[]})
        groups.get(key).points.push(vertex)
      }
    }
  }
  return [...groups.values()].map(group=>{
    const {normal:n,points} = group
    const up = Math.abs(n.y)===1 ? vector(2,-n.y) : vector(1,1)
    const right = up.clone().cross(n).normalize()
    up.crossVectors(n,right)
    const angle = p=>Math.atan2(p.dot(up),p.dot(right))
    points.sort((a,b)=>angle(a)-angle(b))
    const i = n.toArray().findIndex(v=>Math.abs(v)===1)
    const label = i<0 ? '' : faces[2*i+Number(n.getComponent(i)>0)]
    return {...group,right,up,label}
  })
}

export function createNavigation(view,camera,controls,reset) {
  const host = document.createElement('div')
  host.className = 'nav-cube'
  host.innerHTML = `<svg viewBox="-72 -72 144 144" aria-label="视图立方体"></svg>`
  view.append(host)
  const svg = host.querySelector('svg')
  const inverse = new Quaternion()
  function orient(direction,up) {
    const distance = camera.position.distanceTo(controls.target)
    camera.up.copy(up)
    camera.position.copy(controls.target).addScaledVector(direction,distance)
    camera.lookAt(controls.target)
    controls.update()
  }
  const items = surfaces().map(surface=>{
    const {normal,label} = surface
    const g = document.createElementNS(svg.namespaceURI,'g')
    const title = label || normal.toArray().map((v,i)=>v ? faces[2*i+Number(v>0)] : '').filter(Boolean).join(' · ')
    g.innerHTML = `<title>${title}</title><polygon/>${label?'<text>'+label+'</text>':''}`
    g.setAttribute('role','button')
    g.setAttribute('aria-label',title)
    g.setAttribute('tabindex','0')
    g.onclick = ()=>orient(normal,Math.abs(normal.y)===1 ? surface.up : vector(1,1))
    g.onkeydown = e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();g.onclick()}}
    svg.append(g)
    return {...surface,g}
  })
  function rotate(axis,sign) {
    const q = new Quaternion().setFromAxisAngle(vector(axis,1).applyQuaternion(camera.quaternion),sign*Math.PI/4)
    orient(vector(2,1).applyQuaternion(camera.quaternion).applyQuaternion(q),
      vector(1,1).applyQuaternion(camera.quaternion).applyQuaternion(q))
  }
  for (const [label,icon,x,y,action] of [
    ['上转','▴',50,7,()=>rotate(0,-1)],['下转','▾',50,93,()=>rotate(0,1)],
    ['左转','◂',7,50,()=>rotate(1,-1)],['右转','▸',93,50,()=>rotate(1,1)],
    ['逆时针','↶',19,13,()=>rotate(2,-1)],['顺时针','↷',81,13,()=>rotate(2,1)],
    ['等轴测 · 适合窗口','⌂',86,85,reset]
  ]) {
    const button = document.createElement('button')
    button.title=label
    button.setAttribute('aria-label',label)
    button.textContent=icon
    button.style.left=x+'%'
    button.style.top=y+'%'
    button.onclick=action
    host.append(button)
  }
  const previous = new Quaternion(0,0,0,0)
  const project = v=>v.clone().applyQuaternion(inverse)
  return function update() {
    if (previous.equals(camera.quaternion)) return
    previous.copy(camera.quaternion)
    inverse.copy(camera.quaternion).invert()
    for (const {normal,points,g,label,right,up} of items) {
      const n=project(normal)
      g.style.display=n.z>.001?'':'none'
      if(n.z<=.001) continue
      g.querySelector('polygon').setAttribute('points',points.map(p=>{
        const v=project(p)
        return [v.x*32,-v.y*32].join(',')
      }).join(' '))
      g.style.setProperty('--shade',Math.round(10+22*n.z)+'%')
      if(label) {
        const r=project(right), u=project(up)
        g.querySelector('text').setAttribute('transform',`matrix(${r.x} ${-r.y} ${-u.x} ${u.y} ${n.x*32} ${-n.y*32})`)
      }
    }
  }
}
