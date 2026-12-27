// build123d Z-up coordinates become Three.js Y-up after GLB export.
export function createWorldAxes(view, THREE) {
  const canvas = document.createElement('canvas')
  canvas.className = 'world-axes'
  canvas.width = canvas.height = 192
  canvas.setAttribute('aria-label', '世界坐标系 X Y Z')
  canvas.setAttribute('role', 'img')
  view.append(canvas)
  const ctx = canvas.getContext('2d')
  const inverse = new THREE.Quaternion()
  const directions = [
    ['X', new THREE.Vector3(1,0,0), '#e36b6b'],
    ['Y', new THREE.Vector3(0,0,-1), '#e5ae54'],
    ['Z', new THREE.Vector3(0,1,0), '#689de2'],
  ]
  return { update(camera) {
    inverse.copy(camera.quaternion).invert()
    ctx.clearRect(0,0,192,192)
    const axes = directions.map(([label,vector,color]) => ({label,color,v:vector.clone().applyQuaternion(inverse)})).sort((a,b)=>a.v.z-b.v.z)
    ctx.lineCap='round'; ctx.font='600 22px system-ui';ctx.textAlign='center';ctx.textBaseline='middle'
    for (const {label,color,v} of axes) {
      const x=96+v.x*56,y=96-v.y*56
      ctx.strokeStyle=color;ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(96,96);ctx.lineTo(x,y);ctx.stroke()
      ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,16,0,Math.PI*2);ctx.fill()
      ctx.fillStyle='#111';ctx.fillText(label,x,y)
    }
  }}
}
