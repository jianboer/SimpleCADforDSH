import * as THREE from 'three'

// Match the CAD kernel's corner, base-centre and centre placement conventions.
export function bodyPreview(p) {
  const {shape,length:l,width:w,height:h,diameter,secondary,axis} = p
  const origin = new THREE.Vector3(p.x,p.y,p.z)
  const r = diameter / 2
  let geometry
  if (shape === 'polygon') {
    const outline = new THREE.Shape(p.vertices.map(([x,y])=>new THREE.Vector2(x,y)))
    geometry = new THREE.ExtrudeGeometry(outline,{depth:h,bevelEnabled:false})
  } else if (shape === 'box') {
    geometry = new THREE.BoxGeometry(l,w,h)
    origin.add(new THREE.Vector3(l/2,w/2,h/2))
  } else if (shape === 'sphere') {
    geometry = new THREE.SphereGeometry(r,48,24)
  } else if (shape === 'torus') {
    geometry = new THREE.TorusGeometry(r,secondary/2,24,64)
  } else {
    geometry = new THREE.CylinderGeometry(shape==='cone'?secondary/2:r,r,h,64)
    geometry.translate(0,h/2,0)
    if (axis==='X') geometry.rotateZ(-Math.PI/2)
    if (axis==='Z') geometry.rotateX(Math.PI/2)
  }
  const preview = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({
    transparent:true,opacity:0.24,depthTest:false,depthWrite:false,color:0x70a5ec
  }))
  const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geometry,25),
    new THREE.LineBasicMaterial({color:0x75aafa,depthTest:false,transparent:true}))
  preview.add(lines)
  preview.position.copy(origin)
  preview.renderOrder=900
  lines.renderOrder=901
  return preview
}
