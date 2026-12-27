import * as THREE from 'three'
import { fitDistance } from './geometry.js'

export function projectCamera(camera, ortho, controls, orthographic) {
  if (!orthographic) return camera
  const half = camera.position.distanceTo(controls.target)*Math.tan(camera.fov*Math.PI/360)/camera.zoom
  ortho.position.copy(camera.position)
  ortho.quaternion.copy(camera.quaternion)
  ortho.top=half
  ortho.bottom=-half
  ortho.right=half*camera.aspect
  ortho.left=-ortho.right
  ortho.near=camera.near
  ortho.far=camera.far
  ortho.updateProjectionMatrix()
  ortho.updateMatrixWorld()
  return ortho
}

function alignGrid(object, scene, gridHelper) {
  const box = new THREE.Box3().setFromObject(object)
  const size = box.getSize(new THREE.Vector3())
  const span = Math.max(size.x, size.y, size.z) * 2.5 || 100
  const center = box.getCenter(new THREE.Vector3())
  if (gridHelper) scene.remove(gridHelper)
  gridHelper = new THREE.GridHelper(span, Math.min(40, Math.max(10, Math.round(span / 10))), 0xc4c9d0, 0xdce0e5)
  gridHelper.position.set(center.x, box.min.y - 0.02, center.z)
  scene.add(gridHelper)
  return gridHelper
}

export function frameObject(object, scene, camera, controls, gridHelper) {
  const box = new THREE.Box3().setFromObject(object)
  const size = box.getSize(new THREE.Vector3()).length()
  const partCenter = box.getCenter(new THREE.Vector3())
  const viewDistance = fitDistance(size, camera.fov, camera.aspect)
  controls.target.copy(partCenter)
  camera.position.copy(partCenter).add(new THREE.Vector3(viewDistance, viewDistance * 0.75, viewDistance))
  camera.near = Math.max(size / 200, 0.01)
  camera.far = size * 30
  camera.updateProjectionMatrix()
  return { partCenter, viewDistance, gridHelper: alignGrid(object, scene, gridHelper) }
}

