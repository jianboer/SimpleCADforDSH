import * as THREE from 'three'
import { triangleArea } from './geometry.js'

export function indexFaces(modelRoot, faceTopology) {
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3()
  const n = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3()
  const mid = new THREE.Vector3()
  const ranges = (faceTopology && Array.isArray(faceTopology.ranges) && faceTopology.ranges.length)
    ? faceTopology.ranges : null
  const meshes = []
  modelRoot.traverse((obj) => { if (obj.isMesh) meshes.push(obj) })
  const offsets = new Map()
  const triFaceArr = []
  const recs = []
  let triOffset = 0
  // Authoritative triangle->face map from the topology sidecar (cad-viewer style):
  // each triangle in the GLB belongs to the face whose [start,start+count) covers
  // it. This is correct regardless of how GLTFLoader groups the meshes. If no
  // sidecar, fall back to one face per mesh.
  const faceCount = ranges ? ranges.length : meshes.length
  for (let i = 0; i < faceCount; i += 1) recs.push({ id: i, normal: new THREE.Vector3(), area: 0, centroid: new THREE.Vector3(), count: 0, positions: [] })
  let rangeCursor = 0
  meshes.forEach((obj) => {
    const geom = obj.geometry
    const pos = geom.attributes.position
    if (!pos) return
    const index = geom.index
    const triCount = Math.floor((index ? index.count : pos.count) / 3)
    offsets.set(obj.uuid, triOffset)
    for (let t = 0; t < triCount; t += 1) {
      const g = triOffset + t
      let fid
      if (ranges) {
        while (rangeCursor < ranges.length && g >= ranges[rangeCursor].start + ranges[rangeCursor].count) rangeCursor += 1
        fid = rangeCursor < ranges.length ? ranges[rangeCursor].id : 0
      } else {
        fid = meshes.indexOf(obj)
      }
      const i = t * 3
      const ia = index ? index.getX(i) : i
      const ib = index ? index.getX(i + 1) : i + 1
      const ic = index ? index.getX(i + 2) : i + 2
      va.fromBufferAttribute(pos, ia).applyMatrix4(obj.matrixWorld)
      vb.fromBufferAttribute(pos, ib).applyMatrix4(obj.matrixWorld)
      vc.fromBufferAttribute(pos, ic).applyMatrix4(obj.matrixWorld)
      ab.subVectors(vb, va)
      ac.subVectors(vc, va)
      n.crossVectors(ab, ac).normalize()
      mid.addVectors(va, vb).add(vc).multiplyScalar(1 / 3)
      const rec = recs[fid] || recs[0]
      rec.area += triangleArea(va, vb, vc)
      rec.centroid.add(mid)
      rec.normal.add(n)
      rec.count += 1
      rec.positions.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z)
      triFaceArr[g] = fid
    }
    triOffset += triCount
  })
  recs.forEach((rec) => {
    rec.normal = rec.normal.lengthSq() ? rec.normal.clone().normalize() : new THREE.Vector3(0, 0, 1)
    rec.centroid = rec.centroid.clone().divideScalar(Math.max(1, rec.count))
  })
  return { faces: recs, offsets, triangles: Int32Array.from(triFaceArr) }
}
